/**
 * StudySync — Notes.js
 * Eraser-style Markdown Document Editor with Live Preview, Templates, & Durable Sync
 */
import React, { useState, useEffect, useRef } from 'react';
import { jsPDF } from 'jspdf';
import {
  FileText,
  Download,
  List,
  ListChecks,
  ListOrdered,
  Heading2,
  Code2,
  Eye,
  Pencil,
  Minus,
  Plus,
  LayoutTemplate
} from 'lucide-react';
import MarkdownPreview from './MarkdownPreview';
import './Notes.css';

const DOC_TEMPLATES = [
  {
    id: 'design-doc',
    label: 'Design Doc',
    body: `# Architecture & System Design

## Problem Statement
Summarize the goal, constraints, and non-goals for this session.

## Core Components
- **Client**: Interactive workspace UI
- **API / Realtime**: Stateless REST + Socket.IO rooms
- **Storage**: MongoDB Atlas persistence

## Action Items
- [ ] Define data flow on the diagram canvas
- [ ] Document edge cases & failure modes
`
  },
  {
    id: 'lecture',
    label: 'Lecture Notes',
    body: `# Lecture Summary

> Key takeaway: capture core definitions first, then trace an example.

## Concepts
1. Primary principle or theorem
2. Time / space trade-offs

## Questions to Review
- [ ] Re-derive core formula without notes
- [ ] Sketch diagram on the canvas
`
  }
];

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
  const [fontSize, setFontSize]   = useState(15);
  const [viewMode, setViewMode]   = useState('write'); // 'write' | 'preview'
  const [showTpl, setShowTpl]     = useState(false);
  const [snapshot, setSnapshot]   = useState('');
  const [pending, setPending]     = useState(null);
  const [loaded, setLoaded]       = useState(false);
  const [saved, setSaved]         = useState(null);
  const [saveState, setSaveState] = useState('idle');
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

  function applyDraft(nextText, cursorPos = null) {
    setPending(nextText);
    setSaveState('idle');
    setSaveError('');
    setViewMode('write');
    requestAnimationFrame(() => {
      if (!editor.current) return;
      editor.current.focus();
      if (cursorPos !== null) {
        editor.current.setSelectionRange(cursorPos, cursorPos);
      }
    });
  }

  function addList(kind) {
    if (!loaded) return;
    const field = editor.current;
    if (!field) {
      const prefix = kind === 'number' ? '1. ' : kind === 'task' ? '- [ ] ' : '- ';
      applyDraft((content ? content + '\n' : '') + prefix);
      return;
    }
    const start = content.lastIndexOf('\n', field.selectionStart - 1) + 1;
    const end = field.selectionEnd;
    const lines = content.slice(start, end).split('\n');
    const updated = lines
      .map((line, i) => {
        const prefix = kind === 'number' ? `${i + 1}. ` : kind === 'task' ? '- [ ] ' : '- ';
        return prefix + line.replace(/^(?:-\s*\[[ xX]\]\s*|[☐•*-]\s*|\d+\.\s*)/, '');
      })
      .join('\n');
    applyDraft(content.slice(0, start) + updated + content.slice(end), start + updated.length);
  }

  function insertSnippet(snippet) {
    if (!loaded) return;
    const field = editor.current;
    const pos = field ? field.selectionStart : content.length;
    const prefix = pos > 0 && content[pos - 1] !== '\n' ? '\n' : '';
    const next = content.slice(0, pos) + prefix + snippet + content.slice(pos);
    applyDraft(next, pos + prefix.length + snippet.length);
  }

  function insertTemplate(body) {
    if (!loaded) return;
    setShowTpl(false);
    const next = content.trim() ? `${content.trimEnd()}\n\n${body}` : body;
    applyDraft(next, next.length);
  }

  function handleExportPDF() {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('StudySync Document', 20, 20);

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
          <h3 className="notes__title">
            <FileText size={16} /> Document
          </h3>
          <span className="notes__wc mono">{wordCount}w</span>
        </div>

        <div className="notes__actions">
          {saveState === 'saving' && <span className="notes__saving">Saving…</span>}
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
          <div className="notes__view-switch" role="group" aria-label="Document view">
            <button
              type="button"
              aria-pressed={viewMode === 'write'}
              onClick={() => setViewMode('write')}
              title="Edit Markdown"
            >
              <Pencil size={13} /> Write
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'preview'}
              onClick={() => setViewMode('preview')}
              title="Preview rendered Markdown"
            >
              <Eye size={13} /> Preview
            </button>
          </div>
          <button
            id="export-pdf-btn"
            className="notes__export-btn"
            onClick={handleExportPDF}
            title="Export to PDF"
          >
            <Download size={14} /> PDF
          </button>
        </div>
      </div>

      <div className="notes__tools" role="group" aria-label="Markdown tools">
        <button title="Heading" disabled={!loaded} onClick={() => insertSnippet('## Section\n')}>
          <Heading2 size={15} />
        </button>
        <button title="Bullet list" disabled={!loaded} onClick={() => addList('bullet')}>
          <List size={15} />
        </button>
        <button title="Numbered list" disabled={!loaded} onClick={() => addList('number')}>
          <ListOrdered size={15} />
        </button>
        <button title="Checklist" disabled={!loaded} onClick={() => addList('task')}>
          <ListChecks size={15} />
        </button>
        <button title="Code block" disabled={!loaded} onClick={() => insertSnippet('```\n\n```\n')}>
          <Code2 size={15} />
        </button>

        <div className="notes__tpl-wrap">
          <button
            type="button"
            className="notes__tpl-btn"
            disabled={!loaded}
            onClick={() => setShowTpl((s) => !s)}
            aria-expanded={showTpl}
            title="Insert document template"
          >
            <LayoutTemplate size={14} /> Templates
          </button>
          {showTpl && (
            <div className="notes__tpl-menu">
              {DOC_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => insertTemplate(tpl.body)}
                >
                  {tpl.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="notes__font-ctrl">
          <button title="Decrease font size" disabled={fontSize <= 12} onClick={() => setFontSize(fontSize - 1)}>
            <Minus size={14} />
          </button>
          <span className="mono">{fontSize}px</span>
          <button title="Increase font size" disabled={fontSize >= 24} onClick={() => setFontSize(fontSize + 1)}>
            <Plus size={14} />
          </button>
        </div>
      </div>

      {topic && <h2 className="notes__topic">{topic}</h2>}

      {viewMode === 'preview' ? (
        <div className="notes__preview-scroll" style={{ fontSize }}>
          <MarkdownPreview content={content} />
        </div>
      ) : (
        <>
          <label htmlFor="notes-editor" className="visually-hidden">
            Notes Editor
          </label>
          <textarea
            ref={editor}
            style={{ fontSize }}
            id="notes-editor"
            name="notes"
            className="notes__editor"
            value={content}
            onChange={handleChange}
            readOnly={!loaded}
            placeholder={
              loaded
                ? 'Write Markdown notes, headings (#), checklists (- [ ]), or code blocks (```)…'
                : 'Loading shared notes…'
            }
            spellCheck
          />
        </>
      )}
    </div>
  );
}
