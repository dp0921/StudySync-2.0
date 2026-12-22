/**
 * StudySync — whiteboardHandler.js
 * Real-time whiteboard streaming with batched incremental DB persistence,
 * membership verification, stroke validation, rate limiting, and explicit DB failure handling.
 */

'use strict';

const {
  normalizeRoomId,
  ensurePersistenceAvailable,
  enqueueRoomOp,
  sanitizeStroke,
  findActiveRoom,
  getWhiteboardState,
  appendWhiteboardStrokes,
  undoWhiteboardStroke,
  moveWhiteboardStrokeGroup,
  updateWhiteboardStrokeGroup,
  deleteWhiteboardStrokeGroup,
  clearWhiteboard,
  PersistenceUnavailableError
} = require('../services/roomPersistence');
const { consumeSocketRateLimit, requireJoinedRoomMember } = require('./socketGuard');

const FLUSH_DELAY_MS = 250;
const MAX_BATCH_SIZE = 100;

const pendingBuffers = new Map();
const flushTimers = new Map();
const roomExpiryCache = new Map();

function clearFlushTimer(roomId) {
  const timer = flushTimers.get(roomId);
  if (timer) {
    clearTimeout(timer);
    flushTimers.delete(roomId);
  }
}

async function ensureActiveRoomCached(roomId) {
  const cachedExpiry = roomExpiryCache.get(roomId);
  if (cachedExpiry && Date.now() < cachedExpiry) {
    ensurePersistenceAvailable();
    return true;
  }
  const room = await findActiveRoom(roomId, 'expiresAt');
  if (!room) {
    roomExpiryCache.delete(roomId);
    return false;
  }
  roomExpiryCache.set(roomId, new Date(room.expiresAt).getTime());
  return true;
}

async function flushPendingInternal(roomId) {
  clearFlushTimer(roomId);
  const batch = pendingBuffers.get(roomId);
  if (!batch || batch.length === 0) {
    pendingBuffers.delete(roomId);
    return { ok: true, count: 0 };
  }
  pendingBuffers.delete(roomId);

  const result = await appendWhiteboardStrokes({ roomId, strokes: batch });
  if (!result.ok && result.notFound) {
    roomExpiryCache.delete(roomId);
  }
  return result;
}

function flushRoom(roomId) {
  const id = normalizeRoomId(roomId);
  if (!id) return Promise.resolve({ ok: true, count: 0 });
  return enqueueRoomOp(id, () => flushPendingInternal(id));
}

async function flushAllRooms() {
  const roomIds = new Set([...pendingBuffers.keys(), ...flushTimers.keys()]);
  await Promise.all([...roomIds].map((id) => flushRoom(id).catch(() => {})));
}

function scheduleFlush(io, socket, roomId) {
  clearFlushTimer(roomId);
  const timer = setTimeout(() => {
    flushRoom(roomId)
      .then((res) => {
        if (res && !res.ok) {
          io.to(roomId).emit('whiteboard-error', {
            roomId,
            message: res.error || 'Failed to save whiteboard strokes'
          });
        }
      })
      .catch((err) => {
        const message = err instanceof PersistenceUnavailableError
          ? err.message
          : 'Failed to save whiteboard strokes';
        socket.emit('whiteboard-error', { roomId, message });
      });
  }, FLUSH_DELAY_MS);
  flushTimers.set(roomId, timer);
}

