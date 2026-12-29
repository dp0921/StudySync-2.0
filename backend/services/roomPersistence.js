/**
 * StudySync — roomPersistence.js
 * Unified, fail-explicit persistence layer for rooms, notes, whiteboard, and chat.
 */

'use strict';

const mongoose = require('mongoose');
const Room = require('../models/Room');

const MAX_CHAT_HISTORY = 200;

// In-memory store — used ONLY in explicit non-production memory mode
const memRooms = new Map();

// Per-room promise chains to serialize stateful mutations (undo, clear, stroke flush, notes)
const roomQueues = new Map();

class PersistenceUnavailableError extends Error {
  constructor(message = 'Database is temporarily unavailable. Changes could not be saved.') {
    super(message);
    this.name = 'PersistenceUnavailableError';
    this.code = 'DB_UNAVAILABLE';
    this.statusCode = 503;
  }
}

function normalizeRoomId(roomId) {
  if (typeof roomId !== 'string') return '';
  return roomId.trim().toUpperCase();
}

/**
 * Determine active storage mode.
 * Production NEVER uses temporary in-memory fallback.
 * When MONGO_URI is configured, MongoDB is strictly required unless STORAGE_MODE=memory in non-production.
 */
function getStorageMode() {
  if (process.env.NODE_ENV === 'production') {
    return 'mongodb';
  }
  if (process.env.STORAGE_MODE === 'memory') {
    return 'memory';
  }
  if (process.env.MONGO_URI && process.env.MONGO_URI.trim() !== '') {
    return 'mongodb';
  }
  return 'memory';
}

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

function ensurePersistenceAvailable() {
  if (getStorageMode() === 'mongodb' && !isDbConnected()) {
    throw new PersistenceUnavailableError();
  }
}

/**
 * Serialize asynchronous operations per room so concurrent updates never race.
 */
function enqueueRoomOp(roomId, task) {
  const id = normalizeRoomId(roomId);
  if (!id) return Promise.resolve().then(task);

  const prev = roomQueues.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);

  const tracked = next.then(
    () => {
      if (roomQueues.get(id) === tracked) roomQueues.delete(id);
    },
    () => {
      if (roomQueues.get(id) === tracked) roomQueues.delete(id);
    }
  );
  roomQueues.set(id, tracked);
  return next;
}

function getActiveMemRoom(roomId) {
  const id = normalizeRoomId(roomId);
  const room = memRooms.get(id);
  if (!room || !room.isActive) return null;
  if (new Date(room.expiresAt) <= new Date()) {
    memRooms.delete(id);
    return null;
  }
  return room;
}

function activeRoomFilter(roomId) {
  return {
    roomId: normalizeRoomId(roomId),
    isActive: true,
    expiresAt: { $gt: new Date() }
  };
}

const ALLOWED_STROKE_TYPES = new Set([
  'pen',
  'eraser',
  'rect',
  'circle',
  'diamond',
  'arrow',
  'text',
  'card-client',
  'card-gateway',
  'card-service',
  'card-cache',
  'card-database'
]);

const MAX_COORD = 1e6;

