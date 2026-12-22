/**
 * StudySync — Automated Persistence & Reliability Integration Tests
 * Uses an isolated disposable local mongod instance and synthetic test users.
 * Never reads .env or connects to any production/Atlas database.
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const { TestSocketClient } = require('./socketClient');

const BACKEND_DIR = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(BACKEND_DIR, 'server.js');
const Room = require('../models/Room');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForPort(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await new Promise((resolve, reject) => {
        const sock = net.createConnection({ port, host: '127.0.0.1' });
        sock.once('connect', () => {
          sock.destroy();
          resolve();
        });
        sock.once('error', reject);
      });
      return;
    } catch (_) {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`Timed out waiting for port ${port}`);
}

async function waitForHttpHealth(baseUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy in time`);
}

function startMongod(dbPath, port) {
  const proc = spawn('mongod', [
    '--dbpath', dbPath,
    '--port', String(port),
    '--bind_ip', '127.0.0.1',
    '--logpath', path.join(dbPath, 'mongod.log'),
    '--quiet'
  ], {
    stdio: ['ignore', 'ignore', 'pipe']
  });
  proc.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('[mongod stderr]', msg);
  });
  return proc;
}

async function stopProcess(proc, signal = 'SIGTERM') {
  if (!proc || proc.exitCode !== null) return;
  proc.kill(signal);
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function startBackend({ port, mongoUri, nodeEnv = 'test' }) {
  const env = {
    PORT: String(port),
    NODE_ENV: nodeEnv,
    SKIP_DOTENV: '1',
    MONGO_URI: mongoUri,
    FRONTEND_URL: 'http://localhost:3000',
    JWT_SECRET: 'test_only_secret_key',
    PATH: process.env.PATH
  };
  const proc = spawn(process.execPath, [SERVER_PATH], {
    cwd: BACKEND_DIR,
    env,
    stdio: ['ignore', 'ignore', 'pipe']
  });
  proc.stderr.on('data', (chunk) => {
    const msg = chunk.toString().trim();
    if (msg) console.error('[server stderr]', msg);
  });
  return proc;
}

const tokenCache = new Map();

async function getTokenForUser(baseUrl, username) {
  if (tokenCache.has(username)) return tokenCache.get(username);
  const res = await fetch(`${baseUrl}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: username })
  });
  const payload = await res.json();
  if (res.status !== 201 || !payload?.data?.token) {
    throw new Error(`Failed to issue guest token for ${username}`);
  }
  tokenCache.set(username, payload.data.token);
  return payload.data.token;
}

async function apiRequest(baseUrl, route, { method = 'GET', username = 'TestUserA', body } = {}) {
  const token = await getTokenForUser(baseUrl, username);
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function connectSocket(baseUrl, username) {
  const token = await getTokenForUser(baseUrl, username);
  const client = new TestSocketClient(baseUrl, { token });
  await client.connect();
  return client;
}

function emitAck(socket, event, payload) {
  return socket.emitAck(event, payload);
}

function waitForEvent(socket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

let tmpDir;
let mongoPort;
let mongoUri;
let mongodProc;
let serverProc;
let serverPort;
let baseUrl;
let roomId;
let room2Id;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studysync-mongo-'));
  mongoPort = await getFreePort();
  mongoUri = `mongodb://127.0.0.1:${mongoPort}/studysync_isolated_test`;
  mongodProc = startMongod(tmpDir, mongoPort);
  await waitForPort(mongoPort);

  serverPort = await getFreePort();
  baseUrl = `http://127.0.0.1:${serverPort}`;
  serverProc = startBackend({ port: serverPort, mongoUri, nodeEnv: 'test' });
  await waitForHttpHealth(baseUrl);
});

after(async () => {
  await stopProcess(serverProc);
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close().catch(() => {});
  }
  await stopProcess(mongodProc);
  if (tmpDir) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('1. production refuses to start without MONGO_URI (no silent memory fallback)', async () => {
  const badPort = await getFreePort();
  const proc = spawn(process.execPath, [SERVER_PATH], {
    cwd: BACKEND_DIR,
    env: {
      PORT: String(badPort),
      NODE_ENV: 'production',
      SKIP_DOTENV: '1',
      FRONTEND_URL: 'http://localhost:3000',
      PATH: process.env.PATH
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const code = await new Promise((resolve) => proc.once('exit', resolve));
  assert.notEqual(code, 0, 'Production server must exit non-zero when MONGO_URI is missing');
});

test('2. create and join room with MongoDB enabled', async () => {
  const created = await apiRequest(baseUrl, '/api/create', {
    method: 'POST',
    username: 'SynthUserA',
    body: { subject: 'Computer Systems', topic: 'Persistence Testing' }
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.success, true);
  roomId = created.data.data.roomId;
  assert.ok(roomId);

  const joined = await apiRequest(baseUrl, `/api/join/${roomId}`, {
    method: 'POST',
    username: 'SynthUserB'
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.data.data.participantCount, 2);
});

test('3. two-client notes, whiteboard (grouped strokes, text, diagram cards), and chat survive backend restart', async () => {
  const clientA = await connectSocket(baseUrl, 'SynthUserA');
  const clientB = await connectSocket(baseUrl, 'SynthUserB');

  const joinA = await emitAck(clientA, 'join-room', { roomId });
  const joinB = await emitAck(clientB, 'join-room', { roomId });
  assert.equal(joinA.ok, true);
  assert.equal(joinB.ok, true);

  // Notes sync & edit
  const initialNotes = await emitAck(clientA, 'get-notes', roomId);
  assert.equal(initialNotes.ok, true);
  assert.equal(initialNotes.version, 0);

  const bUpdatePromise = waitForEvent(clientB, 'notes-updated');
  const noteSave1 = await emitAck(clientA, 'update-notes', {
    roomId,
    notes: 'Line 1 from A',
    baseVersion: 0
  });
  assert.equal(noteSave1.ok, true);
  assert.equal(noteSave1.version, 1);

  const bReceivedNote = await bUpdatePromise;
  assert.equal(bReceivedNote.notes, 'Line 1 from A');
  assert.equal(bReceivedNote.version, 1);

  const noteSave2 = await emitAck(clientB, 'update-notes', {
    roomId,
    notes: 'Line 1 from A\nLine 2 from B',
    baseVersion: 1
  });
  assert.equal(noteSave2.ok, true);
  assert.equal(noteSave2.version, 2);

  // Whiteboard: multi-segment pen stroke + shape + text + diagram cards
  const drawEventsOnB = [];
  clientB.on('draw-update', (s) => drawEventsOnB.push(s));

  for (let i = 0; i < 5; i++) {
    const ack = await emitAck(clientA, 'drawing', {
      roomId,
      x0: i * 10,
      y0: i * 10,
      x1: (i + 1) * 10,
      y1: (i + 1) * 10,
      color: '#6651df',
      size: 3,
      strokeId: 'pen-group-1',
      type: 'pen'
    });
    assert.equal(ack.ok, true);
  }
  const penEndAck = await emitAck(clientA, 'stroke-end', { roomId, strokeId: 'pen-group-1' });
  assert.equal(penEndAck.ok, true);
  assert.equal(penEndAck.version, 1);
  assert.equal(drawEventsOnB.length, 5);

  await emitAck(clientB, 'drawing', {
    roomId,
    x0: 20, y0: 20, x1: 120, y1: 80,
    color: '#3274db', size: 2, strokeId: 'rect-1', type: 'rect'
  });
  await emitAck(clientB, 'drawing', {
    roomId,
    x0: 50, y0: 50, x1: 140, y1: 32,
    color: '#25273e', size: 2, strokeId: 'text-1', type: 'text', text: 'System Node'
  });
  await emitAck(clientB, 'drawing', {
    roomId,
    x0: 143, y0: 0, x1: 337, y1: 66,
    color: '#4866d9', size: 2, strokeId: 'diag-1', type: 'card-client', text: 'Web client'
  });
  await emitAck(clientB, 'drawing', {
    roomId,
    x0: 286, y0: 416, x1: 480, y1: 482,
    color: '#078773', size: 2, strokeId: 'diag-1', type: 'card-database', text: 'PostgreSQL'
  });
  const batch2End = await emitAck(clientB, 'stroke-end', { roomId });
  assert.equal(batch2End.ok, true);
  assert.equal(batch2End.version, 2);

  // Chat messages
  const chatA = await emitAck(clientA, 'send-message', {
    roomId,
    message: { message: 'Hello from SynthUserA' }
  });
  const chatB = await emitAck(clientB, 'send-message', {
    roomId,
    message: { message: 'Reply from SynthUserB' }
  });
  assert.equal(chatA.ok, true);
  assert.equal(chatB.ok, true);

  clientA.disconnect();
  clientB.disconnect();

  // Restart backend completely using the same isolated test database
  await stopProcess(serverProc);
  serverPort = await getFreePort();
  baseUrl = `http://127.0.0.1:${serverPort}`;
  serverProc = startBackend({ port: serverPort, mongoUri, nodeEnv: 'test' });
  await waitForHttpHealth(baseUrl);

  // Rejoin with fresh clients
  const freshA = await connectSocket(baseUrl, 'SynthUserA');
  const freshB = await connectSocket(baseUrl, 'SynthUserB');
  assert.equal((await emitAck(freshA, 'join-room', { roomId })).ok, true);
  assert.equal((await emitAck(freshB, 'join-room', { roomId })).ok, true);

  const restoredNotes = await emitAck(freshA, 'get-notes', roomId);
  assert.equal(restoredNotes.ok, true);
  assert.equal(restoredNotes.notes, 'Line 1 from A\nLine 2 from B');
  assert.equal(restoredNotes.version, 2);

  const restoredWb = await emitAck(freshB, 'get-whiteboard-state', roomId);
  assert.equal(restoredWb.ok, true);
  assert.equal(restoredWb.strokes.length, 9);
  const textStroke = restoredWb.strokes.find((s) => s.type === 'text');
  assert.equal(textStroke.text, 'System Node');
  const cardStrokes = restoredWb.strokes.filter((s) => s.type && s.type.startsWith('card-'));
  assert.equal(cardStrokes.length, 2);
  assert.equal(cardStrokes[0].strokeId, 'diag-1');

  const restoredChat = await emitAck(freshA, 'get-chat-history', roomId);
  assert.equal(restoredChat.ok, true);
  assert.deepEqual(
    restoredChat.messages.map((m) => [m.userName, m.message]),
    [
      ['SynthUserA', 'Hello from SynthUserA'],
      ['SynthUserB', 'Reply from SynthUserB']
    ]
  );

  freshA.disconnect();
  freshB.disconnect();
});

test('4. stale saves, missing versions, and reconnects cannot overwrite newer work', async () => {
  const clientA = await connectSocket(baseUrl, 'SynthUserA');
  const clientB = await connectSocket(baseUrl, 'SynthUserB');
  await emitAck(clientA, 'join-room', { roomId });
  await emitAck(clientB, 'join-room', { roomId });

  const staleAck = await emitAck(clientB, 'update-notes', {
    roomId,
    notes: '',
    baseVersion: 0
  });
  assert.equal(staleAck.ok, false);
  assert.equal(staleAck.stale, true);
  assert.equal(staleAck.notes, 'Line 1 from A\nLine 2 from B');
  assert.equal(staleAck.version, 2);

  const missingVerAck = await emitAck(clientB, 'update-notes', {
    roomId,
    notes: 'overwrite attempt'
  });
  assert.equal(missingVerAck.ok, false);
  assert.equal(missingVerAck.stale, true);

  clientB.disconnect();
  const saveA = await emitAck(clientA, 'update-notes', {
    roomId,
    notes: 'Line 1 from A\nLine 2 from B\nLine 3 newer',
    baseVersion: 2
  });
  assert.equal(saveA.ok, true);
  assert.equal(saveA.version, 3);

  const reconnectedB = await connectSocket(baseUrl, 'SynthUserB');
  await emitAck(reconnectedB, 'join-room', { roomId });
  const syncedB = await emitAck(reconnectedB, 'get-notes', roomId);
  assert.equal(syncedB.notes, 'Line 1 from A\nLine 2 from B\nLine 3 newer');
  assert.equal(syncedB.version, 3);

  clientA.disconnect();
  reconnectedB.disconnect();
});

test('5. undo removes full stroke group and clear persists across restart', async () => {
  const clientA = await connectSocket(baseUrl, 'SynthUserA');
  await emitAck(clientA, 'join-room', { roomId });

  const undoDiag = await emitAck(clientA, 'undo-stroke', roomId);
  assert.equal(undoDiag.ok, true);
  assert.equal(undoDiag.changed, true);
  assert.equal(undoDiag.strokes.length, 7);
  assert.equal(undoDiag.strokes.some((s) => s.strokeId === 'diag-1'), false);

  await emitAck(clientA, 'undo-stroke', roomId);
  const undoRect = await emitAck(clientA, 'undo-stroke', roomId);
  assert.equal(undoRect.strokes.length, 5);

  const undoPen = await emitAck(clientA, 'undo-stroke', roomId);
  assert.equal(undoPen.strokes.length, 0);

  await emitAck(clientA, 'drawing', {
    roomId, x0: 1, y0: 1, x1: 50, y1: 50, color: '#25273e', size: 3, strokeId: 'temp-1', type: 'pen'
  });
  await emitAck(clientA, 'stroke-end', { roomId });
  const cleared = await emitAck(clientA, 'clear-board', roomId);
  assert.equal(cleared.ok, true);

  clientA.disconnect();

  await stopProcess(serverProc);
  serverPort = await getFreePort();
  baseUrl = `http://127.0.0.1:${serverPort}`;
  serverProc = startBackend({ port: serverPort, mongoUri, nodeEnv: 'test' });
  await waitForHttpHealth(baseUrl);

  const checkClient = await connectSocket(baseUrl, 'SynthUserA');
  await emitAck(checkClient, 'join-room', { roomId });
  const state = await emitAck(checkClient, 'get-whiteboard-state', roomId);
  assert.equal(state.ok, true);
  assert.equal(state.strokes.length, 0);
  checkClient.disconnect();
});

test('6. rooms are isolated and expired rooms are rejected', async () => {
  const created2 = await apiRequest(baseUrl, '/api/create', {
    method: 'POST',
    username: 'SynthUserB',
    body: { subject: 'Mathematics', topic: 'Isolated Room 2' }
  });
  assert.equal(created2.status, 201);
  room2Id = created2.data.data.roomId;
  assert.notEqual(room2Id, roomId);

  const clientB = await connectSocket(baseUrl, 'SynthUserB');
  await emitAck(clientB, 'join-room', { roomId: room2Id });
  const notes2 = await emitAck(clientB, 'get-notes', room2Id);
  const chat2 = await emitAck(clientB, 'get-chat-history', room2Id);
  const wb2 = await emitAck(clientB, 'get-whiteboard-state', room2Id);

  assert.equal(notes2.notes, '');
  assert.equal(chat2.messages.length, 0);
  assert.equal(wb2.strokes.length, 0);
  clientB.disconnect();

  await mongoose.connect(mongoUri);
  await Room.updateOne(
    { roomId: room2Id },
    { $set: { expiresAt: new Date(Date.now() - 60000) } }
  );
  await mongoose.connection.close();

  const getExpired = await apiRequest(baseUrl, `/api/${room2Id}`, { username: 'SynthUserB' });
  assert.equal(getExpired.status, 404);

  const joinExpired = await apiRequest(baseUrl, `/api/join/${room2Id}`, {
    method: 'POST',
    username: 'SynthUserA'
  });
  assert.equal(joinExpired.status, 404);

  const socketExpired = await connectSocket(baseUrl, 'SynthUserB');
  const joinSocketExpired = await emitAck(socketExpired, 'join-room', { roomId: room2Id });
  assert.equal(joinSocketExpired.ok, false);
  const notesExpired = await emitAck(socketExpired, 'get-notes', room2Id);
  assert.equal(notesExpired.ok, false);
  socketExpired.disconnect();
});

test('6b. move-stroke and delete-stroke persist across reconnects', async () => {
  const clientA = await connectSocket(baseUrl, 'SynthUserA');
  await emitAck(clientA, 'join-room', { roomId });

  await emitAck(clientA, 'drawing', {
    roomId, x0: 100, y0: 100, x1: 200, y1: 180, color: '#2866df', size: 2, strokeId: 'move-box-1', type: 'rect'
  });
  await emitAck(clientA, 'stroke-end', { roomId, strokeId: 'move-box-1' });

  const moved = await emitAck(clientA, 'move-stroke', {
    roomId, strokeId: 'move-box-1', dx: 45, dy: -20
  });
  assert.equal(moved.ok, true);
  assert.equal(moved.changed, true);
  const movedStroke = moved.strokes.find((s) => s.strokeId === 'move-box-1');
  assert.equal(movedStroke.x0, 145);
  assert.equal(movedStroke.y0, 80);

  const resized = await emitAck(clientA, 'update-stroke', {
    roomId,
    strokeId: 'move-box-1',
    strokes: [{
      x0: 145, y0: 80, x1: 345, y1: 240,
      color: '#2866df', size: 2, type: 'rect'
    }]
  });
  assert.equal(resized.ok, true);
  assert.equal(resized.changed, true);
  const resizedStroke = resized.strokes.find((s) => s.strokeId === 'move-box-1');
  assert.equal(resizedStroke.x1, 345);
  assert.equal(resizedStroke.y1, 240);

  await emitAck(clientA, 'drawing', {
    roomId, x0: 50, y0: 50, x1: 180, y1: 90,
    color: '#2866df', size: 24, fontWeight: '700', fontStyle: 'italic', align: 'center',
    text: 'Line 1\nLine 2', strokeId: 'figma-txt-1', type: 'text'
  });
  await emitAck(clientA, 'stroke-end', { roomId, strokeId: 'figma-txt-1' });
  const wbAfterText = await emitAck(clientA, 'get-whiteboard-state', roomId);
  const savedTxt = wbAfterText.strokes.find((s) => s.strokeId === 'figma-txt-1');
  assert.equal(savedTxt.text, 'Line 1\nLine 2');
  assert.equal(savedTxt.fontWeight, '700');
  assert.equal(savedTxt.fontStyle, 'italic');
  assert.equal(savedTxt.align, 'center');

  const deleted = await emitAck(clientA, 'delete-stroke', {
    roomId, strokeId: 'move-box-1'
  });
  assert.equal(deleted.ok, true);
  assert.equal(deleted.strokes.some((s) => s.strokeId === 'move-box-1'), false);

  clientA.disconnect();
});

test('7. database failure returns explicit errors and never reports unsaved edits as saved', async () => {
  const clientA = await connectSocket(baseUrl, 'SynthUserA');
  const joinOk = await emitAck(clientA, 'join-room', { roomId });
  assert.equal(joinOk.ok, true);

  await stopProcess(mongodProc);
  await new Promise((r) => setTimeout(r, 500));

  const health = await apiRequest(baseUrl, '/api/health', { username: 'SynthUserA' });
  assert.equal(health.status, 503);
  assert.equal(health.data.dbConnected, false);

  const createDuringOutage = await apiRequest(baseUrl, '/api/create', {
    method: 'POST',
    username: 'SynthUserA',
    body: { subject: 'AI', topic: 'Outage test' }
  });
  assert.equal(createDuringOutage.status, 503);

  const noteOutage = await emitAck(clientA, 'update-notes', {
    roomId,
    notes: 'Should not claim saved',
    baseVersion: 3
  });
  assert.equal(noteOutage.ok, false);

  const chatOutage = await emitAck(clientA, 'send-message', {
    roomId,
    message: { message: 'Should not broadcast or save' }
  });
  assert.equal(chatOutage.ok, false);

  const drawOutage = await emitAck(clientA, 'drawing', {
    roomId, x0: 0, y0: 0, x1: 10, y1: 10, color: '#000', size: 2, strokeId: 'outage-1', type: 'pen'
  });
  assert.equal(drawOutage.ok, false);

  clientA.disconnect();
});
