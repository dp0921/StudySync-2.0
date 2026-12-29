/**
 * StudySync — socketHandler.js
 * CO2: Node.js event-driven architecture — main Socket.io orchestrator
 * Enforces server-side room membership on join-room and delegates sub-handlers.
 */

'use strict';

const chatHandler       = require('./chatHandler');
const notesHandler      = require('./notesHandler');
const whiteboardHandler = require('./whiteboardHandler');
const { consumeSocketRateLimit } = require('./socketGuard');
const { isValidRoomId } = require('../middleware/validators');
const {
  checkRoomAccess,
  normalizeRoomId,
  PersistenceUnavailableError
} = require('../services/roomPersistence');

// In-memory active socket presence — Maps roomId → Set of { socketId, userName }
const rooms = new Map();
const { bindSession, authorId } = require('../services/sessions');

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, new Set());
  return rooms.get(roomId);
}

function getParticipantList(roomSet) {
  return [...roomSet];
}

function socketHandler(io) {
  io.on('connection', (socket) => {
    bindSession(socket, socket.data.session);
    if (!socket.connected) return;
    socket.data.authorizedRooms = new Set();
    console.log(`🔌 Socket connected: ${socket.id} (${socket.data.username})`);

    // ── JOIN ROOM (Membership enforced against DB) ────────────────────────
    socket.on('join-room', (payload, ack) => {
      if (!consumeSocketRateLimit(socket, 'roomOps')) {
        ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
        return;
      }

      const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
      const roomId = normalizeRoomId(rawRoomId);
      if (!isValidRoomId(roomId)) {
        const message = 'Invalid room ID';
        socket.emit('join-error', { roomId, message });
        ack?.({ ok: false, error: message });
        return;
      }

      const joinPromise = (async () => {
        try {
          const access = await checkRoomAccess(roomId, socket.data.userId, 'roomId expiresAt createdBy participants');
          if (access.status === 'not_found') {
            const message = 'Room not found or expired';
            socket.emit('join-error', { roomId, message });
            ack?.({ ok: false, error: message });
            return;
          }
          if (access.status === 'forbidden') {
            const message = 'Membership required: join the room before connecting';
            socket.emit('join-error', { roomId, code: 'NOT_A_MEMBER', message });
            ack?.({ ok: false, code: 'NOT_A_MEMBER', error: message });
            return;
          }

          const userName = socket.data.username || 'Guest';

          if (socket.data.roomId && socket.data.roomId !== roomId) {
            handleLeave(socket, io, socket.data.roomId, userName);
          }

          if (!socket.connected) return;
          socket.join(roomId);
          socket.data.authorizedRooms.add(roomId);

          const roomSet = getRoom(roomId);
          if (socket.data.participant) {
            roomSet.delete(socket.data.participant);
          }
          const ownAuthorId = authorId(roomId, socket.data.userId);
          const participant = { socketId: socket.id, userName, authorId: ownAuthorId };
          roomSet.add(participant);

          socket.data.roomId = roomId;
          socket.data.participant = participant;

          const participants = getParticipantList(roomSet);
          socket.emit('join-success', { roomId, participants, ownAuthorId });
          socket.to(roomId).emit('user-joined', {
            userName,
            participantCount: participants.length
          });
          io.to(roomId).emit('participants-update', participants);
          ack?.({ ok: true, roomId, participants, ownAuthorId });
          require('./collaboration').publish(io,roomId).catch(()=>{});
        } catch (err) {
          const message = err instanceof PersistenceUnavailableError
            ? err.message
            : 'Failed to join room';
          socket.emit('join-error', { roomId, message });
          ack?.({ ok: false, error: message });
        } finally {
          if (socket.data.joiningRoom === roomId) {
            socket.data.joiningRoom = null;
            socket.data.joiningPromise = null;
          }
        }
      })();

      socket.data.joiningRoom = roomId;
      socket.data.joiningPromise = joinPromise;
    });

    // ── LEAVE ROOM ────────────────────────────────────────────────────────
    socket.on('leave-room', (payload) => {
      const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
      const roomId = normalizeRoomId(rawRoomId);
      const userName = socket.data.username || 'Guest';
      if (roomId) {
        whiteboardHandler.flushRoom(roomId).catch(() => {});
      }
      handleLeave(socket, io, roomId, userName);
    });

    // ── DISCONNECT ────────────────────────────────────────────────────────
    socket.on('disconnect', () => {
      const { roomId, username, participant } = socket.data;
      const userName = username || 'Guest';

      if (roomId) {
        whiteboardHandler.flushRoom(roomId).catch(() => {});
      }

      if (roomId && participant) {
        const roomSet = rooms.get(roomId);
        if (roomSet) {
          roomSet.delete(participant);
          const participants = getParticipantList(roomSet);
          io.to(roomId).emit('user-left', { userName, participantCount: participants.length });
          io.to(roomId).emit('participants-update', participants);
          if (participants.length === 0) {
            rooms.delete(roomId);
          }
        }
      }
      socket.data.authorizedRooms?.clear();
    });

    // ── Delegate feature events to sub-handlers ───────────────────────────
    require('./collaboration').attach(io,socket);
    chatHandler(io, socket);
    notesHandler(io, socket);
    whiteboardHandler(io, socket);
  });
}

function handleLeave(socket, io, roomId, userName) {
  if (!roomId) return;
  socket.leave(roomId);
  socket.data.authorizedRooms?.delete(roomId);
  const room = rooms.get(roomId);
  if (room) {
    room.forEach((p) => {
      if (p.socketId === socket.id) room.delete(p);
    });
    const participants = getParticipantList(room);
    io.to(roomId).emit('user-left', { userName, participantCount: participants.length });
    io.to(roomId).emit('participants-update', participants);
    if (participants.length === 0) rooms.delete(roomId);
  }
  if (socket.data.roomId === roomId) {
    socket.data.roomId = null;
    socket.data.participant = null;
  }
}

module.exports = socketHandler;