function sanitizeStroke(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const x0 = Number(raw.x0);
  const y0 = Number(raw.y0);
  const x1 = Number(raw.x1);
  const y1 = Number(raw.y1);
  if (![x0, y0, x1, y1].every((n) => Number.isFinite(n) && Math.abs(n) <= MAX_COORD)) {
    return null;
  }

  const rawType = typeof raw.type === 'string' ? raw.type.trim() : 'pen';
  const type = ALLOWED_STROKE_TYPES.has(rawType) ? rawType : null;
  if (!type) return null;

  const rawColor = typeof raw.color === 'string' ? raw.color.trim() : '#000000';
  const colorValid = rawColor === 'eraser' || /^#[0-9a-fA-F]{3,8}$/.test(rawColor);
  const color = colorValid ? rawColor : '#000000';

  const sizeNum = Number(raw.size);
  const stroke = {
    x0,
    y0,
    x1,
    y1,
    color,
    size: Number.isFinite(sizeNum) && sizeNum >= 1 ? Math.min(sizeNum, 100) : 3,
    type
  };
  if (typeof raw.segmentId === 'string' && /^[a-zA-Z0-9_-]{12,80}$/.test(raw.segmentId)) {
    stroke.segmentId = raw.segmentId;
  }
  if (typeof raw.strokeId === 'string' && raw.strokeId.trim()) {
    stroke.strokeId = raw.strokeId.trim().slice(0, 128);
  }
  if (typeof raw.text === 'string') {
    stroke.text = raw.text.slice(0, 1000);
  }
  if (raw.fontWeight === '400' || raw.fontWeight === '500' || raw.fontWeight === '600' || raw.fontWeight === '700') {
    stroke.fontWeight = raw.fontWeight;
  }
  if (raw.fontStyle === 'normal' || raw.fontStyle === 'italic') {
    stroke.fontStyle = raw.fontStyle;
  }
  if (raw.align === 'left' || raw.align === 'center' || raw.align === 'right') {
    stroke.align = raw.align;
  }
  return stroke;
}

async function createRoom({ roomId, subject, topic, createdBy, creatorName, expiresAt }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const creatorStr = String(createdBy);

  if (getStorageMode() === 'mongodb') {
    const doc = await Room.create({
      roomId: id,
      subject,
      topic,
      createdBy: creatorStr,
      creatorName,
      expiresAt,
      participants: [{
        user: creatorStr,
        userName: creatorName,
        joinedAt: new Date()
      }],
      messages: [],
      notes: '',
      notesVersion: 0,
      whiteboardStrokes: [],
      whiteboardVersion: 0,
      isActive: true
    });
    return doc.toObject();
  }

  const room = {
    roomId: id,
    subject,
    topic,
    createdBy: creatorStr,
    creatorName,
    createdAt: new Date(),
    expiresAt: new Date(expiresAt),
    participants: [{
      user: creatorStr,
      userName: creatorName,
      joinedAt: new Date()
    }],
    messages: [],
    notes: '',
    notesVersion: 0,
    whiteboardStrokes: [],
    whiteboardVersion: 0,
    isActive: true
  };
  memRooms.set(id, room);
  return room;
}

async function findActiveRoom(roomId, select = null) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  if (!id) return null;

  if (getStorageMode() === 'mongodb') {
    let query = Room.findOne(activeRoomFilter(id));
    if (select) query = query.select(select);
    return query.lean();
  }

  return getActiveMemRoom(id);
}

/**
 * Verify both that the room exists/is active and that userId is the creator or a joined participant.
 */
async function checkRoomAccess(roomId, userId, select = null) {
  const room = await findActiveRoom(roomId, select);
  if (!room) {
    return { status: 'not_found', room: null };
  }
  const uid = String(userId || '');
  const isMember =
    Boolean(uid) &&
    (room.createdBy === uid ||
      (room.participants || []).some((p) => p.user && p.user.toString() === uid));

  if (!isMember) {
    return { status: 'forbidden', room: null };
  }
  return { status: 'ok', room };
}

async function joinRoom({ roomId, userId, userName }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const userStr = String(userId);

  if (getStorageMode() === 'mongodb') {
    const room = await Room.findOne(activeRoomFilter(id));
    if (!room) return null;

    const alreadyJoined = room.participants.some(
      (p) => p.user && p.user.toString() === userStr
    );
    if (!alreadyJoined) {
      room.participants.push({
        user: userStr,
        userName,
        joinedAt: new Date()
      });
      await room.save();
    }
    return room.toObject();
  }

  const room = getActiveMemRoom(id);
  if (!room) return null;
  const alreadyJoined = room.participants.some((p) => p.user === userStr);
  if (!alreadyJoined) {
    room.participants.push({
      user: userStr,
      userName,
      joinedAt: new Date()
    });
  }
  return room;
}

