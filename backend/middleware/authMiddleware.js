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

function parseCookies(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return {};
  const cookies = {};
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(val);
    } catch (_) {
      cookies[name] = val;
    }
  }
  return cookies;
}

function extractTokenFromRequest(req) {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  if (req.cookies?.studysync_token) {
    return req.cookies.studysync_token;
  }
  return null;
}

function extractTokenFromSocket(socket) {
  const authToken = socket.handshake?.auth?.token;
  if (typeof authToken === 'string' && authToken.trim()) {
    return authToken.trim();
  }
  const cookies = parseCookies(socket.handshake?.headers?.cookie);
  if (cookies.studysync_token) {
    return cookies.studysync_token;
  }
  return null;
}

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
  const token = extractTokenFromRequest(req);
  const payload = verifyToken(token);

  if (!payload) {
    return res.status(401).json({
      success: false,
      message: 'Authentication required. Please enter a display name.'
    });
  }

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
  extractTokenFromSocket,
  getJwtSecret,
  parseCookies
};
