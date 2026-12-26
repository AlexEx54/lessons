'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const test = require('node:test');
const { createDocument } = require('./helpers/lesson-dom.js');
const source = fs.readFileSync(path.join(__dirname, '../assets/class-live.js'), 'utf8');
async function fixture(role = 'student', quiz = null, globals = {}, payload = {}, search = '') {
  const document = createDocument(), sockets = [], timers = new Map(), intervals = new Map(), frames = [], addresses = [];
  const id = '11111111-1111-4111-8111-111111111111';
  let settings, interactive;
  const lesson = { content: { stages: [
    { id: 'warm-up', content: [{ type: 'thisOrThat', id: 'choice' }] },
    { id: 'lead-in', content: role === 'teacher' ? [{ type: 'markdownCard', id: 'answers', studentVisibility: 'controlled' }] : [] },
    { id: 'target-vocabulary', title: 'Target Vocabulary', content: [] },
  ] } };
  if (quiz) lesson.content.stages[0] = { id: 'reading', content: [quiz] };
  const availableStageIds = [quiz ? 'reading' : 'warm-up', 'lead-in'];
  const status = document.getElementById('teacher-screen');
  status.append(document.createElement('span'));
  const selectors = {};
  for (const selector of ['.teacher-version', '.end-lesson', '.lesson-brand']) selectors[selector] = document.createElement('div');
  selectors['.end-lesson'].append(document.createElement('span'));
  document.querySelector = selector => selectors[selector];
  class Socket {
    static OPEN = 1;
    constructor() { this.readyState = 1; this.listeners = {}; this.sent = []; sockets.push(this); }
    addEventListener(name, listener) { this.listeners[name] = listener; }
    send(raw) { this.sent.push(JSON.parse(raw)); }
    // An action is the participant's own unless the test says otherwise.
    receive(payload) { this.listeners.message({ data: JSON.stringify({ lesson, availableStageIds, ...(payload.type === 'action' ? { own: true } : {}), ...payload }) }); }
    close(code = 1006, reason = '') { this.readyState = 3; this.listeners.close({ code, reason }); }
  }
  const mounted = new Map([['choice', { updateState(selections) { frames.push(selections); }, setInteractive(value) { interactive = value; } }]]);
  let timerId = 0;
  const window = {
    location: { pathname: `/sessions/${id}${role === 'student' ? '/student' : ''}`, search, protocol: 'http:', host: 'localhost' },
    history: { replaceState: (state, title, address) => addresses.push(address) },
    setTimeout(fn) { timers.set(++timerId, fn); return timerId; },
    clearTimeout(id) { timers.delete(id); }, addEventListener() {},
    setInterval(fn) { intervals.set(++timerId, fn); return timerId; },
    clearInterval(id) { intervals.delete(id); },
    scrollTo() {}, matchMedia: () => ({ matches: false }),
    ComponentTree: require('../assets/components/component-tree.js'),
    GuidedRoleCardsComponent: { renderGuidedRoleCards: (data, options) => require('../assets/components/guided-role-cards.js').renderGuidedRoleCards(data, options, document) },
    GapFillComponent: { renderGapFill() { return mounted.get('choice'); } },
    MiniSituationComponent: { renderMiniSituation() { return mounted.get('choice'); } },
    ExerciseState: require('../assets/components/exercise-state.js'),
    MultipleChoiceComponent: { renderMultipleChoice() { return mounted.get('choice'); } },
    ThisOrThatComponent: { renderThisOrThat() { return mounted.get('choice'); } },
    // The place hands its changes over, so a test moves the board itself.
    BoardInLesson: { create: options => options },
    MarkdownCardComponent: { renderMarkdownCard() { return { updateStudentVisibility() {}, setVisibilityInteractive() {} }; } },
    ...globals,
  };
  const initial = { activeStageId: quiz ? 'reading' : 'warm-up', selections: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/lesson-view.js'), 'utf8'), { window, document });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/class-component-adapters.js'), 'utf8'), { window });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../assets/lesson-timer.js'), 'utf8'), { window, document });
  const createView = window.LessonView.create;
  window.LessonView.create = value => { settings = value; return createView(value); };
  vm.runInNewContext(source, { window, document, URLSearchParams, WebSocket: Socket, structuredClone, fetch: async () => ({ ok: true, json: async () => ({ state: initial, lesson, availableStageIds, ...(role === 'student' ? { classPath: '/join/anna-x' } : {}), ...payload }) }) });
  await new Promise(resolve => setImmediate(resolve));
  return { settings, sockets, timers, intervals, frames, addresses, initial, lesson, document, selectors, isInteractive: () => interactive, status };
}
test('student header leads to the class sessions and the teacher header to the schedule', async () => {
  const student = await fixture('student');
  const exit = student.selectors['.end-lesson'];
  assert.equal(exit.hidden, false);
  assert.equal(exit.href, '/join/anna-x/sessions');
  assert.equal(exit.children[0].textContent, 'Все занятия');
  assert.ok(exit.classList.contains('end-lesson--classes'));
  assert.equal(student.selectors['.lesson-brand'].href, '/join/anna-x');
  const teacher = await fixture('teacher');
  assert.equal(teacher.selectors['.end-lesson'].href, '/schedule');
  assert.equal(teacher.selectors['.end-lesson'].children[0].textContent, 'В расписание');
});
test('lesson timer is local to the teacher view and stays hidden from the student', async () => {
  const teacher = await fixture('teacher');
  const byId = id => teacher.document.getElementById(id);
  const teacherTimer = byId('lesson-timer'), reset = byId('lesson-timer-reset');
  assert.equal(byId('lesson-timer-card').hidden, false);
  assert.equal(reset.disabled, true);
  teacherTimer.click();
  assert.equal(teacher.intervals.size, 1);
  [...teacher.intervals.values()][0]();
  assert.equal(byId('elapsed-time').textContent, '00:01');
  assert.equal(byId('timer-icon').textContent, 'Ⅱ');
  assert.equal(teacherTimer.getAttribute('aria-label'), 'Остановить таймер урока');
  teacherTimer.click();
  assert.equal(teacher.intervals.size, 0);
  assert.equal(byId('timer-icon').textContent, '▶');
  assert.equal(byId('elapsed-time').textContent, '00:01');

  const student = await fixture('student');
  assert.equal(student.document.getElementById('lesson-timer-card').hidden, true);
  student.document.getElementById('lesson-timer').click();
  assert.equal(student.intervals.size, 0);
});
test('teacher resets the lesson timer to a stopped 00:00', async () => {
  const teacher = await fixture('teacher');
  const byId = id => teacher.document.getElementById(id);
  const reset = byId('lesson-timer-reset');
  byId('lesson-timer').click();
  [...teacher.intervals.values()][0]();
  [...teacher.intervals.values()][0]();
  assert.equal(reset.disabled, false);
  reset.click();
  assert.equal(teacher.intervals.size, 0);
  assert.equal(byId('elapsed-time').textContent, '00:00');
  assert.equal(byId('timer-icon').textContent, '▶');
  assert.equal(reset.disabled, true);
  byId('lesson-timer').click();
  [...teacher.intervals.values()][0]();
  assert.equal(byId('elapsed-time').textContent, '00:01');
});
for (const role of ['teacher', 'student']) test(`${role}: rapid selections are sent in order, one per acknowledgement, and remote updates do not echo`, async () => {
  const f = await fixture(role), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  assert.equal(f.isInteractive(), true);
  const { onAction } = f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  const a = { type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' };
  onAction(a);
  onAction({ ...a, optionId: 'b' });
  assert.equal(socket.sent.length, 1);
  socket.receive({ type: 'action', state: { ...f.initial, selections: { choice: { pair: 'a' } } } });
  assert.equal(socket.sent.length, 2);
  assert.equal(socket.sent[1].optionId, 'b');
  assert.equal(f.frames.at(-1).pair, 'b');
  socket.receive({ type: 'action', state: { ...f.initial, selections: { choice: { pair: 'b' } } } });
  assert.equal(socket.sent.length, 2);
  assert.equal(f.frames.at(-1).pair, 'b');
});
test('disconnect drops unconfirmed clicks, restores server state and replacement does not reconnect', async () => {
  const f = await fixture(), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const { onAction } = f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' });
  socket.close();
  assert.equal(f.isInteractive(), false);
  for (const timer of [...f.timers.values()]) timer();
  assert.equal(f.sockets.length, 2);
  const restored = f.sockets[1];
  restored.receive({ type: 'snapshot', state: { ...f.initial, selections: { choice: { pair: 'b' } } } });
  assert.equal(restored.sent.length, 0);
  assert.equal(f.frames.at(-1).pair, 'b');
  f.timers.clear();
  restored.close(4001, 'Класс открыт в другой вкладке.');
  for (const timer of [...f.timers.values()]) timer();
  assert.equal(f.sockets.length, 2);
  assert.equal(f.isInteractive(), false);
});
test('a silent socket is replaced at once and its late close does not disturb the successor', async () => {
  const watched = new Map(), wake = [];
  const liveness = { watch(socket, onStale) { watched.set(socket, onStale); }, onWake(listener) { wake.push(listener); } };
  const f = await fixture('student', null, { ClassSocketLiveness: liveness });
  const notice = f.document.getElementById('lesson-connection');
  const stale = f.sockets[0];
  stale.receive({ type: 'snapshot', state: f.initial });
  assert.equal(f.isInteractive(), true);
  watched.get(stale)();
  assert.equal(f.isInteractive(), false);
  assert.match(notice.textContent, /Связь потеряна/);
  for (const timer of [...f.timers.values()]) timer();
  assert.equal(f.sockets.length, 2);
  const successor = f.sockets[1];
  successor.receive({ type: 'snapshot', state: { ...f.initial } });
  successor.receive({ type: 'presence', teacher: true, students: [null] });
  f.timers.clear();
  stale.listeners.message({ data: JSON.stringify({ type: 'presence', teacher: false, students: [null] }) });
  stale.close(1006);
  assert.equal(f.isInteractive(), true, 'the abandoned socket must not close the live one');
  assert.equal(f.timers.size, 0);
  assert.equal(f.status.dataset.state, 'connected');
  successor.close(1006);
  assert.equal(f.timers.size, 1);
  wake.forEach(listener => listener());
  assert.equal(f.sockets.length, 3, 'returning network skips the remaining backoff');
  assert.equal(f.timers.size, 0);
});
test('student whose slot is taken keeps retrying and explains why the board is inactive', async () => {
  const f = await fixture(), notice = f.document.getElementById('lesson-connection');
  f.sockets[0].close(4003, 'Ученик уже подключён.');
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /ссылка ученика открыта в другой вкладке/);
  assert.equal(f.isInteractive(), false);
  for (const timer of [...f.timers.values()]) timer();
  assert.equal(f.sockets.length, 2);
  f.sockets[1].receive({ type: 'snapshot', state: f.initial });
  assert.equal(notice.hidden, true);
  assert.equal(f.isInteractive(), true);
});
test('teacher receives peer selections without echo and can interact', async () => {
  const f = await fixture('teacher'), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  socket.receive({ type: 'action', own: false, state: { ...f.initial, selections: { choice: { pair: 'a' } } } });
  assert.equal(f.isInteractive(), true);
  assert.equal(f.frames.at(-1).pair, 'a');
  assert.equal(socket.sent.length, 0);
});

