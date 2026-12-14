import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT || '8088', 10);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'apps.json'));
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();
const SCAN_ROOT = (process.env.SCAN_ROOT || (process.platform === 'win32' ? 'F:\\' : '/')).trim();
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const HEALTH_TIMEOUT_MS = 2500;
const STATUS_CACHE_TTL_MS = Math.max(
  0,
  Number.parseInt(process.env.STATUS_CACHE_TTL_MS ?? '2500', 10) || 0
);
const MAX_LOG_LINES = 250;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

const DEFAULT_CONFIG = {
  siteTitle: 'App Hub',
  siteSubtitle: 'Volume F: Local Webapp Control Center',
  openInNewTab: true,
  checkStatus: true,
  apps: [],
};

const SKIP_SCAN_DIRS = new Set([
  '$recycle.bin',
  'system volume information',
  'node_modules',
  '.git',
  'dist',
  'build',
  '.venv',
  'venv',
  'standalone-env',
  'comfyui-cache',
  'comfyui-shared',
  'app-hub',
  'comfyui',
]);

let writeLock = Promise.resolve();
let statusCache = { expiresAt: 0, payload: null };
let statusInFlight = null;

function invalidateStatusCache() {
  statusCache = { expiresAt: 0, payload: null };
}

/** @type {Map<string, any>} */
const managedProcesses = new Map();

function isValidHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

function isLoopbackRequest(req) {
  const addr = String(req.socket?.remoteAddress || '').toLowerCase();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

function sanitizeColor(value) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim();
  }
  return '#38bdf8';
}

function parseCommandArgs(rawArgs) {
  if (Array.isArray(rawArgs)) {
    return rawArgs
      .map((item) => String(item ?? '').trim())
      .filter(Boolean)
      .slice(0, 64);
  }
  if (typeof rawArgs !== 'string') return [];
  const trimmed = rawArgs.trim();
  if (!trimmed) return [];
  const args = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = regex.exec(trimmed)) !== null && args.length < 64) {
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  return args;
}

function normalizeLaunch(rawLaunch) {
  if (!rawLaunch || typeof rawLaunch !== 'object' || Array.isArray(rawLaunch)) {
    return null;
  }
  const command = String(rawLaunch.command ?? '').trim().slice(0, 260);
  if (!command) return null;

  const args = parseCommandArgs(rawLaunch.args);
  const cwd = String(rawLaunch.cwd ?? '').trim().slice(0, 260);
  const readyPath = String(rawLaunch.readyPath ?? '').trim().slice(0, 120);
  const autoStart = rawLaunch.autoStart !== false;

  const env = {};
  if (rawLaunch.env && typeof rawLaunch.env === 'object' && !Array.isArray(rawLaunch.env)) {
    let count = 0;
    for (const [k, v] of Object.entries(rawLaunch.env)) {
      if (count >= 32) break;
      const key = String(k).trim();
      if (!key) continue;
      env[key] = String(v ?? '');
      count += 1;
    }
  }

  const normalized = {
    command,
    args,
    cwd,
    autoStart,
  };
  if (readyPath) normalized.readyPath = readyPath;
  if (Object.keys(env).length > 0) normalized.env = env;
  return normalized;
}

function validateAndNormalizeConfig(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Config payload must be a JSON object.');
  }

  const siteTitle = String(payload.siteTitle ?? 'App Hub').trim().slice(0, 80) || 'App Hub';
  const siteSubtitle = String(payload.siteSubtitle ?? '').trim().slice(0, 140);
  const openInNewTab = payload.openInNewTab !== false;
  const checkStatus = payload.checkStatus !== false;

  if (!Array.isArray(payload.apps)) {
    throw new Error('Config field "apps" must be an array.');
  }
  if (payload.apps.length > 500) {
    throw new Error('Config supports at most 500 applications.');
  }

  const seenIds = new Set();
  const apps = payload.apps.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`App entry at index ${idx} must be an object.`);
    }
    const name = String(item.name ?? '').trim().slice(0, 80);
    if (!name) {
      throw new Error(`App entry at index ${idx} needs a non-empty name.`);
    }
    const url = String(item.url ?? '').trim();
    if (!isValidHttpUrl(url)) {
      throw new Error(`App "${name}" has an invalid URL. Use http:// or https://.`);
    }

    let id = String(item.id ?? '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!id || seenIds.has(id)) {
      id = `app-${crypto.randomUUID().slice(0, 8)}`;
    }
    seenIds.add(id);

    const entry = {
      id,
      name,
      url,
      description: String(item.description ?? '').trim().slice(0, 200),
      category: String(item.category ?? 'General').trim().slice(0, 40) || 'General',
      icon: String(item.icon ?? '').trim().slice(0, 12),
      color: sanitizeColor(item.color),
      checkHealth: item.checkHealth !== false,
    };

    const launch = normalizeLaunch(item.launch);
    if (launch) {
      entry.launch = launch;
    }

    return entry;
  });

  return {
    siteTitle,
    siteSubtitle,
    openInNewTab,
    checkStatus,
    apps,
  };
}

