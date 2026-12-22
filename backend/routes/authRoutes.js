/**
 * StudySync — authRoutes.js
 * Guest-friendly signed session management (SSDLC)
 */

'use strict';

const express = require('express');
const router  = express.Router();
const { nanoid } = require('nanoid');
const { authMiddleware, signGuestToken } = require('../middleware/authMiddleware');
const { validateDisplayName } = require('../middleware/validators');

function getCookieOptions() {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    sameSite: isProd ? 'none' : 'lax',
    secure: isProd,
    maxAge: 24 * 60 * 60 * 1000
  };
}

function issueGuestSession(req, res, rawName, statusCode = 200) {
  const check = validateDisplayName(rawName);
  if (!check.valid) {
    return res.status(400).json({ success: false, message: check.message });
  }

  const username = check.value;
  const userId = `guest_${nanoid(12)}`;
  const token = signGuestToken({ userId, username });

  res.cookie('studysync_token', token, getCookieOptions());

  return res.status(statusCode).json({
    success: true,
    message: 'Session created',
    data: {
      token,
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
router.post('/logout', (_req, res) => {
  const opts = getCookieOptions();
  res.clearCookie('studysync_token', {
    httpOnly: opts.httpOnly,
    sameSite: opts.sameSite,
    secure: opts.secure
  });
  return res.status(200).json({
    success: true,
    message: 'Logged out successfully'
  });
});

// ── GET /api/auth/me ────────────────────────────────────────────────────────
router.get('/me', authMiddleware, (req, res) => {
  return res.status(200).json({
    success: true,
    data: {
      id: req.user._id,
      username: req.user.username,
      role: req.user.role
    }
  });
});

module.exports = router;