test('peer action does not acknowledge own request or relabel queued clicks with the new stage', async () => {
  const f = await fixture(), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const { onAction } = f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  const action = { type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' };
  onAction(action);
  onAction({ ...action, optionId: 'b' });
  const next = { ...f.initial, activeStageId: 'lead-in' };
  socket.receive({ type: 'action', own: false, state: next });
  assert.equal(socket.sent.length, 1);
  assert.equal(f.settings.state.activeIndex, 1);
  socket.receive({ type: 'action-error', error: 'Стадия уже изменилась.', state: next });
  assert.equal(socket.sent.length, 1);
  assert.equal(socket.sent[0].stageId, 'warm-up');
});
test('teacher stage navigation waits for confirmation and snapshot restores the active stage', async () => {
  const f = await fixture('teacher'), socket = f.sockets[0];
  assert.equal(f.settings.canSelect(1), false);
  socket.receive({ type: 'snapshot', state: f.initial });
  assert.equal(f.settings.canSelect(1), true);
  f.document.getElementById('next-stage').click();
  assert.equal(f.settings.state.activeIndex, 0);
  assert.equal(socket.sent[0].type, 'select-stage');
  assert.equal(socket.sent[0].stageId, 'lead-in');
  socket.receive({ type: 'action', state: { ...f.initial, activeStageId: 'lead-in' } });
  assert.equal(f.settings.state.activeIndex, 1);
  socket.close();
  assert.equal(f.settings.canSelect(0), false);
});

test('a link from the home page opens the stage once and names the student whose work to read', async () => {
  const f = await fixture('teacher', null, {}, {}, '?stage=lead-in&student=masha'), socket = f.sockets[0];
  assert.deepEqual(socket.sent, []);
  socket.receive({ type: 'snapshot', state: f.initial });
  assert.deepEqual(socket.sent, [{ type: 'select-stage', stageId: 'lead-in' }]);
  assert.deepEqual(f.addresses, ['/sessions/11111111-1111-4111-8111-111111111111']);
  socket.receive({ type: 'action', state: { ...f.initial, activeStageId: 'lead-in' } });
  // A reconnect does not take the teacher back there.
  socket.receive({ type: 'snapshot', state: f.initial });
  assert.equal(socket.sent.length, 1);

  const unknown = await fixture('teacher', null, {}, {}, '?stage=target-vocabulary');
  unknown.sockets[0].receive({ type: 'snapshot', state: unknown.initial });
  assert.deepEqual(unknown.sockets[0].sent, []);
  const student = await fixture('student', null, {}, {}, '?stage=lead-in');
  student.sockets[0].receive({ type: 'snapshot', state: student.initial });
  assert.deepEqual(student.sockets[0].sent, []);
});
test('student browses stages locally, keeps their stage on teacher answers and returns to the teacher', async () => {
  const f = await fixture(), socket = f.sockets[0];
  const follow = f.document.getElementById('lesson-follow');
  socket.receive({ type: 'snapshot', state: f.initial });
  socket.receive({ type: 'presence', teacher: true, students: [null] });
  f.document.getElementById('next-stage').click();
  assert.equal(f.settings.state.activeIndex, 1);
  assert.equal(socket.sent.length, 0);
  assert.equal(follow.hidden, false);
  socket.receive({ type: 'action', own: false, state: { ...f.initial } });
  assert.equal(f.settings.state.activeIndex, 1);
  f.document.getElementById('lesson-follow-return').click();
  assert.equal(f.settings.state.activeIndex, 0);
  assert.equal(follow.hidden, true);
  f.document.getElementById('next-stage').click();
  socket.receive({ type: 'presence', teacher: false, students: [null] });
  assert.equal(follow.hidden, true);
  socket.receive({ type: 'action', own: false, state: { ...f.initial, activeStageId: 'target-vocabulary' } });
  assert.equal(f.settings.state.activeIndex, 2);
  assert.equal(f.document.getElementById('lesson-toast').textContent, 'Учитель перешёл на этап «Target Vocabulary».');
});

test('student follows a fresh pointer to the teacher stage but not a replayed one', async () => {
  const f = await fixture(), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  f.document.getElementById('next-stage').click();
  const pointer = { type: 'pointer', stageId: 'warm-up', target: { componentId: 'choice', part: null }, revision: 1 };
  socket.receive({ ...pointer, replay: true });
  assert.equal(f.settings.state.activeIndex, 1);
  socket.receive({ ...pointer, revision: 2 });
  assert.equal(f.settings.state.activeIndex, 0);
});

test('student answers carry the stage they are looking at', async () => {
  const f = await fixture(), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: { ...f.initial, activeStageId: 'lead-in' } });
  f.document.getElementById('previous-stage').click();
  f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' }).onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' });
  assert.equal(socket.sent[0].stageId, 'warm-up');
});