async function readConfig() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return validateAndNormalizeConfig(parsed);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      await saveConfig(DEFAULT_CONFIG);
      return structuredClone(DEFAULT_CONFIG);
    }
    throw err;
  }
}

async function saveConfig(config) {
  const normalized = validateAndNormalizeConfig(config);
  const serialized = `${JSON.stringify(normalized, null, 2)}\n`;

  const operation = writeLock.then(async () => {
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
    const tempFile = `${DATA_FILE}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempFile, serialized, 'utf8');
    await fs.rename(tempFile, DATA_FILE);
    invalidateStatusCache();
    return normalized;
  });

  writeLock = operation.catch(() => {});
  return operation;
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
  });
  res.end(body);
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds 1 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', reject);
  });
}

function isAuthorized(req) {
  if (!ADMIN_TOKEN) return true;
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return false;
  const provided = authHeader.slice(7).trim();
  const a = Buffer.from(provided);
  const b = Buffer.from(ADMIN_TOKEN);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function buildHealthUrl(app) {
  if (app.launch?.readyPath) {
    try {
      return new URL(app.launch.readyPath, app.url).toString();
    } catch {
      return app.url;
    }
  }
  return app.url;
}

async function checkHttpHealth(app) {
  const targetUrl = buildHealthUrl(app);
  const start = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    let response = await fetch(targetUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });

    if (response.status === 405 || response.status === 501) {
      response = await fetch(targetUrl, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
      });
    }

    const latencyMs = Date.now() - start;
    const status = response.status < 500 ? 'online' : 'degraded';
    return { status, statusCode: response.status, latencyMs };
  } catch {
    return { status: 'offline', statusCode: null, latencyMs: null };
  } finally {
    clearTimeout(timeoutId);
  }
}

function appendLog(procRecord, stream, chunk) {
  const text = String(chunk || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = text.split('\n');
  const timestamp = new Date().toISOString();
  for (const line of lines) {
    if (!line) continue;
    procRecord.logs.push({
      ts: timestamp,
      stream,
      line: line.slice(0, 1000),
    });
    if (procRecord.logs.length > MAX_LOG_LINES) {
      procRecord.logs.shift();
    }
  }
}

function isProcessAlive(procRecord) {
  if (!procRecord || !procRecord.child) return false;
  return procRecord.child.exitCode === null && !procRecord.child.killed;
}

async function checkSingleApp(app) {
  const httpResult = await checkHttpHealth(app);
  const procRecord = managedProcesses.get(app.id);
  const alive = isProcessAlive(procRecord);

  let processState = 'stopped';
  if (procRecord) {
    if (alive) {
      if (httpResult.status === 'online' || httpResult.status === 'degraded') {
        procRecord.status = 'running';
      }
      processState = procRecord.status;
    } else {
      processState = procRecord.status === 'error' ? 'error' : 'stopped';
    }
  }

  let effectiveStatus = httpResult.status;
  if (effectiveStatus === 'offline' && alive && processState === 'starting') {
    effectiveStatus = 'starting';
  }

  return {
    status: effectiveStatus,
    statusCode: httpResult.statusCode,
    latencyMs: httpResult.latencyMs,
    hasLaunch: Boolean(app.launch?.command),
    managed: alive,
    pid: alive ? procRecord.pid : null,
    processState,
    startedAt: procRecord?.startedAt || null,
    lastError: procRecord?.error || null,
  };
}

function needsCmdWrapper(command) {
  if (process.platform !== 'win32') return false;
  const lower = command.toLowerCase();
  if (lower.endsWith('.cmd') || lower.endsWith('.bat')) return true;
  const base = path.basename(lower);
  return base === 'npm' || base === 'npx' || base === 'pnpm' || base === 'yarn';
}

async function startLocalApp(app) {
  if (!app.launch?.command) {
    throw new Error(`Application "${app.name}" has no launch command configured.`);
  }

  const existing = managedProcesses.get(app.id);
  if (isProcessAlive(existing)) {
    return {
      ok: true,
      alreadyRunning: true,
      appId: app.id,
      pid: existing.pid,
      status: existing.status,
      message: `${app.name} is already starting or running.`,
    };
  }

  const preCheck = await checkHttpHealth(app);
  if (preCheck.status === 'online' || preCheck.status === 'degraded') {
    return {
      ok: true,
      alreadyRunning: true,
      appId: app.id,
      pid: null,
      status: 'online',
      message: `${app.name} is already online at ${app.url}.`,
    };
  }

  const cwd = app.launch.cwd ? path.resolve(app.launch.cwd) : __dirname;
  if (!fsSync.existsSync(cwd)) {
    throw new Error(`Working directory does not exist: ${cwd}`);
  }

  const rawCommand = app.launch.command;
  const rawArgs = Array.isArray(app.launch.args) ? app.launch.args : [];
  const spawnCmd = needsCmdWrapper(rawCommand) ? (process.env.ComSpec || 'cmd.exe') : rawCommand;
  const spawnArgs = needsCmdWrapper(rawCommand) ? ['/d', '/c', rawCommand, ...rawArgs] : rawArgs;

  const childEnv = { ...process.env };
  delete childEnv.PORT;
  delete childEnv.HOST;
  delete childEnv.DATA_FILE;
  delete childEnv.ADMIN_TOKEN;
  delete childEnv.SCAN_ROOT;
  Object.assign(childEnv, app.launch.env || {});

  const procRecord = {
    appId: app.id,
    pid: null,
    child: null,
    status: 'starting',
    startedAt: new Date().toISOString(),
    exitedAt: null,
    exitCode: null,
    error: null,
    logs: [],
  };

  appendLog(procRecord, 'system', `Starting: ${rawCommand} ${rawArgs.join(' ')} (cwd: ${cwd})`);

  const child = spawn(spawnCmd, spawnArgs, {
    cwd,
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: false,
  });

  procRecord.child = child;
  procRecord.pid = child.pid ?? null;
  managedProcesses.set(app.id, procRecord);
  invalidateStatusCache();

  child.stdout?.on('data', (chunk) => appendLog(procRecord, 'stdout', chunk));
  child.stderr?.on('data', (chunk) => appendLog(procRecord, 'stderr', chunk));

  child.on('error', (err) => {
    procRecord.status = 'error';
    procRecord.error = err.message;
    procRecord.exitedAt = new Date().toISOString();
    appendLog(procRecord, 'system', `Process error: ${err.message}`);
  });

  child.on('exit', (code, signal) => {
    procRecord.exitedAt = new Date().toISOString();
    procRecord.exitCode = code;
    if (procRecord.status === 'stopping') {
      procRecord.status = 'stopped';
      appendLog(procRecord, 'system', `Stopped cleanly (code=${code}, signal=${signal || 'none'}).`);
    } else if (code && code !== 0) {
      procRecord.status = 'error';
      procRecord.error = `Exited with code ${code}`;
      appendLog(procRecord, 'system', `Process exited with code ${code}.`);
    } else {
      procRecord.status = 'stopped';
      appendLog(procRecord, 'system', 'Process exited.');
    }
  });

  // Brief wait to catch instant failures or immediate readiness
  await new Promise((resolve) => setTimeout(resolve, 650));

  if (procRecord.status === 'error') {
    throw new Error(procRecord.error || `Failed to start ${app.name}.`);
  }

  const quickHealth = await checkHttpHealth(app);
  if (quickHealth.status === 'online' || quickHealth.status === 'degraded') {
    procRecord.status = 'running';
  }

  return {
    ok: true,
    alreadyRunning: false,
    appId: app.id,
    pid: procRecord.pid,
    status: procRecord.status === 'running' ? 'online' : 'starting',
    message: procRecord.status === 'running' ? `${app.name} is online.` : `Starting ${app.name}...`,
  };
}

async function killProcessTree(pid) {
  if (!pid || pid === process.pid) return;
  if (process.platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 8000,
      });
    } catch {
      // Process may already have exited
    }
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Ignore already exited
    }
  }
}

async function findListeningPidByPort(port) {
  if (process.platform !== 'win32' || !Number.isInteger(port) || port <= 0 || port === PORT) {
    return null;
  }
  try {
    const psCmd = `(Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)`;
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { windowsHide: true, timeout: 5000 }
    );
    const parsed = Number.parseInt(String(stdout || '').trim(), 10);
    if (Number.isInteger(parsed) && parsed > 0 && parsed !== process.pid) {
      return parsed;
    }
  } catch {
    // Fallback silent
  }
  return null;
}

async function stopLocalApp(app) {
  invalidateStatusCache();
  const procRecord = managedProcesses.get(app.id);

  if (isProcessAlive(procRecord)) {
    procRecord.status = 'stopping';
    appendLog(procRecord, 'system', `Stopping PID ${procRecord.pid}...`);
    await killProcessTree(procRecord.pid);
    procRecord.status = 'stopped';
    return {
      ok: true,
      appId: app.id,
      stopped: true,
      message: `Stopped ${app.name}.`,
    };
  }

  // Fallback for unmanaged local app running on localhost port
  if (app.launch?.command) {
    try {
      const parsed = new URL(app.url);
      if (isLoopbackHost(parsed.hostname)) {
        const port = Number.parseInt(parsed.port || (parsed.protocol === 'https:' ? '443' : '80'), 10);
        if (port !== PORT) {
          const pid = await findListeningPidByPort(port);
          if (pid) {
            await killProcessTree(pid);
            return {
              ok: true,
              appId: app.id,
              stopped: true,
              message: `Stopped ${app.name} (PID ${pid}).`,
            };
          }
        }
      }
    } catch {
      // Ignore URL parse error
    }
  }

  return {
    ok: true,
    appId: app.id,
    stopped: false,
    message: `${app.name} is not running.`,
  };
}

async function readEnvPort(dirPath) {
  try {
    const envRaw = await fs.readFile(path.join(dirPath, '.env'), 'utf8');
    const match = envRaw.match(/^\s*PORT\s*=\s*(\d+)/m);
    if (match) return Number.parseInt(match[1], 10);
  } catch {
    // No .env
  }
  return null;
}

async function inferPortFromSource(filePath) {
  try {
    const src = await fs.readFile(filePath, 'utf8');
    const match = src.match(/PORT\s*\|\|\s*['"]?(\d{2,5})['"]?/);
    if (match) return Number.parseInt(match[1], 10);
  } catch {
    // Ignore
  }
  return null;
}

async function findComfyModelYaml() {
  const appData = process.env.APPDATA || '';
  if (!appData) return null;
  const yamlDir = path.join(appData, 'Comfy Desktop', 'instance-model-paths');
  try {
    const entries = await fs.readdir(yamlDir);
    const yamls = entries.filter((name) => name.toLowerCase().endsWith('.yaml'));
    if (yamls.length === 0) return null;
    const withStat = await Promise.all(
      yamls.map(async (name) => {
        const full = path.join(yamlDir, name);
        const stat = await fs.stat(full);
        return { full, mtimeMs: stat.mtimeMs };
      })
    );
    withStat.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return withStat[0].full;
  } catch {
    return null;
  }
}

function prettifyName(folderName) {
  return folderName
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

async function inspectCandidateFolder(folderPath) {
  const folderName = path.basename(folderPath);
  const lowerName = folderName.toLowerCase();

  // Special case: Comfy-Desktop bundle containing ComfyUI-Installs/ComfyUI/ComfyUI/main.py
  const comfyMain = path.join(folderPath, 'ComfyUI-Installs', 'ComfyUI', 'ComfyUI', 'main.py');
  const comfyVenvPy = path.join(folderPath, 'ComfyUI-Installs', 'ComfyUI', 'ComfyUI', '.venv', 'Scripts', 'python.exe');
  const comfyStandalonePy = path.join(folderPath, 'ComfyUI-Installs', 'ComfyUI', 'standalone-env', 'python.exe');
  const comfyPython = fsSync.existsSync(comfyVenvPy)
    ? comfyVenvPy
    : fsSync.existsSync(comfyStandalonePy)
      ? comfyStandalonePy
      : 'python';
  if (fsSync.existsSync(comfyMain)) {
    const args = ['-s', 'main.py', '--listen', '127.0.0.1', '--port', '8188'];
    const yamlPath = await findComfyModelYaml();
    if (yamlPath) {
      args.push('--extra-model-paths-config', yamlPath);
    }
    const sharedInput = path.join(folderPath, 'ComfyUI-Shared', 'input');
    const sharedOutput = path.join(folderPath, 'ComfyUI-Shared', 'output');
    if (fsSync.existsSync(sharedInput)) args.push('--input-directory', sharedInput);
    if (fsSync.existsSync(sharedOutput)) args.push('--output-directory', sharedOutput);

    return {
      id: 'app-comfyui',
      name: 'ComfyUI',
      url: 'http://127.0.0.1:8188',
      description: 'Local GPU image generation workflow studio.',
      category: 'AI & Media',
      icon: '🎨',
      color: '#a78bfa',
      checkHealth: true,
      launch: {
        command: comfyPython,
        args,
        cwd: path.dirname(comfyMain),
        readyPath: '/system_stats',
        autoStart: true,
      },
    };
  }

  // Case 1: Node.js project with package.json
  const pkgPath = path.join(folderPath, 'package.json');
  if (fsSync.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));
      const scripts = pkg.scripts || {};
      const startScript = typeof scripts.start === 'string' ? scripts.start.trim() : '';
      const devScript = typeof scripts.dev === 'string' ? scripts.dev.trim() : '';

      let command = '';
      let args = [];
      let entryFile = null;
      let port = await readEnvPort(folderPath);

      if (startScript && startScript.startsWith('node ')) {
        const parts = parseCommandArgs(startScript);
        command = parts[0];
        args = parts.slice(1);
        entryFile = path.join(folderPath, args[0] || '');
      } else if (startScript) {
        command = 'npm';
        args = ['run', 'start'];
      } else if (devScript) {
        command = 'npm';
        args = ['run', 'dev'];
      } else if (fsSync.existsSync(path.join(folderPath, 'server.mjs'))) {
        command = 'node';
        args = ['server.mjs'];
        entryFile = path.join(folderPath, 'server.mjs');
      } else if (fsSync.existsSync(path.join(folderPath, 'server.js'))) {
        command = 'node';
        args = ['server.js'];
        entryFile = path.join(folderPath, 'server.js');
      }

      if (!command) return null;

      if (!port && entryFile) {
        port = await inferPortFromSource(entryFile);
      }
      if (!port) {
        port = devScript.includes('vite') && command === 'npm' ? 5173 : 3000;
      }

      const readyPath = fsSync.existsSync(path.join(folderPath, 'server.mjs')) ? '/api/health' : '/';
      const slug = lowerName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const displayName = pkg.name && pkg.name !== lowerName ? prettifyName(pkg.name) : prettifyName(folderName);

      return {
        id: `app-${slug || crypto.randomUUID().slice(0, 6)}`,
        name: displayName,
        url: `http://localhost:${port}`,
        description: String(pkg.description || `Local Node.js webapp in ${folderPath}`).slice(0, 200),
        category: 'Local Apps',
        icon: '⚡',
        color: '#38bdf8',
        checkHealth: true,
        launch: {
          command,
          args,
          cwd: folderPath,
          readyPath,
          autoStart: true,
        },
      };
    } catch {
      return null;
    }
  }

  // Case 2: Standalone Node server without package.json
  for (const candidate of ['server.mjs', 'server.js', 'index.js']) {
    const full = path.join(folderPath, candidate);
    if (fsSync.existsSync(full)) {
      const port = (await readEnvPort(folderPath)) || (await inferPortFromSource(full)) || 3000;
      const slug = lowerName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      return {
        id: `app-${slug || crypto.randomUUID().slice(0, 6)}`,
        name: prettifyName(folderName),
        url: `http://localhost:${port}`,
        description: `Local Node.js webapp in ${folderPath}`,
        category: 'Local Apps',
        icon: '🌐',
        color: '#34d399',
        checkHealth: true,
        launch: {
          command: 'node',
          args: [candidate],
          cwd: folderPath,
          autoStart: true,
        },
      };
    }
  }

  // Case 3: Python webapp (app.py, server.py, main.py with requirements/pyproject)
  const hasPyProject =
    fsSync.existsSync(path.join(folderPath, 'requirements.txt')) ||
    fsSync.existsSync(path.join(folderPath, 'pyproject.toml'));
  if (hasPyProject) {
    const pyEntry = ['app.py', 'server.py', 'main.py'].find((f) => fsSync.existsSync(path.join(folderPath, f)));
    if (pyEntry) {
      const venvPy = path.join(folderPath, '.venv', 'Scripts', 'python.exe');
      const port = (await readEnvPort(folderPath)) || 8000;
      const slug = lowerName.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      return {
        id: `app-${slug || crypto.randomUUID().slice(0, 6)}`,
        name: prettifyName(folderName),
        url: `http://127.0.0.1:${port}`,
        description: `Local Python webapp in ${folderPath}`,
        category: 'Local Apps',
        icon: '🐍',
        color: '#fbbf24',
        checkHealth: true,
        launch: {
          command: fsSync.existsSync(venvPy) ? venvPy : 'python',
          args: [pyEntry],
          cwd: folderPath,
          autoStart: true,
        },
      };
    }
  }

  return null;
}

