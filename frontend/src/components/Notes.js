/**
 * StudySync — Notes.js
 * CO5: useEffect, useState, custom hooks; CO1: Debounce, ES6+
 * CO6: Socket.io durable auto-save sync with optimistic concurrency; PDF export with jsPDF
 */
import React, { useState, useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { NotebookPen, Download, List, ListChecks, ListOrdered, Minus, Plus } from 'lucide-react';
import './Notes.css';

function normalizePayload(payload) {
  if (typeof payload === 'string') {
    return { notes: payload, version: 0 };
  }
  return {
    notes: typeof payload?.notes === 'string' ? payload.notes : '',
    version: typeof payload?.version === 'number' ? payload.version : 0
  };
}

export default function Notes({ topic, socket, roomId, userName, isJoined = true }) {
  const editor = useRef(null);
  const [fontSize, setFontSize]   = useState(16);
  const [snapshot, setSnapshot]   = useState('');
  const [pending, setPending]     = useState(null);
  const [loaded, setLoaded]       = useState(false);
  const [saved, setSaved]         = useState(null);
  const [saveState, setSaveState] = useState('idle'); // 'idle' | 'saving' | 'saved' | 'error'
  const [saveError, setSaveError] = useState('');
  const [syncTick, setSyncTick]   = useState(0);

  const serverVersionRef = useRef(0);
  const pendingRef       = useRef(null);
  pendingRef.current     = pending;

  const content = pending ?? snapshot;

  useEffect(() => {
    if (!socket) return;
    setLoaded(false);
    setSaveState('idle');
    setSaveError('');

    function onSync(payload) {
      const { notes, version } = normalizePayload(payload);
      serverVersionRef.current = version;
      setSnapshot(notes);
      setLoaded(true);
      setSaveError('');
      setSyncTick((t) => t + 1);
    }

    function onRemoteUpdate(payload) {
      const { notes, version } = normalizePayload(payload);
      serverVersionRef.current = version;
      setSnapshot(notes);
      setLoaded(true);
    }

    function onNotesError(err) {
      setSaveState('error');
      setSaveError(err?.message || 'Unable to sync notes');
    }

    socket.on('notes-sync', onSync);
    socket.on('notes-updated', onRemoteUpdate);
    socket.on('notes-error', onNotesError);

    return () => {
      socket.off('notes-sync', onSync);
      socket.off('notes-updated', onRemoteUpdate);
      socket.off('notes-error', onNotesError);
    };
  }, [socket, roomId]);

  useEffect(() => {
    if (!socket || !isJoined) return;
    socket.emit('get-notes', roomId);
  }, [socket, roomId, isJoined]);

  useEffect(() => {
    if (!socket || !loaded || pending === null) return;

    if (!socket.connected) {
      setSaveState('error');
      setSaveError('Offline — waiting to reconnect');
      return;
    }

    const textToSave = pending;
    const timer = setTimeout(() => {
      if (!socket.connected) {
        setSaveState('error');
        setSaveError('Offline — changes not saved');
        return;
      }

      setSaveState('saving');
      setSaveError('');

      socket.emit(
        'update-notes',
        {
          roomId,
          notes: textToSave,
          baseVersion: serverVersionRef.current,
          userName
        },
        (ack) => {
          if (ack?.ok) {
            serverVersionRef.current = ack.version;
            setSnapshot(ack.notes);
            if (pendingRef.current === textToSave) {
              setPending(null);
            }
            setSaved(new Date());
            setSaveState('saved');
            setSaveError('');
            return;
          }

          if (ack?.stale) {
            serverVersionRef.current = ack.version ?? serverVersionRef.current;
            if (typeof ack.notes === 'string') {
              setSnapshot(ack.notes);
            }
            if (pendingRef.current === textToSave) {
              setPending(null);
              setSaveState('error');
              setSaveError('Updated with newer notes from room');
            } else {
              // User typed more while save was in flight; trigger retry against updated version
              setSyncTick((t) => t + 1);
            }
            return;
          }

          setSaveState('error');
          setSaveError(ack?.error || 'Changes could not be saved');
        }
      );
    }, 400);

    return () => clearTimeout(timer);
  }, [pending, loaded, socket, roomId, userName, syncTick]);

  function handleChange(e) {
    if (!loaded) return;
    setPending(e.target.value);
    setSaveState('idle');
    setSaveError('');
  }

  const wordCount = content.trim().split(/\s+/).filter(Boolean).length;

  function addList(kind) {
    if (!loaded) return;
    const field = editor.current;
    const start = content.lastIndexOf('\n', field.selectionStart - 1) + 1;
    const end = field.selectionEnd;
    const lines = content.slice(start, end).split('\n');
    const updated = lines.map((line, i) => {
      const prefix = kind === 'number' ? (i + 1) + '. ' : kind === 'task' ? '☐ ' : '• ';
      return prefix + line.replace(/^(?:[☐•]|\d+\.) /, '');
    }).join('\n');
    setPending(content.slice(0, start) + updated + content.slice(end));
    setSaveState('idle');
    setSaveError('');
    field.focus();
    requestAnimationFrame(() => field.setSelectionRange(start + updated.length, start + updated.length));
  }

  function handleExportPDF() {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('StudySync Notes', 20, 20);

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100);
    doc.text(`Room: ${roomId}   Exported: ${new Date().toLocaleString()}`, 20, 28);

    doc.setDrawColor(180);
    doc.line(20, 32, 190, 32);

    doc.setFontSize(12);
    doc.setTextColor(30);
    const lines = doc.splitTextToSize(content || '(no content)', 170);
    doc.text(lines, 20, 42);

    doc.save(`studysync-notes-${roomId}.pdf`);
  }

  return (
    <div className="notes">
      <div className="notes__header">
        <div className="notes__title-group">
          <h3 className="notes__title"><NotebookPen size={18} /> Shared notes</h3>
          <span className="notes__wc">{wordCount} words</span>
        </div>

        <div className="notes__actions">
          {saveState === 'saving' && (
            <span className="notes__saving">Saving…</span>
          )}
          {saveState === 'saved' && saved && (
            <span className="notes__saved">
              Saved {saved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </span>
          )}
          {saveState === 'error' && (
            <span className="notes__error" role="status">
              {saveError || 'Not saved'}
            </span>
          )}
          <button
            id="export-pdf-btn"
            className="notes__export-btn"
            onClick={handleExportPDF}
            title="Export to PDF"
          >
            <Download size={15} /> PDF
          </button>
        </div>
      </div>

      <div className="notes__tools" role="group" aria-label="Note tools">
        <button title="Bullet list" disabled={!loaded} onClick={() => addList('bullet')}><List /></button>
        <button title="Numbered list" disabled={!loaded} onClick={() => addList('number')}><ListOrdered /></button>
        <button title="Checklist" disabled={!loaded} onClick={() => addList('task')}><ListChecks /></button>
        <button title="Decrease font size" disabled={fontSize <= 12} onClick={() => setFontSize(fontSize - 1)}><Minus /></button>
        <span>{fontSize}px</span>
        <button title="Increase font size" disabled={fontSize >= 24} onClick={() => setFontSize(fontSize + 1)}><Plus /></button>
      </div>
      {topic && <h2 className="notes__topic">{topic}</h2>}
      <label htmlFor="notes-editor" className="visually-hidden">Notes Editor</label>
      <textarea
        ref={editor}
        style={{ fontSize }}
        id="notes-editor"
        name="notes"
        className="notes__editor"
        value={content}
        onChange={handleChange}
        readOnly={!loaded}
        placeholder={loaded ? 'Start writing…' : 'Loading shared notes…'}
        spellCheck
      />
    </div>
  );
}
