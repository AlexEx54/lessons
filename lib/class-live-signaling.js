'use strict';
const { validateMediaAction } = require('./class-media.js');
const { WebSocketServer, WebSocket } = require('ws');
const { observeClassConnection } = require('./class-connection-diagnostics.js');
const { startHeartbeat } = require('./class-socket-heartbeat.js');
const { applyBoardEdit, applyBoardLock, applyBoardView, boardAccess, canEditBoard, checkBoardDraft, checkBoardPoint, isBoardShared, validBoardId } = require('./session-board-store.js');
const componentTree = require('../assets/components/component-tree.js');
const { kinds: reactionKinds } = require('../assets/class-reactions.js');
// Taps above this rate are animated only for the sender instead of closing the socket.
const REACTION_INTERVAL_MS = 60;
const { kinds: celebrationKinds } = require('../assets/class-celebrations.js');
// The teacher's page waits for a celebration to end; this only stops a page that does not.
const CELEBRATION_INTERVAL_MS = 1000;
const { authorizeSession, sessionPayload, stateView, applyAction, studentLimit, MAX_SESSION_STUDENTS } = require('./class-live-store.js');
// `callPresence(access)` tells a page that just connected who is already in the session's video call.
function createClassLiveSignaling({ database, heartbeatMs, callPresence = () => ({ teacher: false, student: false }) }) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  heartbeatMs = startHeartbeat(webSocketServer, heartbeatMs);
  const rooms = new Map();
  let connections = 0;
  const sendText = (socket, text) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(text);
  };
  const send = (socket, payload) => sendText(socket, JSON.stringify(payload));
  // A room holds one socket per participant: the teacher and up to the class's limit of students.
  const open = (room, role) => [...room.values()].filter(client => client.readyState === WebSocket.OPEN && (!role || client.access.role === role));
  function handleUpgrade(req, socket, head) {
    const url = new URL(req.url, 'http://localhost');
    const match = url.pathname.match(/^\/ws\/sessions\/([a-f0-9-]{36})$/i);
    const role = url.searchParams.get('role');
    const access = match && ['teacher', 'student'].includes(role) && authorizeSession(req, match[1], database, role);
    let originAllowed = false;
    try { originAllowed = new URL(req.headers.origin).host === req.headers.host; } catch {}
    if (!access || !originAllowed) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    webSocketServer.handleUpgrade(req, socket, head, client => {
      client.access = access;
      client.request = req;
      // Tells the unfinished work of one participant from another's without revealing who they are.
      client.number = ++connections;
      webSocketServer.emit('connection', client);
    });
  }
  // Names are known only in a group; an individual class has one unnamed student.
  function presence(room) {
    const text = JSON.stringify({ type: 'presence', teacher: open(room, 'teacher').length > 0,
      students: open(room, 'student').map(client => client.access.name ?? null).sort((a, b) => (a ?? '').localeCompare(b ?? '', 'ru')) });
    for (const socket of room.values()) sendText(socket, text);
  }
  function authorized(socket) {
    const { sessionId, role, identity } = socket.access;
    if (authorizeSession(socket.request, sessionId, database, role)?.identity === identity) return true;
    socket.close(4004, 'Сессия истекла. Откройте ссылку заново.');
    return false;
  }
  function handleBoardAction(room, socket, action) {
    const edit = action.type === 'board-edit';
    let message;
    try {
      if (edit) {
        const revision = applyBoardEdit(socket.access, action, database);
        send(socket, { type: 'board-saved', id: action.id, revision });
        message = { type: 'board-changed', revision, changes: action.changes };
      } else if (action.type === 'board-draft') {
        checkBoardDraft(action);
        // The last drafts may still be on their way when the teacher locks the board.
        if (!canEditBoard(socket.access, database)) return;
        message = { type: 'board-draft', author: socket.number, changes: action.changes };
      } else if (action.type === 'board-point') {
        checkBoardPoint(socket.access, action);
        message = action;
      } else if (action.type === 'board-lock') {
        applyBoardLock(socket.access, action, database);
        message = action;
        send(socket, message);
      } else {
        // The room keeps the view, so the teacher's reloaded page returns to what the class is looking at.
        room.boardView = applyBoardView(socket.access, action, database);
        message = { type: 'board-view', ...(room.boardView || { mode: 'task' }) };
        send(socket, message);
        // Reconnecting restores the late-join view without moving current viewers.
        if (action.restore) return;
      }
    } catch (error) {
      send(socket, { type: 'board-error', id: edit && validBoardId(action.id) ? action.id : undefined,
        error: error.statusCode ? error.message : edit ? 'Не удалось сохранить доску.' : 'Не удалось изменить доску.' });
      return;
    }
    if (!room.boardView && !isBoardShared(socket.access.sessionId, database)) return;
    const text = JSON.stringify(message);
    // Passing work comes 20 times a second from everybody. The saved changes that follow it check the viewers.
    const passing = ['board-draft', 'board-point'].includes(message.type);
    for (const client of open(room)) if (client !== socket && (passing || authorized(client))) sendText(client, text);
  }
  webSocketServer.on('connection', socket => {
    socket.on('error', () => socket.terminate());
    const { access } = socket;
    const diagnostics = observeClassConnection(socket, 'sessions');
    let room = rooms.get(access.sessionId);
    if (!room) { room = new Map(); rooms.set(access.sessionId, room); }
    // The participant's own new tab replaces the old one; a new student waits for a free place.
    const previous = room.get(access.identity);
    if (!previous && access.role === 'student' && open(room, 'student').length >= studentLimit(access)) {
      socket.close(4003, access.isGroup ? `В занятии уже ${MAX_SESSION_STUDENTS} учеников.` : 'Ученик уже подключён.');
      return;
    }
    if (previous) previous.close(4001, 'Класс открыт в другой вкладке.');
    room.set(access.identity, socket);
    diagnostics.accept(previous);
    socket.on('close', () => {
      if (room.get(access.identity) !== socket) return;
      room.delete(access.identity);
      presence(room);
      if (!room.size) rooms.delete(access.sessionId);
    });
    try {
      const { shared, locked } = boardAccess(access.sessionId, database);
      const board = shared ? { shared, locked, view: (open(room, 'teacher').length && room.boardView) || null } : undefined;
      send(socket, { type: 'snapshot', connectionDiagnostics: true, heartbeatMs, callPresence: callPresence(access),
        ...sessionPayload(access, database), board });
    } catch { socket.close(4004, 'Класс недоступен.'); return; }
    // A replayed pointer only restores the highlight; it must not pull the student to the teacher's stage.
    send(socket, { ...(room.pointer || { type: 'pointer', target: null, revision: 0 }), replay: true });
    send(socket, { type: 'snow', on: Boolean(room.snow) });
    presence(room);
    let windowStart = Date.now(), count = 0, reactionAt = 0, celebrationAt = 0;
    socket.on('message', (raw, binary) => {
      if (room.get(access.identity) !== socket || socket.readyState !== WebSocket.OPEN) return;
      if (!authorized(socket)) return;
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > 100) { socket.close(4008, 'Слишком много действий.'); return; }
      try {
        if (binary) throw new Error('Ожидалось текстовое действие.');
        const action = JSON.parse(raw.toString());
        if (diagnostics.client(action)) return;
        if (action.type === 'reaction') {
          if (!reactionKinds.includes(action.kind) || Date.now() - reactionAt < REACTION_INTERVAL_MS) return;
          reactionAt = Date.now();
          for (const client of room.values()) if (client !== socket) send(client, { type: 'reaction', kind: action.kind, fromRole: access.role });
          return;
        }
        if (action.type === 'celebrate') {
          if (access.role !== 'teacher' || !celebrationKinds.includes(action.kind) || Date.now() - celebrationAt < CELEBRATION_INTERVAL_MS) return;
          celebrationAt = Date.now();
          for (const client of open(room, 'student')) send(client, { type: 'celebrate', kind: action.kind });
          return;
        }
        if (action.type === 'snow') {
          if (access.role !== 'teacher' || typeof action.on !== 'boolean') return;
          // Lives as long as the room: whoever joins later gets it, and an empty class stops it.
          room.snow = action.on;
          for (const client of room.values()) send(client, { type: 'snow', on: room.snow });
          return;
        }
        if (['media-command', 'media-align', 'media-status'].includes(action.type)) {
          try {
            const message = validateMediaAction(access.role, action, sessionPayload(access, database));
            if (action.type !== 'media-status') message.revision = room.mediaRevision = (room.mediaRevision || 0) + 1;
            // In a group the teacher tells the students' playback apart by name.
            if (action.type === 'media-status' && access.isGroup) message.name = access.name;
            const to = { 'media-command': null, 'media-align': 'student', 'media-status': 'teacher' }[action.type];
            for (const client of open(room, to)) send(client, message);
          } catch (error) { send(socket, { type: 'media-error', error: error.message }); }
          return;
        }
        if (['pointer-set', 'pointer-clear'].includes(action.type)) {
          try {
            if (access.role !== 'teacher') throw new Error('Указкой управляет преподаватель.');
            const payload = sessionPayload(access, database);
            const target = action.target;
            if (action.type === 'pointer-set' && (
              action.stageId !== payload.state.activeStageId ||
              !payload.pointerComponentIds.includes(target?.componentId) ||
              !componentTree.collectComponents(
                payload.lesson.content.stages.filter(stage => stage.id === action.stageId)
              ).some(component => component.id === target.componentId) ||
              !(target.part === null || (typeof target.part === 'string' && /^[a-zA-Z0-9:_-]{1,160}$/.test(target.part)))
            )) throw new Error('Этот элемент недоступен ученику.');
            room.pointer = { type: 'pointer', stageId: payload.state.activeStageId,
              target: action.type === 'pointer-clear' ? null : { componentId: target.componentId, part: target.part },
              revision: (room.pointer?.revision || 0) + 1 };
            for (const client of room.values()) send(client, room.pointer);
          } catch (error) { send(socket, { type: 'pointer-error', error: error.message }); }
          return;
        }
        if (['board-edit', 'board-view', 'board-draft', 'board-point', 'board-lock'].includes(action.type)) return handleBoardAction(room, socket, action);
        const state = applyAction(access, action, database);
        if (action.type === 'select-stage') room.boardView = null;
        const latest = sessionPayload(access, database);
        const pointerInvalid = room.pointer?.target && (
          ['select-stage', 'reset-stage'].includes(action.type) ||
          !latest.pointerComponentIds.includes(room.pointer.target.componentId));
        if (pointerInvalid) room.pointer = { type: 'pointer', stageId: latest.state.activeStageId,
          target: null, revision: room.pointer.revision + 1 };
        // Every student sees the same lesson, so it is built once per role; each student gets their own work on top.
        // The author's copy is marked `own`.
        const lessons = new Map();
        for (const client of room.values()) {
          const { role } = client.access;
          if (!lessons.has(role)) lessons.set(role, { type: 'action', ...(action.type === 'reset-stage' ? { resetStageId: action.stageId } : {}), ...sessionPayload(client.access, database) });
          send(client, { ...lessons.get(role), state: stateView(state, client.access), ...(client === socket ? { own: true } : {}) });
          if (pointerInvalid) send(client, room.pointer);
        }
      } catch (error) {
        // A conflict means another participant answered first: the page quietly shows the fresh state.
        try { send(socket, { type: 'action-error', error: error.statusCode ? error.message : 'Некорректное действие.', ...(error.statusCode === 409 ? { conflict: true } : {}), ...sessionPayload(access, database) }); }
        catch { socket.close(4004, 'Класс недоступен.'); }
      }
    });
  });
  return { handleUpgrade, webSocketServer, rooms,
    broadcast(sessionId, payload) { rooms.get(sessionId)?.forEach(socket => send(socket, payload)); },
    // Whether the participant has a place in the session right now, not waiting for one.
    present: (sessionId, identity) => rooms.get(sessionId)?.get(identity)?.readyState === WebSocket.OPEN,
    // The teacher's identity is their user id; 4004 tells the page not to reconnect.
    closeTeacher(userId, reason) {
      for (const room of rooms.values()) {
        const socket = room.get(userId);
        if (socket?.access.role === 'teacher') socket.close(4004, reason);
      }
    },
  };
}
module.exports = { createClassLiveSignaling };
