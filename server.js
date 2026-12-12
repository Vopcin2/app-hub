import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT || '8088', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DATA_FILE = path.resolve(process.env.DATA_FILE || path.join(__dirname, 'apps.json'));
const ADMIN_TOKEN = (process.env.ADMIN_TOKEN || '').trim();
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
const HEALTH_TIMEOUT_MS = 2500;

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
  siteSubtitle: '24/7 Remote Software Portal',
  openInNewTab: true,
  checkStatus: true,
  apps: [],
};

let writeLock = Promise.resolve();

function isValidHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeColor(value) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim())) {
    return value.trim();
  }
  return '#38bdf8';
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

    return {
      id,
      name,
      url,
      description: String(item.description ?? '').trim().slice(0, 200),
      category: String(item.category ?? 'General').trim().slice(0, 40) || 'General',
      icon: String(item.icon ?? '').trim().slice(0, 12),
      color: sanitizeColor(item.color),
      checkHealth: item.checkHealth !== false,
    };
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

async function checkSingleApp(app) {
  const start = Date.now();
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);

  try {
    let response = await fetch(app.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    });

    if (response.status === 405 || response.status === 501) {
      response = await fetch(app.url, {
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

async function handleApi(req, res, pathname) {
  if (pathname === '/health' && req.method === 'GET') {
    sendJson(res, 200, {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  if (pathname === '/api/meta' && req.method === 'GET') {
    sendJson(res, 200, {
      authRequired: Boolean(ADMIN_TOKEN),
      version: '1.0.0',
    });
    return true;
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    try {
      const config = await readConfig();
      sendJson(res, 200, {
        ...config,
        _meta: { authRequired: Boolean(ADMIN_TOKEN) },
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
        _meta: { authRequired: Boolean(ADMIN_TOKEN) },
      });
    } catch (err) {
      const status = err instanceof SyntaxError || /must|needs|invalid|supports|exceeds/i.test(err.message) ? 400 : 500;
      sendJson(res, status, { error: err.message || 'Failed to save config.' });
    }
    return true;
  }

  if (pathname === '/api/status' && req.method === 'GET') {
    try {
      const config = await readConfig();
      const results = {};
      const appsToCheck = config.apps.filter((app) => app.checkHealth !== false);

      await Promise.all(
        appsToCheck.map(async (app) => {
          results[app.id] = await checkSingleApp(app);
        })
      );

      sendJson(res, 200, {
        checkedAt: new Date().toISOString(),
        results,
      });
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Failed to check app status.' });
    }
    return true;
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
      'X-Content-Type-Options': 'nosniff',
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
    const handled = await handleApi(req, res, reqUrl.pathname);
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

server.listen(PORT, HOST, () => {
  console.log(`App Hub server listening at http://${HOST}:${PORT}`);
  console.log(`Data file: ${DATA_FILE}`);
  console.log(`Admin token protection: ${ADMIN_TOKEN ? 'enabled' : 'disabled'}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}. Closing server...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
