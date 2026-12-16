'use strict';

const { randomUUID } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { getAuthenticatedUser } = require('./auth.js');
const { authorizeSession } = require('./class-live-store.js');
const { findOwnedVideoCall, findVideoCallByInviteToken, markVideoCallStarted } = require('./video-call-store.js');

const MAX_SIGNAL_BYTES = 64 * 1024;
const ALLOWED_MESSAGE_TYPES = new Set(['signal', 'restart-connection', 'media-state', 'diagnostic', 'leave']);
const DIAGNOSTIC_EVENTS = new Set([
  'video-track-replace', 'video-background-selection', 'local-media-state', 'remote-video-state', 'video-rtp-stats',
  'socket-open', 'page-lifecycle', 'media-prepared',
  'ice-config',
  'ice-candidate-error',
  'ice-candidates-complete',
  'ice-connection-state',
  'ice-gathering-state',
  'peer-connection-error',
  'peer-connection-state',
  'peer-connection-setup',
  'peer-connection-snapshot',
  'connection-restart',
  'signaling-state',
  'negotiation',
  'selected-candidate',
  'selected-candidate-unavailable',
  'signaling-event',
  'stats-error',
  'background-effect-stage',
  'background-effect-ready',
  'background-effect-failure',
  'background-effect-stats',
  'background-effect-health',
]);
const DIAGNOSTIC_CANDIDATE_TYPES = new Set(['host', 'srflx', 'prflx', 'relay']);
const DIAGNOSTIC_PROTOCOLS = new Set(['udp', 'tcp', 'tls']);
const DIAGNOSTIC_BACKGROUND_MODELS = new Set(['square', 'landscape']);
const DIAGNOSTIC_BACKGROUND_DELEGATES = new Set(['gpu', 'cpu']);
const DIAGNOSTIC_BACKGROUND_MODES = new Set(['blur', 'replacement']);
const DIAGNOSTIC_ICE_CONNECTION_STATES = ['new', 'checking', 'connected', 'completed', 'disconnected', 'failed', 'closed'];
const DIAGNOSTIC_ICE_GATHERING_STATES = ['new', 'gathering', 'complete'];
// One "state/gatheringState" entry per ICE transport shows whether a transport was replaced.
const DIAGNOSTIC_ICE_TRANSPORTS = new Set(DIAGNOSTIC_ICE_CONNECTION_STATES
  .flatMap(state => DIAGNOSTIC_ICE_GATHERING_STATES.map(gathering => `${state}/${gathering}`)));
const DIAGNOSTIC_CANDIDATE_PAIR_STATES = new Set(['frozen', 'waiting', 'in-progress', 'failed', 'succeeded']);

function cleanDiagnosticText(value, maxLength) {
  return String(value || '').replace(/[\r\n\t]+/g, ' ').slice(0, maxLength);
}

function allowedList(value, allowed, maxLength = 8) {
  return Array.isArray(value) ? value.filter(item => allowed.has(item)).slice(0, maxLength) : [];
}

