/**
 * StudySync — Notes.js
 * Shared Markdown Document Editor with Live Preview, Templates, & Durable Sync
 */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import GenerateSelection from "./GenerateSelection";
import { createNoteWriter } from '../utils/noteWriter';
import { snapshot } from './Revision';
import { pdf } from './studyExport';
import {
  ListTree, ChevronDown, FileText,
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
  },
  {id:'worked',label:'Worked Example',body:`# Worked Example
## Question
State the problem and what is known.
## Method
1. Choose a principle and explain why.
2. Substitute values and track units.
## Check
> Does the answer make sense? Try a different input.
`},
  {id:'exam',label:'Exam Recap',body:`# Exam Recap
## Key concepts
- Explain the idea from memory.
## Diagram challenge
Insert a figure, then hide labels in Revise.
## Common mistakes
- [ ] Identify the step you missed.
- [ ] Try a fresh question without notes.
`}
];


export default function Notes({ mapEditor, viewer, source, figures=[], openFigure, expired, onStatus, topic, socket, roomId, userId, expiresAt, saveRef, isJoined = true }) {
  const locked=viewer||expired;
  const editor = useRef(null);
  const [fontSize, setFontSize]   = useState(16);
  const [viewMode, setViewMode]   = useState('write'); // 'write' | 'preview'
  const [state, render] = useState({ content: '', loaded: false });
  const { content, loaded, saved, saveState, saveError, review, roomText, busy, storageWarning } = state;
  React.useLayoutEffect(()=>{source.current.content=content;source.current.ready=loaded;},[source,content,loaded]);
  const writer = useMemo(() => createNoteWriter({ socket, roomId, userId, expiresAt, render }),
    [socket, roomId, userId, expiresAt]);
  React.useImperativeHandle(saveRef, () => writer, [writer]);
  useEffect(() => writer.mount(), [writer]);
  useEffect(() => {
    if (isJoined) socket.emit('get-notes', roomId);
  }, [isJoined, socket, roomId]);

  const preview = useRef(null);
  const status = review ? 'Compare drafts' : saveError ? 'Notes unsaved' : !loaded ? 'Loading notes' :
    saveState === 'saving' ? 'Saving notes…' : saveState === 'pending' ? 'Unsaved notes' : '';
  useEffect(() => { onStatus(status); }, [onStatus, status]);
  const outline = useMemo(() => {
    let fenced = false;
    const headings = [];
    let offset = 0;
    for (const line of content.split('\n')) {
      if (line.trim().startsWith('```')) fenced = !fenced;
      const match = !fenced && line.match(/^(#{1,3})\s+(.+)$/);
      if (match) headings.push({ level: match[1].length, title: match[2], offset });
      offset += line.length + 1;
    }
    return headings;
  }, [content]);

  function jump(index) {
    if (viewMode === 'preview') {
      const heading = preview.current.querySelectorAll('h1,h2,h3')[index];
      heading?.scrollIntoView({ block: 'start' });
      preview.current.focus({ preventScroll: true });
      return;
    }
    const field = editor.current;
    const start = outline[index].offset;
    field.focus();
    field.setSelectionRange(start, start + outline[index].title.length + outline[index].level + 1);
    // Measure soft-wrapped lines with the editor's current font and width.
    const mirror = field.cloneNode();
    mirror.removeAttribute('id');
    mirror.value = content.slice(0, start);
    Object.assign(mirror.style, { position:'absolute', visibility:'hidden', height:'1px',
      minHeight:0, width:field.clientWidth+'px', paddingBlock:0, overflow:'hidden' });
    field.after(mirror);
    field.scrollTop = Math.max(0, mirror.scrollHeight - 65);
    mirror.remove();
  }

  function handleChange(e) {
    if (loaded && !locked) writer.edit(e.target.value);
  }

  const wordCount = content.trim().split(/\s+/).filter(Boolean).length;

  function applyDraft(nextText, cursorPos = null) {
    if (locked) return;
    writer.edit(nextText);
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
    const next = content.trim() ? `${content.trimEnd()}\n\n${body}` : body;
    applyDraft(next, next.length);
  }

  async function handleExportPDF() {
    try {await pdf(snapshot(source,roomId));}
    catch(e) {window.alert(e.message);}
  }

  return (
    <div className="notes">
      <div className="notes__header">
        <details>
          <summary title="Document outline" aria-label="Outline"><ListTree size={17}/><span>Outline</span><ChevronDown size={13}/></summary>
          <div className="desk-menu">
            <small>Document outline</small>
            {!outline.length && <p>Add a heading with # to start your outline.</p>}
            {outline.map((item,i) => <button key={item.offset} style={{paddingLeft:12*item.level}}
              onClick={e => {e.currentTarget.closest('details').open = false; jump(i);}}>{item.title}</button>)}
          </div>
        </details>
        <div className="notes__view-switch" role="group" aria-label="Document view">
          <button aria-pressed={viewMode === 'write'} onClick={() => setViewMode('write')} title="Edit Markdown">
            <Pencil size={14}/> Write
          </button>
          <button aria-pressed={viewMode === 'preview'} onClick={() => setViewMode('preview')} title="Preview rendered Markdown">
            <Eye size={15}/> Preview
          </button>
        </div>
        <details>
          <summary aria-label="Insert" title="Insert"><Plus size={16}/><span>Insert</span></summary>
          <div className="desk-menu" onClick={e => {
            if (e.target.closest('button')) e.currentTarget.closest('details').open = false;
          }}>
            <GenerateSelection {...{editor,source,roomId,mapEditor,content}} version={state.version}
              enabled={loaded && !locked && isJoined && viewMode==='write' && !writer.dirty()}/>
            <small>Insert block</small>
            <button disabled={!loaded || locked || !isJoined} onClick={()=>mapEditor.current?.open()}><Code2 size={16}/>Concept map</button>
            {[[Heading2,'Heading',()=>insertSnippet('## Section\n')],[List,'Bullet list',()=>addList('bullet')],
              [ListOrdered,'Numbered list',()=>addList('number')],[ListChecks,'Checklist',()=>addList('task')],
              [Code2,'Code block',()=>insertSnippet('```\n\n```\n')]].map(([Icon,label,action]) =>
                <button key={label} disabled={!loaded || locked} onClick={action}><Icon size={16}/>{label}</button>)}
            {figures.length>0 && <small>Linked figures</small>}
            {figures.map(f=><button key={f.id} disabled={!loaded || locked}
              onClick={()=>insertSnippet('[[figure:'+roomId.toUpperCase()+':'+f.id+']]\n')}>Link · {f.title}</button>)}
            <small>Templates</small>
            {DOC_TEMPLATES.map(t => <button key={t.id} disabled={!loaded || locked} onClick={() => insertTemplate(t.body)}>
              <LayoutTemplate size={16}/>{t.label}</button>)}
          </div>
        </details>
        <button id="export-pdf-btn" title="Export to PDF" aria-label="Export PDF" disabled={!loaded} onClick={handleExportPDF}><Download size={16}/></button>
      </div>

      {storageWarning && <div role="alert">Local recovery storage unavailable.</div>}
      {review && loaded && (
        <section className="notes__review" aria-label="Compare notes">
          <strong role="alert">Draft retained. Compare before saving.</strong>
          <pre aria-label="Current room notes">{roomText || '(empty room notes)'}</pre>
          <button disabled={locked || busy || !isJoined} onClick={() => writer.resolveDraft(true)}>Save my draft over room</button>
          <button disabled={expired || busy || !isJoined} onClick={() => writer.resolveDraft(false)}>Discard my draft</button>
        </section>
      )}
      {saveError && !review && (
        <div className="notes__review" role="alert">
          {saveError} <button disabled={locked} onClick={writer.retry}>Retry</button>
          {writer.dirty() && !busy && loaded &&
            <button disabled={!isJoined} onClick={() => writer.resolveDraft(false)}>Discard my draft</button>}
        </div>
      )}
      <div className="notes__page" hidden={viewMode !== 'write'}>
        <div className="notes__paper">
          <div className="notes__eyebrow"><FileText size={14}/> {topic}</div>
          {!content && loaded && !locked && <div className="notes__starter">
            <button onClick={() => insertTemplate(DOC_TEMPLATES[1].body)}><LayoutTemplate size={15}/> Start with Lecture Notes</button>
          </div>}
          <textarea ref={editor} style={{ fontSize }} id="notes-editor" aria-label="Notes Editor"
            className="notes__editor" value={content} onChange={handleChange} readOnly={!loaded || locked}
            placeholder={loaded ? 'Write your notes here. Use # for a heading or Insert for more options.' : 'Loading shared notes…'} spellCheck />
        </div>
      </div>
      <div className="notes__preview-scroll" ref={preview} tabIndex={0} aria-label="Document preview" hidden={viewMode !== 'preview'} style={{ fontSize }}>
        <div className="notes__paper">
          <div className="notes__eyebrow"><FileText size={14}/> {topic}</div>
          <MarkdownPreview openMap={!locked && isJoined ? text=>mapEditor.current?.open(text) : null} roomId={roomId} figures={figures} openFigure={openFigure} content={content} />
        </div>
      </div>
      <div className="notes__meta">
        <span>{wordCount} {wordCount === 1 ? 'word' : 'words'}</span>
        {saved && !status && <span>Saved {saved.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>}
        <button title="Decrease font size" aria-label="Decrease font size" disabled={fontSize<=12} onClick={()=>setFontSize(fontSize-1)}><Minus size={14}/></button>
        <span>{fontSize}px</span>
        <button title="Increase font size" aria-label="Increase font size" disabled={fontSize>=24} onClick={()=>setFontSize(fontSize+1)}><Plus size={14}/></button>
      </div>
    </div>
  );
}
