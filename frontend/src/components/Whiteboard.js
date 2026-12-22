/**
 * StudySync — Whiteboard.js
 * Eraser-style infinite dot-grid canvas with Diagram-as-Code, pan/zoom,
 * stroke undo, flowchart shapes, text tool, and durable server persistence.
 */
import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  Hand,
  Pencil,
  Eraser,
  Square,
  Circle,
  Diamond,
  MoveUpRight,
  Type,
  Undo2,
  Trash2,
  Download,
  Maximize,
  Workflow,
  Check,
  SlidersHorizontal,
  Code2,
  X,
  Play
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { architecture, drawCard } from './diagram';
import { DIAGRAM_TEMPLATES, buildDiagramMarks, parseDiagramCode } from '../utils/diagramCode';
import './Whiteboard.css';

const PRESET_COLORS = [
  '#242424', '#2866df', '#7a5af8', '#1a8a5b', '#cf741a', '#ec2c40'
];

const SHAPE_TOOLS = ['rect', 'circle', 'diamond', 'arrow'];
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 5;
const ZOOM_STEP = 0.1;

export default function Whiteboard({ socket, roomId, userName, isJoined = true }) {
  const { isDark } = useTheme();

  const [empty, setEmpty]         = useState(true);
  const [label, setLabel]         = useState(null);
  const [palette, setPalette]     = useState(false);
  const [codeOpen, setCodeOpen]   = useState(false);
  const [diagramText, setDiagramText] = useState(DIAGRAM_TEMPLATES[0].code);
  const [wbError, setWbError]     = useState('');

  const canvasRef          = useRef(null);
  const drawing            = useRef(false);
  const hasStrokeSegments  = useRef(false);
  const lastPos            = useRef({ x: 0, y: 0 });
  const allStrokes         = useRef([]);
  const currentStrokeIdRef = useRef(null);

  const [color, setColor]               = useState(PRESET_COLORS[1]);
  const [brushSize, setBrushSize]       = useState(3);
  const [tool, setTool]                 = useState('pen');
  const [pan, setPan]                   = useState({ x: 0, y: 0 });
  const [scale, setScale]               = useState(1);
  const [currentShape, setCurrentShape] = useState(null);

  const panRef          = useRef(pan);
  const scaleRef        = useRef(scale);
  const currentShapeRef = useRef(currentShape);
  const colorRef        = useRef(color);
  const brushSizeRef    = useRef(brushSize);
  const isDarkRef       = useRef(isDark);

  panRef.current          = pan;
  scaleRef.current        = scale;
  currentShapeRef.current = currentShape;
  colorRef.current        = color;
  brushSizeRef.current    = brushSize;
  isDarkRef.current       = isDark;

  const drawSingleStroke = useCallback((ctx, s) => {
    ctx.save();

    if (s.color === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      // Ensure dark ink adapts cleanly on dark canvas
      const strokeColor =
        isDarkRef.current && (s.color === '#242424' || s.color === '#25273e' || s.color === '#000000')
          ? '#f1f1f1'
          : s.color;
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = strokeColor;
    }

    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const { x0, y0, x1, y1 } = s;

    if (typeof s.type === 'string' && s.type.startsWith('card-')) {
      drawCard(ctx, s, isDarkRef.current);
    } else if (s.type === 'text') {
      ctx.font = '600 17px Inter, system-ui, sans-serif';
      ctx.fillText(s.text, x0, y0);
    } else if (!s.type || s.type === 'pen' || s.type === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    } else if (s.type === 'rect') {
      ctx.beginPath();
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
    } else if (s.type === 'circle') {
      const rx = Math.abs(x1 - x0) / 2;
      const ry = Math.abs(y1 - y0) / 2;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, 2 * Math.PI);
      ctx.stroke();
    } else if (s.type === 'diamond') {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      ctx.beginPath();
      ctx.moveTo(cx, y0);
      ctx.lineTo(x1, cy);
      ctx.lineTo(cx, y1);
      ctx.lineTo(x0, cy);
      ctx.closePath();
      ctx.stroke();
    } else if (s.type === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      const angle = Math.atan2(y1 - y0, x1 - x0);
      const arrowLen = Math.max(11, s.size * 3.5);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - arrowLen * Math.cos(angle - Math.PI / 6), y1 - arrowLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x1 - arrowLen * Math.cos(angle + Math.PI / 6), y1 - arrowLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, []);

  const redrawAll = useCallback((strokes, currentPan, currentScale, activeShape) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(currentPan.x, currentPan.y);
    ctx.scale(currentScale, currentScale);

    strokes.forEach((s) => drawSingleStroke(ctx, s));

    if (activeShape) {
      drawSingleStroke(ctx, {
        ...activeShape,
        color: colorRef.current,
        size: brushSizeRef.current
      });
    }
    ctx.restore();
  }, [drawSingleStroke]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width;
      canvas.height = rect.height;
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, currentShapeRef.current);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas.parentElement);
    return () => observer.disconnect();
  }, [redrawAll]);

  useEffect(() => {
    redrawAll(allStrokes.current, pan, scale, currentShape);
  }, [pan, scale, currentShape, color, brushSize, isDark, redrawAll]);

  useEffect(() => {
    if (!socket) return;

    const onState = (strokes) => {
      const list = Array.isArray(strokes) ? strokes : [];
      setEmpty(!list.length);
      setWbError('');
      allStrokes.current = list;
      redrawAll(list, panRef.current, scaleRef.current, currentShapeRef.current);
    };

    const onDrawUpdate = (stroke) => {
      setEmpty(false);
      allStrokes.current.push(stroke);
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) {
        ctx.save();
        ctx.translate(panRef.current.x, panRef.current.y);
        ctx.scale(scaleRef.current, scaleRef.current);
        drawSingleStroke(ctx, stroke);
        ctx.restore();
      }
    };

    const onCleared = () => {
      setEmpty(true);
      setWbError('');
      allStrokes.current = [];
      const ctx = canvasRef.current?.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    };

    const onWbError = (err) => {
      setWbError(err?.message || 'Whiteboard save error');
    };

    socket.on('whiteboard-state', onState);
    socket.on('draw-update', onDrawUpdate);
    socket.on('board-cleared', onCleared);
    socket.on('whiteboard-error', onWbError);

    return () => {
      socket.off('whiteboard-state', onState);
      socket.off('draw-update', onDrawUpdate);
      socket.off('board-cleared', onCleared);
      socket.off('whiteboard-error', onWbError);
    };
  }, [socket, roomId, drawSingleStroke, redrawAll]);

  useEffect(() => {
    if (!socket || !isJoined) return;
    socket.emit('get-whiteboard-state', roomId);
  }, [socket, roomId, isJoined]);

  function getPos(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function getVirtualPos(e) {
    const pos = getPos(e);
    return { x: (pos.x - pan.x) / scale, y: (pos.y - pan.y) / scale };
  }

  function emitStrokeEnd(strokeId) {
    if (!socket) return;
    socket.emit('stroke-end', { roomId, strokeId }, (ack) => {
      if (ack?.ok) {
        setWbError('');
      } else if (ack?.error) {
        setWbError(ack.error);
      }
    });
  }

  function onMouseDown(e) {
    if (e.target !== canvasRef.current) return;

    setPalette(false);
    if (tool === 'text') {
      setLabel(getVirtualPos(e));
      return;
    }
    drawing.current = true;
    hasStrokeSegments.current = false;
    const strokeId = `s-${userName || 'u'}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
    currentStrokeIdRef.current = strokeId;

    if (tool === 'pan') {
      lastPos.current = getPos(e);
    } else if (SHAPE_TOOLS.includes(tool)) {
      const vpos = getVirtualPos(e);
      lastPos.current = vpos;
      setCurrentShape({ type: tool, x0: vpos.x, y0: vpos.y, x1: vpos.x, y1: vpos.y, strokeId });
    } else {
      lastPos.current = getVirtualPos(e);
    }
  }

  function onMouseMove(e) {
    if (!drawing.current) return;

    if (tool === 'pan') {
      const curr = getPos(e);
      const prev = lastPos.current;
      setPan((p) => ({ x: p.x + (curr.x - prev.x), y: p.y + (curr.y - prev.y) }));
      lastPos.current = curr;
      return;
    }

    const curr = getVirtualPos(e);

    if (SHAPE_TOOLS.includes(tool)) {
      setCurrentShape((prev) => (prev ? { ...prev, x1: curr.x, y1: curr.y } : null));
      return;
    }

    const prev = lastPos.current;
    const activeColor = tool === 'eraser' ? 'eraser' : color;
    const activeSize = tool === 'eraser' ? brushSize * 4 : brushSize;

    const ctx = canvasRef.current.getContext('2d');
    ctx.save();
    ctx.translate(pan.x, pan.y);
    ctx.scale(scale, scale);
    drawSingleStroke(ctx, {
      x0: prev.x,
      y0: prev.y,
      x1: curr.x,
      y1: curr.y,
      color: activeColor,
      size: activeSize,
      type: 'pen'
    });
    ctx.restore();

    const newStroke = {
      x0: prev.x,
      y0: prev.y,
      x1: curr.x,
      y1: curr.y,
      color: activeColor,
      size: activeSize,
      strokeId: currentStrokeIdRef.current,
      type: 'pen'
    };
    setEmpty(false);
    hasStrokeSegments.current = true;
    allStrokes.current.push(newStroke);
    socket.emit('drawing', { roomId, ...newStroke });
    lastPos.current = curr;
  }

  function onMouseUp() {
    if (!drawing.current) return;
    drawing.current = false;
    const strokeId = currentStrokeIdRef.current;

    if (currentShape) {
      const finalShape = {
        x0: currentShape.x0,
        y0: currentShape.y0,
        x1: currentShape.x1,
        y1: currentShape.y1,
        color,
        size: brushSize,
        strokeId,
        type: currentShape.type
      };
      setEmpty(false);
      allStrokes.current.push(finalShape);
      socket.emit('drawing', { roomId, ...finalShape });
      emitStrokeEnd(strokeId);
      setCurrentShape(null);
    } else if (hasStrokeSegments.current) {
      emitStrokeEnd(strokeId);
    }

    hasStrokeSegments.current = false;
    currentStrokeIdRef.current = null;
  }

  function handleWheel(e) {
    e.preventDefault();
    const rect = canvasRef.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
    const newScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale + delta));
    if (newScale === scale) return;
    const r = newScale / scale;
    setScale(newScale);
    setPan({ x: mouseX - (mouseX - pan.x) * r, y: mouseY - (mouseY - pan.y) * r });
  }

  function zoomIn() {
    const ns = Math.min(MAX_ZOOM, scale + ZOOM_STEP);
    const c = canvasRef.current;
    if (!c) return;
    const cx = c.width / 2;
    const cy = c.height / 2;
    const r = ns / scale;
    setPan((p) => ({ x: cx - (cx - p.x) * r, y: cy - (cy - p.y) * r }));
    setScale(ns);
  }

  function zoomOut() {
    const ns = Math.max(MIN_ZOOM, scale - ZOOM_STEP);
    const c = canvasRef.current;
    if (!c) return;
    const cx = c.width / 2;
    const cy = c.height / 2;
    const r = ns / scale;
    setPan((p) => ({ x: cx - (cx - p.x) * r, y: cy - (cy - p.y) * r }));
    setScale(ns);
  }

  function handleExport() {
    const link = document.createElement('a');
    link.download = `whiteboard-${roomId}.png`;
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  }

  function fit(strokes) {
    if (!strokes.length) return;
    const { width, height } = canvasRef.current;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const { x0, y0, x1, y1 } of strokes) {
      left = Math.min(left, x0, x1);
      top = Math.min(top, y0, y1);
      right = Math.max(right, x0, x1);
      bottom = Math.max(bottom, y0, y1);
    }
    const zoom = Math.max(
      MIN_ZOOM,
      Math.min(1.1, (width - 80) / (right - left || 1), (height - 200) / (bottom - top || 1))
    );
    setScale(zoom);
    setPan({
      x: (width - (left + right) * zoom) / 2,
      y: (height - (top + bottom) * zoom) / 2 + 16
    });
  }

  function insert(marks) {
    const strokeId = `${userName}-${Date.now()}-${Math.random()}`;
    for (const mark of marks) {
      const stroke = { ...mark, strokeId };
      allStrokes.current.push(stroke);
      socket.emit('drawing', { roomId, ...stroke });
    }
    emitStrokeEnd(strokeId);
    setEmpty(false);
    redrawAll(allStrokes.current, pan, scale);
  }

  function handleRenderDiagramCode() {
    const { marks } = buildDiagramMarks(diagramText);
    if (!marks.length) {
      setWbError('Add at least one node or connection (e.g. Web -> API).');
      return;
    }
    setWbError('');
    insert(marks);
    fit(marks);
    setCodeOpen(false);
  }

  function addLabel(event) {
    event.preventDefault();
    const text = event.target.elements.caption.value.trim();
    if (text) {
      const ctx = canvasRef.current.getContext('2d');
      ctx.font = '600 17px Inter, system-ui, sans-serif';
      insert([
        {
          type: 'text',
          color,
          text,
          size: 2,
          x0: label.x,
          y0: label.y,
          x1: label.x + ctx.measureText(text).width,
          y1: label.y - 18
        }
      ]);
    }
    setLabel(null);
  }

  function handleUndo() {
    socket.emit('undo-stroke', roomId, (ack) => {
      if (ack && !ack.ok && ack.error) {
        setWbError(ack.error);
      }
    });
  }

  function handleClear() {
    if (window.confirm('Clear the entire board for everyone?')) {
      socket.emit('clear-board', roomId, (ack) => {
        if (ack && !ack.ok && ack.error) {
          setWbError(ack.error);
        }
      });
    }
  }

  const tools = [
    ['pan', 'Pan', Hand],
    ['pen', 'Pen', Pencil],
    ['eraser', 'Eraser', Eraser],
    ['rect', 'Rectangle', Square],
    ['circle', 'Circle', Circle],
    ['diamond', 'Diamond', Diamond],
    ['arrow', 'Arrow', MoveUpRight],
    ['text', 'Text', Type]
  ];

  const parsedPreview = parseDiagramCode(diagramText);

  return (
    <div className="wb">
      <div className="wb__toolbar" role="group" aria-label="Drawing tools">
        {tools.map(([id, title, Icon]) => (
          <button
            key={id}
            id={'wb-tool-' + id}
            className="wb__tool-btn"
            onClick={() => {
              setTool(id);
              setLabel(null);
              setPalette(false);
            }}
            aria-pressed={tool === id}
            aria-label={title}
            title={title}
          >
            <Icon size={17} />
          </button>
        ))}
        <span className="wb__divider" />
        <button
          id="wb-tool-code"
          className="wb__code-btn"
          aria-expanded={codeOpen}
          aria-pressed={codeOpen}
          onClick={() => {
            setCodeOpen((prev) => !prev);
            setPalette(false);
          }}
          title="Diagram-as-Code"
        >
          <Code2 size={16} />
          <span>Diagram Code</span>
        </button>
        <button
          className="wb__tool-btn wb__style"
          aria-label="Brush settings"
          title="Brush settings"
          aria-expanded={palette}
          onClick={() => setPalette(!palette)}
        >
          <SlidersHorizontal size={17} style={{ color }} />
        </button>
      </div>

      {wbError && (
        <div className="wb__error" role="alert">
          ⚠️ {wbError}
        </div>
      )}

      <div className="wb__options" data-open={palette}>
        {PRESET_COLORS.map((c) => {
          const displayColor = isDark && c === '#242424' ? '#f1f1f1' : c;
          return (
            <button
              key={c}
              className="wb__color"
              style={{ background: displayColor }}
              onClick={() => setColor(c)}
              aria-pressed={color === c}
              aria-label={'Color ' + c}
            >
              {color === c && <Check size={12} strokeWidth={3} color={isDark && c === '#242424' ? '#171717' : '#ffffff'} />}
            </button>
          );
        })}
        <span className="wb__divider" />
        <input
          aria-label="Brush size"
          type="range"
          min="1"
          max="24"
          value={brushSize}
          onChange={(e) => setBrushSize(Number(e.target.value))}
        />
        <span className="mono">{brushSize}px</span>
      </div>

      {/* ── Eraser Diagram-as-Code Drawer ── */}
      {codeOpen && (
        <div className="wb__code-panel" role="dialog" aria-label="Diagram as Code">
          <div className="wb__code-head">
            <div>
              <span className="eyebrow-mono">DIAGRAM-AS-CODE</span>
              <span className="wb__code-stats mono">
                {parsedPreview.nodeCount} nodes · {parsedPreview.edgeCount} edges
              </span>
            </div>
            <button type="button" onClick={() => setCodeOpen(false)} aria-label="Close diagram code">
              <X size={15} />
            </button>
          </div>

          <div className="wb__code-templates">
            {DIAGRAM_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="wb__tpl-chip"
                onClick={() => setDiagramText(tpl.code)}
              >
                {tpl.label}
              </button>
            ))}
          </div>

          <textarea
            className="wb__code-input mono"
            value={diagramText}
            onChange={(e) => setDiagramText(e.target.value)}
            spellCheck={false}
            placeholder={'client Web App\ngateway API Gateway\ndatabase MongoDB\n\nWeb App -> API Gateway\nAPI Gateway -> MongoDB'}
          />

          <div className="wb__code-foot">
            <span className="wb__code-hint mono">types: client, gateway, service, cache, database</span>
            <button
              type="button"
              className="btn-primary wb__code-run"
              onClick={handleRenderDiagramCode}
            >
              <Play size={13} /> Render on Canvas
            </button>
          </div>
        </div>
      )}

      <div className="wb__actions">
        <button title="Undo" disabled={empty} onClick={handleUndo}>
          <Undo2 size={16} />
        </button>
        <button title="Clear" disabled={empty} onClick={handleClear}>
          <Trash2 size={16} />
        </button>
        <button title="Export PNG" onClick={handleExport}>
          <Download size={15} /> PNG
        </button>
      </div>

      {empty && !currentShape && !label && !codeOpen && (
        <div className="wb__starter">
          <div className="wb__starter-btns">
            <button
              onClick={() => {
                const marks = architecture();
                insert(marks);
                fit(marks);
              }}
            >
              <Workflow size={16} /> Insert architecture example
            </button>
            <button onClick={() => setCodeOpen(true)}>
              <Code2 size={16} /> Diagram from code
            </button>
          </div>
          <span>or start sketching anywhere on the grid</span>
        </div>
      )}

      {label && (
        <form
          className="wb__label"
          onSubmit={addLabel}
          style={{
            left: Math.min(canvasRef.current.clientWidth - 218, label.x * scale + pan.x),
            top: Math.max(24, Math.min(canvasRef.current.clientHeight - 30, label.y * scale + pan.y))
          }}
        >
          <input
            autoFocus
            name="caption"
            aria-label="Canvas text"
            placeholder="Add a label"
            maxLength={80}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setLabel(null);
            }}
          />
          <button aria-label="Add label">
            <Check size={17} />
          </button>
        </form>
      )}

      <div className="wb__zoom-controls">
        <button title="Fit drawing" disabled={empty} onClick={() => fit(allStrokes.current)}>
          <Maximize size={15} />
        </button>
        <button className="wb__zoom-btn" onClick={zoomOut} title="Zoom out">
          −
        </button>
        <button
          className="wb__zoom-level mono"
          onClick={() => {
            setScale(1);
            setPan({ x: 0, y: 0 });
          }}
          title="Reset zoom"
        >
          {Math.round(scale * 100)}%
        </button>
        <button className="wb__zoom-btn" onClick={zoomIn} title="Zoom in">
          +
        </button>
      </div>

      <div className="wb__area">
        <canvas
          ref={canvasRef}
          className={`wb__canvas ${tool === 'pan' ? 'wb__canvas--grab' : ''}`}
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            onMouseDown(event);
          }}
          onPointerMove={(event) => event.isPrimary && onMouseMove(event)}
          onLostPointerCapture={onMouseUp}
          onWheel={handleWheel}
        />
      </div>
    </div>
  );
}
