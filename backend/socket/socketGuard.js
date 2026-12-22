/**
 * StudySync — socketGuard.js
 * Shared socket authorization, membership check, and per-socket rate limiting.
 */

'use strict';

const { normalizeRoomId, checkRoomAccess } = require('../services/roomPersistence');
const { isValidRoomId } = require('../middleware/validators');

const BUCKET_LIMITS = {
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
