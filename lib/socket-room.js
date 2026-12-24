'use strict';

const { WebSocket } = require('ws');

// A room is a Map of sockets by participant; every socket carries its `access` with the participant's role.
function sendText(socket, text) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(text);
}
const send = (socket, payload) => sendText(socket, JSON.stringify(payload));
const openSockets = (room, role) => [...room.values()].filter(socket => socket.readyState === WebSocket.OPEN && (!role || socket.access.role === role));

// Browsers name the page that opens a socket; only our own pages may.
function isSameOrigin(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}
function refuseUpgrade(socket) {
  socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
}

module.exports = { isSameOrigin, openSockets, refuseUpgrade, send, sendText };
