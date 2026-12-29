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
    SKIP_DOTENV: '1', AI_MAPS:'mock',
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

  // The last three groups belong to B. A must not erase those.
  const clientB=await connectSocket(baseUrl,'SynthUserB');
  await emitAck(clientB,'join-room',{roomId});
  const own=await emitAck(clientA,'undo-stroke',roomId);
  assert.equal(own.strokes.length,4);
  assert.ok(own.strokes.every(s=>s.strokeId!=='pen-group-1'));
  assert.equal((await emitAck(clientA,'undo-stroke',roomId)).changed,false);
  const diag=await emitAck(clientB,'undo-stroke',roomId);
  assert.equal(diag.strokes.length,2);
  assert.ok(diag.strokes.every(s=>s.strokeId!=='diag-1'));
  await emitAck(clientB,'undo-stroke',roomId);
  await emitAck(clientB,'undo-stroke',roomId);
  clientB.disconnect();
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

test('6c. segment receipts survive duplicate delivery and clear', async () => {
  const client = await connectSocket(baseUrl, 'SynthUserA');
  try {
    await emitAck(client, 'join-room', {roomId});
    const mark = {roomId, strokeId:'retry-group', segmentId:'segment-retry-01',
      x0:1, y0:1, x1:2, y1:2, type:'pen'};
    async function draw(data) {
      assert.equal((await emitAck(client,'drawing',data)).ok,true);
    }
    const end = () => emitAck(client, 'stroke-end', {roomId});
    const read = async () => (await emitAck(client,'get-whiteboard-state',roomId))
      .strokes.filter(s => s.strokeId === mark.strokeId);
    await draw(mark);
    const first = await end();
    await draw(mark);
    assert.equal((await end()).version, first.version);
    assert.equal((await read()).length, 1);
    await draw(mark);
    await draw({...mark, segmentId:'segment-retry-02'});
    assert.equal((await end()).ok,true);
    assert.equal((await read()).length,2);
    await draw({...mark, segmentId:'segment-retry-03'});
    assert.equal((await emitAck(client, 'clear-board',roomId)).ok,true);
    await draw(mark);
    assert.equal((await end()).ok,true);
    assert.equal((await read()).length,0);
  } finally {
    client.disconnect();
  }
});

test('6d. figure CAS, member movement, undo, anchored edges, room isolation and recovery', async () => {
  const a=await connectSocket(baseUrl,'SynthUserA');
  const b=await connectSocket(baseUrl,'SynthUserB');
  let fresh;
  async function snapshot(client) {
    const pending=waitForEvent(client,'figure-state');
    assert.ok((await emitAck(client,'get-whiteboard-state',roomId)).ok);
    return pending;
  }
  try {
    for(const c of [a,b]) assert.ok((await emitAck(c,'join-room',{roomId})).ok);
    let state=await snapshot(a);
    const op=(action,data={},client=a)=>emitAck(client,'figure-edit',{roomId,action,base:state.version,...data});
    const edit=async (action,data)=>{
      const r=await op(action,data);
      assert.ok(r.ok,r.error);
      state=await snapshot(a);
      return state.figures.at(-1);
    };
    assert.equal(state.figures.length,0);
    assert.equal((await op('create',{members:['foreign'],title:'Missing'})).ok,false);
    const figure=await edit('create',{members:[],title:'Source',x:20,y:30});
    const id=figure.id;
    const target=await edit('add',{id,title:'Target'});
    const [node,to]=target.nodes.map(n=>n.id);
    const linked=await edit('connect',{id,node,to});
    const moved=await edit('move',{id,node,dx:15,dy:32});
    assert.equal(moved.nodes[0].y0,62);
    assert.deepEqual(moved.edges,linked.edges);
    assert.deepEqual(await edit('undo'),linked);
    const races=await Promise.all([op('rename',{id,title:'A'}),op('rename',{id,title:'B'},b)]);
    assert.equal(races.filter(r=>r.ok).length,1);
    assert.match(races.find(r=>!r.ok).error,/changed/);
    state=await snapshot(a);
    const other=(await apiRequest(baseUrl,'/api/create',{method:'POST',username:'SynthUserA',body:{subject:'Test',topic:'Other'}})).data.data.roomId;
    assert.equal((await op('rename',{id,roomId:other,title:'No'})).ok,false);
    assert.equal((await emitAck(a,'update-notes',{roomId,notes:'[[figure:'+other+':'+id+']]',baseVersion:0})).error,'Use up to 32 figure links from this room only.');
    fresh=await connectSocket(baseUrl,'SynthUserA');
    await emitAck(fresh,'join-room',{roomId});
    assert.deepEqual((await snapshot(fresh)).figures,state.figures);
    for (const strokeId of ['one','two']) {
      assert.ok((await emitAck(a,'drawing',{roomId,strokeId,type:'pen',x0:5,y0:5,x1:15,y1:18})).ok);
    }
    const raw=await edit('create',{title:'Pair',members:['one','two']});
    assert.equal((await edit('move',{id:raw.id,dx:10,dy:5})).bounds.x0,15);
    assert.deepEqual(await edit('undo'),raw);
    assert.ok((await emitAck(a,'clear-board',roomId)).ok);
    assert.deepEqual((await snapshot(a)).figures,[]);
  } finally {
    a.disconnect(); b.disconnect(); fresh?.disconnect();
  }
});