test('student mounts revealed content, removes hidden content and restores it after reconnect', async () => {
  const f = await fixture(), socket = f.sockets[0];
  const state = { ...f.initial, activeStageId: 'lead-in' };
  socket.receive({ type: 'snapshot', state });
  const container = f.document.getElementById('stage-components');
  const hidden = container.children[0];
  const shownLesson = structuredClone(f.lesson);
  shownLesson.content.stages[1].content.push({ type: 'markdownCard', id: 'answers', studentVisibility: 'controlled' });
  socket.receive({ type: 'action', own: false, state: { ...state, visibleCards: { answers: true } }, lesson: shownLesson });
  const shown = container.children[0];
  assert.notEqual(shown, hidden);
  socket.receive({ type: 'action', own: false, state: { ...state, visibleCards: { answers: false } } });
  assert.notEqual(container.children[0], shown);
  socket.close();
  for (const timer of [...f.timers.values()]) timer();
  f.sockets[1].receive({ type: 'snapshot', state: { ...state, visibleCards: { answers: true } }, lesson: shownLesson });
  assert.equal(f.settings.state.activeIndex, 1);
  assert.equal(f.settings.state.lesson.stages[1].content[0].id, 'answers');
});


for (const role of ['teacher', 'student']) test(`${role}: reading queue preserves local correct feedback while an earlier wrong answer is acknowledged`, async () => {
  const quiz = { type: 'multipleChoice', id: 'choice', presentation: {
    type: 'multipleChoice', id: 'choice', items: [{ id: 'question', options: ['wrong', 'right'], answer: 'right' }],
  } };
  const f = await fixture(role, quiz), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const { onAction } = f.settings.componentOptions(quiz);
  const action = { type: 'choose-option', componentId: 'choice', itemId: 'question', value: 'wrong' };
  onAction(action);
  assert.equal(f.frames.at(-1).answers.question.status, 'wrong');
  onAction({ ...action, value: 'right' });
  assert.equal(f.frames.at(-1).answers.question.status, 'correct');
  assert.equal(socket.sent.length, 1);
  const wrong = { ...f.initial, exercises: { choice: { answers: { question: { value: 'wrong', status: 'wrong' } } } } };
  socket.receive({ type: 'action', state: wrong });
  assert.equal(socket.sent.length, 2);
  assert.equal(f.frames.at(-1).answers.question.status, 'correct');
  socket.receive({ type: 'action-error', state: wrong, error: 'Conflict' });
  assert.equal(f.frames.at(-1).answers.question.status, 'wrong');
  assert.equal(socket.sent.length, 2);
  socket.close();
  assert.equal(f.isInteractive(), false);
});