async function listUserRooms(userId) {
  ensurePersistenceAvailable();
  const userStr = String(userId);
  const now = new Date();

  if (getStorageMode() === 'mongodb') {
    const rooms = await Room.find({
      createdBy: userStr,
      isActive: true,
      expiresAt: { $gt: now }
    })
      .select('roomId subject topic createdAt expiresAt participants')
      .sort({ createdAt: -1 })
      .lean();

    return rooms.map((room) => ({
      roomId: room.roomId,
      subject: room.subject,
      topic: room.topic,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
      participantCount: (room.participants || []).length
    }));
  }

  const list = [];
  for (const [id, room] of memRooms.entries()) {
    if (!room.isActive || new Date(room.expiresAt) <= now) {
      memRooms.delete(id);
      continue;
    }
    if (room.createdBy === userStr) {
      list.push({
        roomId: room.roomId,
        subject: room.subject,
        topic: room.topic,
        createdAt: room.createdAt,
        expiresAt: room.expiresAt,
        participantCount: (room.participants || []).length
      });
    }
  }
  list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return list;
}

async function getRoomNotes(roomId) {
  ensurePersistenceAvailable();
  const room = await findActiveRoom(roomId, 'notes notesVersion');
  if (!room) return null;
  return {
    notes: typeof room.notes === 'string' ? room.notes : '',
    version: typeof room.notesVersion === 'number' ? room.notesVersion : 0
  };
}

async function updateRoomNotes({ roomId, notes, baseVersion }) {
  return enqueueRoomOp(roomId, async () => {
    ensurePersistenceAvailable();
    const id = normalizeRoomId(roomId);
    const nextText = typeof notes === 'string' ? notes : '';

    if (getStorageMode() === 'mongodb') {
      if (typeof baseVersion !== 'number' || !Number.isInteger(baseVersion) || baseVersion < 0) {
        const current = await Room.findOne(activeRoomFilter(id)).select('notes notesVersion').lean();
        if (!current) {
          return { ok: false, notFound: true, error: 'Room not found or expired' };
        }
        return {
          ok: false,
          stale: true,
          notes: current.notes || '',
          version: current.notesVersion || 0,
          error: 'Sync required before saving notes'
        };
      }

      const updated = await Room.findOneAndUpdate(
        {
          ...activeRoomFilter(id),
          notesVersion: baseVersion
        },
        {
          $set: { notes: nextText },
          $inc: { notesVersion: 1 }
        },
        { returnDocument: 'after', select: 'notes notesVersion' }
      ).lean();

      if (updated) {
        return {
          ok: true,
          notes: updated.notes || '',
          version: updated.notesVersion
        };
      }

      const current = await Room.findOne(activeRoomFilter(id)).select('notes notesVersion').lean();
      if (!current) {
        return { ok: false, notFound: true, error: 'Room not found or expired' };
      }

      return {
        ok: false,
        stale: true,
        notes: current.notes || '',
        version: current.notesVersion || 0,
        error: 'Newer notes already exist on the server'
      };
    }

    const room = getActiveMemRoom(id);
    if (!room) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    const currentVersion = typeof room.notesVersion === 'number' ? room.notesVersion : 0;
    if (typeof baseVersion !== 'number' || baseVersion !== currentVersion) {
      return {
        ok: false,
        stale: true,
        notes: room.notes || '',
        version: currentVersion,
        error: 'Newer notes already exist on the server'
      };
    }
    room.notes = nextText;
    room.notesVersion = currentVersion + 1;
    return { ok: true, notes: room.notes, version: room.notesVersion };
  });
}

