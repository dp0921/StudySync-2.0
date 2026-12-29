/**
 * StudySync — authMiddleware.js
 * Signed guest-session JWT authentication (SSDLC)
 */

'use strict';

const crypto = require('crypto');
const jwt    = require('jsonwebtoken');

let ephemeralDevSecret = null;

function getJwtSecret() {
  const configured = process.env.JWT_SECRET && process.env.JWT_SECRET.trim();
  if (configured) {
    return configured;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET environment variable is required in production');
  }
  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSecret;
}

const sessions = require('../services/sessions');

function signGuestToken({ userId, username }) {
  return jwt.sign(
    {
      sub: String(userId),
      username: String(username),
      role: 'guest'
    },
    getJwtSecret(),
    { expiresIn: '24h' }
  );
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, getJwtSecret());
    if (!payload || !payload.sub || !payload.username) return null;
    return payload;
  } catch (_) {
    return null;
  }
}

async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const payload = header.startsWith('Bearer ') && verifyToken(header.slice(7));
  let valid;
  try { valid = await sessions.active(payload); }
  catch (_) { return res.status(503).json({ success: false, message: 'Session store unavailable' }); }
  if (!valid) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please enter a display name.'
    });
  }

  req.session = payload;
  req.user = {
    _id: payload.sub,
    username: payload.username,
    role: payload.role || 'guest'
  };
  next();
}

module.exports = {
  authMiddleware,
  verifyToken,
  signGuestToken,
  getJwtSecret
};
