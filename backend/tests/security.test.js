/**
 * StudySync — Security & Authorization Regression Tests (Milestone 2)
 * Uses an isolated disposable local mongod instance and synthetic guest users.
 */

'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { TestSocketClient: Client } = require('./socketClient');
const origin = 'https://studysync-app.example';
class TestSocketClient extends Client {
  constructor(url, auth) { super(url, auth, origin); }
}

const BACKEND_DIR = path.resolve(__dirname, '..');
const SERVER_PATH = path.join(BACKEND_DIR, 'server.js');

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
  return spawn('mongod', [
    '--dbpath', dbPath,
    '--port', String(port),
    '--bind_ip', '127.0.0.1',
    '--logpath', path.join(dbPath, 'mongod.log'),
    '--quiet'
  ], {
    stdio: ['ignore', 'ignore', 'pipe']
  });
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

function startBackend({ port, mongoUri, frontendUrl = 'https://studysync-app.example', nodeEnv = 'test' }) {
  return spawn(process.execPath, [SERVER_PATH], {
    cwd: BACKEND_DIR,
    env: {
      PORT: String(port),
      NODE_ENV: nodeEnv,
      SKIP_DOTENV: '1',
      MONGO_URI: mongoUri,
      FRONTEND_URL: frontendUrl,
      JWT_SECRET: 'test_only_strong_jwt_secret_123456',
      PATH: process.env.PATH
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
}

async function issueGuest(baseUrl, displayName) {
  const res = await fetch(`${baseUrl}/api/auth/guest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName })
  });
  const data = await res.json();
  return { status: res.status, data };
}

let tmpDir;
let mongoPort;
let mongoUri;
let mongodProc;
let serverProc;
let baseUrl;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studysync-sec-'));
  mongoPort = await getFreePort();
  mongoUri = `mongodb://127.0.0.1:${mongoPort}/studysync_sec_test`;
  mongodProc = startMongod(tmpDir, mongoPort);
  await waitForPort(mongoPort);

  const serverPort = await getFreePort();
  baseUrl = `http://127.0.0.1:${serverPort}`;
  serverProc = startBackend({ port: serverPort, mongoUri });
  await waitForHttpHealth(baseUrl);
});

after(async () => {
  await stopProcess(serverProc);
  await stopProcess(mongodProc);
  if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1. production refuses to start without JWT_SECRET or FRONTEND_URL', async () => {
  const badPort = await getFreePort();
  const proc = spawn(process.execPath, [SERVER_PATH], {
    cwd: BACKEND_DIR,
    env: {
      PORT: String(badPort),
      NODE_ENV: 'production',
      SKIP_DOTENV: '1',
      MONGO_URI: mongoUri,
      PATH: process.env.PATH
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  const code = await new Promise((resolve) => proc.once('exit', resolve));
  assert.notEqual(code, 0);
});

test('2. unauthenticated REST and Socket requests are rejected, and x-username spoofing fails', async () => {
  const noAuth = await fetch(`${baseUrl}/api/my-rooms`);
  assert.equal(noAuth.status, 401);

  const spoofedHeader = await fetch(`${baseUrl}/api/my-rooms`, {
    headers: { 'x-username': 'VictimUser' }
  });
  assert.equal(spoofedHeader.status, 401);

  const badSocket = new TestSocketClient(baseUrl, { username: 'VictimUser' });
  await assert.rejects(() => badSocket.connect(), /Authentication required|connect_error/);
});

test('generation disabled even with an authenticated guest',async()=>{
  const session=await issueGuest(baseUrl,'NoProvider');
  const headers={Authorization:'Bearer '+session.data.data.token,'Content-Type':'application/json'};
  const status=await fetch(baseUrl+'/api/ai/status',{headers});
  assert.equal((await status.json()).data.provider,'off');
  assert.equal((await fetch(baseUrl+'/api/ai/generate',{method:'POST',headers,body:'{}'})).status,503);
});

test('3. server-side membership checks block non-members on REST and Socket.IO', async () => {
  const ownerRes = await issueGuest(baseUrl, 'OwnerGuest');
  const outsiderRes = await issueGuest(baseUrl, 'OwnerGuest'); // Same display name, different guestId!
  assert.equal(ownerRes.status, 201);
  assert.equal(outsiderRes.status, 201);
  assert.notEqual(ownerRes.data.data.user.id, outsiderRes.data.data.user.id);

  const ownerToken = ownerRes.data.data.token;
  const outsiderToken = outsiderRes.data.data.token;

  const createRes = await fetch(`${baseUrl}/api/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerToken}`
    },
    body: JSON.stringify({ subject: 'Security', topic: 'Membership Test' })
  });
  assert.equal(createRes.status, 201);
  const roomId = (await createRes.json()).data.roomId;

  // Outsider cannot read room before joining
  const outsiderGet = await fetch(`${baseUrl}/api/${roomId}`, {
    headers: { Authorization: `Bearer ${outsiderToken}` }
  });
  assert.equal(outsiderGet.status, 403);

  // Outsider does not see owner's room in /my-rooms despite having same display name
  const outsiderRooms = await fetch(`${baseUrl}/api/my-rooms`, {
    headers: { Authorization: `Bearer ${outsiderToken}` }
  });
  assert.equal(outsiderRooms.status, 200);
  const roomsData = await outsiderRooms.json();
  assert.equal(roomsData.data.length, 0);

  // Outsider socket cannot join-room or mutate room without joining via API
  const outsiderSock = new TestSocketClient(baseUrl, { token: outsiderToken });
  await outsiderSock.connect();

  const joinAck = await outsiderSock.emitAck('join-room', { roomId });
  assert.equal(joinAck.ok, false);
  assert.equal(joinAck.code, 'NOT_A_MEMBER');

  const clearAck = await outsiderSock.emitAck('clear-board', roomId);
  assert.equal(clearAck.ok, false);

  const noteAck = await outsiderSock.emitAck('update-notes', { roomId, notes: 'hacked', baseVersion: 0 });
  assert.equal(noteAck.ok, false);

  const chatAck = await outsiderSock.emitAck('send-message', { roomId, message: { message: 'hi' } });
  assert.equal(chatAck.ok, false);

  outsiderSock.disconnect();
});

test('4. payload validation, CORS origin enforcement, and socket rate limiting work', async () => {
  // Invalid display name with HTML tags
  const xssName = await issueGuest(baseUrl, '<script>alert(1)</script>');
  assert.equal(xssName.status, 400);

  // Disallowed CORS origin
  const blockedOrigin = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://evil-site.example' }
  });
  assert.equal(blockedOrigin.status, 403);

  const allowedOrigin = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: 'https://studysync-app.example' }
  });
  assert.equal(allowedOrigin.status, 200);

  // Authenticated member validation + chat rate limit
  const member = await issueGuest(baseUrl, 'ValidMember');
  const token = member.data.data.token;
  const createRes = await fetch(`${baseUrl}/api/create`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ subject: 'Math', topic: 'Validation' })
  });
  const roomId = (await createRes.json()).data.roomId;

  const sock = new TestSocketClient(baseUrl, { token });
  await sock.connect();
  assert.equal((await sock.emitAck('join-room', { roomId })).ok, true);

  // Invalid stroke type rejected
  const badStroke = await sock.emitAck('drawing', {
    roomId, x0: 0, y0: 0, x1: 10, y1: 10, type: 'malicious_type', color: '#000', size: 2
  });
  assert.equal(badStroke.ok, false);

  // Oversized chat rejected
  const longChat = await sock.emitAck('send-message', {
    roomId,
    message: { message: 'a'.repeat(501) }
  });
  assert.equal(longChat.ok, false);

  // Rate limit chat (>20 within 10s)
  let rateLimited = false;
  for (let i = 0; i < 25; i++) {
    const ack = await sock.emitAck('send-message', {
      roomId,
      message: { message: `msg ${i}` }
    });
    if (!ack.ok && /Too many messages/i.test(ack.error)) {
      rateLimited = true;
      break;
    }
  }
  assert.equal(rateLimited, true, 'Socket chat rate limiter should reject excessive rapid messages');

  sock.disconnect();
});