function whiteboardHandler(io, socket) {
  socket.on('get-whiteboard-state', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'roomOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      await enqueueRoomOp(check.roomId, async () => {
        await flushPendingInternal(check.roomId);
        const state = await getWhiteboardState(check.roomId);
        if (!state) {
          roomExpiryCache.delete(check.roomId);
          const error = 'Room not found or expired';
          socket.emit('whiteboard-error', { roomId: check.roomId, message: error });
          ack?.({ ok: false, error });
          return;
        }
        socket.emit('whiteboard-state', state.strokes);
        ack?.({ ok: true, strokes: state.strokes, version: state.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to load whiteboard state';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('drawing', async (data, ack) => {
    if (!consumeSocketRateLimit(socket, 'drawing')) {
      const error = 'Drawing rate limit exceeded. Please slow down.';
      socket.emit('whiteboard-error', { roomId: data?.roomId, message: error });
      ack?.({ ok: false, error });
      return;
    }

    try {
      const check = await requireJoinedRoomMember(socket, data?.roomId, { verifyDb: false });
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      const active = await ensureActiveRoomCached(check.roomId);
      if (!active) {
        const error = 'Room not found or expired';
        socket.emit('whiteboard-error', { roomId: check.roomId, message: error });
        ack?.({ ok: false, error });
        return;
      }

      const stroke = sanitizeStroke(data);
      if (!stroke) {
        ack?.({ ok: false, error: 'Invalid stroke payload' });
        return;
      }

      if (!pendingBuffers.has(check.roomId)) {
        pendingBuffers.set(check.roomId, []);
      }
      const buf = pendingBuffers.get(check.roomId);
      buf.push(stroke);

      socket.to(check.roomId).emit('draw-update', stroke);

      if (buf.length >= MAX_BATCH_SIZE) {
        const flushRes = await flushRoom(check.roomId);
        if (!flushRes.ok) {
          socket.emit('whiteboard-error', { roomId: check.roomId, message: flushRes.error });
          ack?.(flushRes);
          return;
        }
      } else {
        scheduleFlush(io, socket, check.roomId);
      }

      ack?.({ ok: true, buffered: true });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to save drawing';
      socket.emit('whiteboard-error', { roomId: data?.roomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('stroke-end', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      const res = await flushRoom(check.roomId);
      if (!res.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
      }
      ack?.(res);
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to persist stroke';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('undo-stroke', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      await enqueueRoomOp(check.roomId, async () => {
        await flushPendingInternal(check.roomId);
        const res = await undoWhiteboardStroke(check.roomId);
        if (!res.ok) {
          roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        if (res.changed) {
          io.to(check.roomId).emit('whiteboard-state', res.strokes);
        }
        ack?.({ ok: true, changed: res.changed, strokes: res.strokes, version: res.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to undo stroke';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('move-stroke', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      await enqueueRoomOp(check.roomId, async () => {
        await flushPendingInternal(check.roomId);
        const res = await moveWhiteboardStrokeGroup({
          roomId: check.roomId,
          strokeId: payload?.strokeId,
          dx: payload?.dx,
          dy: payload?.dy
        });
        if (!res.ok) {
          if (res.notFound) roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        if (res.changed) {
          socket.to(check.roomId).emit('whiteboard-state', res.strokes);
        }
        ack?.({ ok: true, changed: res.changed, strokes: res.strokes, version: res.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to move item';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('update-stroke', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      await enqueueRoomOp(check.roomId, async () => {
        await flushPendingInternal(check.roomId);
        const res = await updateWhiteboardStrokeGroup({
          roomId: check.roomId,
          strokeId: payload?.strokeId,
          strokes: payload?.strokes
        });
        if (!res.ok) {
          if (res.notFound) roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        if (res.changed) {
          socket.to(check.roomId).emit('whiteboard-state', res.strokes);
        }
        ack?.({ ok: true, changed: res.changed, strokes: res.strokes, version: res.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to update item';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('delete-stroke', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      await enqueueRoomOp(check.roomId, async () => {
        await flushPendingInternal(check.roomId);
        const res = await deleteWhiteboardStrokeGroup({
          roomId: check.roomId,
          strokeId: payload?.strokeId
        });
        if (!res.ok) {
          if (res.notFound) roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        io.to(check.roomId).emit('whiteboard-state', res.strokes);
        ack?.({ ok: true, changed: res.changed, strokes: res.strokes, version: res.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to delete item';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  socket.on('clear-board', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'boardOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('whiteboard-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      clearFlushTimer(check.roomId);
      pendingBuffers.delete(check.roomId);

      await enqueueRoomOp(check.roomId, async () => {
        clearFlushTimer(check.roomId);
        pendingBuffers.delete(check.roomId);
        const res = await clearWhiteboard(check.roomId);
        if (!res.ok) {
          roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        io.to(check.roomId).emit('board-cleared');
        ack?.({ ok: true, version: res.version });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to clear board';
      socket.emit('whiteboard-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });
}

whiteboardHandler.flushRoom = flushRoom;
whiteboardHandler.flushAllRooms = flushAllRooms;

module.exports = whiteboardHandler;
