'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { CONTROL_CATALOG } = require('../lib/template-controls/index.js');
const { normalizeMessageThread, messageThreadText, mergeMessageThread, renderMessageThread } = require('../assets/components/message-thread.js');
const tree = require('../assets/components/component-tree.js');
const rules = require('../assets/class-rules.js');
const { createDocument } = require('./helpers/lesson-dom.js');
const { openDatabase } = require('../lib/db.js');
const { createUser } = require('../lib/user-store.js');
const { hashPassword } = require('../lib/password.js');
const { completeLessonDraft, createLessonDraft } = require('../lib/lesson-draft-store.js');
const { updateDraftAudio, updateDraftComponent } = require('./helpers/draft-edits.js');

const control = CONTROL_CATALOG.get('messageThread');
function build(params, answer) {
  const full = { people: 2, messages: 6, stamps: 'time', voices: 0, ...params };
  const context = { id: 'trip-chat', params: full, chrome: {} };
  return control.build(answer || control.example({ params: full }), context);
}

test('voice messages go wherever the model puts them, in the number the template asks for', () => {
  const thread = build({ messages: 8, voices: 2 });
  const voiced = thread.messages.map((message, index) => (message.audio ? index : -1)).filter(index => index >= 0);
  assert.equal(voiced.length, 2);
  assert.notEqual(voiced.at(-1), 7, 'the longest lines carry the voice, not the last one');
  for (const index of voiced) {
    assert.deepEqual(thread.messages[index].audio, { type: 'audioPlayer', id: `trip-chat-voice-${index + 1}`,
      title: 'Voice message', script: control.example({ params: { people: 2, messages: 8, stamps: 'time', voices: 2 } }).thread.messages[index].text });
  }
  const answer = control.example({ params: { people: 2, messages: 8, stamps: 'time', voices: 2 } });
  answer.thread.messages[0].voice = true;
  assert.throws(() => build({ messages: 8, voices: 2 }, answer), /ровно 2 голосовых, получено 3/);
  assert.equal(control.schema({ params: { people: 2, messages: 6, stamps: 'none', voices: 0 } })
    .thread.properties.messages.items.properties.voice, undefined);
});

test('days mark where the chat moves on, and a later stage reads the whole chat, voice included', () => {
  const thread = build({ messages: 7, stamps: 'day', voices: 1 });
  const node = renderMessageThread(thread, {}, createDocument());
  assert.deepEqual(node.querySelectorAll('.message-thread__day').map(day => day.textContent), ['Fri, 3 May', 'Sat, 4 May']);
  assert.equal(node.querySelectorAll('.message-thread__message').length, 7);
  assert.equal(node.querySelectorAll('.message-thread__message--voice').length, 1);
  const text = control.exports(thread).text;
  assert.match(text, /^\[Fri, 3 May\]\n18:40 Alex: Are we still going/);
  assert.match(text, /\n\[Sat, 4 May\]\n08:31 Sam \(voice message\): I’m on the bus/);
  assert.equal(messageThreadText(build({ stamps: 'none' })).split('\n')[0], 'Alex: Are we still going to the lake tomorrow?');
});

test('a thread is either fully stamped or not at all, and every person speaks', () => {
  const thread = build({ stamps: 'day' });
  const broken = structuredClone(thread);
  delete broken.messages[2].day;
  assert.throws(() => normalizeMessageThread(broken), /день у всех сообщений/);
  delete broken.messages[2].time;
  broken.messages[2].day = 'Fri, 3 May';
  assert.throws(() => normalizeMessageThread(broken), /время у всех сообщений/);
  const silent = structuredClone(thread);
  silent.messages.forEach(message => { message.speaker = 0; });
  assert.throws(() => normalizeMessageThread(silent), /У каждого участника/);
  assert.deepEqual(normalizeMessageThread(thread), thread);
});

