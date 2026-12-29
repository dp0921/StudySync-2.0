/**
 * StudySync — roomRoutes.js
 * CO3: RESTful API with Express.js — routing, middleware, HTTP methods, URL params
 * CO4: MongoDB — Room CRUD with server-side membership enforcement
 */

'use strict';

const express = require('express');
const router = express.Router();
const { nanoid } = require('nanoid');
const { authMiddleware } = require('../middleware/authMiddleware');
const { validateRoom, isValidRoomId } = require('../middleware/validators');
const roomPersistence = require('../services/roomPersistence');

function handleRouteError(res, err, fallbackMessage) {
  if (err instanceof roomPersistence.PersistenceUnavailableError) {
    return res.status(503).json({
      success: false,
      message: err.message
    });
  }
  console.error('Room route error:', err.name || 'Error');
  return res.status(500).json({
    success: false,
    message: fallbackMessage || 'Internal server error'
  });
}

// ── GET /api/my-rooms — Get active rooms created by the current user ────────
router.get('/my-rooms', authMiddleware, async (req, res) => {
  try {
    const rooms = await roomPersistence.listUserRooms(req.user._id);
    return res.status(200).json({
      success: true,
      data: rooms
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to retrieve your rooms.');
  }
});

// ── POST /api/create — Create a new study room ──────────────────────────────
router.post('/create', authMiddleware, validateRoom, async (req, res) => {
  try {
    const { subject, topic } = req.body;
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const creatorId = req.user._id;
    const creatorName = req.user.username;

    let room = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const roomId = nanoid(6).toUpperCase();
      try {
        room = await roomPersistence.createRoom({
          roomId,
          subject,
          topic,
          createdBy: creatorId,
          creatorName,
          expiresAt
        });
        break;
      } catch (err) {
        if (err && err.code === 11000 && attempt < 2) continue;
        throw err;
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Room created successfully',
      data: {
        roomId: room.roomId,
        subject: room.subject,
        topic: room.topic,
        creatorName: room.creatorName,
        expiresAt: room.expiresAt
      }
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to create room.');
  }
});

// ── POST /api/join/:roomId — Join an existing active room ───────────────────
router.post('/join/:roomId', authMiddleware, async (req, res) => {
  try {
    const roomId = roomPersistence.normalizeRoomId(req.params.roomId);
    if (!isValidRoomId(roomId)) {
      return res.status(400).json({ success: false, message: 'Invalid room ID format' });
    }

    const room = await roomPersistence.joinRoom({
      roomId,
      userId: req.user._id,
      userName: req.user.username
    });

    if (!room) {
      return res.status(404).json({ success: false, message: 'Room not found or expired' });
    }

    return res.status(200).json({
      success: true,
      message: 'Room joined successfully',
      data: {
        roomId: room.roomId,
        subject: room.subject,
        topic: room.topic,
        participantCount: (room.participants || []).length,
        joinedAs: req.user.username
      }
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to join room.');
  }
});

// ── GET /api/:roomId — Get active room details (members only) ───────────────
router.get('/:roomId', authMiddleware, async (req, res) => {
  try {
    const roomId = roomPersistence.normalizeRoomId(req.params.roomId);
    if (!isValidRoomId(roomId)) {
      return res.status(400).json({ success: false, message: 'Invalid room ID format' });
    }

    const access = await roomPersistence.checkRoomAccess(roomId, req.user._id);
    if (access.status === 'not_found') {
      return res.status(404).json({ success: false, message: 'Room not found or expired' });
    }
    if (access.status === 'forbidden') {
      return res.status(403).json({
        success: false,
        code: 'NOT_A_MEMBER',
        message: 'Join this room first to view its details.'
      });
    }

    const room = access.room;
    return res.status(200).json({
      success: true,
      data: {
        roomId: room.roomId,
        subject: room.subject,
        topic: room.topic,
        creatorName: room.creatorName || 'Unknown',
        expiresAt: room.expiresAt,
        role: require('../socket/socketGuard').roleFor(room,req.user._id),
        participants: (room.participants || []).map((p) => ({
          userName: p.userName,
          joinedAt: p.joinedAt
        })),
        participantCount: (room.participants || []).length,
        messageCount: (room.messages || []).length
      }
    });
  } catch (err) {
    return handleRouteError(res, err, 'Failed to fetch room details.');
  }
});

module.exports = router;