function sanitizeVideoCallDiagnostic(message) {
  const event = cleanDiagnosticText(message?.event, 48).replace(/[^a-z0-9-]/gi, '');
  const diagnostic = {
    event: DIAGNOSTIC_EVENTS.has(event) ? event : '',
  };
  const state = cleanDiagnosticText(message?.state, 32).replace(/[^a-z0-9-]/gi, '');
  if (state) diagnostic.state = state;
  if (/^[a-f0-9-]{36}$/.test(message?.pageSession || '')) diagnostic.pageSession = message.pageSession;
  for (const [field, maximum] of [['socketAttempt', 1_000_000], ['closeCode', 4999],
    ['reconnectDelayMs', 60_000], ['suppressedErrors', 1_000_000], ['sampleDurationMs', 86_400_000],
    ['elapsedMs', 86_400_000], ['transceivers', 64], ['localCandidates', 10_000], ['remoteCandidates', 10_000],
    ['remoteCandidateErrors', 10_000], ['candidatePairs', 10_000], ['mediaWaitMs', 86_400_000]]) {
    if (Number.isInteger(message?.[field]) && message[field] >= 0 && message[field] <= maximum) diagnostic[field] = message[field];
  }
  for (const field of ['wasClean', 'online', 'persisted', 'setupPending', 'collision']) {
    if (typeof message?.[field] === 'boolean') diagnostic[field] = message[field];
  }
  if (['navigate', 'reload', 'back_forward', 'prerender', 'unknown'].includes(message?.navigationType)) {
    diagnostic.navigationType = message.navigationType;
  }
  if (event === 'video-rtp-stats' && Number.isFinite(message?.averageFps)
    && message.averageFps >= 0 && message.averageFps <= 240) diagnostic.averageFps = message.averageFps;
  for (const [field, allowed] of [['candidateTypes', DIAGNOSTIC_CANDIDATE_TYPES],
    ['remoteCandidateTypes', DIAGNOSTIC_CANDIDATE_TYPES], ['candidatePairStates', DIAGNOSTIC_CANDIDATE_PAIR_STATES]]) {
    const values = [...new Set(allowedList(message?.[field], allowed))];
    if (values.length > 0) diagnostic[field] = values;
  }
  const iceTransports = allowedList(message?.iceTransports, DIAGNOSTIC_ICE_TRANSPORTS);
  if (iceTransports.length > 0) diagnostic.iceTransports = iceTransports;
  for (const field of ['localCandidateType', 'remoteCandidateType']) {
    if (DIAGNOSTIC_CANDIDATE_TYPES.has(message?.[field])) diagnostic[field] = message[field];
  }
  for (const field of ['protocol', 'relayProtocol']) {
    if (DIAGNOSTIC_PROTOCOLS.has(message?.[field])) diagnostic[field] = message[field];
  }
  if (Number.isInteger(message?.errorCode)) diagnostic.errorCode = message.errorCode;
  if (event.startsWith('background-effect-')) {
    if (DIAGNOSTIC_BACKGROUND_MODELS.has(message?.model)) diagnostic.model = message.model;
    if (DIAGNOSTIC_BACKGROUND_DELEGATES.has(message?.delegate)) diagnostic.delegate = message.delegate;
    if (DIAGNOSTIC_BACKGROUND_MODES.has(message?.mode)) diagnostic.mode = message.mode;
    if (['pending', 'worker-track', 'transferred-streams', 'canvas-worker'].includes(message?.transport)) diagnostic.transport = message.transport;
    for (const [field, maximum] of [
      ['receivedFrames', 100_000_000],
      ['emittedFrames', 100_000_000],
      ['skippedFrames', 100_000_000],
      ['lastFrameAgeMs', 86_400_000],
      ['sinceStartMs', 600_000],
      ['outputWidth', 7680],
      ['outputHeight', 4320],
      ['maskWidth', 2048],
      ['maskHeight', 2048],
      ['fps', 120],
      ['averageFrameMs', 60_000],
      ['pipelineVersion', 100],
      ['targetFps', 120],
      ['blurWidth', 7680],
      ['blurHeight', 4320],
      ['averageSegmentationMs', 60_000],
      ['averageReadbackMs', 60_000],
      ['averageMaskMs', 60_000],
      ['averageCompositeMs', 60_000],
      ['maxFrameMs', 60_000],
      ['hiddenFrames', 1_000_000],
      ['processedFrames', 1_000_000],
      ['sampleDurationMs', 86_400_000],
    ]) {
      if (Number.isInteger(message?.[field]) && message[field] >= 0 && message[field] <= maximum) {
        diagnostic[field] = message[field];
      }
    }
  }
  for (const field of ['pageHidden', 'video', 'screen', 'placeholderVisible', 'trackMuted', 'trackEnabled']) {
    if (typeof message?.[field] === 'boolean') diagnostic[field] = message[field];
  }
  for (const field of ['peerGeneration', 'effectGeneration', 'operation', 'previousTrack', 'nextTrack', 'trackNumber', 'videoReadyState',
    'ssrc', 'framesEncoded', 'framesSent', 'framesReceived', 'framesDecoded', 'bytesSent', 'bytesReceived', 'packetsLost']) {
    if (Number.isSafeInteger(message?.[field]) && message[field] >= 0) diagnostic[field] = message[field];
  }
  for (const [field, allowed] of Object.entries({ source: ['none', 'camera', 'screen', 'effect'],
    trackState: ['absent', 'live', 'ended'], direction: ['inbound-rtp', 'outbound-rtp'],
    trigger: ['negotiationneeded', 'remote-offer'],
    signalingState: ['stable', 'have-local-offer', 'have-remote-offer', 'have-local-pranswer', 'have-remote-pranswer', 'closed'],
    iceGatheringState: DIAGNOSTIC_ICE_GATHERING_STATES, iceConnectionState: DIAGNOSTIC_ICE_CONNECTION_STATES,
    connectionState: ['new', 'connecting', 'connected', 'disconnected', 'failed', 'closed'],
    mediaPreparation: ['pending', 'granted', 'failed', 'unsupported'],
    errorName: ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'OverconstrainedError', 'AbortError',
      'SecurityError', 'TypeError'] })) {
    if (allowed.includes(message?.[field])) diagnostic[field] = message[field];
  }
  const errorText = cleanDiagnosticText(message?.errorText, 160);
  if (errorText) diagnostic.errorText = errorText;
  return diagnostic;
}

