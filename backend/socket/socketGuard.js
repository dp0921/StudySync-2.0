/**
 * StudySync — socketGuard.js
 * Shared socket authorization, membership check, and per-socket rate limiting.
 */

'use strict';

const { normalizeRoomId, checkRoomAccess, ensurePersistenceAvailable } = require('../services/roomPersistence');
const { isValidRoomId } = require('../middleware/validators');

const BUCKET_LIMITS = {
  drawingQueue: {max:400,windowMs:5000}, writeQueue: {max:110,windowMs:10000},
  chat:     { max: 20,  windowMs: 10_000 },
  notes:    { max: 30,  windowMs: 10_000 },
  drawing:  { max: 400, windowMs: 5_000 },
  boardOps: { max: 30,  windowMs: 10_000 },
  roomOps:  { max: 30,  windowMs: 10_000 }
};

function consumeSocketRateLimit(socket, bucketName) {
  const rule = BUCKET_LIMITS[bucketName];
  if (!rule) return true;

  if (!socket.data.rateBuckets) {
    socket.data.rateBuckets = new Map();
  }
  const now = Date.now();
  const entry = socket.data.rateBuckets.get(bucketName);

  if (!entry || now >= entry.resetAt) {
    socket.data.rateBuckets.set(bucketName, { count: 1, resetAt: now + rule.windowMs });
    return true;
  }

  if (entry.count >= rule.max) {
    return false;
  }

  entry.count += 1;
  return true;
}

/**
 * Verify socket has joined roomId AND userId is an active member in persistence.
 */
async function requireJoinedRoomMember(socket, rawRoomId, { verifyDb = true } = {}) {
  const roomId = normalizeRoomId(rawRoomId);
  if (!isValidRoomId(roomId)) {
    return { ok: false, roomId, error: 'Invalid room ID' };
  }

  if (socket.data.joiningRoom === roomId && socket.data.joiningPromise) {
    await socket.data.joiningPromise.catch(() => {});
  }

  if (!socket.rooms.has(roomId) || !socket.data.authorizedRooms?.has(roomId)) {
    return { ok: false, roomId, error: 'Join the room before accessing room data' };
  }

  if (verifyDb) {
    const access = await checkRoomAccess(roomId, socket.data.userId, 'roomId expiresAt createdBy participants');
    if (access.status === 'not_found') {
      socket.leave(roomId);
      socket.data.authorizedRooms.delete(roomId);
      return { ok: false, roomId, error: 'Room not found or expired' };
    }
    if (access.status === 'forbidden') {
      socket.leave(roomId);
      socket.data.authorizedRooms.delete(roomId);
      return { ok: false, roomId, error: 'Access denied: not a member of this room' };
    }
  }

  return { ok: true, roomId };
}

module.exports = {
  consumeSocketRateLimit,
  requireJoinedRoomMember
};

// Serialize permission decisions and commits together, including asynchronous
// board flushes. This is separate from the persistence queue used inside saves.
const changes = new Map();
const ACCESS_CACHE_TTL_MS = 2000;
const ACCESS_CACHE_EVENTS = new Set(['drawing', 'typing-start', 'typing-stop']);
const roomAccessCache = new Map();

function invalidateRoomAccessCache(roomId) {
  const id = normalizeRoomId(roomId);
  if (id) roomAccessCache.delete(id);
}

async function resolveChangeRoom(id, userId, allowCache) {
  if (allowCache) {
    ensurePersistenceAvailable();
    const cached = roomAccessCache.get(id);
    const now = Date.now();
    if (cached && now - cached.cachedAt < ACCESS_CACHE_TTL_MS && cached.expiresAtMs > now) {
      const uid = String(userId || '');
      const r = cached.room;
      const isMember = Boolean(uid) && (
        r.createdBy === uid ||
        (r.participants || []).some((p) => p.user && p.user.toString() === uid)
      );
      if (isMember) return r;
    }
  }
  const { room } = await checkRoomAccess(id, userId, 'roomId createdBy participants restricted editors expiresAt');
  if (!room) {
    roomAccessCache.delete(id);
    return null;
  }
  roomAccessCache.set(id, {
    room,
    expiresAtMs: new Date(room.expiresAt).getTime(),
    cachedAt: Date.now()
  });
  return room;
}

function roleFor(room, user) {
  const id=String(user);
  if (String(room.createdBy) === id) return 'owner';
  return room.restricted && !(room.editors || []).includes(id) ? 'viewer' : 'editor';
}
function registerChange(socket,event,handler) {
  socket.on(event,(payload,callback)=>{
    const ack=typeof callback==='function'?callback:()=>{};
    const id=normalizeRoomId(typeof payload==='string'?payload:payload?.roomId);
    if (!isValidRoomId(id)) return ack({ok:false,error:'Invalid room ID'});
    if (!consumeSocketRateLimit(socket,event==='drawing'?'drawingQueue':'writeQueue'))
      return ack({ok:false,error:'Rate limit exceeded. Please slow down.'});
    const prior=changes.get(id)||Promise.resolve();
    const work=prior.then(async()=>{
      const check=await requireJoinedRoomMember(socket,id,{verifyDb:false});
      if (!check.ok || socket.connected===false) return ack({ok:false,error:check.error||'Disconnected'});
      const room=await resolveChangeRoom(id,socket.data.userId,ACCESS_CACHE_EVENTS.has(event));
      if (!room) return ack({ok:false,error:'Room unavailable or expired'});
      const role=roleFor(room,socket.data.userId);
      if (role==='viewer' || (['clear-board','set-role'].includes(event) && role!=='owner'))
        return ack({ok:false,denied:true,error:role==='viewer'?'Viewer access is read only':'Owner permission required'});
      return handler(payload,ack,room);
    }).catch(()=>ack({ok:false,error:'Unable to verify or save this change'}))
      .finally(()=>{if(changes.get(id)===work) changes.delete(id);});
    changes.set(id,work);
    return work;
  });
}
module.exports.roleFor=roleFor;
module.exports.registerChange=registerChange;
module.exports.invalidateRoomAccessCache=invalidateRoomAccessCache;
module.exports.pendingChanges=()=>Promise.all([...changes.values()]);