for (const role of ['teacher', 'student']) for (const type of ['gapFill', 'miniSituation']) test(`${role} ${type}: every text change is queued, acknowledgements preserve newer text and disconnect rolls back`, async () => {
  const quiz = { type, id: 'choice', presentation: { type, id: 'choice',
    gaps: [{ id: 'sentence-1', answer: 'abc' }], sentenceCount: 3 } };
  const f = await fixture(role, quiz), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const { onAction } = f.settings.componentOptions(quiz);
  for (const value of ['a', 'ab', 'abc']) onAction({ type: 'type-answer', componentId: 'choice', itemId: 'sentence-1', value });
  assert.equal(socket.sent.length, 1);
  assert.equal(f.frames.at(-1).answers['sentence-1'].value, 'abc');
  let confirmed = {};
  for (const [index, value] of ['a', 'ab'].entries()) {
    assert.equal(socket.sent[index].value, value);
    confirmed = require('../assets/components/exercise-state.js').apply(quiz.presentation, confirmed, socket.sent[index]);
    socket.receive({ type: 'action', state: { ...f.initial, exercises: { choice: confirmed } } });
    assert.equal(f.frames.at(-1).answers['sentence-1'].value, 'abc');
  }
  assert.equal(socket.sent.length, 3);
  assert.equal(socket.sent[2].value, 'abc');
  socket.close();
  assert.equal(f.frames.at(-1).answers['sentence-1'].value, 'ab');
  assert.equal(f.isInteractive(), false);
});

