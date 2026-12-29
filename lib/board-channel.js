'use strict';

const { applyBoardEdit, applyBoardLock, applyBoardView, boardAccess, canEditBoard, checkBoardArea, checkBoardDraft, checkBoardPoint, isBoardShared, validBoardId } = require('./board-store.js');
const { openSockets, send, sendText } = require('./socket-room.js');

const ACTIONS = ['board-edit', 'board-view', 'board-draft', 'board-area', 'board-point', 'board-lock'];
let connections = 0;

// What the people at one board tell each other, in a lesson and on a free board alike.
// `authorized(socket)` tells whether its participant still has access and closes the socket otherwise.
function createBoardChannel({ database, authorized }) {
  // Tells the unfinished work of one participant from another's without revealing who they are.
  function join(socket) { socket.number = ++connections; }

  // What a page that has just connected hears about the board. Nobody shows it while the teacher is away.
  function info(room, { boardId }) {
    const { shared, locked } = boardAccess(boardId, database);
    return shared ? { shared, locked, view: (openSockets(room, 'teacher').length && room.boardView) || null } : undefined;
  }

  function handle(room, socket, action) {
    const { access } = socket;
    const edit = action.type === 'board-edit';
    let message;
    try {
      if (edit) {
        const revision = applyBoardEdit(access, action, database);
        send(socket, { type: 'board-saved', id: action.id, revision });
        message = { type: 'board-changed', revision, changes: action.changes };
      } else if (action.type === 'board-draft') {
        checkBoardDraft(action);
        // The last drafts may still be on their way when the teacher locks the board.
        if (!canEditBoard(access, database)) return;
        message = { type: 'board-draft', author: socket.number, changes: action.changes };
      } else if (action.type === 'board-area') {
        checkBoardArea(access, action);
        // A late move over a sheet that is no longer shown.
        if (room.boardView?.pageId !== action.pageId) return;
        room.boardView.area = action.area;
        message = action;
      } else if (action.type === 'board-point') {
        checkBoardPoint(access, action);
        message = action;
      } else if (action.type === 'board-lock') {
        applyBoardLock(access, action, database);
        message = action;
        send(socket, message);
      } else {
        // The room keeps the view, so the teacher's reloaded page returns to what the class is looking at.
        room.boardView = applyBoardView(access, action, database);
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
    if (!room.boardView && !isBoardShared(access.boardId, database)) return;
    const text = JSON.stringify(message);
    // Passing work comes 20 times a second from everybody. The saved changes that follow it check the viewers.
    const passing = ['board-draft', 'board-area', 'board-point'].includes(message.type);
    for (const viewer of openSockets(room)) if (viewer !== socket && (passing || authorized(viewer))) sendText(viewer, text);
  }

  return { join, info, handle, accepts: action => ACTIONS.includes(action.type) };
}

module.exports = { createBoardChannel };