test('6e. live role enforcement, authored undo, figure doubts, orphans and expiry', async () => {
  const sockets=[];
  const creator='GroupOwner';
  const id=(await apiRequest(baseUrl,'/api/create',{method:'POST',username:creator,
    body:{subject:'Biology',topic:'Flow'}})).data.data.roomId;
  async function join(name) {
    if (name!==creator) assert.equal((await apiRequest(baseUrl,'/api/join/'+id,{method:'POST',username:name})).status,200);
    const s=await connectSocket(baseUrl,name);
    sockets.push(s);
    s.actor=(await emitAck(s,'join-room',{roomId:id})).ownAuthorId;
    return s;
  }
  const send=(s,event,data={})=>emitAck(s,event,{roomId:id,...data});
  const draw=(s,strokeId)=>send(s,'drawing',{strokeId,authorId:'forged',type:'pen',x0:1,y0:1,x1:8,y1:8});
  const role=(s,target,value)=>send(s,'set-role',{member:target.actor,role:value});
  async function state(s) {
    return emitAck(s,'get-collaboration',id);
  }
  try {
    const a=await join(creator),b=await join('FirstEditor'),c=await join('SecondEditor'),v=await join('Reader');
    assert.ok((await draw(v,'initial')).ok);
    assert.ok((await role(a,v,'viewer')).ok);
    assert.ok((await role(b,v,'editor')).denied);
    assert.ok(!(await role(a,a,'viewer')).ok);
    for (const event of ['drawing','update-notes','figure-edit','stroke-end','move-stroke','update-stroke',
      'undo-stroke','delete-stroke','clear-board','send-message','typing-start','typing-stop','doubt-change','set-role']) {
      assert.equal((await send(v,event,{role:'owner'})).denied,true,event);
    }
    assert.ok((await send(b,'clear-board')).denied);
    const late=await join('LateGuest');
    assert.ok((await draw(late,'late')).denied);
    const again=await join('Reader');
    assert.ok((await draw(again,'reconnect')).denied);
    assert.ok((await role(a,v,'editor')).ok);
    assert.ok((await draw(again,'restored')).ok);
    assert.ok((await role(a,v,'viewer')).ok);
    assert.ok((await draw(again,'secondTab')).denied);
    assert.ok((await draw(b,'mine')).ok);
    assert.ok((await draw(c,'peer')).ok);
    const u=await send(b,'undo-stroke');
    assert.equal(u.strokes.some(s=>s.strokeId==='mine'),false);
    assert.equal(u.strokes.find(s=>s.strokeId==='peer').authorId,c.actor);
    assert.ok((await send(b,'move-stroke',{strokeId:'peer',dx:11,dy:0})).changed);
    assert.equal((await send(c,'undo-stroke')).changed,false);
    const first=waitForEvent(b,'figure-state');
    assert.ok((await send(b,'figure-edit',{base:0,action:'create',title:'Cycle',members:[],x:1,y:1})).ok);
    const f=(await first).figures[0];
    assert.ok(!(await send(c,'figure-edit',{base:1,action:'undo'})).ok);
    assert.ok(!(await send(c,'doubt-change',{action:'ask',figureId:'missing',text:'Wrong room'})).ok);
    assert.ok((await send(b,'doubt-change',{action:'ask',figureId:f.id,text:'Why?'})).ok);
    const thread=(await state(v)).doubts[0].id;
    assert.ok((await send(c,'doubt-change',{action:'reply',thread,text:'Energy.'})).ok);
    assert.ok((await send(b,'doubt-change',{action:'resolve',thread,resolved:true})).ok);
    assert.ok(!(await send(c,'doubt-change',{action:'reply',thread,text:'Late'})).ok);
    assert.ok((await send(b,'figure-edit',{action:'remove',id:f.id,base:1})).ok);
    const restored=(await state(await join('Reader'))).doubts[0];
    assert.ok(restored.orphan && restored.resolved);
    assert.equal(restored.messages.length,2);
    assert.deepEqual((await send(v,'get-chat-history')).messages,[]);
    await mongoose.connect(mongoUri);
    await Room.updateOne({roomId:id},{$set:{expiresAt:new Date(Date.now()-10000)}});
    await mongoose.connection.close();
    assert.equal((await role(a,v,'editor')).ok,false);
    assert.equal((await send(b,'doubt-change',{action:'resolve',thread,resolved:false})).ok,false);
    assert.equal((await draw(b,'expired')).ok,false);
  } finally {for (const s of sockets) s.disconnect();}
});