// Use independent synthetic identities. No production key or account is touched.
test('tickets require the exact origin, are single use, and logout revokes open connections', async () => {
  const guest = await issueGuest(baseUrl, 'RevocationTest');
  const token = guest.data.data.token;
  const headers = { Origin: origin, Authorization: 'Bearer ' + token };
  const ticket = async () => {
    const res = await fetch(baseUrl + '/api/auth/ticket', { method: 'POST', headers });
    assert.equal(res.status, 200);
    return (await res.json()).data.ticket;
  };
  const first = await ticket();
  await assert.rejects(new Client(baseUrl, { ticket: first }, 'https://other.example').connect());
  await assert.rejects(new Client(baseUrl, { ticket: first }, null).connect());
  const browser = new TestSocketClient(baseUrl, { ticket: first });
  await browser.connect();
  const replay = new TestSocketClient(baseUrl, { ticket: first });
  await assert.rejects(replay.connect(), /Authentication required/);
  replay.disconnect();
  const tab = new TestSocketClient(baseUrl, { token });
  await tab.connect();
  const unused = await ticket();
  const cookieOnly = await fetch(baseUrl + '/api/auth/me', { headers: { Cookie: 'studysync_token=' + token } });
  assert.equal(cookieOnly.status, 401);
  const logout = await fetch(baseUrl + '/api/auth/logout', {method:'POST', headers});
  assert.equal(logout.status, 200);
  assert.equal((await fetch(baseUrl + '/api/auth/me', { headers })).status, 401);
  const stale = new TestSocketClient(baseUrl, {ticket: unused});
  await assert.rejects(stale.connect(), /Authentication required/);
  stale.disconnect();
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(browser.connected, false);
  assert.equal(tab.connected, false);
});

