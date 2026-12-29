/**
 * StudySync — notesHandler.js
 * Durable, versioned collaborative notes with membership enforcement, validation, and rate limiting.
 */

'use strict';

const {
  getRoomNotes,
  updateRoomNotes,
  PersistenceUnavailableError
} = require('../services/roomPersistence');
const { consumeSocketRateLimit, requireJoinedRoomMember } = require('./socketGuard');

const MAX_NOTES_LENGTH = 200_000;

function notesHandler(io, socket) {
  // Send current notes and version when authorized member joins or reconnects
  socket.on('get-notes', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'roomOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('notes-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      const data = await getRoomNotes(check.roomId);
      if (!data) {
        const error = 'Room not found or expired';
        socket.emit('notes-error', { roomId: check.roomId, message: error });
        ack?.({ ok: false, error });
        return;
      }
      socket.emit('notes-sync', data);
      ack?.({ ok: true, ...data });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to load notes';
      socket.emit('notes-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  // Persist updated notes with optimistic concurrency check (baseVersion)
  require('./socketGuard').registerChange(socket,'update-notes', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'notes')) {
      const error = 'Too many note updates. Please slow down.';
      socket.emit('notes-error', { roomId: payload?.roomId, message: error });
      ack?.({ ok: false, error });
      return;
    }

    try {
      const check = await requireJoinedRoomMember(socket, payload?.roomId);
      if (!check.ok) {
        socket.emit('notes-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      if (typeof payload?.notes !== 'string') {
        const error = 'Notes payload must be a string';
        socket.emit('notes-error', { roomId: check.roomId, message: error });
        ack?.({ ok: false, error });
        return;
      }

      if (payload.notes.length > MAX_NOTES_LENGTH) {
        const error = 'Notes exceed maximum allowed size';
        socket.emit('notes-error', { roomId: check.roomId, message: error });
        ack?.({ ok: false, error });
        return;
      }

      // Only standalone references outside fenced code are active.
      let fenced=false, count=0;
      for (const line of payload.notes.split(/\r?\n/)) {
        if (line.trim().startsWith('```')) fenced=!fenced;
        const ref=!fenced && /^\[\[figure:([A-Z0-9_-]{6}):[a-f0-9-]{36}\]\]$/.exec(line.trim());
        if (ref && (ref[1]!==check.roomId || ++count>32)) {
          const error='Use up to 32 figure links from this room only.';
          socket.emit('notes-error',{roomId:check.roomId,message:error});
          return ack?.({ok:false,error});
        }
      }
      const result = await updateRoomNotes({
        roomId: check.roomId,
        notes: payload.notes,
        baseVersion: payload.baseVersion
      });

      if (!result.ok) {
        if (result.stale) {
          socket.emit('notes-sync', {
            notes: result.notes,
            version: result.version
          });
        }
        socket.emit('notes-error', {
          roomId: check.roomId,
          message: result.error,
          stale: !!result.stale
        });
        ack?.({
          ok: false,
          stale: !!result.stale,
          notFound: !!result.notFound,
          notes: result.notes,
          version: result.version,
          error: result.error
        });
        return;
      }

      socket.to(check.roomId).emit('notes-updated', {
        notes: result.notes,
        version: result.version
      });
      ack?.({
        ok: true,
        notes: result.notes,
        version: result.version
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to save notes';
      socket.emit('notes-error', { roomId: payload?.roomId, message });
      ack?.({ ok: false, error: message });
    }
  });
}

module.exports = notesHandler;
