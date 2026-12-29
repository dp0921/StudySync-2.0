/**
 * StudySync — authRoutes.js
 * Guest-friendly signed session management (SSDLC)
 */

'use strict';

const express = require('express');
const router  = express.Router();
const { nanoid } = require('nanoid');
const { authMiddleware, signGuestToken, verifyToken } = require('../middleware/authMiddleware');
const { validateDisplayName } = require('../middleware/validators');

const sessions = require('../services/sessions');
router.use((_req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

function issueGuestSession(req, res, rawName, statusCode = 200) {
  const check = validateDisplayName(rawName);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }

  const username = check.value;
  const userId = `guest_${nanoid(12)}`;
  const token = signGuestToken({ userId, username });



  return res.status(statusCode).json({
    success: true,
    message: 'Session created',
    data: {
      token,
      expiresAt: verifyToken(token).exp * 1000,
      user: {
        id: userId,
        username
      }
    }
  });
}

// ── POST /api/auth/guest — Create a signed guest session ────────────────────
router.post('/guest', (req, res) => {
  return issueGuestSession(req, res, req.body?.displayName || req.body?.username, 201);
});

// ── POST /api/auth/register — Backward-compatible alias for guest session ───
router.post('/register', (req, res) => {
  return issueGuestSession(req, res, req.body?.username || req.body?.displayName, 201);
});

// ── POST /api/auth/login — Backward-compatible alias for guest session ──────
router.post('/login', (req, res) => {
  return issueGuestSession(
    req,
    res,
    req.body?.emailOrUsername || req.body?.displayName || req.body?.username,
    200
  );
});

// ── POST /api/auth/logout ───────────────────────────────────────────────────
router.post('/logout', authMiddleware, async (req, res) => {
  try {
    await sessions.revoke(req.session);
    res.json({ success: true });
  } catch (_) {
    res.status(503).json({ success: false, message: 'Logout failed. Retry when online.' });
  }
});

router.post('/ticket', authMiddleware, (req, res) => {
  if (!req.headers.origin) return res.status(403).json({ success: false });
  const ticket = sessions.issueTicket(req.session, req.headers.origin);
  res.json({ success: true, data: { ticket, userId: req.user._id } });
});

// ── GET /api/auth/me ────────────────────────────────────────────────────────
router.get('/me', authMiddleware, (req, res) => {
  return res.status(200).json({
    success: true,
    data: {
      id: req.user._id,
      expiresAt: req.session.exp * 1000,
      username: req.user.username,
      role: req.user.role
    }
  });
});

module.exports = router;
