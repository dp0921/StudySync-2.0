// A drawing acknowledgement only means buffered. Hold each original segment
// until the server confirms a stroke-end barrier for the captured batch.
export function createBoardOutbox(socket, roomId, onPending, onError) {
  const items = new Map();
  let flight, joined = false;
  let sequence = 0;
  const client = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');

  function send(event, payload) {
    return new Promise(resolve => {
      if (!joined || !socket.connected) return resolve({ error: 'Offline. Retry when connected.' });
      socket.timeout(7000).emit(event, payload, (err, ack) => {
        resolve(err || !ack ? { error: 'Board save unconfirmed. Retry.' } : ack);
      });
    });
  }

  function add(stroke) {
    stroke.segmentId = client + '-' + (++sequence);
    const payload = { ...stroke, roomId };
    items.set(stroke.segmentId, { payload, sent: send('drawing', payload) });
    onPending(true);
  }

  function flush() {
    if (flight) return flight;
    if (!items.size) return Promise.resolve(true);
    const batch = [...items.values()];
    flight = (async () => {
      const responses = await Promise.all(batch.map(item => item.sent || send('drawing', item.payload)));
      const failed = responses.find(ack => !ack.ok);
      const barrier = failed || await send('stroke-end', { roomId });
      flight = null;
      if (!barrier.ok) {
        // When only some packets hit the drawing budget, retry those packets
        // without consuming the entire next window replaying accepted ones.
        batch.forEach((item, index) => {
          item.sent = failed && responses[index].ok ? Promise.resolve(responses[index]) : null;
        });
        onError(barrier.error || 'Board not saved. Retry.');
        return false;
      }
      for (const item of batch) items.delete(item.payload.segmentId);
      if (items.size) return flush();
      onPending(false);
      onError('');
      return true;
    })();
    return flight;
  }

  function setJoined(value) {
    joined = value;
    for (const item of items.values()) item.sent = null;
    if (joined && items.size) flush();
  }
  return { add, flush, setJoined, dirty: () => items.size > 0 };
}