test('guided cards flip locally and survive session confirmations and reconnect snapshots', async () => {
  const { guidedRoleCardsPresentation } = require('../assets/components/guided-role-cards.js');
  const lesson = require('./helpers/synthetic-lessons.js').syntheticLesson();
  const source = lesson.stages.find(stage => stage.id === 'guided-speaking').content.find(item => item.type === 'guidedRoleCards');
  const fixtures = [];
  for (const role of ['student', 'teacher']) {
    const component = { type: source.type, id: source.id, presentation: guidedRoleCardsPresentation(source, role) };
    const f = await fixture(role, component);
    fixtures.push(f);
    const socket = f.sockets[0];
    socket.receive({ type: 'snapshot', state: f.initial });
    const container = f.document.getElementById('stage-components');
    const node = container.children[0];
    const card = node.children[0].children[0];
    const flipper = card.children[0];
    flipper.click();
    assert.equal(flipper.getAttribute('aria-expanded'), 'true');
    assert.equal(socket.sent.length, 0);
    socket.receive({ type: 'action', state: { ...f.initial } });
    socket.close();
    socket.receive({ type: 'snapshot', state: { ...f.initial } });
    assert.equal(container.children[0], node);
    assert.equal(flipper.getAttribute('aria-expanded'), 'true');
    assert.equal(socket.sent.length, 0);
  }
  const teacherCards = fixtures[1].document.getElementById('stage-components').children[0].children[0].children;
  assert.equal(teacherCards[1].children[0].getAttribute('aria-expanded'), 'false');
});

