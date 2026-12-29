'use strict';

const mongoose = require('mongoose');
const { randomBytes, createHmac } = require('node:crypto');
const { getStorageMode, ensurePersistenceAvailable } = require('./roomPersistence');
const Revoked = mongoose.model('RevokedGuest', new mongoose.Schema({
  _id: String,
  expiresAt: { type: Date, expires: 0 }
}));
const revoked = new Map();
const tickets = new Map();
const open = new Map();

async function active(session) {
  if (!session || !(session.exp * 1000 > Date.now()) || revoked.has(session.sub)) return false;
  if (getStorageMode() === 'memory') return true;
  ensurePersistenceAvailable();
  return !(await Revoked.exists({ _id: session.sub }));
}

async function revoke(session) {
  const expiresAt = new Date(session.exp * 1000);
  if (getStorageMode() !== 'memory') {
    ensurePersistenceAvailable();
    await Revoked.updateOne({ _id: session.sub }, { $set: { expiresAt } }, { upsert: true });
  }
  revoked.set(session.sub, true);
  setTimeout(() => revoked.delete(session.sub), Math.max(1, expiresAt - Date.now())).unref();
  for (const socket of open.get(session.sub) || []) end(socket);
}

function issueTicket(session, origin) {
  const value = randomBytes(32).toString('base64url');
  tickets.set(value, { session, origin, until: Date.now() + 30000 });
  setTimeout(() => tickets.delete(value), 30000).unref();
  return value;
}

async function redeem(value, origin) {
  const row = tickets.get(value);
  tickets.delete(value);
  if (!row || row.origin !== origin || row.until <= Date.now() || !(await active(row.session))) return null;
  return row.session;
}

function end(socket) {
  socket.emit('session-ended');
  socket.disconnect(true);
}

function bindSession(socket, session) {
  const id = session.sub;
  const expired = () => revoked.has(id) || Date.now() >= session.exp * 1000;
  if (expired()) return end(socket);
  if (!open.has(id)) open.set(id, new Set());
  const group = open.get(id);
  group.add(socket);
  const timer = setTimeout(() => end(socket), session.exp * 1000 - Date.now());
  timer.unref();
  socket.use((_packet, next) => expired() ? end(socket) : next());
  socket.once('disconnect', () => {
    clearTimeout(timer);
    group.delete(socket);
    if (!group.size) open.delete(id);
  });
}

function authorId(roomId, userId) {
  const { getJwtSecret } = require('../middleware/authMiddleware');
  return createHmac('sha256', getJwtSecret()).update(JSON.stringify(['room-author', roomId, userId]))
    .digest('base64url').slice(0, 24);
}

module.exports = { active, revoke, issueTicket, redeem, bindSession, authorId };