async function getWhiteboardState(roomId) {
  ensurePersistenceAvailable();
  const room = await findActiveRoom(roomId, 'whiteboardStrokes whiteboardVersion');
  if (!room) return null;
  return {
    strokes: Array.isArray(room.whiteboardStrokes) ? room.whiteboardStrokes : [],
    version: typeof room.whiteboardVersion === 'number' ? room.whiteboardVersion : 0
  };
}

async function appendWhiteboardStrokes({ roomId, strokes }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const unique = new Map();
  for (const raw of strokes) {
    const stroke = sanitizeStroke(raw);
    if (!stroke) return { ok: false, error: 'Invalid stroke' };
    stroke.segmentId ||= require('node:crypto').randomUUID();
    stroke.authorId=raw.authorId;
    unique.set(stroke.segmentId, stroke);
  }
  const ids = [...unique.keys()];
  const missing = { ok: false, notFound: true, error: 'Room not found or expired' };
  // Receipts survive erase, undo and clear until the room expires. A delayed
  // delivery must not recreate content already removed by the group.
  if (getStorageMode() === 'mongodb') {
    let pending = ids;
    for (let attempt = 0; attempt < 3; attempt++) {
      const updated = await Room.findOneAndUpdate(
        { ...activeRoomFilter(id), segmentReceipts: { $nin: pending } },
        {
          $push: {
            whiteboardStrokes: { $each: pending.map(key => unique.get(key)) },
            segmentReceipts: { $each: pending }
          },
          $inc: { whiteboardVersion: 1 }
        }, { returnDocument: 'after', select: 'whiteboardVersion' }
      ).lean();
      if (updated) return { ok: true, count: pending.length, version: updated.whiteboardVersion };
      const room = await Room.findOne(activeRoomFilter(id)).select('+segmentReceipts whiteboardVersion').lean();
      if (!room) return missing;
      const recorded = new Set(room.segmentReceipts);
      pending = ids.filter(key => !recorded.has(key));
      if (!pending.length) return { ok: true, count: 0, version: room.whiteboardVersion };
    }
    return { ok: false, error: 'Concurrent board update. Retry.' };
  }
  const room = getActiveMemRoom(id);
  if (!room) return missing;
  room.segmentReceipts ||= new Set();
  const pending = ids.filter(key => !room.segmentReceipts.has(key));
  for (const key of pending) {
    room.segmentReceipts.add(key);
    room.whiteboardStrokes.push(unique.get(key));
  }
  if (pending.length) room.whiteboardVersion++;
  return { ok: true, count: pending.length, version: room.whiteboardVersion };
}

async function undoWhiteboardStroke(roomId, actor) {
  const id=normalizeRoomId(roomId);
  const room=await findActiveRoom(id,'whiteboardStrokes whiteboardVersion figures');
  if (!room) return {ok:false,notFound:true,error:'Room not found or expired'};
  const strokes=room.whiteboardStrokes||[];
  const version=room.whiteboardVersion||0;
  // Mixed, legacy, peer-edited and linked groups are never destructively undone.
  const protectedIds=new Set((room.figures||[]).flatMap(f=>f.members));
  for (const s of strokes) {
    if (!s.authorId || s.authorId!==actor || s.peerEdited) protectedIds.add(s.strokeId);
  }
  const target=strokes.slice().reverse().find(s=>s.strokeId && !protectedIds.has(s.strokeId));
  if (!target) return {ok:true,changed:false,strokes,version};
  const next=strokes.filter(s=>s.strokeId!==target.strokeId);
  if (getStorageMode()==='mongodb') {
    const result=await Room.updateOne({...activeRoomFilter(id),whiteboardVersion:version},
      {$pull:{whiteboardStrokes:{strokeId:target.strokeId,authorId:actor}},$inc:{whiteboardVersion:1}});
    if (!result.matchedCount) return {ok:false,error:'Board changed. Retry undo.'};
  } else {
    room.whiteboardStrokes=next;
    room.whiteboardVersion=version+1;
  }
  return {ok:true,changed:true,strokes:next,version:version+1};
}

