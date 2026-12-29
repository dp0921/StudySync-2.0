/**
 * StudySync — Room.js (Mongoose Model)
 * CO4: MongoDB NoSQL data storage using Mongoose ODM
 */

'use strict';

const mongoose = require('mongoose');

const strokeSchema = new mongoose.Schema(
  {
    segmentId: String,
    authorId: String,
    peerEdited: Boolean,
    strokeId: { type: String, trim: true },
    type:     { type: String, trim: true, default: 'pen' },
    x0:       { type: Number, required: true },
    y0:       { type: Number, required: true },
    x1:       { type: Number, required: true },
    y1:       { type: Number, required: true },
    color:      { type: String, default: '#000000' },
    size:       { type: Number, default: 3 },
    text:       { type: String },
    fontWeight: { type: String },
    fontStyle:  { type: String },
    align:      { type: String }
  },
  { _id: true }
);

// ── Schema Definition ───────────────────────────────────────────────────────
const roomSchema = new mongoose.Schema(
  {
    // Unique short room code (e.g. "ABC123")
    roomId: {
      type:      String,
      required:  true,
      unique:    true,
      index:     true,
      trim:      true,
      uppercase: true
    },

    // Room metadata
    subject: {
      type:      String,
      required:  [true, 'Subject is required'],
      trim:      true,
      maxlength: 100
    },
    topic: {
      type:      String,
      required:  [true, 'Topic is required'],
      trim:      true,
      maxlength: 200
    },
    createdBy: {
      type:     String,
      required: [true, 'Creator name is required']
    },
    creatorName: {
      type:     String,
      required: [true, 'Creator name is required'],
      trim:     true
    },

    // TTL — MongoDB auto-deletes document when expiresAt < now
    expiresAt: {
      type:     Date,
      required: true,
      expires:  0          // TTL index: delete when expiresAt is reached
    },

    // Embedded sub-documents
    participants: [
      {
        user:     { type: String },
        userName: { type: String, trim: true },
        joinedAt: { type: Date, default: Date.now }
      }
    ],

    messages: [
      {
        id:        { type: String },
        userName:  { type: String, trim: true },
        authorId:  String,
        message:   { type: String, trim: true },
        timestamp: { type: Date, default: Date.now }
      }
    ],

    // Collaborative notes (plain text, synced via Socket.io)
    notes: {
      type:    String,
      default: ''
    },
    notesVersion: {
      type:    Number,
      default: 0
    },

    // Infinite canvas sticky/formula/text cards (legacy schema preserved)
    cards: [
      {
        id:        { type: String, required: true },
        type:      { type: String, enum: ['sticky', 'formula', 'text'], default: 'sticky' },
        x:         { type: Number, default: 100 },
        y:         { type: Number, default: 100 },
        content:   { type: String, default: '' },
        createdBy: { type: String }
      }
    ],

    // Whiteboard drawing strokes (pen, eraser, shapes, text, diagram cards)
    whiteboardStrokes: [strokeSchema],
    segmentReceipts: { type: [String], default: [], select: false },
    figures: { type: [mongoose.Schema.Types.Mixed], default: [] },
    restricted: {type:Boolean,default:false},
    editors: {type:[String],default:[]},
    doubts: {type:[mongoose.Schema.Types.Mixed],default:[]},
    figureVersion: { type: Number, default: 0 },
    figureUndo: { type: mongoose.Schema.Types.Mixed, select: false },
    whiteboardVersion: {
      type:    Number,
      default: 0
    },

    isActive: { type: Boolean, default: true }
  },
  {
    timestamps: true   // adds createdAt + updatedAt automatically
  }
);

// ── Instance Methods ────────────────────────────────────────────────────────
roomSchema.methods.isExpired = function () {
  return this.expiresAt <= new Date();
};

// ── Static Methods ──────────────────────────────────────────────────────────
roomSchema.statics.findByRoomId = function (roomId) {
  const normalized = typeof roomId === 'string' ? roomId.trim().toUpperCase() : '';
  return this.findOne({
    roomId: normalized,
    isActive: true,
    expiresAt: { $gt: new Date() }
  });
};

module.exports = mongoose.model('Room', roomSchema);