test('6f. bounded map grammar, cycle layout, round trips and diagnostics',()=>{
  const {parse,serialize,sourceFor,preview}=require('../services/conceptMap');
  const source='map Food web\na = Sun\nb = ઘાસ\nc = Rabbit\nd = Fox\na -> b\nb -> c\nc -> a';
  const parsed=parse(source);
  assert.deepEqual(parse(serialize(parsed)),parsed);
  const make=()=>preview({},{base:0,source}).figure;
  const f=make();
  assert.deepEqual(parse(sourceFor(f)),parsed);
  const coords=x=>x.nodes.map(n=>[n.x0,n.y0]);
  assert.deepEqual(coords(f),coords(make()));
  assert.ok(coords(f).flat().every(Number.isFinite));
  assert.equal(new Set(coords(f).map(String)).size,4);
  for (const [src,problem] of [
    ['map Test\na = Hello\na = Two',/Line 3 .*Duplicate/],
    ['map Test\na = Hello\na -> z',/Line 3 .*Unknown/],
    ['map Test\na = Hello\na -> a',/Line 3/],
    [source+'\na -> b',/Duplicate relationship/],
    ['map Test\na = <script>alert(1)<\/script>',/Line 2/],
    ['map Test\na = https://example.invalid',/Line 2/],
    ['map Test\na = ![image](file)',/Line 2/],
    ['map Test\na = document.write(5)',/Line 2/],
    ['map Test\na = **bold**',/Line 2/],
    ['map Test\na = '+ 'ક'.repeat(3000),/8 KiB/],
    ['map Test\n'+'\n'.repeat(96),/Line 97/],
    ['map Test\n'+Array.from({length:25},(_,i)=>'n'+i+' = A').join('\n'),/Line 26/]
  ]) assert.throws(()=>parse(src),problem);
});