test('stage reset is teacher-only, waits for acknowledgement and disables during pending actions/disconnect', async () => {
  const f = await fixture('teacher'), socket = f.sockets[0];
  const button = f.document.getElementById('reset-stage-progress');
  assert.equal(button.hidden, false);
  assert.equal(button.disabled, true);
  socket.receive({ type: 'snapshot', state: f.initial });
  button.click();
  assert.deepEqual(JSON.parse(JSON.stringify(socket.sent[0])), { type: 'reset-stage', stageId: 'warm-up' });
  assert.equal(button.disabled, true);
  button.click();
  assert.equal(socket.sent.length, 1);
  socket.receive({ type: 'action', resetStageId: 'warm-up', state: { ...f.initial } });
  assert.equal(button.disabled, false);
  assert.equal(f.document.getElementById('lesson-toast').textContent, 'Прогресс на этой странице сброшен.');
  socket.close();
  assert.equal(button.disabled, true);
  const student = await fixture();
  student.sockets[0].receive({ type: 'snapshot', state: student.initial });
  student.document.getElementById('reset-stage-progress').click();
  assert.equal(student.document.getElementById('reset-stage-progress').hidden, true);
  assert.equal(student.sockets[0].sent.length, 0);
});

for (const role of ['teacher', 'student']) test(`${role}: confirmed reset remounts local card state`, async () => {
  const { guidedRoleCardsPresentation } = require('../assets/components/guided-role-cards.js');
  const source = require('./helpers/synthetic-lessons.js').syntheticLesson().stages
    .find(stage => stage.id === 'guided-speaking').content.find(item => item.type === 'guidedRoleCards');
  const component = { type: source.type, id: source.id, presentation: guidedRoleCardsPresentation(source, role) };
  const f = await fixture(role, component), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const container = f.document.getElementById('stage-components');
  const before = container.children[0];
  before.children[0].children[0].children[0].click();
  assert.equal(before.children[0].children[0].children[0].getAttribute('aria-expanded'), 'true');
  socket.receive({ type: 'action', own: role === 'teacher', resetStageId: 'reading', state: { ...f.initial } });
  assert.notEqual(container.children[0], before);
  assert.equal(container.children[0].children[0].children[0].children[0].getAttribute('aria-expanded'), 'false');
  assert.equal(socket.sent.length, 0);
});
test('pointer events and errors never acknowledge or drop queued exercise answers', async () => {
  const f = await fixture('teacher'), socket = f.sockets[0];
  socket.receive({ type: 'snapshot', state: f.initial });
  const { onAction } = f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' });
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'b' });
  socket.receive({ type: 'pointer', target: null, revision: 1 });
  socket.receive({ type: 'pointer-error', error: 'Недоступная цель' });
  assert.equal(socket.sent.length, 1);
  socket.receive({ type: 'action', state: { ...f.initial } });
  assert.equal(socket.sent.length, 2);
  assert.equal(socket.sent[1].optionId, 'b');
});

