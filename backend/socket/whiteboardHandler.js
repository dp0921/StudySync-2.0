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

const {authorId}=require('../services/sessions');
const {registerChange,pendingChanges}=require('./socketGuard');
const {publish}=require('./collaboration');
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

// The room queue owns this buffer. Remove only confirmed writes.
async function flushPendingInternal(roomId) {
  clearFlushTimer(roomId);
  const entry = pendingBuffers.get(roomId);
  if (!entry) return { ok: true, count: 0 };
  const { io, strokes } = entry;
  let result;
  try {
    result = await appendWhiteboardStrokes({ roomId, strokes });
    if (!result.ok) throw new Error(result.error);
    if (entry.failed || result.count !== strokes.length) {
      const snapshot = await getWhiteboardState(roomId);
      if (!snapshot) throw new Error('Room expired');
      io.to(roomId).emit('whiteboard-state', snapshot.strokes);
    }
    clearTimeout(entry.expiryTimer);
    pendingBuffers.delete(roomId);
    io.to(roomId).emit('board-sync', { pending: false });
    return result;
  } catch (err) {
    entry.failed = true;
    if (!entry.expiryTimer) {
      entry.expiryTimer = setTimeout(() => {
        if (pendingBuffers.get(roomId) === entry) {
          pendingBuffers.delete(roomId);
          roomExpiryCache.delete(roomId);
        }
      }, Math.max(0, roomExpiryCache.get(roomId) - Date.now()));
      entry.expiryTimer.unref();
    }
    io.to(roomId).emit('whiteboard-error', { roomId, message: 'Board not saved. Retry sync.' });
    if (result?.notFound || Date.now() >= roomExpiryCache.get(roomId)) {
      pendingBuffers.delete(roomId);
      roomExpiryCache.delete(roomId);
    }
    throw err;
  }
}

function flushRoom(roomId) {
  const id = normalizeRoomId(roomId);
  if (!id) return Promise.resolve({ ok: true, count: 0 });
  return enqueueRoomOp(id, () => flushPendingInternal(id));
}

