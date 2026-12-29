// One writer per mounted room. Incoming snapshots never advance a dirty edit's base.
const prefix = 'studysync:draft:';

export function cleanDrafts(all = false) {
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      let expires;
      try { expires = JSON.parse(localStorage.getItem(key))?.expires; } catch (_) {}
      if (all || !(expires > Date.now())) localStorage.removeItem(key);
    }
  } catch (_) { /* Private browsing may disable storage. */ }
}

export function createNoteWriter({ socket, roomId, userId, expiresAt, render }) {
  const key = prefix + userId + ':' + roomId.toUpperCase();
  const expires = Date.parse(expiresAt);
  let remote = { notes: '', version: -1 };
  let draft = null;
  let review = false;
  let storageWarning = false;
  let flight, timer, saved, active = false, ready = false;
  let error = '';

  function publish() {
    if (!active) return;
    render({
      version:remote.version, content: draft?.text ?? remote.notes, loaded: remote.version >= 0,
      roomText: remote.notes, review, storageWarning, saved, busy: !!flight,
      saveState: error ? 'error' : flight ? 'saving' : draft ? 'pending' : saved ? 'saved' : 'idle',
      saveError: error
    });
  }

  function persist() {
    try {
      if (!draft || !(expires > Date.now())) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify({ ...draft, expires }));
      storageWarning = false;
    } catch (_) { storageWarning = true; }
  }

  function receive(data) {
    if (typeof data === 'string') data = { notes: data, version: 0 };
    if (!Number.isInteger(data?.version) || typeof data.notes !== 'string' ||
        data.version < remote.version) return;
    remote = { version: data.version, notes: data.notes };
    ready = true;
    error = '';
    saved = null;
    if (draft && !flight) {
      if (draft.text === remote.notes) {
        draft = null;
        review = false;
        persist();
      } else if (draft.base !== remote.version) review = true;
      else if (!review) schedule();
    }
    publish();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(flush, 400);
  }

  function edit(text) {
    draft = { text, base: draft?.base ?? remote.version };
    error = '';
    persist();
    if (!review) schedule();
    publish();
  }

  async function flush() {
    clearTimeout(timer);
    if (flight) return flight;
    if (!draft) return true;
    if (!active || review) return false;
    if (!socket.connected || !ready) {
      error = 'Waiting for room sync';
      publish();
      return false;
    }
    const sent = draft;
    error = '';
    flight = new Promise(resolve => {
      socket.timeout(6000).emit('update-notes', {
        roomId, notes: sent.text, baseVersion: sent.base
      }, (err, result) => resolve(err ? null : result));
    }).then(ack => {
      flight = null;
      if (!active) return false;
      if (ack?.ok || ack?.stale) {
        if (ack.version >= remote.version) remote = { notes: ack.notes, version: ack.version };
        if (draft.text === remote.notes || (ack.ok && draft === sent)) {
          draft = null;
          saved = new Date();
          error = '';
          review = false;
        } else if (ack.ok && ack.version === remote.version) {
          draft = { ...draft, base: ack.version };
        } else {
          review = true;
          error = '';
        }
        persist();
      } else {
        error = ack?.error || 'Save unconfirmed';
        if (draft.base !== remote.version) review = true;
      }
      publish();
      if (draft && !review && !error) return flush();
      return !draft;
    });
    publish();
    return flight;
  }

  function resolveDraft(keepMine) {
    if (flight || !ready) return;
    review = false;
    error = '';
    if (keepMine) {
      draft = { ...draft, base: remote.version };
      persist();
      flush();
    } else {
      clearTimeout(timer);
      draft = null;
      persist();
      publish();
    }
  }

  function onError(e) { error = e?.message || 'Sync failed'; publish(); }
  function offline() { ready = false; if (draft) onError({ message: 'Offline' }); }
  function retry() {
    if (!ready && socket.connected) socket.emit('get-notes', roomId);
    else flush();
  }
  function mount() {
    active = true;
    const expiryTimer = setTimeout(() => cleanDrafts(), Math.max(0, expires - Date.now()));
    cleanDrafts();
    try {
      const item = JSON.parse(localStorage.getItem(key));
      if (item && item.expires === expires && item.expires > Date.now() &&
          typeof item.text === 'string' && Number.isInteger(item.base)) {
        draft = item;
        review = true;
      }
    } catch (_) { storageWarning = true; }
    socket.on('notes-sync', receive);
    socket.on('notes-updated', receive);
    socket.on('notes-error', onError);
    socket.on('disconnect', offline);
    publish();
    return () => {
      active = false;
      clearTimeout(expiryTimer);
      clearTimeout(timer);
      socket.off('notes-sync', receive);
      socket.off('notes-updated', receive);
      socket.off('notes-error', onError);
      socket.off('disconnect', offline);
    };
  }
  return { mount, edit, flush, resolveDraft, retry, dirty: () => !!draft };
}