test('group teacher sees who is in, a lost race for an answer stays quiet and the panel has only the chat', async () => {
  let panel;
  const SessionPanel = { create(options) { panel = options; return { presence() {}, syncChat() {}, receiveChat() {}, setWaiting() {} }; } };
  const f = await fixture('teacher', null, { SessionPanel }, { isGroup: true }), socket = f.sockets[0];
  assert.equal(panel.group, true);
  socket.receive({ type: 'snapshot', state: f.initial });
  socket.receive({ type: 'presence', teacher: true, students: ['Маша', 'Петя'] });
  assert.equal(f.status.children[0].textContent, 'В классе: Маша, Петя');
  assert.equal(f.status.title, 'В классе: Маша, Петя');
  assert.equal(f.status.dataset.state, 'connected');
  const count = f.document.getElementById('teacher-screen-count');
  assert.equal(count.hidden, false);
  assert.equal(count.textContent, '2');
  socket.receive({ type: 'presence', teacher: true, students: [] });
  assert.equal(f.status.children[0].textContent, 'Ожидаем учеников');
  assert.equal(count.hidden, true);
  const { onAction } = f.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' });
  socket.receive({ type: 'action-error', conflict: true, error: 'Ответ уже верный.', state: f.initial });
  assert.equal(f.document.getElementById('lesson-toast').textContent, '');
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'b' });
  assert.equal(socket.sent.length, 2, 'the queue is free again after a conflict');
  socket.receive({ type: 'action-error', error: 'Некорректное действие.', state: f.initial });
  assert.equal(f.document.getElementById('lesson-toast').textContent, 'Некорректное действие.');
});
test('a student of a full group waits for a free place without the panel', async () => {
  const waiting = [], synced = [];
  const SessionPanel = { create: () => ({ presence() {}, receiveChat() {}, syncChat: () => synced.push(waiting.at(-1)), setWaiting: value => waiting.push(value) }) };
  const f = await fixture('student', null, { SessionPanel }, { isGroup: true }), notice = f.document.getElementById('lesson-connection');
  f.sockets[0].close(4003, 'В занятии уже 8 учеников.');
  assert.equal(notice.textContent, 'В занятии уже 8 учеников. Подключимся автоматически, как только место освободится.');
  assert.equal(f.status.children[0].textContent, 'Мест нет');
  assert.deepEqual(waiting, [true]);
  for (const timer of [...f.timers.values()]) timer();
  assert.equal(f.sockets.length, 2);
  f.sockets[1].receive({ type: 'snapshot', state: f.initial });
  assert.deepEqual(waiting, [true, false]);
  assert.deepEqual(synced, [false], 'the chat loads once the panel is back');
});

test('a revoked lesson stops its call and never retries the socket', async () => {
  const reasons = [];
  const SessionPanel = { create: () => ({ disableCall: message => reasons.push(message) }) };
  const f = await fixture('teacher', null, { SessionPanel }, { isGroup: true });
  const reason = 'Пароль изменён. Войдите заново.';
  f.sockets[0].close(4004, reason);
  for (const timer of f.timers.values()) timer();
  assert.equal(f.sockets.length, 1);
  assert.deepEqual(reasons, [reason]);
  assert.equal(f.document.getElementById('lesson-connection').textContent, reason);
});