test('the editor changes words only; speakers, voice messages and their recordings stay', () => {
  const database = openDatabase(':memory:');
  const owner = createUser({ email: 'thread-owner@example.com', displayName: 'Owner', passwordHash: 'unused', role: 'admin' }, database);
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Trip', template: 'template-4' }, database);
  const thread = build({ messages: 4, stamps: 'day', voices: 1 });
  const voice = thread.messages.find(message => message.audio).audio;
  const draft = completeLessonDraft(pending.id, owner.id, { stages: [{ id: 'chat', title: 'Chat', content: [thread] }] }, database);
  updateDraftAudio({ id: draft.id, ownerAdminId: owner.id, componentId: voice.id, audioSrc: '/voice.mp3' }, database);
  const changes = {
    title: 'Read the messages.',
    people: ['Mia', 'Sam'],
    messages: thread.messages.map((message, index) => ({ day: 'Sat, 4 May', time: `09:0${index}`, text: `Line ${index + 1}`, speaker: 1 })),
  };
  const save = (componentId, form) => updateDraftComponent({
    id: draft.id, ownerAdminId: owner.id, type: 'messageThread', componentId, changes: form,
  }, database);
  const saved = save(thread.id, changes);
  const [stored] = saved.content.stages[0].content;
  assert.deepEqual(stored.people, ['Mia', 'Sam']);
  assert.deepEqual(stored.messages.map(message => message.speaker), thread.messages.map(message => message.speaker));
  const storedVoice = stored.messages.find(message => message.audio);
  assert.deepEqual(storedVoice.audio, { ...voice, audioSrc: '/voice.mp3' });
  assert.equal(storedVoice.text, undefined);
  assert.equal(stored.messages[0].text, 'Line 1');
  assert.throws(() => save(thread.id, { ...changes, people: ['Mia'] }),
    error => error.statusCode === 400);
  assert.throws(() => save('missing', changes),
    error => error.statusCode === 404);
  const lateForm = { ...changes, messages: changes.messages.map(message => ({ ...message, time: '9:00' })) };
  assert.throws(() => normalizeMessageThread(mergeMessageThread(stored, lateForm)), /ЧЧ:ММ/);
});

test('a voice message keeps the audio player rules in class: the transcript waits for the teacher', () => {
  const thread = build({ messages: 5, voices: 2 });
  const lesson = { stages: [{ id: 'chat', title: 'Chat', content: [thread] }] };
  const voices = thread.messages.filter(message => message.audio).map(message => message.audio);
  const state = rules.initialState(lesson);
  const student = () => rules.studentContent(lesson, state).stages[0].content[0];
  assert.ok(voices.every(voice => !JSON.stringify(student()).includes(voice.script)));
  const show = { stageId: 'chat', componentId: voices[1].id, type: 'set-visibility', visible: true };
  assert.throws(() => rules.applyAction(lesson, state, 'student', show), { statusCode: 403 });
  rules.applyAction(lesson, state, 'teacher', show);
  const children = tree.childComponentsOf(student());
  assert.equal(children[0].presentation.script, undefined);
  assert.equal(children[1].presentation.script, voices[1].script);

  const window = { ComponentTree: tree };
  vm.runInNewContext(fs.readFileSync(require.resolve('../assets/class-component-adapters.js'), 'utf8'), { window });
  const session = { role: 'student', state, connected: true };
  const node = renderMessageThread(student(), window.ClassComponentAdapters.options(student(), session), createDocument());
  window.ClassComponentAdapters.update(node, student(), session);
  assert.deepEqual([...node.componentNodes.keys()], voices.map(voice => voice.id));

  rules.applyAction(lesson, state, 'teacher', { type: 'reset-stage', stageId: 'chat' });
  assert.ok(!JSON.stringify(student()).includes(voices[1].script));
});

test('the lesson editor saves the chat through the common draft route', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'message-thread-'));
  const database = openDatabase(path.join(directory, 'app.sqlite'));
  const owner = createUser({ email: 'thread-route@example.com', displayName: 'Owner', passwordHash: await hashPassword('secret-pass'), role: 'admin' }, database);
  const pending = createLessonDraft({ ownerAdminId: owner.id, topic: 'Trip', template: 'template-4' }, database);
  const thread = build({ messages: 3, stamps: 'none' });
  const draft = completeLessonDraft(pending.id, owner.id, { stages: [{ id: 'chat', title: 'Chat', content: [thread] }] }, database);
  database.close();
  const port = 21000 + Math.floor(Math.random() * 10000), baseUrl = `http://127.0.0.1:${port}`;
  const child = childProcess.spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, APP_DB_PATH: path.join(directory, 'app.sqlite'), HOST: '127.0.0.1', PORT: String(port), NODE_ENV: 'test',
      DRAFT_ASSETS_DIR: path.join(directory, 'draft-assets') },
    stdio: 'ignore',
  });
  t.after(() => { child.kill('SIGTERM'); fs.rmSync(directory, { recursive: true, force: true }); });
  for (let ready = false; !ready;) {
    ready = await fetch(`${baseUrl}/health`).then(response => response.ok, () => false);
    if (!ready) await new Promise(resolve => setTimeout(resolve, 50));
  }
  const login = await fetch(`${baseUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'thread-route@example.com', password: 'secret-pass' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const patch = (id, body) => fetch(`${baseUrl}/api/lesson-drafts/${draft.id}/components/messageThread/${id}`, {
    method: 'PATCH', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const changes = { title: 'Chat', people: thread.people, messages: thread.messages.map(() => ({ text: 'Hi!' })) };
  const response = await patch(thread.id, changes);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).draft.content.stages[0].content[0].messages.map(message => message.text), ['Hi!', 'Hi!', 'Hi!']);
  assert.equal((await patch(thread.id, { ...changes, messages: [] })).status, 400);
  assert.equal((await patch('missing', changes)).status, 404);
});
