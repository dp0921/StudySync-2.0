/* global globalThis */
import { createNoteWriter, cleanDrafts } from './noteWriter';
import { createBoardOutbox } from './boardOutbox';

// react-scripts' jsdom has no Web Crypto. Supply Node's browser-compatible API.
beforeAll(() => {
  if (!globalThis.crypto) Object.defineProperty(globalThis, 'crypto', {
    value: require('crypto').webcrypto, configurable: true
  });
});

function harness() {
  const handlers = {};
  const sends = [];
  const socket = {
    connected: true, on: (name, fn) => { handlers[name] = fn; }, off: jest.fn(),
    timeout() { return this; },
    emit(event, payload, ack) { sends.push({event, payload, ack}); }
  };
  let view;
  const writer = createNoteWriter({ roomId: 'ABC123', userId: 'guest', socket,
    expiresAt: new Date(Date.now()+60000).toISOString(), render: data => { view = data; } });
  const stop = writer.mount();
  handlers['notes-sync']({notes: 'base', version: 1});
  return { socket, writer, sends, handlers, stop, state: () => view };
}

afterEach(() => { localStorage.clear(); });

test('a late ack serializes a newer edit using the confirmed base', async () => {
  const { writer, sends, state, stop } = harness();
  writer.edit('a');
  const done = writer.flush();
  writer.edit('ab');
  expect(sends).toHaveLength(1);
  sends[0].ack(null, {ok:true, version:2, notes:'a'});
  await Promise.resolve();
  expect(sends[1].payload.baseVersion).toBe(2);
  expect(state().saveState).toBe('saving');
  sends[1].ack(null, {ok:true, version:3, notes:'ab'});
  expect(await done).toBe(true);
  expect(writer.dirty()).toBe(false);
  stop();
});

test('remote edits during debounce require an explicit decision', async () => {
  const {writer, handlers, sends, state, stop} = harness();
  writer.edit('mine');
  handlers['notes-updated']({notes:'theirs',version:2});
  expect(await writer.flush()).toBe(false);
  expect(sends).toHaveLength(0);
  expect(state()).toMatchObject({review:true, content:'mine',roomText:'theirs'});
  stop();
});

test('stale reply retains the draft and logout cleanup removes recovery data', async () => {
  const {writer, sends, state, stop} = harness();
  writer.edit('local');
  const done = writer.flush();
  sends[0].ack(null, {ok:false, stale:true, notes:'peer', version:2});
  expect(await done).toBe(false);
  expect(state()).toMatchObject({content:'local', review:true, roomText:'peer'});
  expect(localStorage.length).toBe(1);
  cleanDrafts(true);
  expect(localStorage.length).toBe(0);
  stop();
});

test('expired recovery is purged and a timeout can be retried', async () => {
  localStorage.setItem('studysync:draft:old', JSON.stringify({ expires: 1 }));
  const {writer, sends, stop} = harness();
  expect(localStorage.length).toBe(0);
  writer.edit('local');
  const done = writer.flush();
  sends[0].ack(new Error('timeout'));
  expect(await done).toBe(false);
  expect(writer.dirty()).toBe(true);
  const retry = writer.flush();
  sends[1].ack(null, {ok:true, notes:'local', version:2});
  expect(await retry).toBe(true);
  stop();
});

test('board barrier failure retains IDs across retry', async () => {
  const sent = [];
  let fail = true;
  const socket = { connected:true, timeout(){return this;}, emit(event, data, ack) {
    if (event === 'drawing') sent.push(data.segmentId);
    ack(null, {ok: event === 'drawing' || !fail});
  }};
  const board = createBoardOutbox(socket, 'ABC123', jest.fn(), jest.fn());
  board.setJoined(true);
  board.add({strokeId:'one'});
  board.add({strokeId:'one'});
  expect(await board.flush()).toBe(false);
  expect(board.dirty()).toBe(true);
  fail = false;
  expect(await board.flush()).toBe(true);
  expect(sent[0]).not.toBe(sent[1]);
  expect(sent.slice(0,2)).toEqual(sent.slice(2));
  expect(board.dirty()).toBe(false);
});

