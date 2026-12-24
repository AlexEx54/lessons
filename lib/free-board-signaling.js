'use strict';

const crypto = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { startHeartbeat } = require('./class-socket-heartbeat.js');
const { createBoardChannel } = require('./board-channel.js');
const { authorizeBoard } = require('./free-board-store.js');
const { isSameOrigin, openSockets, refuseUpgrade, send } = require('./socket-room.js');

// As many as in a lesson: the server was measured with nine people drawing at once.
const MAX_GUESTS = 8;
const MAX_MESSAGES_PER_SECOND = 100;
const VISITOR = /^[a-f0-9-]{36}$/;

// The people at a free board: its teacher and guests with the link. Nothing but the board goes over this socket.
function createFreeBoardSignaling({ database, heartbeatMs }) {
  // The same limit as in a lesson, the board's page splits its work by it.
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 8192 });
  heartbeatMs = startHeartbeat(webSocketServer, heartbeatMs);
  const rooms = new Map();
  const boards = createBoardChannel({ database, authorized });

  function authorized(socket) {
    if (authorizeBoard(socket.request, socket.boardKey, database)?.boardId === socket.access.boardId) return true;
    socket.close(4004, 'Доступ к доске закрыт. Попросите у преподавателя новую ссылку.');
    return false;
  }

  function handleUpgrade(req, socket, head) {
    const url = new URL(req.url, 'http://localhost');
    const key = url.pathname.match(/^\/ws\/boards\/([a-z0-9-]+)$/)?.[1];
    const access = key && isSameOrigin(req) && authorizeBoard(req, key, database);
    if (!access) { refuseUpgrade(socket); return; }
    // A page names itself, so that its new connection takes the place of the lost one.
    const visitor = url.searchParams.get('visitor');
    const identity = access.ownerId ?? `guest-${VISITOR.test(visitor) ? visitor : crypto.randomUUID()}`;
    webSocketServer.handleUpgrade(req, socket, head, client => {
      Object.assign(client, { access, identity, request: req, boardKey: key });
      boards.join(client);
      webSocketServer.emit('connection', client);
    });
  }

  function presence(room) {
    const message = { type: 'presence', teacher: openSockets(room, 'teacher').length > 0, guests: openSockets(room, 'student').length };
    for (const socket of room.values()) send(socket, message);
  }

  webSocketServer.on('connection', socket => {
    socket.on('error', () => socket.terminate());
    const { access, identity } = socket;
    let room = rooms.get(access.boardId);
    if (!room) { room = new Map(); rooms.set(access.boardId, room); }
    const previous = room.get(identity);
    if (!previous && access.role === 'student' && openSockets(room, 'student').length >= MAX_GUESTS) {
      socket.close(4003, `На доске уже ${MAX_GUESTS} гостей.`);
      return;
    }
    previous?.close(4001, 'Доска открыта в другой вкладке.');
    room.set(identity, socket);
    socket.on('close', () => {
      if (room.get(identity) !== socket) return;
      room.delete(identity);
      presence(room);
      if (!room.size) rooms.delete(access.boardId);
    });
    send(socket, { type: 'snapshot', heartbeatMs, board: boards.info(room, access) });
    presence(room);

    let windowStart = Date.now(), count = 0;
    socket.on('message', (raw, binary) => {
      if (room.get(identity) !== socket || socket.readyState !== WebSocket.OPEN || !authorized(socket)) return;
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > MAX_MESSAGES_PER_SECOND) { socket.close(4008, 'Слишком много действий.'); return; }
      let action;
      try { action = binary ? null : JSON.parse(raw.toString()); } catch { return; }
      if (action && boards.accepts(action)) boards.handle(room, socket, action);
    });
  });

  return { handleUpgrade, webSocketServer,
    // The link was changed or the board deleted: whoever has lost access leaves at once.
    recheck(boardId) { for (const socket of openSockets(rooms.get(boardId) ?? new Map())) authorized(socket); },
    // 4004 tells the page not to reconnect.
    closeTeacher(userId, reason) { for (const room of rooms.values()) room.get(userId)?.close(4004, reason); },
  };
}

module.exports = { createFreeBoardSignaling };
