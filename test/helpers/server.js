'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function startServer(t, dir, dbPath, extraEnv = {}) {
  const probe = net.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..', '..'),
    env: {
      ...process.env,
      APP_DB_PATH: dbPath,
      DRAFT_ASSETS_DIR: dir,
      HOST: '127.0.0.1',
      PORT: String(port),
      NODE_ENV: 'test',
      ...extraEnv,
    },
    stdio: 'ignore',
  });
  t.after(async () => {
    server.kill();
    await new Promise(resolve => (server.exitCode !== null ? resolve() : server.once('exit', resolve)));
  });
  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 80; i += 1) {
    try { ready = (await fetch(`${base}/health`)).ok; } catch {}
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(ready, 'server did not become ready');
  return base;
}

module.exports = { startServer };