test('6g. map preview barriers, author checks, regeneration, undo and reload',async()=>{
  const sockets=[];
  const id=(await apiRequest(baseUrl,'/api/create',{method:'POST',username:'MapOwner',
    body:{subject:'Ecology',topic:'Connections'}})).data.data.roomId;
  async function join(name) {
    if (name!=='MapOwner') await apiRequest(baseUrl,'/api/join/'+id,{method:'POST',username:name});
    const s=await connectSocket(baseUrl,name);
    sockets.push(s);
    s.actor=(await emitAck(s,'join-room',{roomId:id})).ownAuthorId;
    return s;
  }
  const send=(s,event,data)=>emitAck(s,event,{roomId:id,...data});
  const apply=(s,r)=>send(s,'figure-edit',{action:'concept',ticket:r.ticket,base:r.base,prepared:{concept:true,title:'Untrusted'}});
  const read=async s=>{
    const state=waitForEvent(s,'figure-state');
    const result=await emitAck(s,'get-whiteboard-state',id);
    return {...await state,marks:result.strokes};
  };
  try {
    const a=await join('MapOwner'),b=await join('MapEditor');
    const source='map Cycle\na = Water\nb = Vapour\na -> b\nb -> a';
    const preview=(s,base,text=source,target)=>send(s,'preview-concept',{base,source:text,target});
    assert.ok((await send(a,'drawing',{strokeId:'sketch',type:'pen',x0:5,x1:20,y0:5,y1:20})).ok);
    const before=await read(a);
    assert.equal((await preview(a,0,source+'\na = Again')).ok,false);
    assert.equal((await apply(a,{ticket:'fake',base:0})).ok,false);
    const draft=await preview(a,0);
    assert.ok(draft.ok);
    assert.equal((await apply(b,draft)).ok,false);
    assert.deepEqual(await read(a),before);
    assert.ok((await apply(a,draft)).ok);
    assert.equal((await apply(a,draft)).ok,false);
    const f=(await read(a)).figures[0];
    assert.equal(f.title,'Cycle');
    const old=await preview(a,1,source,f.id);
    assert.ok((await send(b,'figure-edit',{base:1,action:'move',id:f.id,node:f.nodes[0].id,dx:30,dy:20})).ok);
    assert.equal((await apply(a,old)).ok,false);
    const moved=(await read(a)).figures[0];
    const revision=await preview(a,2,source.replace('Water','Liquid water')+'\nc = Rain\nb -> c',f.id);
    assert.ok((await apply(a,revision)).ok);
    const after=await read(await join('MapOwner'));
    assert.deepEqual(after.marks,before.marks);
    const updated=after.figures[0];
    assert.equal(updated.id,f.id);
    assert.equal(updated.nodes[0].id,f.nodes[0].id);
    assert.equal(updated.nodes[0].x0,f.nodes[0].x0+30);
    assert.equal(updated.nodes[0].y0,f.nodes[0].y0+20);
    assert.equal(updated.nodes[0].label,'Liquid water');
    assert.deepEqual(updated.edges.slice(0,2),f.edges);
    assert.ok((await send(a,'figure-edit',{action:'undo',base:3})).ok);
    assert.deepEqual((await read(a)).figures[0],moved);
    const pending=await preview(b,4);
    assert.ok((await send(a,'set-role',{role:'viewer',member:b.actor})).ok);
    assert.ok((await apply(b,pending)).denied);
    assert.ok((await preview(b,4)).denied);
    assert.equal((await read(a)).version,4);
  } finally {for(const s of sockets) s.disconnect();}
});

