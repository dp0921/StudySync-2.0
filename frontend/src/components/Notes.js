/**
 * StudySync — Notes.js
 * CO5: useEffect, useState, custom hooks; CO1: Debounce, ES6+
 * CO6: Socket.io auto-save sync; PDF export with jsPDF
 */
import React, { useState, useEffect } from 'react';
import { jsPDF } from 'jspdf';
import { NotebookPen, Download, List, ListChecks, ListOrdered, Minus, Plus } from 'lucide-react';
import './Notes.css';

export default function Notes({ topic, socket, roomId, userName }) {
  const editor = React.useRef(null);
  const [fontSize, setFontSize] = useState(16);
  const [snapshot, setSnapshot]  = useState('');
  const [saved,     setSaved]    = useState(null); // Date of last save

  // Keep remote snapshots separate from edits queued for broadcast.
  const [pending, setPending] = useState(null);

  const content = pending ?? snapshot;

  useEffect(() => {
    if (!socket) return;
    function receive(text) {
      setSnapshot(text);
    }
    socket.on('notes-sync', receive);
    socket.on('notes-updated', receive);
    socket.emit('get-notes', roomId);
    return () => {
      socket.off('notes-sync', receive);
      socket.off('notes-updated', receive);
    };
  }, [socket, roomId]);

  useEffect(() => {
    if (!socket || pending === null) return;
    const timer = setTimeout(() => {
      socket.emit('update-notes', { roomId, notes: pending, userName });
      setSnapshot(pending);
      setSaved(new Date());
      setPending(null);
    }, 400);
    return () => clearTimeout(timer);
  }, [pending, socket, roomId, userName]);

  function handleChange(e) {
    setPending(e.target.value);
    setSaved(null);
  }

  const wordCount = content.trim().split(/\s+/).filter(Boolean).length;

  function addList(kind) {
    const field = editor.current;
    const start = content.lastIndexOf('\n', field.selectionStart - 1) + 1;
    const end = field.selectionEnd;
    const lines = content.slice(start, end).split('\n');
    const updated = lines.map((line, i) => {
      const prefix = kind === 'number' ? (i + 1) + '. ' : kind === 'task' ? '☐ ' : '• ';
      return prefix + line.replace(/^(?:[☐•]|\d+\.) /, '');
    }).join('\n');
    setPending(content.slice(0, start) + updated + content.slice(end));
    setSaved(null);
    field.focus();
    requestAnimationFrame(() => field.setSelectionRange(start + updated.length, start + updated.length));
  }

  function handleExportPDF() {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    // Title
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('StudySync Notes', 20, 20);

    // Room info
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100);
    doc.text(`Room: ${roomId}   Exported: ${new Date().toLocaleString()}`, 20, 28);

    // Line
    doc.setDrawColor(180);
    doc.line(20, 32, 190, 32);

    // Content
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
          {saved && (
            <span className="notes__saved">
              Saved {saved.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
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
        <button title="Bullet list" onClick={() => addList('bullet')}><List /></button>
        <button title="Numbered list" onClick={() => addList('number')}><ListOrdered /></button>
        <button title="Checklist" onClick={() => addList('task')}><ListChecks /></button>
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
        placeholder="Start writing…"
        spellCheck
      />
    </div>
  );
}
