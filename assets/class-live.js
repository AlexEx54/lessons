(() => {
  'use strict';
  const match = window.location.pathname.match(/^\/sessions\/([a-f0-9-]{36})(\/student)?\/?$/i);
  if (!match) return;
  const sessionId = match[1], role = match[2] ? 'student' : 'teacher';
  const byId = id => document.getElementById(id);
  let socket, reconnectTimer, toastTimer, stopped = false, connected = false, slotTaken = false;
  let confirmed, inFlight = false, pending = [], reconnectDelay = 500;
  const viewState = { lesson: null, activeIndex: 0 };
  // The home page leads the teacher straight to a student's homework: `?stage=…&student=…`.
  const opened = new URLSearchParams(role === 'teacher' ? window.location.search : '');
  let openedStageId = opened.get('stage');
  const openedStudentId = opened.get('student');
  // The student may look at a stage other than the teacher's shared `activeStageId`.
  const viewedStageId = () => viewState.lesson?.stages[viewState.activeIndex]?.id;
  const stageIndex = stageId => viewState.lesson.stages.findIndex(stage => stage.id === stageId);
  let availableStageIds = [];
  // For the teacher: whether any student is in; for a student: whether the teacher is.
  // `students` is the class roster, sent only to the teacher of a group.
  let peerPresent = false, isGroup = false, students = null;
  // Playback is synchronised only on the teacher's stage; elsewhere the video plays locally.
  function sendMedia(message) {
    if (viewedStageId() === confirmed.activeStageId) send({ ...message, stageId: confirmed.activeStageId });
  }
  let feedback = false;
  let pointerComponentIds = [];
  // How far the server's clock is ahead of this page's, so timed exercises count alike on every screen.
  let clockOffset = 0;
  const serverNow = () => Date.now() + clockOffset;
  const syncClock = payload => { if (Number.isFinite(payload.serverTime)) clockOffset = payload.serverTime - Date.now(); };
  function send(message) {
    if (!connected || socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(message));
    return true;
  }
  const pointer = window.ClassPointer?.create({ role, notify, send });
  const reactions = window.ClassReactions?.create({ send });
  // The effect buttons live in the reaction picker, which steps aside so the celebration is in full view.
  const effects = window.ClassEffects?.create({ role, send, onCelebrate: () => reactions?.close() });
  let panel = null, board = null, stash = null, layout = 'task';
  const adapters = window.ClassComponentAdapters;
  const status = byId('teacher-screen');
  status.disabled = true;
  const statusLabel = status.querySelector('span');
  const studentCount = byId('teacher-screen-count');
  const setStatus = (text, state) => {
    statusLabel.textContent = text;
    status.title = text;
    if (state) status.dataset.state = state;
    else delete status.dataset.state;
  };
  const notice = byId('lesson-connection');
  const showNotice = (text, state) => {
    notice.hidden = !text;
    notice.textContent = text || '';
    notice.dataset.state = state || '';
  };
  // A full group says so in the close reason, e.g. «В занятии уже 8 учеников.»
  const slotTakenNotice = reason => isGroup
    ? `${reason} Подключимся автоматически, как только место освободится.`
    : 'Место ученика занято другим устройством. Возможно, ссылка ученика открыта в другой вкладке. Подключимся автоматически, как только место освободится.';
  const resetButton = byId('reset-stage-progress');
  resetButton.hidden = role !== 'teacher';
  resetButton.disabled = true;
  if (role !== 'teacher') resetButton.remove();
  else resetButton.addEventListener('click', () => {
    if (!connected || !confirmed || pending.length) return;
    enqueue({ type: 'reset-stage', stageId: confirmed.activeStageId });
  });
  const follow = byId('lesson-follow');
  byId('lesson-follow-return').addEventListener('click', () => showTeacherStage());
  byId('lesson-timer-card').hidden = role !== 'teacher';
  document.querySelector('.teacher-version').textContent = role === 'teacher' ? 'Teacher version' : 'Student version';
  const exit = document.querySelector('.end-lesson');
  if (role === 'teacher') { exit.href = '/schedule'; exit.querySelector('span').textContent = 'В расписание'; }
  else { exit.hidden = true; document.querySelector('.lesson-brand').href = window.location.pathname; }
  // The student leaves a session for the class home and its list of sessions.
  function showClassLinks(classPath) {
    document.querySelector('.lesson-brand').href = classPath;
    exit.href = `${classPath}/sessions`;
    exit.querySelector('span').textContent = 'Все занятия';
    exit.classList.add('end-lesson--classes');
    exit.hidden = false;
  }
  function notify(message) {
    const toast = byId('lesson-toast');
    toast.textContent = message;
    toast.classList.add('lesson-toast--visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('lesson-toast--visible'), 5000);
  }
  function showError(message) {
    byId('lesson-loading').hidden = true;
    byId('lesson-content').hidden = true;
    byId('lesson-error').hidden = false;
    byId('lesson-error-message').textContent = message;
    const link = byId('lesson-error').querySelector('a');
    link.href = role === 'teacher' ? '/schedule' : window.location.pathname;
    link.textContent = role === 'teacher' ? 'В расписание' : 'Повторить подключение';
  }
  function componentFor(action) {
    const stage = viewState.lesson?.stages.find(stage => stage.id === action.stageId);
    return stage && window.ComponentTree.collectComponents([stage]).find(component => component.id === action.componentId);
  }
  function session(state = confirmed) { return { role, connected, peerPresent, sendMedia, state, students, openedStudentId, send: enqueue, pendingActions: pending, feedback, now: serverNow }; }
  function enqueue(action) {
    if (!connected) { paint(); return; }
    pending.push({ ...action, stageId: action.stageId || viewedStageId() });
    paint();
    flush();
  }
  const view = window.LessonView.create({
    state: viewState,
    initialStageId: () => confirmed?.activeStageId,
    canSelect: index => connected && availableStageIds.includes(viewState.lesson?.stages[index]?.id),
    // The student browses locally; the teacher's choice becomes shared only after the server confirms it.
    beforeSelect: index => {
      board?.close();
      if (role !== 'teacher') return true;
      const stageId = viewState.lesson.stages[index].id;
      if (stageId !== confirmed.activeStageId) enqueue({ type: 'select-stage', stageId });
      return false;
    },
    componentOptions: component => adapters.options(component, session()),
    onSelect: () => paint(),
  });
  function showTeacherStage() {
    view.selectStage(stageIndex(confirmed.activeStageId), true);
    paint();
  }
  // Once per visit: a reloaded page stays on the stage the teacher has moved to since.
  function showOpenedStage() {
    if (!openedStageId) return;
    if (availableStageIds.includes(openedStageId) && openedStageId !== confirmed.activeStageId) {
      enqueue({ type: 'select-stage', stageId: openedStageId });
    }
    openedStageId = null;
    window.history.replaceState(null, '', window.location.pathname);
  }
  const lessonTimer = role === 'teacher' && window.LessonTimer.create({ formatTime: view.formatTime });
  function updateTools() {
    const taskVisible = layout !== 'board';
    resetButton.disabled = !taskVisible || !connected || pending.length > 0;
    follow.hidden = !taskVisible || role !== 'student' || !connected || !peerPresent || viewedStageId() === confirmed.activeStageId;
    pointer?.update({ connected: connected && taskVisible, stageId: viewedStageId(), componentIds: pointerComponentIds });
  }
  function showBoard(mode) {
    layout = mode;
    view.setPlanAside(layout !== 'task');
    if (layout !== 'task') panel?.collapseStage();
    updateTools();
  }
  function paint() {
    if (!confirmed || !viewState.lesson) return;
    const state = structuredClone(confirmed);
    for (const action of pending) {
      const component = componentFor(action);
      if (component && action.stageId === viewedStageId()) adapters.preview(component, state, action);
    }
    const stage = viewState.lesson.stages[viewState.activeIndex];
    for (const component of stage?.content || []) {
      const node = view.mounted.get(component.id);
      if (node) adapters.update(node, component, session(state));
    }
    view.refreshNavigation();
    updateTools();
    byId('lesson-follow-text').textContent = `Учитель на этапе «${viewState.lesson.stages[stageIndex(confirmed.activeStageId)].title}»`;
  }
  function receiveState(payload) {
    feedback = payload.type === 'action';
    syncClock(payload);
    const previousStage = viewState.lesson?.stages[viewState.activeIndex];
    const previousTeacherStageId = confirmed?.activeStageId;
    confirmed = payload.state;
    students = payload.students || null;
    pointerComponentIds = payload.pointerComponentIds || [];
    availableStageIds = payload.availableStageIds;
    viewState.lesson = payload.lesson.content;
    // The student stays on the stage they opened until the teacher moves to another one.
    const followTeacher = role === 'teacher' || previousTeacherStageId !== confirmed.activeStageId;
    if (role === 'student' && followTeacher) board?.close();
    const index = stageIndex(followTeacher ? confirmed.activeStageId : previousStage.id);
    const stage = viewState.lesson.stages[index];
    if (index < 0) throw new Error('Активная стадия не найдена.');
    if (previousStage.id !== stage.id) {
      view.selectStage(index, true);
      if (role === 'student' && previousStage.id !== previousTeacherStageId) notify(`Учитель перешёл на этап «${stage.title}».`);
    }
    else if (payload.resetStageId === stage.id) view.renderStageContent(stage);
    else if (JSON.stringify(previousStage.content) !== JSON.stringify(stage.content)) view.renderStageContent(stage, true);
    paint();
    feedback = false;
  }
  // The teacher of a group sees who is in; everyone else sees whether the other side is.
  function receivePresence({ teacher, students: present }) {
    peerPresent = role === 'teacher' ? present.length > 0 : teacher;
    if (!teacher) board?.teacherLeft();
    paint();
    if (role === 'teacher' && isGroup) {
      // In the compact header the names hide with the label, so the button keeps their number.
      studentCount.hidden = !present.length;
      studentCount.textContent = String(present.length);
      setStatus(peerPresent ? `В классе: ${present.join(', ')}` : 'Ожидаем учеников', peerPresent ? 'connected' : 'waiting');
      return;
    }
    setStatus(
      peerPresent ? (role === 'teacher' ? 'Ученик подключён' : 'Учитель подключён') : (role === 'teacher' ? 'Ожидаем ученика' : 'Ожидаем учителя'),
      peerPresent ? 'connected' : 'waiting',
    );
  }
  function flush() {
    if (!inFlight && pending.length) inFlight = send(pending[0]);
  }
  function connect() {
    if (stopped) return;
    if (!slotTaken) setStatus('Подключаемся…', 'connecting');
    const socketPath = `/ws/sessions/${sessionId}?role=${role}`;
    socket = new WebSocket(window.ClassConnectionDiagnostics?.url(socketPath)
      || `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}${socketPath}`);
    window.ClassConnectionDiagnostics?.attach(socket, 'sessions');
    const current = socket;
    window.ClassSocketLiveness?.watch(current, () => { if (socket === current) disconnected({ code: 4000 }); });
    socket.addEventListener('message', event => {
      if (socket !== current) return;
      const message = JSON.parse(event.data);
      if (['media-command', 'media-align', 'media-status'].includes(message.type)) {
        if (message.stageId === viewedStageId()) view.mounted.get(message.componentId)?.receiveMedia?.(message);
        return;
      }
      if (message.type === 'media-error') { notify(message.error); return; }
      if (message.type === 'pointer') {
        // The teacher points only at their own stage, so a fresh pointer brings the student there first.
        if (role === 'student' && message.target && !message.replay) {
          if (layout === 'board') board.close();
          if (message.stageId !== viewedStageId()) showTeacherStage();
        }
        pointer?.receive(message);
        return;
      }
      if (message.type === 'pointer-error') { notify(message.error); return; }
      if (message.type === 'reaction') { reactions?.receive(message); return; }
      if (['celebrate', 'snow'].includes(message.type)) { effects?.receive(message); return; }
      if (message.type === 'call-presence') { panel?.presence(message); return; }
      if (message.type === 'chat-message') { panel?.receiveChat(message.message); return; }
      if (message.type === 'stash-changed') { stash?.receiveNews(); return; }
      if (message.type?.startsWith('board-')) { board?.receive(message); return; }
      if (message.type === 'presence') { receivePresence(message); return; }
      if (!['snapshot', 'action', 'action-error'].includes(message.type)) return;
      if (message.type === 'snapshot') {
        connected = true;
        reconnectDelay = 500;
        slotTaken = false;
        showNotice(null);
        panel?.setWaiting(false);
        panel?.presence(message.callPresence);
        panel?.syncChat();
        stash?.refresh();
        effects?.setConnected(true);
      }
      if (inFlight && (message.own || message.type === 'action-error')) {
        pending.shift();
        inFlight = false;
      }
      // A conflict means another participant answered first; the fresh state below says it all.
      if (message.type === 'action-error') { pending = []; if (!message.conflict) notify(message.error); }
      receiveState(message);
      if (message.type === 'snapshot') { board?.connect(message.board); showOpenedStage(); }
      if (message.type === 'action' && message.resetStageId && role === 'teacher') notify('Прогресс на этой странице сброшен.');
      flush();
    });
    // A replaced or abandoned socket may close long after its successor opened.
    socket.addEventListener('close', event => { if (socket === current) disconnected(event); });
  }
  function scheduleReconnect(delay) {
    reconnectTimer = window.setTimeout(() => { reconnectTimer = null; connect(); }, delay);
  }
  function disconnected(event) {
    socket = null;
    connected = false;
    peerPresent = false;
    studentCount.hidden = true;
    pointer?.disconnect();
    board?.disconnect();
    effects?.setConnected(false);
    if (pending.length) notify('Связь прервалась. Неподтверждённый выбор нужно повторить после подключения.');
    pending = [];
    inFlight = false;
    paint();
    if (stopped) return;
    // The student slot is held by another device; it may free up, so keep polling instead of giving up.
    if (event.code === 4003) {
      slotTaken = true;
      setStatus(isGroup ? 'Мест нет' : 'Место ученика занято', 'lost');
      showNotice(slotTakenNotice(event.reason), 'waiting');
      if (isGroup) panel?.setWaiting(true);
      scheduleReconnect(5000);
      return;
    }
    if ([4001, 4004, 4008].includes(event.code)) {
      stopped = true;
      if (event.code === 4004) panel?.disableCall(event.reason);
      setStatus(event.reason || 'Подключение закрыто', 'closed');
      showNotice(event.reason || 'Подключение закрыто. Откройте ссылку заново.', 'closed');
      return;
    }
    slotTaken = false;
    setStatus('Связь потеряна. Подключаемся…', 'lost');
    showNotice('Связь потеряна. Подключаемся…', 'lost');
    scheduleReconnect(reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 10000);
  }
  // The network or the tab is back: skip the remaining backoff instead of waiting up to 10 s.
  window.ClassSocketLiveness?.onWake(() => {
    if (!reconnectTimer || slotTaken || stopped) return;
    window.clearTimeout(reconnectTimer);
    reconnectTimer = null;
    reconnectDelay = 500;
    connect();
  });
  async function load() {
    try {
      const response = await fetch(`/api/sessions/${sessionId}/live?role=${role}`, { cache: 'no-store' });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Не удалось открыть класс.');
      syncClock(payload);
      confirmed = payload.state;
      students = payload.students || null;
      pointerComponentIds = payload.pointerComponentIds || [];
      availableStageIds = payload.availableStageIds;
      isGroup = Boolean(payload.isGroup);
      panel = window.SessionPanel?.create({ sessionId, role, notify, group: isGroup });
      board = window.Board?.create({ api: `/api/sessions/${sessionId}`, role, send, notify,
        place: window.BoardInLesson.create({ onModeChange: showBoard }),
        stash: { canSave: () => Boolean(stash?.canAdd()), save: objects => stash.saveObjects(objects) } });
      if (payload.classPath) showClassLinks(payload.classPath);
      view.render(payload.lesson.content);
      const sidePanel = window.LessonNotes?.mount({ mode: 'class', id: sessionId, role });
      stash = window.Stash?.create({ classId: payload.classId, role, sessionId, container: byId('lesson-stash'), notify });
      sidePanel?.addTab({ id: 'stash-tab', label: 'Копилка', panel: byId('lesson-stash') });
      paint();
      connect();
    } catch (error) { showError(error.message); }
  }
  window.addEventListener('pagehide', () => {
    stopped = true;
    if (lessonTimer) lessonTimer.stop();
    window.clearTimeout(reconnectTimer);
    window.clearTimeout(toastTimer);
    socket?.close();
  });
  window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  load();
})();
