/**
 * StudySync — MarkdownPreview.js
 * XSS-safe React Markdown renderer for shared study notes.
 */
import React from 'react';
import { reference } from './studyExport';

function renderInline(text) {
  if (!text) return null;
  const parts = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIdx = 0;
  let match;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parts.push(text.slice(lastIdx, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(<code key={key++}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else {
      parts.push(token);
    }
    lastIdx = tokenRegex.lastIndex;
  }

  if (lastIdx < text.length) {
    parts.push(text.slice(lastIdx));
  }
  return parts;
}

function FigureLink({figure,open}) {
  const ref=React.useRef(null);
  React.useEffect(()=>{
    if (figure?.bounds) figure.paint(ref.current);
  },[figure]);
  if (!figure?.bounds) return <p role="status">Figure unavailable in this room</p>;
  return <button className="fig-link" onClick={e=>open(figure.id,e.currentTarget)}>
    <span>View on canvas ↗</span><strong>{figure.title}</strong>
    <canvas aria-hidden="true" ref={ref} width="960" height="320"/>
  </button>;
}

export default function MarkdownPreview({ openMap, content, figures=[], openFigure, roomId }) {
  if (!content || !content.trim()) {
    return (
      <div className="md-preview md-preview--empty">
        <p>Nothing written yet. Choose Write to start your notes.</p>
      </div>
    );
  }

  const lines = content.split(/\r?\n/);
  const blocks = [];
  let i = 0;
  let links = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    const link=reference.exec(line.trim());
    if (link) {
      const f=++links<=32 && link[1]===roomId?.toUpperCase() && figures.find(item=>item.id===link[2]);
      blocks.push(<FigureLink key={key++} figure={f} open={openFigure}/>);
      i++;
      continue;
    }
    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      const concept=lang==='concept-map' && lines[i]?.trim()==='```';
      i++; // skip closing fence
      blocks.push(
        <pre key={key++} className="md-pre">
          {lang && <span className="md-pre__lang">{lang}</span>}
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      if (concept && openMap) blocks.push(<button className="map-fence" key={key++}
        onClick={()=>openMap(codeLines.join('\n'))}>Preview concept map</button>);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const lvl = headingMatch[1].length;
      const HeadingTag = `h${lvl}`;
      blocks.push(<HeadingTag key={key++}>{renderInline(headingMatch[2])}</HeadingTag>);
      i++;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('> ')) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i++;
      }
      blocks.push(
        <blockquote key={key++}>{renderInline(quoteLines.join(' '))}</blockquote>
      );
      continue;
    }

    // Checklist items
    if (/^(?:-\s*\[[ xX]\]|[☐☑])\s+/.test(line.trim())) {
      const items = [];
      while (i < lines.length && /^(?:-\s*\[[ xX]\]|[☐☑])\s+/.test(lines[i].trim())) {
        const trimmed = lines[i].trim();
        const checked = trimmed.startsWith('☑') || /^-\s*\[[xX]\]/.test(trimmed);
        const label = trimmed.replace(/^(?:-\s*\[[ xX]\]|[☐☑])\s+/, '');
        items.push(
          <li key={items.length} className={`md-task ${checked ? 'md-task--done' : ''}`}>
            <span className="md-task__box" aria-hidden="true">{checked ? '✓' : ''}</span>
            <span>{renderInline(label)}</span>
          </li>
        );
        i++;
      }
      blocks.push(<ul key={key++} className="md-task-list">{items}</ul>);
      continue;
    }

    // Bullet list
    if (/^(?:[-*•])\s+/.test(line.trim())) {
      const items = [];
      while (i < lines.length && /^(?:[-*•])\s+/.test(lines[i].trim())) {
        const label = lines[i].trim().replace(/^(?:[-*•])\s+/, '');
        items.push(<li key={items.length}>{renderInline(label)}</li>);
        i++;
      }
      blocks.push(<ul key={key++}>{items}</ul>);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line.trim())) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        const label = lines[i].trim().replace(/^\d+\.\s+/, '');
        items.push(<li key={items.length}>{renderInline(label)}</li>);
        i++;
      }
      blocks.push(<ol key={key++}>{items}</ol>);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() && !reference.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('> ') &&
      !/^(?:[-*•]|\d+\.|-\s*\[[ xX]\]|[☐☑])\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(<p key={key++}>{renderInline(paraLines.join(' '))}</p>);
  }

  return <div className="md-preview">{blocks}</div>;
}
