/**
 * StudySync — chatHandler.js
 * CO2: Event-driven real-time chat — messages and typing indicators
 * CO4: Messages are persisted to MongoDB (Room.messages[]) with membership enforcement and rate limiting
 */

'use strict';

const { authorId } = require('../services/sessions');
const { nanoid } = require('nanoid');
const {
  normalizeRoomId,
  getChatHistory,
  appendChatMessage,
  PersistenceUnavailableError
} = require('../services/roomPersistence');
const { consumeSocketRateLimit, requireJoinedRoomMember } = require('./socketGuard');

const MAX_HISTORY = 200;
const MAX_MESSAGE_LENGTH = 500;

function chatHandler(io, socket) {
  // ── Send full chat history to authorized room member ────────────────────
  socket.on('get-chat-history', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'roomOps')) {
      ack?.({ ok: false, error: 'Rate limit exceeded. Please slow down.' });
      return;
    }

    const rawRoomId = typeof payload === 'string' ? payload : payload?.roomId;
    try {
      const check = await requireJoinedRoomMember(socket, rawRoomId);
      if (!check.ok) {
        socket.emit('chat-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      const history = await getChatHistory(check.roomId);
      if (!history) {
        const error = 'Room not found or expired';
        socket.emit('chat-error', { roomId: check.roomId, message: error });
        ack?.({ ok: false, error });
        return;
      }
      socket.emit('chat-history', history);
      ack?.({ ok: true, messages: history });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to load chat history';
      socket.emit('chat-error', { roomId: rawRoomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  // ── New message (validated, rate-limited, and persisted before broadcast)
  require('./socketGuard').registerChange(socket,'send-message', async (payload, ack) => {
    if (!consumeSocketRateLimit(socket, 'chat')) {
      const error = 'Too many messages. Please slow down.';
      socket.emit('chat-error', { roomId: payload?.roomId, message: error });
      ack?.({ ok: false, error });
      return;
    }

    try {
      const check = await requireJoinedRoomMember(socket, payload?.roomId);
      if (!check.ok) {
        socket.emit('chat-error', { roomId: check.roomId, message: check.error });
        ack?.({ ok: false, error: check.error });
        return;
      }

      const rawText = payload?.message?.message;
      if (typeof rawText !== 'string' || !rawText.trim()) {
        ack?.({ ok: false, error: 'Non-empty message is required' });
        return;
      }
      const trimmed = rawText.trim();
      if (trimmed.length > MAX_MESSAGE_LENGTH) {
        ack?.({ ok: false, error: `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters` });
        return;
      }

      const verifiedUserName = socket.data.username || 'Guest';
      const msg = {
        id:        nanoid(8),
        userName:  verifiedUserName,
        authorId: authorId(check.roomId, socket.data.userId),
        message:   trimmed,
        timestamp: new Date().toISOString()
      };

      const res = await appendChatMessage({
        roomId: check.roomId,
        message: msg,
        maxHistory: MAX_HISTORY
      });
      if (!res.ok) {
        socket.emit('chat-error', { roomId: check.roomId, message: res.error });
        ack?.({ ok: false, error: res.error });
        return;
      }

      io.to(check.roomId).emit('receive-message', msg);
      ack?.({ ok: true, message: msg });
    } catch (err) {
      const message = err instanceof PersistenceUnavailableError
        ? err.message
        : 'Failed to save message';
      socket.emit('chat-error', { roomId: payload?.roomId, message });
      ack?.({ ok: false, error: message });
    }
  });

  // ── Typing started ──────────────────────────────────────────────────────
  require('./socketGuard').registerChange(socket,'typing-start', (payload) => {
    const roomId = normalizeRoomId(payload?.roomId);
    if (!roomId || !socket.rooms.has(roomId) || !socket.data.authorizedRooms?.has(roomId)) return;
    const userName = socket.data.username || 'Guest';
    socket.to(roomId).emit('user-typing', userName);
  });

  // ── Typing stopped ──────────────────────────────────────────────────────
  require('./socketGuard').registerChange(socket,'typing-stop', (payload) => {
    const roomId = normalizeRoomId(payload?.roomId);
    if (!roomId || !socket.rooms.has(roomId) || !socket.data.authorizedRooms?.has(roomId)) return;
    const userName = socket.data.username || 'Guest';
    socket.to(roomId).emit('user-stopped-typing', userName);
  });
}

module.exports = chatHandler;
