'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('failed append blocks clear and retry reconciles a lost commit response', async () => {
  process.env.STORAGE_MODE = 'memory';
  process.env.NODE_ENV = 'test';
  const store = require('../services/roomPersistence');
  const roomId = 'ABC123';
  await store.createRoom({roomId, createdBy:'guest', creatorName:'Alpha',
    subject:'Physics',topic:'Energy',expiresAt:new Date(Date.now()+60000)});
  const append = store.appendWhiteboardStrokes;
  const clear = store.clearWhiteboard;
  let stage = 'fail';
  store.appendWhiteboardStrokes = async input => {
    if (stage === 'fail') throw new Error('temporary outage');
    const saved = await append(input);
    if (stage === 'uncertain') throw new Error('lost response');
    return saved;
  };
  store.clearWhiteboard = async id => {
    if (stage === 'clear-fail') throw new Error('clear unavailable');
    return clear(id);
  };
  const handlers = {};
  const events = [];
  const io = {to: () => io, emit: (name, payload) => events.push([name,payload])};
  const socket = {...io, rooms:new Set([roomId]),
    data:{userId:'guest',authorizedRooms:new Set([roomId])},
    on: (name, fn) => { handlers[name]=fn; }};
  require('../socket/whiteboardHandler')(io,socket);
  const send = (event, data={}) => new Promise(resolve => handlers[event]({roomId,...data},resolve));
  const draw = n => send('drawing',{strokeId:'same',segmentId:'retry-segment-'+n,
    type:'pen',x0:0,y0:1,x1:n,y1:2});
  const read = async () => (await store.getWhiteboardState(roomId)).strokes;
  await draw(1);
  assert.equal((await send('clear-board')).ok,false);
  assert.equal(events.some(([name]) => name === 'board-cleared'),false);
  assert.equal(events.some(([name]) => name === 'whiteboard-error'),true);
  stage = 'uncertain';
  assert.equal((await send('stroke-end')).ok,false);
  assert.equal((await read()).length,1);
  stage = 'retry';
  assert.equal((await send('stroke-end')).ok,true);
  assert.equal((await read()).length,1);
  assert.equal(events.some(([name]) => name === 'whiteboard-state'),true);
  stage = 'clear-fail';
  await draw(2);
  assert.equal((await send('clear-board')).ok,false);
  assert.equal((await read()).length,2);
  stage = 'retry';
  const results = await Promise.all([draw(3),send('clear-board'),draw(4),send('stroke-end')]);
  assert.ok(results.every(r => r.ok));
  assert.deepEqual((await read()).map(s => s.x1),[4]);
});