async function moveWhiteboardStrokeGroup({ roomId, strokeId, dx, dy, actor }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const sid = typeof strokeId === 'string' ? strokeId.trim().slice(0, 128) : '';
  const deltaX = Number(dx);
  const deltaY = Number(dy);

  if (!sid || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
    return { ok: false, error: 'Invalid move payload' };
  }

  const translateStrokes = (strokes) => {
    let changed = false;
    const next = strokes.map((s) => {
      if (s.strokeId !== sid) return s;
      const nx0 = s.x0 + deltaX;
      const ny0 = s.y0 + deltaY;
      const nx1 = s.x1 + deltaX;
      const ny1 = s.y1 + deltaY;
      if (![nx0, ny0, nx1, ny1].every((n) => Number.isFinite(n) && Math.abs(n) <= MAX_COORD)) {
        return s;
      }
      changed = true;
      return { ...s, peerEdited:s.peerEdited || s.authorId!==actor, x0: nx0, y0: ny0, x1: nx1, y1: ny1 };
    });
    return { changed, next };
  };

  if (getStorageMode() === 'mongodb') {
    const room = await Room.findOne(activeRoomFilter(id))
      .select('whiteboardStrokes whiteboardVersion')
      .lean();
    if (!room) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    const { changed, next } = translateStrokes(room.whiteboardStrokes || []);
    if (!changed) {
      return { ok: true, changed: false, strokes: room.whiteboardStrokes || [], version: room.whiteboardVersion || 0 };
    }
    const updated = await Room.findOneAndUpdate(
      activeRoomFilter(id),
      {
        $set: { whiteboardStrokes: next },
        $inc: { whiteboardVersion: 1 }
      },
      { returnDocument: 'after', select: 'whiteboardStrokes whiteboardVersion' }
    ).lean();
    if (!updated) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    return {
      ok: true,
      changed: true,
      strokes: updated.whiteboardStrokes || [],
      version: updated.whiteboardVersion || 0
    };
  }

  const room = getActiveMemRoom(id);
  if (!room) {
    return { ok: false, notFound: true, error: 'Room not found or expired' };
  }
  const { changed, next } = translateStrokes(room.whiteboardStrokes || []);
  if (changed) {
    room.whiteboardStrokes = next;
    room.whiteboardVersion = (room.whiteboardVersion || 0) + 1;
  }
  return {
    ok: true,
    changed,
    strokes: room.whiteboardStrokes,
    version: room.whiteboardVersion || 0
  };
}

async function updateWhiteboardStrokeGroup({ roomId, strokeId, strokes, actor }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const sid = typeof strokeId === 'string' ? strokeId.trim().slice(0, 128) : '';
  const sanitized = (Array.isArray(strokes) ? strokes : [])
    .map((raw) => sanitizeStroke({ ...raw, strokeId: sid }))
    .filter(Boolean);

  if (!sid || sanitized.length === 0) {
    return { ok: false, error: 'Invalid update payload' };
  }

  const replaceInList = (existing) => {
    const firstIdx = existing.findIndex((s) => s.strokeId === sid);
    if (firstIdx === -1) return { changed: false, next: existing };
    const group=existing.filter(s=>s.strokeId===sid);
    const authorId=group[0].authorId;
    const peerEdited=actor!==authorId || group.some(s=>s.authorId!==authorId || s.peerEdited);
    for (const mark of sanitized) Object.assign(mark,{authorId,peerEdited});
    const without = existing.filter((s) => s.strokeId !== sid);
    const next = [
      ...without.slice(0, firstIdx),
      ...sanitized,
      ...without.slice(firstIdx)
    ];
    return { changed: true, next };
  };

  if (getStorageMode() === 'mongodb') {
    const room = await Room.findOne(activeRoomFilter(id))
      .select('whiteboardStrokes whiteboardVersion')
      .lean();
    if (!room) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    const { changed, next } = replaceInList(room.whiteboardStrokes || []);
    if (!changed) {
      return { ok: true, changed: false, strokes: room.whiteboardStrokes || [], version: room.whiteboardVersion || 0 };
    }
    const updated = await Room.findOneAndUpdate(
      activeRoomFilter(id),
      {
        $set: { whiteboardStrokes: next },
        $inc: { whiteboardVersion: 1 }
      },
      { returnDocument: 'after', select: 'whiteboardStrokes whiteboardVersion' }
    ).lean();
    if (!updated) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    return {
      ok: true,
      changed: true,
      strokes: updated.whiteboardStrokes || [],
      version: updated.whiteboardVersion || 0
    };
  }

  const room = getActiveMemRoom(id);
  if (!room) {
    return { ok: false, notFound: true, error: 'Room not found or expired' };
  }
  const { changed, next } = replaceInList(room.whiteboardStrokes || []);
  if (changed) {
    room.whiteboardStrokes = next;
    room.whiteboardVersion = (room.whiteboardVersion || 0) + 1;
  }
  return {
    ok: true,
    changed,
    strokes: room.whiteboardStrokes,
    version: room.whiteboardVersion || 0
  };
}

