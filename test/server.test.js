import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  isValidHttpUrl,
  isLoopbackHost,
  sanitizeColor,
  parseCommandArgs,
  normalizeLaunch,
  validateAndNormalizeConfig,
  discoverVolumeApps,
  normalizeUrlKey,
} from '../server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '..', 'server.js');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const address = srv.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHealth(baseUrl, child, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server process exited early with code ${child.exitCode}`);
    }
    try {
      const resp = await fetch(`${baseUrl}/health`);
      if (resp.ok) return;
    } catch {
      // Server not listening yet
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Timed out waiting for App Hub /health');
}

describe('App Hub unit helpers', () => {
  it('validates HTTP and HTTPS URLs and detects loopback hosts', () => {
    assert.equal(isValidHttpUrl('http://localhost:8088'), true);
    assert.equal(isValidHttpUrl('https://example.com/app'), true);
    assert.equal(isValidHttpUrl('ftp://example.com'), false);
    assert.equal(isValidHttpUrl('not a url'), false);
    assert.equal(isValidHttpUrl(null), false);

    assert.equal(isLoopbackHost('localhost'), true);
    assert.equal(isLoopbackHost('127.0.0.1'), true);
    assert.equal(isLoopbackHost('::1'), true);
    assert.equal(isLoopbackHost('192.168.1.10'), false);
  });

  it('sanitizes hex colors and normalizes URL keys', () => {
    assert.equal(sanitizeColor(' #a1B2c3 '), '#a1B2c3');
    assert.equal(sanitizeColor('red'), '#38bdf8');
    assert.equal(sanitizeColor('#123'), '#38bdf8');

    assert.equal(normalizeUrlKey('http://127.0.0.1:8088/path'), 'http://localhost:8088');
    assert.equal(normalizeUrlKey('https://example.com/x'), 'https://example.com:443');
  });

  it('parses command args from arrays and quoted strings', () => {
    assert.deepEqual(parseCommandArgs([' main.py ', '', '--port', 8188]), ['main.py', '--port', '8188']);
    assert.deepEqual(parseCommandArgs('node "my server.js" --flag \'a b\''), ['node', 'my server.js', '--flag', 'a b']);
    assert.deepEqual(parseCommandArgs('   '), []);
  });

  it('normalizes launch definitions', () => {
    assert.equal(normalizeLaunch(null), null);
    assert.equal(normalizeLaunch({ command: '   ' }), null);

    const launch = normalizeLaunch({
      command: 'node',
      args: 'server.js --port 3001',
      cwd: 'F:\\Demo',
      readyPath: '/health',
      autoStart: false,
      env: { PORT: 3001, '': 'ignored' },
    });
    assert.deepEqual(launch, {
      command: 'node',
      args: ['server.js', '--port', '3001'],
      cwd: 'F:\\Demo',
      autoStart: false,
      readyPath: '/health',
      env: { PORT: '3001' },
    });
  });

  it('validates and normalizes config payloads, deduping IDs and rejecting invalid entries', () => {
    const normalized = validateAndNormalizeConfig({
      siteTitle: '  My Hub  ',
      apps: [
        { id: 'dup-id', name: 'App One', url: 'http://localhost:3001', color: '#112233' },
        { id: 'dup-id', name: 'App Two', url: 'http://localhost:3002', color: 'invalid' },
      ],
    });

    assert.equal(normalized.siteTitle, 'My Hub');
    assert.equal(normalized.apps.length, 2);
    assert.equal(normalized.apps[0].id, 'dup-id');
    assert.match(normalized.apps[1].id, /^app-[0-9a-f]{8}$/);
    assert.equal(normalized.apps[1].color, '#38bdf8');

    assert.throws(
      () => validateAndNormalizeConfig({ apps: [{ name: '', url: 'http://localhost:3000' }] }),
      /non-empty name/
    );
    assert.throws(
      () => validateAndNormalizeConfig({ apps: [{ name: 'Bad URL', url: 'javascript:alert(1)' }] }),
      /invalid URL/
    );
  });

  it('discovers Node package and standalone apps while skipping node_modules', async () => {
    const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'apphub-discover-'));
    try {
      const pkgDir = path.join(tmpRoot, 'my-pkg-app');
      await fsp.mkdir(pkgDir);
      await fsp.writeFile(
        path.join(pkgDir, 'package.json'),
        JSON.stringify({ name: 'My Pkg App', scripts: { start: 'node app.mjs' } })
      );
      await fsp.writeFile(path.join(pkgDir, 'app.mjs'), 'const PORT = process.env.PORT || 4123;\n');

      const standaloneDir = path.join(tmpRoot, 'standalone-tool');
      await fsp.mkdir(standaloneDir);
      await fsp.writeFile(path.join(standaloneDir, 'server.js'), 'const PORT = process.env.PORT || 4567;\n');

      const ignoredDir = path.join(tmpRoot, 'node_modules');
      await fsp.mkdir(ignoredDir);
      await fsp.writeFile(path.join(ignoredDir, 'server.js'), 'const port = 9999;\n');

      const apps = await discoverVolumeApps(tmpRoot);
      const ids = apps.map((a) => a.id).sort();
      assert.deepEqual(ids, ['app-my-pkg-app', 'app-standalone-tool']);

      const pkgApp = apps.find((a) => a.id === 'app-my-pkg-app');
      assert.equal(pkgApp.url, 'http://localhost:4123');
      assert.equal(pkgApp.launch.command, 'node');
      assert.deepEqual(pkgApp.launch.args, ['app.mjs']);

      const standaloneApp = apps.find((a) => a.id === 'app-standalone-tool');
      assert.equal(standaloneApp.url, 'http://localhost:4567');
    } finally {
      await fsp.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});

describe('App Hub HTTP integration', () => {
  let tmpDir;
  let dataFile;
  let scanRoot;
  let port;
  let baseUrl;
  let child;

  before(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'apphub-http-'));
    dataFile = path.join(tmpDir, 'apps.json');
    scanRoot = path.join(tmpDir, 'scan-root');
    await fsp.mkdir(scanRoot, { recursive: true });

    const fixtureApp = path.join(scanRoot, 'demo-service');
    await fsp.mkdir(fixtureApp);
    await fsp.writeFile(path.join(fixtureApp, 'server.js'), 'const PORT = 4321;\n');

    port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;

    child = spawn(process.execPath, [SERVER_PATH], {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        DATA_FILE: dataFile,
        SCAN_ROOT: scanRoot,
        ADMIN_TOKEN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    await waitForHealth(baseUrl, child);
  });

  after(async () => {
    if (child && child.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves GET /health and GET /api/meta', async () => {
    const healthResp = await fetch(`${baseUrl}/health`);
    assert.equal(healthResp.status, 200);
    const health = await healthResp.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.port, port);

    const metaResp = await fetch(`${baseUrl}/api/meta`);
    assert.equal(metaResp.status, 200);
    const meta = await metaResp.json();
    assert.equal(meta.localControlEnabled, true);
    assert.equal(meta.authRequired, false);
  });

  it('round-trips GET and PUT /api/config and rejects invalid payloads', async () => {
    const getResp = await fetch(`${baseUrl}/api/config`);
    assert.equal(getResp.status, 200);
    const initial = await getResp.json();
    assert.equal(Array.isArray(initial.apps), true);

    const putResp = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteTitle: 'Test Hub',
        siteSubtitle: 'Integration check',
        apps: [
          {
            id: 'custom-one',
            name: 'Custom One',
            url: 'http://localhost:4999',
            category: 'Test',
          },
        ],
      }),
    });
    assert.equal(putResp.status, 200);
    const saved = await putResp.json();
    assert.equal(saved.siteTitle, 'Test Hub');
    assert.equal(saved.apps.length, 1);

    const badResp = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apps: [{ name: 'Broken', url: 'not-a-url' }] }),
    });
    assert.equal(badResp.status, 400);
  });

  it('serves index HTML on GET / and blocks path traversal', async () => {
    const rootResp = await fetch(`${baseUrl}/`);
    assert.equal(rootResp.status, 200);
    assert.match(rootResp.headers.get('content-type') || '', /^text\/html/);

    const travResp = await fetch(`${baseUrl}/..%2Fserver.js`);
    assert.ok(travResp.status === 403 || travResp.status === 404);
    const body = await travResp.text();
    assert.equal(body.includes('handleApi'), false);
  });

  it('discovers fixture apps via POST /api/discover', async () => {
    const resp = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ addNew: true }),
    });
    assert.equal(resp.status, 200);
    const payload = await resp.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.discoveredCount, 1);
    assert.equal(payload.addedCount, 1);
    assert.equal(payload.added[0].id, 'app-demo-service');
  });

  it('caches GET /api/status briefly, supports ?refresh=1, and emits security headers', async () => {
    const first = await fetch(`${baseUrl}/api/status`);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(first.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(first.headers.get('referrer-policy'), 'same-origin');
    const body1 = await first.json();
    assert.equal(body1.cached, false);

    const second = await fetch(`${baseUrl}/api/status`);
    assert.equal(second.status, 200);
    const body2 = await second.json();
    assert.equal(body2.cached, true);
    assert.equal(body2.checkedAt, body1.checkedAt);

    const refreshed = await fetch(`${baseUrl}/api/status?refresh=1`);
    assert.equal(refreshed.status, 200);
    const body3 = await refreshed.json();
    assert.equal(body3.cached, false);
  });

  it('rejects malformed JSON on PUT /api/config with HTTP 400', async () => {
    const resp = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad json',
    });
    assert.equal(resp.status, 400);
  });
});

describe('App Hub admin token auth guard', () => {
  let tmpDir;
  let port;
  let baseUrl;
  let child;

  before(async () => {
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'apphub-auth-'));
    port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    child = spawn(process.execPath, [SERVER_PATH], {
      cwd: path.resolve(__dirname, '..'),
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        DATA_FILE: path.join(tmpDir, 'apps.json'),
        SCAN_ROOT: tmpDir,
        ADMIN_TOKEN: 'super-secret-token',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForHealth(baseUrl, child);
  });

  after(async () => {
    if (child && child.exitCode === null) {
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (child.exitCode === null) child.kill('SIGKILL');
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        child.kill('SIGTERM');
      });
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns 401 without valid Bearer token on protected mutations and accepts valid token', async () => {
    const noAuth = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apps: [] }),
    });
    assert.equal(noAuth.status, 401);

    const wrongAuth = await fetch(`${baseUrl}/api/discover`, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' },
    });
    assert.equal(wrongAuth.status, 401);

    const okAuth = await fetch(`${baseUrl}/api/config`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer super-secret-token',
      },
      body: JSON.stringify({ siteTitle: 'Authed Hub', apps: [] }),
    });
    assert.equal(okAuth.status, 200);
  });
});