test('an open socket expires with its server session and cannot renew', async () => {
  const jwt = require('jsonwebtoken');
  const token = jwt.sign({sub:'guest_expiry_fixture', username:'Temporary'}, 'test_only_strong_jwt_secret_123456', {expiresIn: 3});
  const client = new TestSocketClient(baseUrl, { token });
  await client.connect();
  assert.equal(client.connected, true);
  await new Promise(resolve => setTimeout(resolve, 3200));
  assert.equal(client.connected, false);
  await assert.rejects(new TestSocketClient(baseUrl, { token }).connect(), /Authentication required/);
});

test('same nickname has distinct authors and one guest has different IDs in different rooms', async () => {
  const guest = async () => (await issueGuest(baseUrl, 'Taylor')).data.data.token;
  const a = await guest(), b = await guest();
  async function post(route, token) {
    const res = await fetch(baseUrl + '/api/' + route, {
      method:'POST', headers:{ Authorization:'Bearer ' + token, 'Content-Type':'application/json' },
      body: JSON.stringify({subject:'Math',topic:'Vectors'})
    });
    assert.ok(res.ok);
    return (await res.json()).data.roomId;
  }
  const roomId = await post('create',a);
  const other = await post('create',a);
  await post('join/'+roomId,b);
  const first = new TestSocketClient(baseUrl, {token:a});
  const second = new TestSocketClient(baseUrl, {token:b});
  await first.connect();
  await second.connect();
  try {
    const x = await first.emitAck('join-room',{roomId});
    const y = await second.emitAck('join-room',{roomId});
    assert.ok(x.ownAuthorId && y.ownAuthorId);
    assert.notEqual(x.ownAuthorId,y.ownAuthorId);
    const sent = await first.emitAck('send-message',{roomId,authorId:y.ownAuthorId,message:{message:'hello'}});
    assert.equal(sent.message.authorId,x.ownAuthorId);
    const history = await second.emitAck('get-chat-history',roomId);
    assert.equal(history.messages[0].authorId,x.ownAuthorId);
    const z = await first.emitAck('join-room',{roomId:other});
    assert.ok(z.ownAuthorId);
    assert.notEqual(x.ownAuthorId,z.ownAuthorId);
  } finally { first.disconnect(); second.disconnect(); }
});

test('public health headers and server-selected room identity, expiry and typed fields', async () => {
  const health=await fetch(baseUrl+'/api/health');
  assert.equal(health.headers.get('x-content-type-options'),'nosniff');
  assert.match(health.headers.get('cache-control'),/no-store/);
  assert.ok(health.headers.get('content-security-policy'));
  assert.ok(health.headers.get('strict-transport-security'));
  const session=(await issueGuest(baseUrl,'ReviewGuest')).data.data;
  const headers={'Content-Type':'application/json',Authorization:'Bearer '+session.token};
  const create=body=>fetch(baseUrl+'/api/create',{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await create({subject:{unexpected:true},topic:'Study'})).status,400);
  const start=Date.now();
  const response=await create({subject:'Maps',topic:'Study',roomId:'CUSTOMCODE',createdBy:'other',
    expiresAt:new Date(0),creatorName:'Other',role:'owner',notes:'ignored'});
  assert.equal(response.status,201);
  const {data}=await response.json();
  assert.equal(data.creatorName,'ReviewGuest');
  assert.notEqual(data.roomId,'CUSTOMCODE');
  assert.ok(Math.abs(Date.parse(data.expiresAt)-start-86400000)<5000);
  const bad=await fetch(baseUrl+'/api/create',{method:'POST',headers,body:'{"privateMarker"'});
  assert.equal(bad.status,400);
  assert.doesNotMatch(await bad.text(),/privateMarker/);
});