// Duplicate errors must not consume the budget reserved for state changes and stats.
function createDiagnosticLogGate(now = Date.now) {
  let startedAt = now(), count = 0, suppressed = 0;
  const errors = new Set();
  return {
    accept(diagnostic) {
      if (!diagnostic.event) return null;
      if (now() - startedAt >= 60_000) {
        startedAt = now(); count = 0; errors.clear();
      }
      const key = /error|failure/.test(diagnostic.event) ? JSON.stringify([
        diagnostic.event, diagnostic.peerGeneration, diagnostic.state, diagnostic.errorCode, diagnostic.errorText,
      ]) : null;
      if (count >= 100 || (key && errors.has(key))) { suppressed++; return null; }
      if (key) errors.add(key);
      count++;
      const result = { ...diagnostic };
      if (suppressed) { result.suppressedDiagnostics = suppressed; suppressed = 0; }
      return result;
    },
    get suppressed() { return suppressed; },
  };
}

function websocketOriginAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch (_error) {
    return false;
  }
}

// A class session has one call room; the prefix keeps its key apart from the permanent rooms.
const sessionRoomId = sessionId => `session:${sessionId}`;

function createVideoCallSignaling({ server, database, attachUpgrade = true, onSessionPresence = () => {} }) {
  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: MAX_SIGNAL_BYTES });
  const rooms = new Map();

  function presence(callId) {
    const room = rooms.get(callId);
    return { teacher: Boolean(room?.has('teacher')), guest: Boolean(room?.has('guest')) };
  }

  // The lesson page names its participants teacher and student.
  function sessionPresence(sessionId) {
    const { teacher, guest } = presence(sessionRoomId(sessionId));
    return { teacher, student: guest };
  }

  function send(socket, payload) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function roomFor(callId) {
    let room = rooms.get(callId);
    if (!room) {
      room = new Map();
      rooms.set(callId, room);
    }
    return room;
  }

  function closeRoom(callId, code = 4000, reason = 'Звонок завершён.') {
    const room = rooms.get(callId);
    if (!room) return;
    room.forEach(socket => {
      send(socket, { type: 'call-ended' });
      socket.closeCause = 'call-ended';
      socket.close(code, reason);
    });
    rooms.delete(callId);
  }

  function rejectUpgrade(socket, status, message) {
    socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${message}`);
    socket.destroy();
  }

  function handleUpgrade(req, socket, head) {
    let requestUrl;
    try {
      requestUrl = new URL(req.url, `http://${req.headers.host}`);
    } catch (_error) {
      rejectUpgrade(socket, '400 Bad Request', 'Некорректный WebSocket URL.');
      return;
    }
    const callMatch = requestUrl.pathname.match(/^\/ws\/video-calls\/([^/]+)$/);
    const sessionMatch = requestUrl.pathname.match(/^\/ws\/session-calls\/([a-f0-9-]{36})$/i);
    if (!callMatch && !sessionMatch) {
      rejectUpgrade(socket, '404 Not Found', 'WebSocket endpoint не найден.');
      return;
    }
    if (!websocketOriginAllowed(req)) {
      rejectUpgrade(socket, '403 Forbidden', 'Недопустимый Origin.');
      return;
    }

    const role = requestUrl.searchParams.get('role');
    let access = null;
    if (sessionMatch) {
      const session = ['teacher', 'student'].includes(role) && authorizeSession(req, sessionMatch[1], database, role);
      // The student answers the teacher's offers, as the guest of a permanent room does.
      // A group has no peer-to-peer call: it will get its own one.
      if (session && !session.isGroup) {
        access = { callId: sessionRoomId(session.sessionId), role: role === 'teacher' ? 'teacher' : 'guest',
          sessionId: session.sessionId, identity: session.identity };
      }
    } else {
      let callId;
      try {
        callId = decodeURIComponent(callMatch[1]);
      } catch (_error) {
        rejectUpgrade(socket, '400 Bad Request', 'Некорректный идентификатор звонка.');
        return;
      }
      if (role === 'teacher') {
        const user = getAuthenticatedUser(req, database);
        if (user && findOwnedVideoCall(callId, user.id, database)) access = { callId, role, identity: user.id };
      } else if (role === 'guest') {
        const call = findVideoCallByInviteToken(requestUrl.searchParams.get('token'), database);
        if (call?.id === callId) access = { callId, role };
      }
    }
    if (!access) {
      rejectUpgrade(socket, '403 Forbidden', 'Ссылка на видеозвонок недействительна.');
      return;
    }

    webSocketServer.handleUpgrade(req, socket, head, client => {
      client.access = access;
      client.userAgent = cleanDiagnosticText(req.headers['user-agent'], 200);
      client.isAlive = true;
      webSocketServer.emit('connection', client);
    });
  }
  if (attachUpgrade) server.on('upgrade', handleUpgrade);

  webSocketServer.on('connection', socket => {
    const { callId, role, sessionId, identity } = socket.access;
    const peerRole = role === 'teacher' ? 'guest' : 'teacher';
    // A malformed frame (e.g. from a proxy dropping the connection) must not crash the whole server.
    socket.on('error', error => {
      socket.closeCause = 'socket-error';
      socket.closeError = cleanDiagnosticText(error.message, 200);
      socket.terminate();
    });
    const room = roomFor(callId);
    const previous = room.get(role);
    // A second student of the class waits until the first one leaves; the same browser takes over its other tab.
    if (previous?.readyState === WebSocket.OPEN && previous.access.identity !== identity) {
      console.info('[video-call-socket]', JSON.stringify({ callId, role, state: 'rejected', cause: 'occupied',
        userAgent: socket.userAgent }));
      socket.close(4003, 'В звонке уже другой ученик.');
      return;
    }
    if (previous && previous !== socket) {
      previous.closeCause = 'replaced';
      previous.close(4001, 'Участник подключился в другой вкладке.');
    }
    room.set(role, socket);
    socket.connectionId = randomUUID();
    socket.connectedAt = Date.now();
    socket.diagnosticGate = createDiagnosticLogGate();

    console.info('[video-call-socket]', JSON.stringify({
      callId,
      role,
      state: 'open', connectionId: socket.connectionId,
      peerPresent: Boolean(room.get(peerRole)),
      userAgent: socket.userAgent,
    }));

    send(socket, { type: 'connected', role, peerPresent: Boolean(room.get(peerRole)) });
    send(room.get(peerRole), { type: 'peer-joined' });
    if (sessionId) onSessionPresence(sessionId, sessionPresence(sessionId));
    else if (room.get('teacher') && room.get('guest')) markVideoCallStarted(callId, database);

    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', (raw, isBinary) => {
      if (socket.readyState !== WebSocket.OPEN || isBinary || raw.length > MAX_SIGNAL_BYTES) return;
      let message;
      try {
        message = JSON.parse(raw.toString('utf8'));
      } catch (_error) {
        return;
      }
      if (!message || !ALLOWED_MESSAGE_TYPES.has(message.type)) return;
      if (message.type === 'leave') {
        socket.closeCause = message.source === 'pagehide' ? 'pagehide' : 'leave';
        socket.close(1000, 'Участник вышел.');
        return;
      }
      if (message.type === 'diagnostic') {
        const diagnostic = socket.diagnosticGate.accept(sanitizeVideoCallDiagnostic(message));
        if (diagnostic) {
          console.info('[video-call-diagnostic]', JSON.stringify({ callId, role,
            connectionId: socket.connectionId, ...diagnostic }));
        }
        return;
      }
      send(room.get(peerRole), { ...message, from: role });
    });
    socket.on('close', code => {
      console.info('[video-call-socket]', JSON.stringify({ callId, role, state: 'close',
        connectionId: socket.connectionId, closeCode: code,
        cause: socket.closeCause || 'transport-closed', errorText: socket.closeError,
        durationMs: Date.now() - socket.connectedAt,
        suppressedDiagnostics: socket.diagnosticGate.suppressed,
      }));
      if (room.get(role) !== socket) return;
      room.delete(role);
      send(room.get(peerRole), { type: 'peer-left' });
      // closeRoom() may have dropped this room and a rejoin may have started a new one.
      if (room.size === 0 && rooms.get(callId) === room) rooms.delete(callId);
      if (sessionId) onSessionPresence(sessionId, sessionPresence(sessionId));
    });
  });

  const heartbeat = setInterval(() => {
    webSocketServer.clients.forEach(socket => {
      if (!socket.isAlive) {
        socket.closeCause = 'heartbeat-timeout';
        socket.terminate();
        return;
      }
      socket.isAlive = false;
      socket.ping();
    });
  }, 30000);
  heartbeat.unref();

  return { closeRoom, rooms, webSocketServer, handleUpgrade, presence, sessionPresence,
    broadcast(callId, payload) { rooms.get(callId)?.forEach(socket => send(socket, payload)); },
    closeSessionCall(sessionId) { closeRoom(sessionRoomId(sessionId)); },
    // The teacher's identity is their user id; 4004 tells the page not to reconnect.
    closeTeacher(userId, reason) {
      for (const room of rooms.values()) {
        const socket = room.get('teacher');
        if (socket?.access.identity !== userId) continue;
        socket.closeCause = 'revoked';
        socket.close(4004, reason);
      }
    },
  };
}

module.exports = {
  createVideoCallSignaling,
  createDiagnosticLogGate,
  sanitizeVideoCallDiagnostic,
  websocketOriginAllowed,
};