async function deleteWhiteboardStrokeGroup({ roomId, strokeId }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);
  const sid = typeof strokeId === 'string' ? strokeId.trim().slice(0, 128) : '';
  if (!sid) {
    return { ok: false, error: 'Invalid strokeId' };
  }

  if (getStorageMode() === 'mongodb') {
    const updated = await Room.findOneAndUpdate(
      activeRoomFilter(id),
      {
        $pull: { whiteboardStrokes: { strokeId: sid } },
        $inc: { whiteboardVersion: 1 }
      },
      { returnDocument: 'after', select: 'whiteboardStrokes whiteboardVersion' }
    ).lean();
    if (!updated) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    return {
      ok: true,
      changed: true,
      strokes: updated.whiteboardStrokes || [],
      version: updated.whiteboardVersion || 0
    };
  }

  const room = getActiveMemRoom(id);
  if (!room) {
    return { ok: false, notFound: true, error: 'Room not found or expired' };
  }
  const before = room.whiteboardStrokes.length;
  room.whiteboardStrokes = room.whiteboardStrokes.filter((s) => s.strokeId !== sid);
  const changed = room.whiteboardStrokes.length !== before;
  if (changed) {
    room.whiteboardVersion = (room.whiteboardVersion || 0) + 1;
  }
  return {
    ok: true,
    changed,
    strokes: room.whiteboardStrokes,
    version: room.whiteboardVersion || 0
  };
}

async function clearWhiteboard(roomId) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);

  if (getStorageMode() === 'mongodb') {
    const updated = await Room.findOneAndUpdate(
      activeRoomFilter(id),
      {
        $set: { whiteboardStrokes: [], figures: [], figureUndo:null },
        $inc: { whiteboardVersion: 1, figureVersion: 1 }
      },
      { returnDocument: 'after', select: 'whiteboardVersion' }
    ).lean();

    if (!updated) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    return { ok: true, version: updated.whiteboardVersion };
  }

  const room = getActiveMemRoom(id);
  if (!room) {
    return { ok: false, notFound: true, error: 'Room not found or expired' };
  }
  room.whiteboardStrokes = [];
  room.figures=[]; room.figureUndo=null; room.figureVersion=(room.figureVersion||0)+1;
  room.whiteboardVersion = (room.whiteboardVersion || 0) + 1;
  return { ok: true, version: room.whiteboardVersion };
}

async function getChatHistory(roomId) {
  ensurePersistenceAvailable();
  const room = await findActiveRoom(roomId, 'messages');
  if (!room) return null;
  return Array.isArray(room.messages) ? room.messages : [];
}

