'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { createSession } = require('../lib/session-store.js');
const { createLessonDraft, completeLessonDraft } = require('../lib/lesson-draft-store.js');

test('the owner saves an embedded activity of a draft through its route', { timeout: 15000 }, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'teach-embed-'));
  const dbPath = path.join(directory, 'app.sqlite');
  const db = openDatabase(dbPath);
  const user = (email) => createUser({ email, displayName: email, role: 'admin', passwordHash: 'unused' }, db);
  const owner = user('embed@test.local');
  const cookie = `teach_session=${createSession(owner.id, db).token}`;
  const otherCookie = `teach_session=${createSession(user('other@test.local').id, db).token}`;
  const created = createLessonDraft({ ownerAdminId: owner.id, topic: 'Games', template: 'template-1' }, db);
  completeLessonDraft(created.id, owner.id, { stages: [{ content: [{ type: 'embeddedActivity', id: 'warm-up-game', title: 'Play' }] }] }, db);

  const server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, APP_DB_PATH: dbPath, HOST: '127.0.0.1', PORT: String(31000 + Math.floor(Math.random() * 10000)) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(async () => {
    if (server.exitCode === null) { const exited = once(server, 'exit'); server.kill(); await exited; }
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  let output = '';
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(output)), 5000);
    server.stdout.on('data', data => {
      output += data;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) { clearTimeout(timer); resolve(match[0]); }
    });
    server.stderr.on('data', data => { output += data; });
  });

  const save = (body, auth = cookie, componentId = 'warm-up-game') => fetch(
    `${base}/api/lesson-drafts/${created.id}/components/embeddedActivity/${componentId}`,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: auth }, body: JSON.stringify(body) },
  );
  const activity = { title: 'Quiz', instruction: null, src: 'https://wordwall.net/embed/abc', aspectRatio: 1.316 };

  const saved = await save({ ...activity, type: 'markdownCard', id: 'attempted-id-change' });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.deepEqual((await saved.json()).draft.content.stages[0].content[0], {
    type: 'embeddedActivity', id: 'warm-up-game', title: 'Quiz', src: 'https://wordwall.net/embed/abc', aspectRatio: 1.316,
  });
  assert.equal((await save({ ...activity, src: 'javascript:alert(1)' })).status, 400);
  assert.equal((await save(activity, cookie, 'missing-game')).status, 404);
  assert.equal((await save(activity, otherCookie)).status, 404);
  assert.equal((await save(activity, '')).status, 401);
});