async function discoverVolumeApps(rootDir = SCAN_ROOT) {
  const discovered = [];
  if (!rootDir || !fsSync.existsSync(rootDir)) {
    return discovered;
  }

  let entries = [];
  try {
    entries = await fs.readdir(rootDir, { withFileTypes: true });
  } catch {
    return discovered;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (SKIP_SCAN_DIRS.has(entry.name.toLowerCase())) continue;

    const fullPath = path.join(rootDir, entry.name);
    if (path.resolve(fullPath).toLowerCase() === path.resolve(__dirname).toLowerCase()) {
      continue;
    }

    const found = await inspectCandidateFolder(fullPath);
    if (found) {
      discovered.push(found);
    }
  }

  return discovered;
}

function normalizePathKey(p) {
  return path.resolve(p || '').toLowerCase();
}

function normalizeUrlKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return `${u.protocol}//${u.hostname.replace('127.0.0.1', 'localhost')}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`;
  } catch {
    return String(rawUrl || '').toLowerCase();
  }
}

async function handleApi(req, res, pathname, searchParams = new URLSearchParams()) {
  if (pathname === '/health' && req.method === 'GET') {
    sendJson(res, 200, {
      status: 'ok',
      pid: process.pid,
      port: PORT,
      scanRoot: SCAN_ROOT,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  if (pathname === '/api/meta' && req.method === 'GET') {
    sendJson(res, 200, {
      authRequired: Boolean(ADMIN_TOKEN),
      localControlEnabled: isLoopbackRequest(req),
      scanRoot: SCAN_ROOT,
      version: '2.0.0',
    });
    return true;
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    try {
      const config = await readConfig();
      sendJson(res, 200, {
        ...config,
        _meta: {
          authRequired: Boolean(ADMIN_TOKEN),
          localControlEnabled: isLoopbackRequest(req),
          scanRoot: SCAN_ROOT,
        },
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Failed to read config.' });
    }
    return true;
  }

  if (pathname === '/api/config' && req.method === 'PUT') {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: 'Valid admin token required to save changes.' });
      return true;
    }

    try {
      const raw = await readRequestBody(req);
      const parsed = JSON.parse(raw);
      const saved = await saveConfig(parsed);
      sendJson(res, 200, {
        ...saved,
        _meta: {
          authRequired: Boolean(ADMIN_TOKEN),
          localControlEnabled: isLoopbackRequest(req),
          scanRoot: SCAN_ROOT,
        },
      });
    } catch (err) {
      const status = err instanceof SyntaxError || /must|needs|invalid|supports|exceeds/i.test(err.message) ? 400 : 500;
      sendJson(res, status, { error: err.message || 'Failed to save config.' });
    }
    return true;
  }

  if (pathname === '/api/status' && req.method === 'GET') {
    try {
      const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('fresh') === '1';
      if (
        STATUS_CACHE_TTL_MS > 0 &&
        !forceRefresh &&
        statusCache.payload &&
        Date.now() < statusCache.expiresAt
      ) {
        sendJson(res, 200, { ...statusCache.payload, cached: true });
        return true;
      }

      if (!statusInFlight) {
        statusInFlight = (async () => {
          const config = await readConfig();
          const results = {};
          const appsToCheck = config.apps.filter((app) => app.checkHealth !== false || app.launch?.command);

          await Promise.all(
            appsToCheck.map(async (app) => {
              results[app.id] = await checkSingleApp(app);
            })
          );

          const payload = {
            checkedAt: new Date().toISOString(),
            results,
          };
          if (STATUS_CACHE_TTL_MS > 0) {
            statusCache = {
              expiresAt: Date.now() + STATUS_CACHE_TTL_MS,
              payload,
            };
          }
          return payload;
        })().finally(() => {
          statusInFlight = null;
        });
      }

      const payload = await statusInFlight;
      sendJson(res, 200, { ...payload, cached: false });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Failed to check app status.' });
    }
    return true;
  }

  // Loopback-only local process control and Volume F: scanner endpoints
  if (
    pathname === '/api/apps/start-all' ||
    pathname === '/api/apps/stop-all' ||
    pathname === '/api/discover' ||
    /^\/api\/apps\/[^/]+\/(start|stop|restart|logs)$/.test(pathname)
  ) {
    if (!isLoopbackRequest(req)) {
      sendJson(res, 403, { error: 'Local process control is permitted from localhost only.' });
      return true;
    }
    if (!isAuthorized(req)) {
      sendJson(res, 401, { error: 'Valid admin token required.' });
      return true;
    }

    if (pathname === '/api/apps/start-all' && req.method === 'POST') {
      try {
        const config = await readConfig();
        const launchable = config.apps.filter((app) => app.launch?.command && app.launch.autoStart !== false);
        const results = [];
        for (const app of launchable) {
          try {
            const resItem = await startLocalApp(app);
            results.push(resItem);
          } catch (err) {
            results.push({ ok: false, appId: app.id, error: err.message });
          }
        }
        sendJson(res, 200, { ok: true, count: launchable.length, results });
      } catch (err) {
        sendJson(res, 500, { error: err.message || 'Failed to start all applications.' });
      }
      return true;
    }

    if (pathname === '/api/apps/stop-all' && req.method === 'POST') {
      try {
        const config = await readConfig();
        const launchable = config.apps.filter((app) => app.launch?.command);
        const results = [];
        for (const app of launchable) {
          try {
            const resItem = await stopLocalApp(app);
            results.push(resItem);
          } catch (err) {
            results.push({ ok: false, appId: app.id, error: err.message });
          }
        }
        sendJson(res, 200, { ok: true, count: launchable.length, results });
      } catch (err) {
        sendJson(res, 500, { error: err.message || 'Failed to stop applications.' });
      }
      return true;
    }

    if (pathname === '/api/discover' && (req.method === 'GET' || req.method === 'POST')) {
      try {
        let addNew = req.method === 'POST';
        if (req.method === 'POST') {
          const raw = await readRequestBody(req);
          if (raw.trim()) {
            const body = JSON.parse(raw);
            if (body && body.addNew === false) addNew = false;
          }
        }

        const config = await readConfig();
        const discovered = await discoverVolumeApps(SCAN_ROOT);

        const existingCwds = new Set(
          config.apps.filter((a) => a.launch?.cwd).map((a) => normalizePathKey(a.launch.cwd))
        );
        const existingUrls = new Set(config.apps.map((a) => normalizeUrlKey(a.url)));

        const added = [];
        for (const candidate of discovered) {
          const cwdKey = candidate.launch?.cwd ? normalizePathKey(candidate.launch.cwd) : '';
          const urlKey = normalizeUrlKey(candidate.url);
          const alreadyExists = (cwdKey && existingCwds.has(cwdKey)) || existingUrls.has(urlKey);
          if (!alreadyExists) {
            added.push(candidate);
          }
        }

        let updatedConfig = config;
        if (addNew && added.length > 0) {
          updatedConfig = await saveConfig({
            ...config,
            apps: [...config.apps, ...added],
          });
        }

        sendJson(res, 200, {
          ok: true,
          scanRoot: SCAN_ROOT,
          discoveredCount: discovered.length,
          addedCount: addNew ? added.length : 0,
          added: added.map((a) => ({ id: a.id, name: a.name, url: a.url, cwd: a.launch?.cwd })),
          config: updatedConfig,
        });
      } catch (err) {
        sendJson(res, 500, { error: err.message || 'Failed to scan drive.' });
      }
      return true;
    }

    const appActionMatch = pathname.match(/^\/api\/apps\/([^/]+)\/(start|stop|restart|logs)$/);
    if (appActionMatch) {
      const appId = decodeURIComponent(appActionMatch[1]);
      const action = appActionMatch[2];
      const config = await readConfig();
      const app = config.apps.find((a) => a.id === appId);

      if (!app) {
        sendJson(res, 404, { error: `Application "${appId}" not found.` });
        return true;
      }

      if (action === 'logs' && req.method === 'GET') {
        const procRecord = managedProcesses.get(app.id);
        sendJson(res, 200, {
          appId: app.id,
          name: app.name,
          pid: isProcessAlive(procRecord) ? procRecord.pid : null,
          status: procRecord?.status || 'stopped',
          logs: procRecord?.logs || [],
        });
        return true;
      }

      if (action === 'start' && req.method === 'POST') {
        try {
          const result = await startLocalApp(app);
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message || `Failed to start ${app.name}.` });
        }
        return true;
      }

      if (action === 'stop' && req.method === 'POST') {
        try {
          const result = await stopLocalApp(app);
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err.message || `Failed to stop ${app.name}.` });
        }
        return true;
      }

      if (action === 'restart' && req.method === 'POST') {
        try {
          await stopLocalApp(app);
          await new Promise((resolve) => setTimeout(resolve, 400));
          const result = await startLocalApp(app);
          sendJson(res, 200, result);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message || `Failed to restart ${app.name}.` });
        }
        return true;
      }
    }
  }

  return false;
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const decodedPath = decodeURIComponent(pathname);
  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, relativePath);

  if (!fullPath.startsWith(PUBLIC_DIR + path.sep) && fullPath !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  try {
    const stat = await fs.stat(fullPath);
    if (!stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(fullPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const content = await fs.readFile(fullPath);

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': content.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'same-origin',
    });

    if (req.method === 'HEAD') {
      res.end();
    } else {
      res.end(content);
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Internal Server Error');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const handled = await handleApi(req, res, reqUrl.pathname, reqUrl.searchParams);
    if (!handled) {
      await serveStatic(req, res, reqUrl.pathname);
    }
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Unexpected server error.' });
  }
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Set PORT to a different number and try again.`);
    process.exit(1);
  }
  throw err;
});

async function shutdown(signal) {
  console.log(`Received ${signal}. Closing server...`);
  const stopPromises = [];
  for (const procRecord of managedProcesses.values()) {
    if (isProcessAlive(procRecord)) {
      procRecord.status = 'stopping';
      stopPromises.push(killProcessTree(procRecord.pid));
    }
  }
  await Promise.allSettled(stopPromises);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  server.listen(PORT, HOST, () => {
    console.log(`App Hub server listening at http://${HOST}:${PORT}`);
    console.log(`Data file: ${DATA_FILE}`);
    console.log(`Scan root: ${SCAN_ROOT}`);
    console.log(`Admin token protection: ${ADMIN_TOKEN ? 'enabled' : 'disabled'}`);
  });

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

export {
  isValidHttpUrl,
  isLoopbackHost,
  sanitizeColor,
  parseCommandArgs,
  normalizeLaunch,
  validateAndNormalizeConfig,
  inspectCandidateFolder,
  discoverVolumeApps,
  normalizeUrlKey,
};