async function appendChatMessage({ roomId, message, maxHistory = MAX_CHAT_HISTORY }) {
  ensurePersistenceAvailable();
  const id = normalizeRoomId(roomId);

  if (getStorageMode() === 'mongodb') {
    const updated = await Room.findOneAndUpdate(
      activeRoomFilter(id),
      {
        $push: {
          messages: {
            $each: [message],
            $slice: -maxHistory
          }
        }
      },
      { returnDocument: 'after', select: '_id' }
    ).lean();

    if (!updated) {
      return { ok: false, notFound: true, error: 'Room not found or expired' };
    }
    return { ok: true, message };
  }

  const room = getActiveMemRoom(id);
  if (!room) {
    return { ok: false, notFound: true, error: 'Room not found or expired' };
  }
  room.messages.push(message);
  if (room.messages.length > maxHistory) {
    room.messages.shift();
  }
  return { ok: true, message };
}

module.exports = {
  PersistenceUnavailableError,
  normalizeRoomId,
  getStorageMode,
  isDbConnected,
  ensurePersistenceAvailable,
  enqueueRoomOp,
  sanitizeStroke,
  createRoom,
  findActiveRoom,
  checkRoomAccess,
  joinRoom,
  listUserRooms,
  getRoomNotes,
  updateRoomNotes,
  getWhiteboardState,
  appendWhiteboardStrokes,
  undoWhiteboardStroke,
  moveWhiteboardStrokeGroup,
  updateWhiteboardStrokeGroup,
  deleteWhiteboardStrokeGroup,
  clearWhiteboard,
  getChatHistory,
  appendChatMessage
};

const graph = require('./figures');
module.exports.previewConcept = async (id,request,sourceVersion)=>{
  const room=await findActiveRoom(id,'figures figureVersion notesVersion');
  if (sourceVersion!==undefined && sourceVersion!==(room?.notesVersion||0)) throw Error('Figures changed or notes updated. Generate again.');
  if (!room) throw Error('Room unavailable');
  return require('./conceptMap').preview(room,request);
};

module.exports.figureState = async (id, change, prepared=null, sourceVersion) => {
  const room = await findActiveRoom(id,'figures figureVersion notesVersion +figureUndo whiteboardVersion whiteboardStrokes');
  if (!room) return {ok:false,error:'Room unavailable'};
  if (sourceVersion!==undefined && sourceVersion!==(room.notesVersion||0)) return {ok:false,error:'Notes changed. Generate again.'};
  let update;
  if (change) {
    try {
      update = graph.edit({...room, whiteboardStrokes:(room.whiteboardStrokes||[]).map(s=>({...s}))},{...change,prepared});
    } catch (e) { return {ok:false,error:e.message}; }
    if (getStorageMode()==='mongodb') {
      const match = v => v || {$in:[0,null]};
      const result = await Room.updateOne({...activeRoomFilter(id),figureVersion:match(room.figureVersion),
        ...(sourceVersion===undefined?{}:{notesVersion:match(sourceVersion)}),
        whiteboardVersion:match(room.whiteboardVersion)},{$set:update});
      if (!result.matchedCount) return {ok:false,error:'Board changed. Reload figures.'};
    }
    Object.assign(room,update);
  }
  return {ok:true,roomId:id,version:room.figureVersion||0,
    figures:graph.project(room.figures||[],room.whiteboardStrokes||[]),
    undoAuthor:room.figureUndo?.actor,
    canUndo:room.figureUndo?.board===(room.whiteboardVersion||0),
    strokes:update?.whiteboardStrokes};
};

// Invoked only by the serialized socket mutation policy. Never accept a
// client-supplied update document here.
module.exports.saveCollaboration = async (id, fields) => {
  ensurePersistenceAvailable();
  if (getStorageMode()==='mongodb') {
    const result=await Room.updateOne(activeRoomFilter(id),{$set:fields});
    return !!result.matchedCount;
  }
  const room=getActiveMemRoom(id);
  if (!room) return false;
  Object.assign(room,fields);
  return true;
};