test('both roles mount the board, and board acknowledgements never advance the exercise queue', async () => {
  const events = [];
  let board;
  const Board = { create(options) {
    board = options;
    return {
      connect() { events.push('connect'); },
      disconnect() { events.push('disconnect'); },
      close() { events.push('close'); options.place.onModeChange('task'); },
      receive(message) { events.push(message.type); },
    };
  } };
  await fixture('student', null, { Board });
  assert.equal(board.role, 'student');
  const teacher = await fixture('teacher', null, { Board }, { isGroup: true });
  const socket = teacher.sockets[0];
  assert.equal(board.role, 'teacher');
  const reset = teacher.document.getElementById('reset-stage-progress');
  socket.receive({ type: 'snapshot', state: teacher.initial });
  board.place.onModeChange('board');
  assert.equal(reset.disabled, true);
  board.place.onModeChange('split');
  assert.equal(reset.disabled, false);
  assert.equal(board.send({ type: 'board-edit' }), true);
  const { onAction } = teacher.settings.componentOptions({ type: 'thisOrThat', id: 'choice' });
  onAction({ type: 'select-option', componentId: 'choice', itemId: 'pair', optionId: 'a' });
  teacher.settings.beforeSelect(1);
  socket.receive({ type: 'board-error', id: 'one' });
  socket.receive({ type: 'board-saved', id: 'two' });
  assert.deepEqual(socket.sent.map(action => action.type), ['board-edit', 'select-option']);
  socket.receive({ type: 'action', state: teacher.initial });
  assert.equal(socket.sent[2].type, 'select-stage');
  socket.close(4001);
  assert.equal(board.send({ type: 'board-edit' }), false);
  assert.deepEqual(events, ['connect', 'close', 'board-error', 'board-saved', 'disconnect']);
});

test('student board follows teacher stage changes and live pointers, but not answers or replay', async () => {
  let open = false, snapshot;
  const messages = [];
  const f = await fixture('student', null, { Board: { create(options) {
    function show(mode) { open = mode !== 'task'; options.place.onModeChange(mode); }
    return {
      connect(info) { snapshot = info; },
      receive(message) { messages.push(message.type); if (message.type === 'board-view') show(message.mode); },
      close() { show('task'); },
    };
  } } });
  const socket = f.sockets[0];
  const board = { shared: true, view: null };
  socket.receive({ type: 'snapshot', state: f.initial, board });
  assert.deepEqual(structuredClone(snapshot), board);
  socket.receive({ type: 'presence', teacher: true, students: [null] });
  f.document.getElementById('next-stage').click();
  const follow = f.document.getElementById('lesson-follow');
  assert.equal(follow.hidden, false);
  const show = { type: 'board-view', mode: 'board', pageId: 'first' };
  socket.receive(show);
  socket.receive({ type: 'board-changed', revision: 1 });
  assert.deepEqual(messages, ['board-view', 'board-changed']);
  socket.receive({ type: 'action', own: false, state: f.initial });
  const pointer = { type: 'pointer', target: { componentId: 'choice' }, stageId: f.initial.activeStageId };
  socket.receive({ ...pointer, replay: true });
  assert.ok(open && follow.hidden);
  socket.receive(pointer);
  assert.equal(open, false);
  socket.receive({ ...show, mode: 'split' });
  socket.receive(pointer);
  socket.receive({ type: 'action', own: false, state: f.initial, resetStageId: f.initial.activeStageId });
  assert.equal(open, true);
  socket.receive({ type: 'action', own: false, state: { ...f.initial, activeStageId: f.lesson.content.stages[1].id } });
  assert.equal(open, false);
  socket.receive(show);
  f.document.getElementById('previous-stage').click();
  assert.equal(open, false);
  assert.deepEqual(socket.sent, []);
});

test('mood effects get their messages and know when the class is connected', async () => {
  const log = [], effects = { setConnected: value => log.push(value), receive: message => log.push(message.type) };
  let options;
  const f = await fixture('teacher', null, { ClassEffects: { create(value) { options = value; return effects; } } }), socket = f.sockets[0];
  assert.equal(options.role, 'teacher');
  options.send({ type: 'snow', on: true });
  assert.equal(socket.sent.length, 0);
  socket.receive({ type: 'snapshot', state: f.initial });
  options.send({ type: 'snow', on: true });
  assert.deepEqual(socket.sent, [{ type: 'snow', on: true }]);
  socket.receive({ type: 'snow', on: true });
  socket.receive({ type: 'celebrate', kind: 'stars' });
  socket.close();
  assert.deepEqual(log, [true, 'snow', 'celebrate', false]);
});