async function flushAllRooms() {
  await pendingChanges();
  await Promise.all([...dispatch.values()]);
  const roomIds = new Set([...pendingBuffers.keys(), ...flushTimers.keys()]);
  const results = await Promise.allSettled([...roomIds].map(flushRoom));
  if (results.some(r => r.status === 'rejected')) throw new Error('Uncommitted board writes');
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

// Preserve packet order across asynchronous membership checks. The inner
// persistence queue also coordinates timer and disconnect flushes.
const dispatch = new Map();
function whiteboardHandler(io, socket) {
  function ordered(event, handler) {
    const listen=event==='get-whiteboard-state'?socket.on.bind(socket):registerChange.bind(null,socket);
    listen(event, (payload, callback) => {
      const ack = typeof callback === 'function' ? callback : undefined;
      const id = normalizeRoomId(typeof payload === 'string' ? payload : payload?.roomId);
      if (!socket.rooms.has(id) && socket.data.joiningRoom !== id) {
        return handler(payload, ack);
      }
      const previous = dispatch.get(id) || Promise.resolve();
      const work = previous.then(() => handler(payload, ack)).catch(() => {
        ack?.({ ok: false, error: 'Board operation failed' });
      }).finally(() => {
        if (dispatch.get(id) === work) dispatch.delete(id);
      });
      dispatch.set(id, work);
      return work;
    });
  }

  const {figureState,previewConcept} = require('../services/roomPersistence');
  registerChange(socket,'preview-concept',async (request,ack,room)=>{
    socket.data.mapPreview=null;
    if (!consumeSocketRateLimit(socket,'boardOps')) return ack({ok:false,error:'Please slow down'});
    try {
      const grant=request.grant;
      const record=require('../services/generation').verify(grant,socket.data.userId,room.roomId,request.base);
      if (grant!==undefined && (!record || request.target)) return ack({ok:false,error:'Selection expired. Generate again.'});
      const result=await previewConcept(room.roomId,request,record?.version);
      const ticket=require('node:crypto').randomUUID();
      socket.data.mapPreview={...result,grant,ticket,roomId:room.roomId,until:Date.now()+120000};
      ack({ok:true,...result,ticket});
    } catch(e) {
      ack({ok:false,error:e.message.startsWith('Line ') || e.message.startsWith('Figures changed') ||
        e.message.startsWith('Choose ') || e.message.startsWith('Room limit')?e.message:'Unable to preview this map.'});
    }
  });
  ordered('figure-edit', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket,'boardOps')) return ack?.({ok:false,error:'Please slow down'});
    try {
      const check = await requireJoinedRoomMember(socket,payload?.roomId);
      if (!check.ok) return ack?.({ok:false,error:check.error});
      const id = check.roomId;
      await enqueueRoomOp(id,async () => {
        await flushPendingInternal(id);
        let prepared=null,sourceVersion;
        if (payload.action==='concept') {
          const draft=socket.data.mapPreview;
          socket.data.mapPreview=null;
          if (!draft || draft.roomId!==id || draft.ticket!==payload.ticket ||
              draft.base!==payload.base || draft.until<Date.now()) {
            return ack({ok:false,error:'Preview expired or changed. Preview again.'});
          }
          if (draft.grant) {
            const record=require('../services/generation').verify(draft.grant,socket.data.userId,id,draft.base,true);
            if (!record) return ack({ok:false,error:'Selection expired. Generate again.'});
            sourceVersion=record.version;
          }
          prepared=draft.figure;
        }
        const {strokes,...state} = await figureState(id,{...payload,actor:authorId(id,socket.data.userId)},prepared,sourceVersion);
        if (!state.ok) return ack?.(state);
        if (strokes) io.to(id).emit('whiteboard-state',strokes);
        io.to(id).emit('figure-state',state);
        if (['remove','undo','rename','concept'].includes(payload.action)) await publish(io,id);
        ack?.({ok:true});
      });
    } catch { ack?.({ok:false,error:'Figure save failed. Check connection.'}); }
  });

  ordered('get-whiteboard-state', async (payload, ack) => {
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
        socket.emit('figure-state',await figureState(check.roomId));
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

  ordered('drawing', async (data, ack) => {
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

      stroke.authorId=authorId(check.roomId,socket.data.userId);
      stroke.strokeId ||= require('node:crypto').randomUUID();
      stroke.segmentId ||= require('node:crypto').randomUUID();
      await enqueueRoomOp(check.roomId, async () => {
        const id = check.roomId;
        if (pendingBuffers.get(id)?.failed) await flushPendingInternal(id);
        const current = pendingBuffers.get(id) || { io, strokes: [] };
        if (!current.strokes.some(item => item.segmentId === stroke.segmentId)) {
          if (!current.strokes.length) io.to(id).emit('board-sync', { pending: true });
          current.strokes.push(stroke);
          pendingBuffers.set(id, current);
          socket.to(id).emit('draw-update', stroke);
        }
        if (current.strokes.length >= MAX_BATCH_SIZE) await flushPendingInternal(id);
        else scheduleFlush(io, socket, id);
        ack?.({ ok: true, buffered: true, segmentId: stroke.segmentId });
      });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to save drawing';
      socket.emit('whiteboard-error', { roomId: data?.roomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  ordered('stroke-end', async (payload, ack) => {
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

  ordered('undo-stroke', async (payload, ack) => {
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
        const res = await undoWhiteboardStroke(check.roomId,authorId(check.roomId,socket.data.userId));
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

  ordered('move-stroke', async (payload, ack) => {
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
          actor:authorId(check.roomId,socket.data.userId),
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

  ordered('update-stroke', async (payload, ack) => {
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
          actor:authorId(check.roomId,socket.data.userId),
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

  ordered('delete-stroke', async (payload, ack) => {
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

  ordered('clear-board', async (payload, ack) => {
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
        const res = await clearWhiteboard(check.roomId);
        if (!res.ok) {
          roomExpiryCache.delete(check.roomId);
          socket.emit('whiteboard-error', { roomId: check.roomId, message: res.error });
          ack?.(res);
          return;
        }
        console.info(JSON.stringify({event:'board-clear',actorRole:'owner',at:new Date().toISOString()}));
        io.to(check.roomId).emit('board-cleared');
        await publish(io,check.roomId);
        io.to(check.roomId).emit('figure-state',await figureState(check.roomId));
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
