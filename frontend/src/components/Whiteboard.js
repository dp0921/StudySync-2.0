/**
 * StudySync — Whiteboard.js
 * Infinite, moveable, interactive canvas with glowing hover feedback,
 * select/drag/delete objects, pan/zoom (trackpad + Space + Hand), and durable persistence.
 */
import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  MousePointer2,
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
  Crosshair,
  Check,
  SlidersHorizontal
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { drawCard } from './diagram';
import { hitTestStrokes, getGroupBounds } from '../utils/canvasHitTest';
import './Whiteboard.css';

const PRESET_COLORS = [
  '#242424', '#2866df', '#7a5af8', '#1a8a5b', '#cf741a', '#ec2c40'
];

const SHAPE_TOOLS = ['rect', 'circle', 'diamond', 'arrow'];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
const ZOOM_STEP = 0.1;

export default function Whiteboard({ socket, roomId, userName, isJoined = true }) {
  const { isDark } = useTheme();

  const [empty, setEmpty]                 = useState(true);
  const [label, setLabel]                 = useState(null);
  const [palette, setPalette]             = useState(false);
  const [wbError, setWbError]             = useState('');
  const [spaceDown, setSpaceDown]         = useState(false);
  const [hoveredStrokeId, setHoveredStrokeId]   = useState(null);
  const [selectedStrokeId, setSelectedStrokeId] = useState(null);
  const [isDraggingItem, setIsDraggingItem]     = useState(false);
  const [isPanning, setIsPanning]               = useState(false);

  const wbRef              = useRef(null);
  const canvasRef          = useRef(null);
  const drawing            = useRef(false);
  const panOverride        = useRef(false);
  const draggingSelection  = useRef(false);
  const dragOrigin         = useRef({ x: 0, y: 0 });
  const dragTotalDelta     = useRef({ x: 0, y: 0 });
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

  const panRef           = useRef(pan);
  const scaleRef         = useRef(scale);
  const currentShapeRef  = useRef(currentShape);
  const colorRef         = useRef(color);
  const brushSizeRef     = useRef(brushSize);
  const isDarkRef        = useRef(isDark);
  const hoveredRef       = useRef(hoveredStrokeId);
  const selectedRef      = useRef(selectedStrokeId);

  panRef.current          = pan;
  scaleRef.current        = scale;
  currentShapeRef.current = currentShape;
  colorRef.current        = color;
  brushSizeRef.current    = brushSize;
  isDarkRef.current       = isDark;
  hoveredRef.current      = hoveredStrokeId;
  selectedRef.current     = selectedStrokeId;

  const drawSingleStroke = useCallback((ctx, s) => {
    ctx.save();

    if (s.color === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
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

  const drawOriginAxes = useCallback((ctx, width, height, currentPan, currentScale) => {
    const ox = currentPan.x;
    const oy = currentPan.y;
    ctx.save();
    ctx.strokeStyle = isDarkRef.current ? 'rgba(255,255,255,0.06)' : 'rgba(23,23,23,0.06)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    if (ox >= -2 && ox <= width + 2) {
      ctx.beginPath();
      ctx.moveTo(ox, 0);
      ctx.lineTo(ox, height);
      ctx.stroke();
    }
    if (oy >= -2 && oy <= height + 2) {
      ctx.beginPath();
      ctx.moveTo(0, oy);
      ctx.lineTo(width, oy);
      ctx.stroke();
    }
    ctx.restore();
  }, []);

  const drawSelectionOverlay = useCallback((ctx, strokes, currentScale) => {
    const pad = 8 / Math.max(currentScale, 0.25);

    if (hoveredRef.current && hoveredRef.current !== selectedRef.current) {
      const hb = getGroupBounds(strokes, hoveredRef.current);
      if (hb) {
        ctx.save();
        ctx.strokeStyle = 'rgba(0, 169, 229, 0.7)';
        ctx.lineWidth = 1.5 / currentScale;
        ctx.shadowColor = 'rgba(0, 169, 229, 0.45)';
        ctx.shadowBlur = 10;
        ctx.strokeRect(
          hb.minX - pad,
          hb.minY - pad,
          hb.maxX - hb.minX + pad * 2,
          hb.maxY - hb.minY + pad * 2
        );
        ctx.restore();
      }
    }

    if (selectedRef.current) {
      const sb = getGroupBounds(strokes, selectedRef.current);
      if (sb) {
        const x = sb.minX - pad;
        const y = sb.minY - pad;
        const w = sb.maxX - sb.minX + pad * 2;
        const h = sb.maxY - sb.minY + pad * 2;
        ctx.save();
        ctx.strokeStyle = '#2866df';
        ctx.lineWidth = 1.75 / currentScale;
        ctx.setLineDash([5 / currentScale, 4 / currentScale]);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);

        const handleSize = 7 / currentScale;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#2866df';
        ctx.lineWidth = 1.5 / currentScale;
        for (const [hx, hy] of [
          [x, y],
          [x + w, y],
          [x, y + h],
          [x + w, y + h]
        ]) {
          ctx.fillRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
          ctx.strokeRect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize);
        }
        ctx.restore();
      }
    }
  }, []);

  const redrawAll = useCallback(
    (strokes, currentPan, currentScale, activeShape) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      drawOriginAxes(ctx, canvas.width, canvas.height, currentPan, currentScale);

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

      drawSelectionOverlay(ctx, strokes, currentScale);
      ctx.restore();
    },
    [drawOriginAxes, drawSingleStroke, drawSelectionOverlay]
  );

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
  }, [pan, scale, currentShape, color, brushSize, isDark, hoveredStrokeId, selectedStrokeId, redrawAll]);

  // ── Socket events ─────────────────────────────────────────────
  useEffect(() => {
    if (!socket) return;

    const onState = (strokes) => {
      const list = Array.isArray(strokes) ? strokes : [];
      setEmpty(!list.length);
      setWbError('');
      allStrokes.current = list;
      if (selectedRef.current && !list.some((s) => s.strokeId === selectedRef.current)) {
        setSelectedStrokeId(null);
      }
      redrawAll(list, panRef.current, scaleRef.current, currentShapeRef.current);
    };

    const onDrawUpdate = (stroke) => {
      setEmpty(false);
      allStrokes.current.push(stroke);
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, currentShapeRef.current);
    };

    const onCleared = () => {
      setEmpty(true);
      setWbError('');
      setSelectedStrokeId(null);
      setHoveredStrokeId(null);
      allStrokes.current = [];
      redrawAll([], panRef.current, scaleRef.current, null);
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
  }, [socket, roomId, redrawAll]);

  useEffect(() => {
    if (!socket || !isJoined) return;
    socket.emit('get-whiteboard-state', roomId);
  }, [socket, roomId, isJoined]);

  // ── Keyboard shortcuts (Space to pan, tool keys, Delete selected) ──
  const handleDeleteSelected = useCallback(() => {
    const sid = selectedRef.current;
    if (!sid || !socket) return;
    allStrokes.current = allStrokes.current.filter((s) => s.strokeId !== sid);
    setEmpty(!allStrokes.current.length);
    setSelectedStrokeId(null);
    setHoveredStrokeId(null);
    socket.emit('delete-stroke', { roomId, strokeId: sid }, (ack) => {
      if (ack && !ack.ok && ack.error) {
        setWbError(ack.error);
      }
    });
  }, [socket, roomId]);

  useEffect(() => {
    const isTypingTarget = (el) =>
      el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

    const onKeyDown = (e) => {
      if (isTypingTarget(document.activeElement)) return;

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedRef.current) {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if (e.key === 'Escape') {
        setSelectedStrokeId(null);
        setLabel(null);
        setPalette(false);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const shortcutMap = {
        v: 'select',
        h: 'pan',
        p: 'pen',
        e: 'eraser',
        r: 'rect',
        o: 'circle',
        d: 'diamond',
        a: 'arrow',
        t: 'text'
      };
      const nextTool = shortcutMap[e.key.toLowerCase()];
      if (nextTool) {
        setTool(nextTool);
        setLabel(null);
        setPalette(false);
      }
    };

    const onKeyUp = (e) => {
      if (e.code === 'Space') {
        setSpaceDown(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleDeleteSelected]);

  // ── Coordinate helpers ────────────────────────────────────────
  function getPos(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function getVirtualPos(e) {
    const pos = getPos(e);
    return { x: (pos.x - panRef.current.x) / scaleRef.current, y: (pos.y - panRef.current.y) / scaleRef.current };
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

  // ── Canvas hover glow tracker (60fps DOM CSS variables) ───────
  function handleAreaPointerMove(e) {
    const el = wbRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty('--cx', `${e.clientX - rect.left}px`);
    el.style.setProperty('--cy', `${e.clientY - rect.top}px`);
    el.setAttribute('data-hover', 'true');
  }

  function handleAreaPointerLeave() {
    wbRef.current?.setAttribute('data-hover', 'false');
  }

  // ── Pointer handlers ──────────────────────────────────────────
  function onMouseDown(e) {
    if (e.target !== canvasRef.current) return;
    setPalette(false);

    // Middle-click, right-click, Space+drag, or Hand tool -> Pan infinite canvas
    if (e.button === 1 || e.button === 2 || spaceDown || tool === 'pan') {
      panOverride.current = true;
      setIsPanning(true);
      lastPos.current = getPos(e);
      return;
    }

    if (e.button !== 0) return;

    if (tool === 'select') {
      const vpos = getVirtualPos(e);
      const hitId = hitTestStrokes(allStrokes.current, vpos.x, vpos.y, scaleRef.current);
      setSelectedStrokeId(hitId);
      if (hitId) {
        draggingSelection.current = true;
        setIsDraggingItem(true);
        dragOrigin.current = vpos;
        dragTotalDelta.current = { x: 0, y: 0 };
      }
      return;
    }

    if (tool === 'text') {
      setSelectedStrokeId(null);
      setLabel(getVirtualPos(e));
      return;
    }

    setSelectedStrokeId(null);
    drawing.current = true;
    hasStrokeSegments.current = false;
    const strokeId = `s-${userName || 'u'}-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`;
    currentStrokeIdRef.current = strokeId;

    if (SHAPE_TOOLS.includes(tool)) {
      const vpos = getVirtualPos(e);
      lastPos.current = vpos;
      setCurrentShape({ type: tool, x0: vpos.x, y0: vpos.y, x1: vpos.x, y1: vpos.y, strokeId });
    } else {
      lastPos.current = getVirtualPos(e);
    }
  }

  function onMouseMove(e) {
    if (panOverride.current) {
      const curr = getPos(e);
      const prev = lastPos.current;
      setPan((p) => ({ x: p.x + (curr.x - prev.x), y: p.y + (curr.y - prev.y) }));
      lastPos.current = curr;
      return;
    }

    if (draggingSelection.current && selectedRef.current) {
      const vpos = getVirtualPos(e);
      const dx = vpos.x - dragOrigin.current.x;
      const dy = vpos.y - dragOrigin.current.y;
      if (dx === 0 && dy === 0) return;
      dragOrigin.current = vpos;
      dragTotalDelta.current = {
        x: dragTotalDelta.current.x + dx,
        y: dragTotalDelta.current.y + dy
      };
      allStrokes.current = allStrokes.current.map((s) =>
        s.strokeId === selectedRef.current
          ? { ...s, x0: s.x0 + dx, y0: s.y0 + dy, x1: s.x1 + dx, y1: s.y1 + dy }
          : s
      );
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
      return;
    }

    if (!drawing.current) {
      if (tool === 'select' && e.target === canvasRef.current) {
        const vpos = getVirtualPos(e);
        const hitId = hitTestStrokes(allStrokes.current, vpos.x, vpos.y, scaleRef.current);
        if (hitId !== hoveredRef.current) {
          setHoveredStrokeId(hitId);
        }
      } else if (hoveredRef.current) {
        setHoveredStrokeId(null);
      }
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
    redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
    socket.emit('drawing', { roomId, ...newStroke });
    lastPos.current = curr;
  }

  function onMouseUp() {
    if (panOverride.current) {
      panOverride.current = false;
      setIsPanning(false);
      return;
    }

    if (draggingSelection.current) {
      draggingSelection.current = false;
      setIsDraggingItem(false);
      const { x: dx, y: dy } = dragTotalDelta.current;
      const sid = selectedRef.current;
      dragTotalDelta.current = { x: 0, y: 0 };
      if (sid && socket && (Math.abs(dx) > 0.25 || Math.abs(dy) > 0.25)) {
        socket.emit('move-stroke', { roomId, strokeId: sid, dx, dy }, (ack) => {
          if (ack && !ack.ok && ack.error) {
            setWbError(ack.error);
          }
        });
      }
      return;
    }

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

  function handleDoubleClick(e) {
    if (tool === 'select' && e.target === canvasRef.current) {
      const vpos = getVirtualPos(e);
      if (!hitTestStrokes(allStrokes.current, vpos.x, vpos.y, scaleRef.current)) {
        setLabel(vpos);
      }
    }
  }

  // ── Trackpad / Mouse Wheel: Scroll to Pan, Ctrl/Cmd/Pinch to Zoom ──
  function handleWheel(e) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = canvasRef.current.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.006);
      const newScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor));
      if (newScale === scale) return;
      const r = newScale / scale;
      setScale(newScale);
      setPan({ x: mouseX - (mouseX - pan.x) * r, y: mouseY - (mouseY - pan.y) * r });
      return;
    }

    setPan((p) => ({
      x: p.x - e.deltaX,
      y: p.y - e.deltaY
    }));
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

  function resetView() {
    setScale(1);
    setPan({ x: 0, y: 0 });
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
      Math.min(1.2, (width - 80) / (right - left || 1), (height - 160) / (bottom - top || 1))
    );
    setScale(zoom);
    setPan({
      x: (width - (left + right) * zoom) / 2,
      y: (height - (top + bottom) * zoom) / 2 + 12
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
    redrawAll(allStrokes.current, pan, scale, null);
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
    ['select', 'Select & Move (V)', MousePointer2],
    ['pan', 'Move Canvas (H / Space)', Hand],
    ['pen', 'Pen (P)', Pencil],
    ['eraser', 'Eraser (E)', Eraser],
    ['rect', 'Rectangle (R)', Square],
    ['circle', 'Circle (O)', Circle],
    ['diamond', 'Diamond (D)', Diamond],
    ['arrow', 'Arrow (A)', MoveUpRight],
    ['text', 'Text (T)', Type]
  ];

  const isHandActive = tool === 'pan' || spaceDown || isPanning;
  const gridSize = Math.max(8, 22 * scale);
  const gridStyle = {
    backgroundPosition: `${pan.x}px ${pan.y}px`,
    backgroundSize: `${gridSize}px ${gridSize}px`
  };

  let canvasCursorClass = '';
  if (isPanning) canvasCursorClass = 'wb__canvas--grabbing';
  else if (isHandActive) canvasCursorClass = 'wb__canvas--grab';
  else if (tool === 'select') {
    if (isDraggingItem) canvasCursorClass = 'wb__canvas--grabbing';
    else if (hoveredStrokeId) canvasCursorClass = 'wb__canvas--move';
    else canvasCursorClass = 'wb__canvas--default';
  }

  const centerWorldX = Math.round(-pan.x / scale);
  const centerWorldY = Math.round(-pan.y / scale);

  return (
    <div
      ref={wbRef}
      className="wb"
      data-hover="false"
      data-hand={isHandActive ? 'true' : 'false'}
      onPointerMove={handleAreaPointerMove}
      onPointerEnter={handleAreaPointerMove}
      onPointerLeave={handleAreaPointerLeave}
    >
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
              if (id !== 'select') {
                setSelectedStrokeId(null);
                setHoveredStrokeId(null);
              }
            }}
            aria-pressed={tool === id}
            aria-label={title}
            title={title}
          >
            <Icon size={17} />
          </button>
        ))}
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

      {selectedStrokeId && (
        <div className="wb__selection-bar">
          <span className="mono">Item selected · drag to move</span>
          <button type="button" onClick={handleDeleteSelected} title="Delete selected (Del)">
            <Trash2 size={14} /> Delete
          </button>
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
              {color === c && (
                <Check
                  size={12}
                  strokeWidth={3}
                  color={isDark && c === '#242424' ? '#171717' : '#ffffff'}
                />
              )}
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

      {label && (
        <form
          className="wb__label"
          onSubmit={addLabel}
          style={{
            left: Math.max(12, Math.min(canvasRef.current.clientWidth - 220, label.x * scale + pan.x)),
            top: Math.max(24, Math.min(canvasRef.current.clientHeight - 36, label.y * scale + pan.y))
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
        <span className="wb__coords mono" title="Infinite canvas offset">
          {centerWorldX}, {centerWorldY}
        </span>
        <span className="wb__divider" />
        <button title="Recenter origin (0, 0)" onClick={resetView}>
          <Crosshair size={15} />
        </button>
        <button title="Fit drawing" disabled={empty} onClick={() => fit(allStrokes.current)}>
          <Maximize size={15} />
        </button>
        <button className="wb__zoom-btn" onClick={zoomOut} title="Zoom out">
          −
        </button>
        <button className="wb__zoom-level mono" onClick={resetView} title="Reset zoom to 100%">
          {Math.round(scale * 100)}%
        </button>
        <button className="wb__zoom-btn" onClick={zoomIn} title="Zoom in">
          +
        </button>
      </div>

      {/* ── Infinite Dot-Grid Canvas + Full-Canvas Hover Glow ── */}
      <div className="wb__area" style={gridStyle}>
        <div className="wb__glow-dots" style={gridStyle} aria-hidden="true" />
        <div className="wb__glow-spotlight" aria-hidden="true" />
        <canvas
          ref={canvasRef}
          className={`wb__canvas ${canvasCursorClass}`}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={handleDoubleClick}
          onPointerDown={(event) => {
            if (!event.isPrimary) return;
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