test('6h. generation authorisation, source boundaries and replay',async()=>{
  const sockets=[];
  const id=(await apiRequest(baseUrl,'/api/create',{method:'POST',username:'GenOwner',
    body:{subject:'Ecology',topic:'Connections'}})).data.data.roomId;
  async function join(name) {
    if (name!=='GenOwner') await apiRequest(baseUrl,'/api/join/'+id,{method:'POST',username:name});
    const s=await connectSocket(baseUrl,name);
    sockets.push(s);
    s.actor=(await emitAck(s,'join-room',{roomId:id})).ownAuthorId;
    return s;
  }
  const send=(s,event,data)=>emitAck(s,event,{roomId:id,...data});
  const apply=(s,r)=>send(s,'figure-edit',{action:'concept',ticket:r.ticket,base:r.base,prepared:{concept:true,title:'Untrusted'}});
  const read=async s=>{
    const state=waitForEvent(s,'figure-state');
    const result=await emitAck(s,'get-whiteboard-state',id);
    return {...await state,marks:result.strokes};
  };
  try {
    const a=await join('GenOwner'),b=await join('GenEditor');
    const text='Sunlight Grass Rabbit Fox';
    const notes='Before '+text+' After';
    const update=(notes,baseVersion)=>send(a,'update-notes',{notes,baseVersion});
    assert.ok((await update(notes,0)).ok);
    const path='/api/ai/generate';
    const data={roomId:id,start:7,end:7+text.length,text,base:0,version:1,provider:'mock',consent:true};
    const post=(extra={},username='GenEditor')=>apiRequest(baseUrl,path,{method:'POST',username,body:{...data,...extra}});
    assert.equal((await fetch(baseUrl+path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,401);
    assert.equal((await post({},'Outside')).status,403);
    assert.equal((await post({consent:false})).status,400);
    for (const bad of [{start:6},{end:999},{version:0},{text:'Injected'},{text:notes,start:0,end:notes.length}])
      assert.equal((await post(bad)).status,409);
    const first=(await post()).data.data;
    assert.deepEqual(first.anchors.map(x=>x.label),text.split(' '));
    const preview=(s,{source,grant})=>send(s,'preview-concept',{source,grant,base:0});
    assert.equal((await preview(a,first)).ok,false);
    const other=(await apiRequest(baseUrl,'/api/create',{method:'POST',username:'GenEditor',
      body:{subject:'Math',topic:'Numbers'}})).data.data.roomId;
    const outsider=await connectSocket(baseUrl,'GenEditor');sockets.push(outsider);
    await emitAck(outsider,'join-room',{roomId:other});
    assert.equal((await emitAck(outsider,'preview-concept',{roomId:other,base:0,source:first.source,grant:first.grant})).ok,false);
    const draft=await preview(b,first);
    assert.ok(draft.ok);
    const role=role=>send(a,'set-role',{role,member:b.actor});
    assert.ok((await role('viewer')).ok);
    assert.ok((await apply(b,draft)).denied);
    assert.equal((await post()).status,403);
    assert.ok((await role('editor')).ok);
    assert.ok((await update(notes+'!',1)).ok);
    assert.equal((await apply(b,draft)).ok,false);
    assert.equal((await read(a)).version,0);
    const fresh=(await post({version:2})).data.data;
    const pending=await preview(b,fresh);
    assert.ok((await apply(b,pending)).ok);
    assert.equal((await apply(b,pending)).ok,false);
    assert.equal((await preview(b,fresh)).ok,false);
    const f=(await read(await join('GenEditor'))).figures[0];
    assert.equal(f.title,'Study concepts');
    assert.ok((await send(b,'figure-edit',{base:1,action:'move',id:f.id,node:f.nodes[0].id,dx:20,dy:20})).ok);
    assert.equal((await read(a)).figures[0].nodes[0].x0,f.nodes[0].x0+20);
    assert.ok((await send(b,'figure-edit',{action:'undo',base:2})).ok);
    assert.deepEqual((await read(a)).figures[0],f);
  } finally {for(const s of sockets) s.disconnect();}
});

test('persistent Gemini budget survives reconnect and caps concurrent reservations without provider calls',async()=>{
  const previous=process.env.MONGO_URI;
  const storage=process.env.STORAGE_MODE;
  process.env.MONGO_URI=mongoUri;
  process.env.STORAGE_MODE='mongodb';
  const budget=require('../services/generation');
  try {
    await mongoose.connect(mongoUri);
    for(let i=0;i<3;i++){
      assert.ok(await budget.reserve('student','gemini'));
      budget.release('student');
    }
    await mongoose.connection.close();
    await mongoose.connect(mongoUri);
    assert.equal(await budget.reserve('student','gemini'),false);
    for(let i=0;i<16;i++){
      assert.ok(await budget.reserve('guest'+i,'gemini'));
      budget.release('guest'+i);
    }
    const pair=await Promise.all(['x','y'].map(u=>budget.reserve(u,'gemini')));
    assert.equal(pair.filter(Boolean).length,1);
    assert.equal(await budget.reserve('another','gemini'),false);
  } finally {
    for(const u of ['student','x','y'])budget.release(u);
    await mongoose.connection.close();
    if(previous===undefined) delete process.env.MONGO_URI; else process.env.MONGO_URI=previous;
    if(storage===undefined) delete process.env.STORAGE_MODE; else process.env.STORAGE_MODE=storage;
  }
});

test('Mongoose promise middleware hashes only modified passwords',async()=>{
  const User=require('../models/User');
  const password=require('node:crypto').randomUUID();
  await mongoose.connect(mongoUri);
  try {
    const user=await User.create({username:'Example',email:'test@example.invalid',password});
    assert.notEqual(user.password,password);
    assert.ok(await user.comparePassword(password));
    const hash=user.password;
    user.username='Updated';
    await user.save();
    assert.equal(user.password,hash);
    user.password=require('node:crypto').randomUUID();
    await user.save();
    assert.equal(await user.comparePassword(password),false);
  } finally {await mongoose.connection.close();}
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

test('figure budgets and legacy projection', () => {
  const {edit,project}=require('../services/figures');
  const room={whiteboardStrokes:[{strokeId:'old',type:'card-client',x0:0,y0:5,x1:80,y1:70}]};
  const req={action:'create',base:0,members:['old'],title:'Legacy'};
  const created=edit(room,req);
  assert.equal(project(created.figures,room.whiteboardStrokes)[0].bounds.x1,80);
  assert.equal(room.whiteboardStrokes[0].type,'card-client');
  assert.throws(()=>edit(room,{...req,members:Array(129).fill('old')}),/Limit/);
  assert.throws(()=>edit({...room,figures:Array(32).fill(created.figures[0])},req),/Limit/);
  assert.throws(()=>edit({...room,figures:[{...created.figures[0],members:[],nodes:Array(512).fill({label:'字'.repeat(80),id:'long synthetic label for budget test'})}]},req),/storage full/);
});
