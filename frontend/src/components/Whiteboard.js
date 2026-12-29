/**
 * StudySync — Whiteboard.js
 * Infinite, moveable, interactive canvas with 8-handle shape resizing,
 * Figma-inspired multi-line text editor window, glowing hand hover, and durable persistence.
 */
import { createBoardOutbox } from '../utils/boardOutbox';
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
  X,
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Shapes, Ellipsis, SlidersHorizontal
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import Figures from './Figures';
import ConceptMap from './ConceptMap';
import { figureBounds, hitNode } from '../utils/canvasHitTest';
import { drawGraph, drawCard } from './diagram';
import {
  hitTestStrokes,
  getGroupBounds,
  getSelectionHandles,
  hitTestHandle,
  resizeGroupStrokes
} from '../utils/canvasHitTest';
import './Whiteboard.css';

const PRESET_COLORS = [
  '#242424', '#0b857b', '#2866df', '#7a5af8', '#1a8a5b', '#cf741a', '#ec2c40'
];

const TEXT_SIZES = [12, 14, 16, 18, 20, 24, 32, 48, 64];
const SHAPE_TOOLS = ['rect', 'circle', 'diamond', 'arrow'];
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;
const ZOOM_STEP = 0.1;

function resolveCanvasColor(rawColor, isDark) {
  if (
    isDark &&
    (rawColor === '#242424' || rawColor === '#25273e' || rawColor === '#000000')
  ) {
    return '#f1f1f1';
  }
  return rawColor;
}

export default function Whiteboard({ mapEditor, showMap, owner, viewer, actor, source, publish, jump, back, expired, visible, onStatus, saveRef, socket, roomId, userName, isJoined = true }) {
  const { isDark } = useTheme();
  const locked=expired || viewer;

  const [empty, setEmpty]                       = useState(true);
  const [textEditor, setTextEditor]             = useState(null);
  const [loaded, setLoaded] = useState(false);
  const initialized = useRef(false);
  const [styling, setStyling] = useState(false);
  const [palette, setPalette]                   = useState(false);
  const [wbError, setWbError]                   = useState('');
  const [localPending, setLocalPending] = useState(false);
  const [peerPending, setPeerPending] = useState(false);
  const outbox = React.useMemo(() => createBoardOutbox(socket, roomId, setLocalPending, setWbError),
    [socket, roomId]);
  const [graph,setGraph]=useState({version:0,figures:[]});
  const [busy,setBusy]=useState(false);
  const [failure,fail]=useState('');
  const nodeDrag=useRef(null);
  const pendingEdit=useRef(false);
  React.useImperativeHandle(saveRef, () => ({
    dirty:()=>pendingEdit.current || outbox.dirty(),
    flush:()=>pendingEdit.current ? false : outbox.flush()
  }),[outbox]);
  useEffect(()=>{
    if (!socket) return;
    const sync=data=>{
      if (data.ok && data.roomId===roomId.toUpperCase()) setGraph(data);
    };
    socket.on('figure-state',sync);
    return ()=>socket.off('figure-state',sync);
  },[socket,roomId]);
  async function edit(change) {
    if (pendingEdit.current || !isJoined || locked) return false;
    pendingEdit.current=true;
    setBusy(true);
    fail('');
    try {
      if (!(await outbox.flush())) throw Error('Sync the board first');
      const ack=await socket.timeout(7000).emitWithAck('figure-edit',{
        ...change,roomId,base:change.base??graph.version,
        x:Math.round((canvasRef.current.clientWidth/2-pan.x)/scale)-80,
        y:Math.round((canvasRef.current.clientHeight/2-pan.y)/scale)-28
      });
      if (!ack?.ok) throw Error(ack?.error || 'Edit not saved');
      return true;
    } catch (e) {
      fail(e.message);
      if (socket.connected) socket.emit('get-whiteboard-state',roomId);
      return false;
    } finally {
      pendingEdit.current=false;
      setBusy(false);
    }
  }
  useEffect(() => {
    outbox.setJoined(isJoined);
    return () => outbox.setJoined(false);
  }, [isJoined, outbox]);

  async function retrySync() {
    if (isJoined && await outbox.flush()) socket.emit('get-whiteboard-state', roomId);
  }

  const [spaceDown, setSpaceDown]               = useState(false);
  const [hoveredStrokeId, setHoveredStrokeId]   = useState(null);
  const [selectedStrokeId, setSelectedStrokeId] = useState(null);
  const [hoverHandleCursor, setHoverHandleCursor] = useState('');
  const [isDraggingItem, setIsDraggingItem]     = useState(false);
  const [isPanning, setIsPanning]               = useState(false);

  const wbRef              = useRef(null);
  const canvasRef          = useRef(null);
  const textAreaRef        = useRef(null);
  const drawing            = useRef(false);
  const panOverride        = useRef(false);
  const draggingSelection  = useRef(false);
  const resizingRef        = useRef(null); // { handleId, origBounds, origStrokes, startWorld }
  const dragOrigin         = useRef({ x: 0, y: 0 });
  const dragTotalDelta     = useRef({ x: 0, y: 0 });
  const hasStrokeSegments  = useRef(false);
  const lastPos            = useRef({ x: 0, y: 0 });
  const allStrokes         = useRef([]);
  const currentStrokeIdRef = useRef(null);
  const gestureStateRef    = useRef(null);
  const touchPointersRef   = useRef(new Map());
  const pinchRef           = useRef(null);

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

  const zoomAt = useCallback((nextScale, anchorX, anchorY) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextScale));
    const prevScale = scaleRef.current;
    if (clamped === prevScale) return;
    const ratio = clamped / prevScale;
    const prevPan = panRef.current;
    const nextPan = {
      x: anchorX - (anchorX - prevPan.x) * ratio,
      y: anchorY - (anchorY - prevPan.y) * ratio
    };
    scaleRef.current = clamped;
    panRef.current = nextPan;
    setScale(clamped);
    setPan(nextPan);
  }, []);

  const panBy = useCallback((dx, dy) => {
    const prevPan = panRef.current;
    const nextPan = { x: prevPan.x + dx, y: prevPan.y + dy };
    panRef.current = nextPan;
    setPan(nextPan);
  }, []);

  const zoomIn = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    zoomAt(scaleRef.current + ZOOM_STEP, c.clientWidth / 2, c.clientHeight / 2);
  }, [zoomAt]);

  const zoomOut = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    zoomAt(scaleRef.current - ZOOM_STEP, c.clientWidth / 2, c.clientHeight / 2);
  }, [zoomAt]);

  const resetView = useCallback(() => {
    const nextPan = { x: 0, y: 0 };
    scaleRef.current = 1;
    panRef.current = nextPan;
    setScale(1);
    setPan(nextPan);
  }, []);

  const drawSingleStroke = useCallback((ctx, s, dark=isDarkRef.current) => {
    ctx.save();

    if (s.color === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      const strokeColor = resolveCanvasColor(s.color, dark);
      ctx.strokeStyle = strokeColor;
      ctx.fillStyle = strokeColor;
    }

    ctx.lineWidth = s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const { x0, y0, x1, y1 } = s;

    if (typeof s.type === 'string' && s.type.startsWith('card-')) {
      drawCard(ctx, s, dark);
    } else if (s.type === 'text') {
      const fontSize = s.size >= 10 ? s.size : 18;
      const fontWeight = s.fontWeight || '500';
      const fontStyle = s.fontStyle || 'normal';
      const align = s.align || 'left';
      const lineHeight = fontSize * 1.32;
      const lines = String(s.text || '').split('\n');

      ctx.font = `${fontStyle} ${fontWeight} ${fontSize}px StudyGujarati, Inter, system-ui, sans-serif`;
      ctx.textBaseline = 'top';
      ctx.textAlign = align;

      const minX = Math.min(x0, x1);
      const maxX = Math.max(x0, x1);
      // Legacy single-line text stored baseline y0 and y1 = y0 - 18
      const isLegacyBaseline = y1 < y0 && lines.length === 1;
      const topY = isLegacyBaseline ? y0 - fontSize : Math.min(y0, y1);
      const anchorX =
        align === 'center' ? (minX + maxX) / 2 : align === 'right' ? maxX : minX;

      lines.forEach((line, idx) => {
        ctx.fillText(line, anchorX, topY + idx * lineHeight);
      });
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

  React.useLayoutEffect(()=>{
    const target=source.current;
    target.board=()=>({
      base:graph.version,ready:loaded,strokes:allStrokes.current.slice(),figures:graph.figures,
      selected:selectedRef.current,draw:drawSingleStroke
    });
    return ()=>{delete target.board;};
  },[source,loaded,graph,drawSingleStroke]);

  const drawOriginAxes = useCallback((ctx, width, height, currentPan) => {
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
        ctx.strokeStyle = 'rgba(0, 169, 229, 0.72)';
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
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 1.6 / currentScale;
        ctx.strokeRect(x, y, w, h);

        const handles = getSelectionHandles(sb, currentScale);
        const hs = 8 / currentScale;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#0d99ff';
        ctx.lineWidth = 1.5 / currentScale;
        for (const handle of handles) {
          ctx.fillRect(handle.x - hs / 2, handle.y - hs / 2, hs, hs);
          ctx.strokeRect(handle.x - hs / 2, handle.y - hs / 2, hs, hs);
        }
        ctx.restore();
      }
    }
  }, []);

  const latestGraph=useRef(graph);
  latestGraph.current=graph;
  const paintBoard = useCallback(
    (strokes, currentPan, currentScale, activeShape) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      drawOriginAxes(ctx, canvas.width, canvas.height, currentPan);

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

      const model=latestGraph.current;
      const drag=nodeDrag.current;
      for (const f of model.figures) {
        if (drag?.id!==f.id || drag.version!==model.version) {
          drawGraph(ctx,f,isDarkRef.current);
          continue;
        }
        const nodes=f.nodes.map(n=>n.id!==drag.node?n:{...n,
          x0:n.x0+drag.dx,x1:n.x1+drag.dx,y0:n.y0+drag.dy,y1:n.y1+drag.dy});
        drawGraph(ctx,{...f,nodes},isDarkRef.current);
      }
      drawSelectionOverlay(ctx, strokes, currentScale);
      ctx.restore();
    },
    [drawOriginAxes, drawSingleStroke, drawSelectionOverlay]
  );

  const frame=useRef(0);
  const args=useRef(null);
  const refresh=useRef(false);
  const previewSource=useRef({});
  const [,refreshObjects]=useState(0);
  const redrawAll=useCallback((...next)=>{
    args.current=next;
    if (frame.current) return;
    frame.current=requestAnimationFrame(()=>{
      frame.current=0;
      paintBoard(...args.current);
      if (refresh.current) {
        refresh.current=false;
        refreshObjects(v=>v+1);
      }
      const strokes=allStrokes.current;
      const prev=previewSource.current;
      if (!latestGraph.current.figures.length ||
          (prev.graph===latestGraph.current && prev.strokes===strokes &&
           prev.length===strokes.length && prev.dark===isDarkRef.current)) return;
      previewSource.current={graph:latestGraph.current,strokes,length:strokes.length,dark:isDarkRef.current};
      publish(latestGraph.current.figures.map(f=>{
        const bounds=figureBounds(f,strokes);
        const ids=new Set(f.members);
        const members=strokes.filter(s=>ids.has(s.strokeId));
        return {...f,bounds,paint(canvas){
          const ctx=canvas.getContext('2d');
          ctx.clearRect(0,0,960,320);
          const z=Math.min(4,900/(bounds.x1-bounds.x0||1),260/(bounds.y1-bounds.y0||1));
          ctx.save();
          ctx.translate(480,160);
          ctx.scale(z,z);
          ctx.translate(-(bounds.x0+bounds.x1)/2,-(bounds.y0+bounds.y1)/2);
          members.forEach(s=>drawSingleStroke(ctx,s));
          drawGraph(ctx,f,isDarkRef.current);
          ctx.restore();
        }};
      }));
    });
  },[paintBoard,publish,drawSingleStroke]);
  useEffect(()=>()=>{cancelAnimationFrame(frame.current);frame.current=0;},[]);
  useEffect(()=>{
    if (!graph.figures.length) publish([]);
    redrawAll(allStrokes.current,panRef.current,scaleRef.current,currentShapeRef.current);
  },[graph,publish,redrawAll]);
  function focusFigure(f) {
    const bounds=f && figureBounds(f,allStrokes.current);
    if (bounds) fit([bounds]);
  }
  const previousJump=useRef(null);
  useEffect(()=>{
    if (!jump) previousJump.current=null;
    if (visible && jump && jump!==previousJump.current) {
      previousJump.current=jump;
      const target=graph.figures.find(f=>f.id===jump.id);
      const rect=target && figureBounds(target,allStrokes.current);
      if (rect) fit([rect]);
      canvasRef.current.focus();
    }
  },[visible,jump,graph]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const density = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(rect.width * density);
      canvas.height = Math.round(rect.height * density);
      canvas.getContext('2d').setTransform(density, 0, 0, density, 0, 0);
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
      setLoaded(true);
      const list = Array.isArray(strokes) ? strokes : [];
      setEmpty(!list.length);
      setPeerPending(false);
      if (!outbox.dirty()) setWbError('');
      refresh.current=true;
      allStrokes.current = list;
      if (selectedRef.current && !list.some((s) => s.strokeId === selectedRef.current)) {
        setSelectedStrokeId(null);
      }
      redrawAll(list, panRef.current, scaleRef.current, currentShapeRef.current);
    };

    const onDrawUpdate = (stroke) => {
      setEmpty(false);
      if (stroke.segmentId && allStrokes.current.some(s => s.segmentId === stroke.segmentId)) return;
      refresh.current=true;
      allStrokes.current.push(stroke);
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, currentShapeRef.current);
    };

    const onCleared = () => {
      setEmpty(true);
      setPeerPending(false);
      if (!outbox.dirty()) setWbError('');
      setSelectedStrokeId(null);
      setHoveredStrokeId(null);
      setPalette(false);
      allStrokes.current = [];
      redrawAll([], panRef.current, scaleRef.current, null);
    };

    const onWbError = (err) => {
      setWbError(err?.message || 'Whiteboard save error');
    };

    const onSync = ({ pending }) => setPeerPending(pending);
    socket.on('board-sync', onSync);
    socket.on('whiteboard-state', onState);
    socket.on('draw-update', onDrawUpdate);
    socket.on('board-cleared', onCleared);
    socket.on('whiteboard-error', onWbError);

    return () => {
      socket.off('board-sync', onSync);
      socket.off('whiteboard-state', onState);
      socket.off('draw-update', onDrawUpdate);
      socket.off('board-cleared', onCleared);
      socket.off('whiteboard-error', onWbError);
    };
  }, [socket, roomId, redrawAll, outbox]);

  useEffect(() => {
    if (!socket || !isJoined) return;
    socket.emit('get-whiteboard-state', roomId);
  }, [socket, roomId, isJoined]);

  useEffect(() => {
    onStatus(failure ? 'Check figures' : busy ? 'Saving figure…' : wbError ? 'Check canvas' : !loaded ? 'Loading canvas' :
      localPending || peerPending || styling ? 'Saving canvas…' : '');
  }, [failure,busy,wbError, loaded, localPending, peerPending, styling, onStatus]);

  useEffect(() => {
    if (!visible) {
      setSpaceDown(false);
      setPalette(false);
      return;
    }
    if (!loaded || initialized.current) return;
    initialized.current = true;
    if (!jump && canvasRef.current.clientWidth < 740) fit([...allStrokes.current,...graph.figures.flatMap(f=>f.nodes)]);
  }, [visible, loaded, jump, graph]);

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
    const el = wbRef.current;
    if (!el || !visible) return;

    const getAnchor = (e) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: Number.isFinite(e.clientX) ? e.clientX - rect.left : rect.width / 2,
        y: Number.isFinite(e.clientY) ? e.clientY - rect.top : rect.height / 2
      };
    };

    const normalizeDelta = (value, deltaMode) => {
      if (deltaMode === 1) return value * 16;
      if (deltaMode === 2) return value * 400;
      return value;
    };

    // Non-passive wheel listener is required so trackpad pinch (ctrlKey) and
    // two-finger horizontal pan do not trigger browser page zoom or history swipe.
    const onWheel = (e) => {
      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (targetEl?.closest('dialog')) return;

      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        if (gestureStateRef.current) return;
        const dy = normalizeDelta(e.deltaY, e.deltaMode);
        if (!dy) return;
        const anchor = getAnchor(e);
        const factor = Math.exp(-dy * 0.008);
        zoomAt(scaleRef.current * factor, anchor.x, anchor.y);
        return;
      }

      if (targetEl?.closest('.fig-panel, .desk-menu, .wb__figma-text')) return;
      e.preventDefault();
      const dx = normalizeDelta(e.deltaX, e.deltaMode);
      const dy = normalizeDelta(e.deltaY, e.deltaMode);
      if (dx || dy) panBy(-dx, -dy);
    };

    // WebKit/Safari trackpad pinch fires gesture* events instead of ctrlKey wheel events.
    const onGestureStart = (e) => {
      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (targetEl?.closest('dialog')) return;
      e.preventDefault();
      gestureStateRef.current = { lastScale: e.scale || 1 };
    };

    const onGestureChange = (e) => {
      const targetEl = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (targetEl?.closest('dialog')) return;
      e.preventDefault();
      const eventScale = e.scale || 1;
      const prevEventScale = gestureStateRef.current?.lastScale || 1;
      gestureStateRef.current = { lastScale: eventScale };
      if (!prevEventScale || !eventScale) return;
      const anchor = getAnchor(e);
      zoomAt(scaleRef.current * (eventScale / prevEventScale), anchor.x, anchor.y);
    };

    const onGestureEnd = (e) => {
      e.preventDefault();
      gestureStateRef.current = null;
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });

    return () => {
      gestureStateRef.current = null;
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [visible, zoomAt, panBy]);

  useEffect(() => {
    const onKeyDown = (e) => {
      if (!visible) return;
      const activeEl = document.activeElement;
      const inWhiteboard = activeEl === canvasRef.current ||
        (wbRef.current?.contains(activeEl) && !activeEl?.closest('textarea, input, select, dialog'));
      if (!inWhiteboard) return;

      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          zoomIn();
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          zoomOut();
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          resetView();
          return;
        }
      }

      if (locked || activeEl !== canvasRef.current) return;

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
        setTextEditor(null);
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
        setTextEditor(null);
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
  }, [handleDeleteSelected, visible, locked, zoomIn, zoomOut, resetView]);

  // Auto-focus and auto-size Figma text window
  useEffect(() => {
    if (!textEditor || !textAreaRef.current) return;
    const ta = textAreaRef.current;
    ta.focus();
    ta.style.height = 'auto';
    ta.style.height = `${ta.scrollHeight}px`;
  }, [textEditor]);

  // ── Coordinate helpers ────────────────────────────────────────
  function getPos(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function getVirtualPos(e) {
    const pos = getPos(e);
    return {
      x: (pos.x - panRef.current.x) / scaleRef.current,
      y: (pos.y - panRef.current.y) / scaleRef.current
    };
  }

  // ── Figma Text Window Helpers ─────────────────────────────────
  function openNewTextWindow(vpos) {
    setSelectedStrokeId(null);
    setTextEditor({
      strokeId: null,
      x: vpos.x,
      y: vpos.y,
      text: '',
      fontSize: 20,
      fontWeight: '500',
      fontStyle: 'normal',
      align: 'left',
      color
    });
  }

  function openExistingTextWindow(stroke) {
    const fontSize = stroke.size >= 10 ? stroke.size : 18;
    const topY = stroke.y1 < stroke.y0 ? stroke.y0 - fontSize : Math.min(stroke.y0, stroke.y1);
    setTextEditor({
      strokeId: stroke.strokeId,
      x: Math.min(stroke.x0, stroke.x1),
      y: topY,
      text: stroke.text || '',
      fontSize,
      fontWeight: stroke.fontWeight || '500',
      fontStyle: stroke.fontStyle || 'normal',
      align: stroke.align || 'left',
      color: stroke.color || color
    });
  }

  function measureTextBox(editorState) {
    const ctx = canvasRef.current.getContext('2d');
    const lines = String(editorState.text || '').split('\n');
    ctx.font = `${editorState.fontStyle} ${editorState.fontWeight} ${editorState.fontSize}px StudyGujarati, Inter, system-ui, sans-serif`;
    let maxW = 60;
    for (const ln of lines) {
      maxW = Math.max(maxW, ctx.measureText(ln || ' ').width);
    }
    const lineHeight = editorState.fontSize * 1.32;
    const totalH = Math.max(editorState.fontSize * 1.32, lines.length * lineHeight);
    return { width: maxW, height: totalH };
  }

  function commitTextEditor() {
    if (!textEditor) return;
    const trimmed = textEditor.text.replace(/\s+$/, '');
    if (!trimmed.trim()) {
      setTextEditor(null);
      return;
    }

    const { width, height } = measureTextBox(textEditor);
    const updatedStroke = {
      type: 'text',
      color: textEditor.color,
      text: trimmed,
      size: textEditor.fontSize,
      fontWeight: textEditor.fontWeight,
      fontStyle: textEditor.fontStyle,
      align: textEditor.align,
      x0: textEditor.x,
      y0: textEditor.y,
      x1: textEditor.x + width,
      y1: textEditor.y + height
    };

    if (textEditor.strokeId) {
      const sid = textEditor.strokeId;
      const nextStroke = { ...updatedStroke, strokeId: sid };
      allStrokes.current = allStrokes.current.map((s) =>
        s.strokeId === sid ? nextStroke : s
      );
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
      socket?.emit('update-stroke', { roomId, strokeId: sid, strokes: [nextStroke] }, (ack) => {
        if (ack && !ack.ok && ack.error) setWbError(ack.error);
      });
    } else {
      insert([updatedStroke]);
    }
    setTextEditor(null);
  }

  // ── Canvas hover glow tracker ─────────────────────────────────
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
  useEffect(()=>{
    if (!viewer) return;
    setTextEditor(null);
    setSelectedStrokeId(null);
    setCurrentShape(null);
    setPalette(false);
    nodeDrag.current=null;
    resizingRef.current=null;
    draggingSelection.current=false;
    drawing.current=false;
    setIsDraggingItem(false);
  },[viewer]);

  function onMouseDown(e) {
    if (e.target !== canvasRef.current) return;
    setPalette(false);

    if (!locked && textEditor) {
      commitTextEditor();
      return;
    }

    if (viewer || e.button === 1 || e.button === 2 || spaceDown || tool === 'pan') {
      panOverride.current = true;
      setIsPanning(true);
      lastPos.current = getPos(e);
      return;
    }

    if (e.button !== 0) return;

    if (tool === 'select') {
      const vpos = getVirtualPos(e);

      const hit=hitNode(graph.figures,vpos);
      if (hit && isJoined && !busy) {
        setSelectedStrokeId(null);
        nodeDrag.current={...hit,version:graph.version,start:vpos,dx:0,dy:0};
        return;
      }

      // 1) Check resize handles of currently selected group first
      if (selectedRef.current) {
        const sb = getGroupBounds(allStrokes.current, selectedRef.current);
        const handle = hitTestHandle(sb, vpos.x, vpos.y, scaleRef.current);
        if (handle) {
          resizingRef.current = {
            strokeId: selectedRef.current,
            handleId: handle.id,
            origBounds: sb,
            origStrokes: allStrokes.current.filter((s) => s.strokeId === selectedRef.current),
            startWorld: vpos
          };
          setIsDraggingItem(true);
          return;
        }
      }

      // 2) Hit test strokes to select & move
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
      openNewTextWindow(getVirtualPos(e));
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
    const drag=nodeDrag.current;
    if (drag) {
      const pos=getVirtualPos(e);
      drag.dx=pos.x-drag.start.x;
      drag.dy=pos.y-drag.start.y;
      redrawAll(allStrokes.current,panRef.current,scaleRef.current,null);
      return;
    }
    if (panOverride.current) {
      const curr = getPos(e);
      const prev = lastPos.current;
      panBy(curr.x - prev.x, curr.y - prev.y);
      lastPos.current = curr;
      return;
    }

    if (resizingRef.current) {
      const vpos = getVirtualPos(e);
      const { strokeId, handleId, origBounds, origStrokes, startWorld } = resizingRef.current;
      const dx = vpos.x - startWorld.x;
      const dy = vpos.y - startWorld.y;
      const resizedGroup = resizeGroupStrokes(origStrokes, origBounds, handleId, dx, dy, e.shiftKey);
      let idx = 0;
      allStrokes.current = allStrokes.current.map((s) =>
        s.strokeId === strokeId ? resizedGroup[idx++] || s : s
      );
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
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
        if (selectedRef.current) {
          const sb = getGroupBounds(allStrokes.current, selectedRef.current);
          const handle = hitTestHandle(sb, vpos.x, vpos.y, scaleRef.current);
          if (handle) {
            if (hoverHandleCursor !== handle.cursor) setHoverHandleCursor(handle.cursor);
            return;
          }
        }
        if (hoverHandleCursor) setHoverHandleCursor('');
        const hitId = hitTestStrokes(allStrokes.current, vpos.x, vpos.y, scaleRef.current);
        if (hitId !== hoveredRef.current) {
          setHoveredStrokeId(hitId);
        }
      } else {
        if (hoverHandleCursor) setHoverHandleCursor('');
        if (hoveredRef.current) setHoveredStrokeId(null);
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
    if (!hasStrokeSegments.current) refresh.current=true;
    hasStrokeSegments.current = true;
    allStrokes.current.push(newStroke);
    redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
    outbox.add(newStroke);
    lastPos.current = curr;
  }

  function onMouseUp() {
    if (nodeDrag.current) {
      const {id,node,version,dx,dy}=nodeDrag.current;
      nodeDrag.current=null;
      if (version!==graph.version) fail('Figures changed. Review before moving again.');
      else if (dx || dy) edit({action:'move',id,node,dx,dy});
      redrawAll(allStrokes.current,panRef.current,scaleRef.current,null);
      return;
    }
    if (panOverride.current) {
      panOverride.current = false;
      setIsPanning(false);
      return;
    }

    if (resizingRef.current) {
      const { strokeId } = resizingRef.current;
      resizingRef.current = null;
      setIsDraggingItem(false);
      const updatedGroup = allStrokes.current.filter((s) => s.strokeId === strokeId);
      if (socket && updatedGroup.length) {
        socket.emit('update-stroke', { roomId, strokeId, strokes: updatedGroup }, (ack) => {
          if (ack && !ack.ok && ack.error) setWbError(ack.error);
        });
      }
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
      outbox.add(finalShape);
      outbox.flush();
      setCurrentShape(null);
    } else if (hasStrokeSegments.current) {
      outbox.flush();
    }

    hasStrokeSegments.current = false;
    currentStrokeIdRef.current = null;
  }

  function handleDoubleClick(e) {
    if (e.target !== canvasRef.current) return;
    const vpos = getVirtualPos(e);
    const hitId = hitTestStrokes(allStrokes.current, vpos.x, vpos.y, scaleRef.current);
    if (hitId) {
      const target = allStrokes.current.find((s) => s.strokeId === hitId && s.type === 'text');
      if (target) {
        setSelectedStrokeId(null);
        openExistingTextWindow(target);
        return;
      }
    }
    if (tool === 'select') {
      openNewTextWindow(vpos);
    }
  }

  function handleExport() {
    paintBoard(allStrokes.current,pan,scale,null);
    const link = document.createElement('a');
    link.download = 'StudySync-viewport.png';
    link.href = canvasRef.current.toDataURL('image/png');
    link.click();
  }

  function fit(strokes) {
    if (!strokes.length) return;
    const { clientWidth: width, clientHeight: height } = canvasRef.current;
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
    const nextPan = {
      x: (width - (left + right) * zoom) / 2,
      y: (height - (top + bottom) * zoom) / 2 + 12
    };
    scaleRef.current = zoom;
    panRef.current = nextPan;
    setScale(zoom);
    setPan(nextPan);
  }

  function insert(marks) {
    const strokeId = `${userName}-${Date.now()}-${Math.random()}`;
    for (const mark of marks) {
      const stroke = { ...mark, strokeId };
      refresh.current=true;
      allStrokes.current.push(stroke);
      outbox.add(stroke);
    }
    outbox.flush();
    setEmpty(false);
    redrawAll(allStrokes.current, pan, scale, null);
  }

  function handleUndo() {
    socket.emit('undo-stroke', roomId, (ack) => {
      if (ack && !ack.ok && ack.error) {
        setWbError(ack.error);
      }
    });
  }

  async function handleClear() {
    if (!owner || locked) return;
    if (window.confirm('Clear the entire board for everyone?')) {
      if (!isJoined || !(await outbox.flush())) return;
      socket.timeout(7000).emit('clear-board', roomId, (err, ack) => {
        if (err) return setWbError('Clear unconfirmed. Refresh board state.');
        if (ack && !ack.ok && ack.error) {
          setWbError(ack.error);
        }
      });
    }
  }

  const tools = [
    ['select', 'Select, Move & Resize (V)', MousePointer2],
    ['pan', 'Move Canvas (H / Space)', Hand],
    ['pen', 'Pen (P)', Pencil],
    ['eraser', 'Eraser (E)', Eraser],
    ['rect', 'Rectangle (R)', Square],
    ['circle', 'Circle (O)', Circle],
    ['diamond', 'Diamond (D)', Diamond],
    ['arrow', 'Arrow (A)', MoveUpRight],
    ['text', 'Text Box (T)', Type]
  ];

  const isHandActive = tool === 'pan' || spaceDown || isPanning;
  const gridSize = Math.max(8, 22 * scale);
  const gridStyle = {
    backgroundPosition: `${pan.x}px ${pan.y}px`,
    backgroundSize: `${gridSize}px ${gridSize}px`
  };

  let canvasCursorClass = '';
  let inlineCursor = undefined;
  if (isPanning) canvasCursorClass = 'wb__canvas--grabbing';
  else if (isHandActive) canvasCursorClass = 'wb__canvas--grab';
  else if (tool === 'select') {
    if (hoverHandleCursor) inlineCursor = hoverHandleCursor;
    else if (isDraggingItem) canvasCursorClass = 'wb__canvas--grabbing';
    else if (hoveredStrokeId) canvasCursorClass = 'wb__canvas--move';
    else canvasCursorClass = 'wb__canvas--default';
  }

  const selectedTextStroke = selectedStrokeId
    ? allStrokes.current.find((s) => s.strokeId === selectedStrokeId && s.type === 'text')
    : null;

  const selected = selectedStrokeId && allStrokes.current.find(s => s.strokeId === selectedStrokeId);
  function changeStyle(patch) {
    if (!selected) {
      if (patch.color) setColor(patch.color);
      if (patch.size) setBrushSize(patch.size);
      return;
    }
    const strokeId = selected.strokeId;
    const strokes = allStrokes.current.filter(s => s.strokeId === strokeId).map(s => ({...s,...patch}));
    setStyling(true);
    socket.timeout(7000).emit('update-stroke', { roomId, strokeId, strokes }, (err, ack) => {
      setStyling(false);
      if (err || !ack?.ok || !ack.changed) {
        setWbError(ack?.error || 'Style change unconfirmed. Retry sync.');
        return;
      }
      allStrokes.current = allStrokes.current.map(s => s.strokeId === strokeId ? {...s,...patch} : s);
      redrawAll(allStrokes.current, panRef.current, scaleRef.current, currentShapeRef.current);
    });
  }
  const activeColor = selected?.color || color;
  const activeSize = selected?.size || brushSize;
  function choose(id) {
    setTool(id);
    setTextEditor(null);
    setPalette(false);
    if (id !== 'select') {
      setSelectedStrokeId(null);
      setHoveredStrokeId(null);
      setHoverHandleCursor('');
    }
    canvasRef.current.focus({preventScroll:true});
  }

  const centerWorldX = Math.round(-pan.x / scale);
  const centerWorldY = Math.round(-pan.y / scale);

  const canvasWidth = canvasRef.current?.clientWidth || 800;
  const canvasHeight = canvasRef.current?.clientHeight || 600;
  const textWinLeft = textEditor
    ? Math.max(12, Math.min(canvasWidth - 340, textEditor.x * scale + pan.x))
    : 0;
  const textWinTop = textEditor
    ? Math.max(66, Math.min(canvasHeight - 160, textEditor.y * scale + pan.y))
    : 0;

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
      <div className="wb__toolbar" hidden={viewer} role="group" aria-label="Drawing tools">
        {tools.map(([id,title,Icon]) => {
          if (id === 'circle' || id === 'diamond') return null;
          if (id === 'rect') return (
            <details className="wb__shapes" key={id} onToggle={e => { if (e.currentTarget.open) setPalette(false); }}>
              <summary aria-label="Shapes" title="Shapes" data-active={SHAPE_TOOLS.slice(0,3).includes(tool)}>
                <Shapes size={18}/>
              </summary>
              <div className="desk-menu">
                {tools.filter(([key]) => SHAPE_TOOLS.slice(0,3).includes(key)).map(([key,label,Glyph]) =>
                  <button key={key} id={'wb-tool-'+key} aria-pressed={tool===key} onClick={() => choose(key)}>
                    <Glyph size={16}/>{label}
                  </button>)}
              </div>
            </details>
          );
          return <button key={id} id={'wb-tool-'+id} className="wb__tool-btn" onClick={() => choose(id)}
            aria-pressed={tool === id} aria-label={title} title={title}><Icon size={18}/></button>;
        })}
        <span className="wb__divider" />
        <button
          className="wb__tool-btn wb__style"
          aria-label="Brush settings" disabled={!!selected}
          title="Brush settings"
          aria-expanded={palette}
          onClick={() => setPalette(!palette)}
        >
          <i className="wb__swatch" style={{background:resolveCanvasColor(color,isDark)}}/>
        </button>
      </div>

      {loaded && empty && !graph.figures.length && !currentShape && !textEditor && <div className="wb__hint">
        <Pencil size={23}/><strong>Sketch your first idea</strong><span>Draw with the pen or pick a shape.</span>
      </div>}
      {wbError && (
        <div className="wb__error" role="alert">
          {wbError} <button disabled={!isJoined} onClick={retrySync}>Retry sync</button>
        </div>
      )}

      {selected && !locked && (
        <div className="wb__selection-bar">
          {selected.color !== 'eraser' && <button className="wb__selection-edit" aria-expanded={palette}
            onClick={() => setPalette(!palette)}><SlidersHorizontal size={14}/>Style</button>}
          {selectedTextStroke && (
            <button
              type="button"
              className="wb__selection-edit"
              onClick={() => {
                setSelectedStrokeId(null);
                openExistingTextWindow(selectedTextStroke);
              }}
              title="Edit text"
            >
              <Type size={13} /> Edit Text
            </button>
          )}
          <button type="button" onClick={handleDeleteSelected} title="Delete selected (Del)">
            <Trash2 size={14} /> Delete
          </button>
        </div>
      )}

      <div className="wb__options" hidden={!palette || locked}>
        {PRESET_COLORS.map((c) => {
          const displayColor = isDark && c === '#242424' ? '#f1f1f1' : c;
          return (
            <button
              key={c}
              className="wb__color"
              style={{ background: displayColor }}
              disabled={styling || (!!selected && !isJoined)} onClick={() => changeStyle({color:c})}
              aria-pressed={activeColor === c}
              aria-label={'Color ' + c}
            >
              {activeColor === c && (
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
        {!selectedTextStroke && <>
          <button title="Thinner" disabled={styling || activeSize <= 1 || (!!selected && !isJoined)}
            onClick={() => changeStyle({size:activeSize-1})}>−</button>
          <span className="mono">{activeSize}px</span>
          <button title="Thicker" disabled={styling || activeSize >= 24 || (!!selected && !isJoined)}
            onClick={() => changeStyle({size:activeSize+1})}>+</button>
        </>}
      </div>
      <ConceptMap control={mapEditor} socket={socket} roomId={roomId} graph={graph}
        enabled={loaded && !locked && !busy && isJoined} commit={edit}
        applied={f=>{showMap();requestAnimationFrame(()=>focusFigure(f));}}/>
      <Figures mapEditor={mapEditor} figures={graph.figures} strokes={allStrokes.current} edit={edit} focus={focusFigure}
        disabled={locked || busy || !isJoined || !loaded} undo={graph.canUndo && graph.undoAuthor===actor} error={failure}/>
      {jump && <button className="fig-return" onClick={back}>← Back to note</button>}
      <div className="wb__actions">
        <button title="Undo" aria-label="Undo" disabled={empty || locked || !isJoined} onClick={handleUndo}><Undo2 size={17}/></button>
        <details>
          <summary title="Board options" aria-label="Board options"><Ellipsis size={18}/></summary>
          <div className="desk-menu">
            <button disabled={locked || !loaded || !isJoined} onClick={e=>{
              e.currentTarget.closest('details').open=false;
              mapEditor.current?.open();
            }}>Concept map</button>
            <button title="Export PNG"  onClick={handleExport}><Download size={15}/>Export PNG</button>
            <button title="Clear" disabled={(empty && !graph.figures.length) || !owner || locked || !isJoined} onClick={handleClear}><Trash2 size={16}/>Clear board</button>
          </div>
        </details>
      </div>

      {/* ── Figma-Inspired Floating Text Window & Properties Bar ── */}
      {textEditor && !locked && (
        <div
          className="wb__figma-text"
          style={{ left: textWinLeft, top: textWinTop }}
        >
          <div className="wb__figma-text-bar" role="toolbar" aria-label="Text properties">
            <select
              aria-label="Font size"
              value={textEditor.fontSize}
              onChange={(e) =>
                setTextEditor((prev) => ({ ...prev, fontSize: Number(e.target.value) }))
              }
            >
              {TEXT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}px
                </option>
              ))}
            </select>

            <button
              type="button"
              aria-pressed={textEditor.fontWeight === '700'}
              onClick={() =>
                setTextEditor((prev) => ({
                  ...prev,
                  fontWeight: prev.fontWeight === '700' ? '500' : '700'
                }))
              }
              title="Bold"
            >
              <Bold size={14} />
            </button>

            <button
              type="button"
              aria-pressed={textEditor.fontStyle === 'italic'}
              onClick={() =>
                setTextEditor((prev) => ({
                  ...prev,
                  fontStyle: prev.fontStyle === 'italic' ? 'normal' : 'italic'
                }))
              }
              title="Italic"
            >
              <Italic size={14} />
            </button>

            <span className="wb__divider" />

            {[
              ['left', AlignLeft, 'Align left'],
              ['center', AlignCenter, 'Align center'],
              ['right', AlignRight, 'Align right']
            ].map(([al, Icon, title]) => (
              <button
                key={al}
                type="button"
                aria-pressed={textEditor.align === al}
                onClick={() => setTextEditor((prev) => ({ ...prev, align: al }))}
                title={title}
              >
                <Icon size={14} />
              </button>
            ))}

            <span className="wb__divider" />

            <div className="wb__figma-colors">
              {PRESET_COLORS.map((c) => {
                const displayColor = isDark && c === '#242424' ? '#f1f1f1' : c;
                return (
                  <button
                    key={c}
                    type="button"
                    className="wb__color wb__color--sm"
                    style={{ background: displayColor }}
                    aria-pressed={textEditor.color === c}
                    onClick={() => setTextEditor((prev) => ({ ...prev, color: c }))}
                    aria-label={'Text color ' + c}
                  />
                );
              })}
            </div>

            <span className="wb__divider" />

            <button
              type="button"
              className="wb__figma-apply"
              onClick={commitTextEditor}
              title="Apply text (Ctrl/Cmd + Enter)"
            >
              <Check size={14} />
            </button>
            <button
              type="button"
              onClick={() => setTextEditor(null)}
              title="Cancel (Esc)"
            >
              <X size={14} />
            </button>
          </div>

          <div className="wb__figma-frame">
            <span className="wb__figma-anchor wb__figma-anchor--tl" />
            <span className="wb__figma-anchor wb__figma-anchor--tr" />
            <span className="wb__figma-anchor wb__figma-anchor--bl" />
            <span className="wb__figma-anchor wb__figma-anchor--br" />
            <textarea
              ref={textAreaRef}
              aria-label="Canvas text editor"
              placeholder="Type text… (Ctrl/Cmd+Enter to place)"
              value={textEditor.text}
              rows={1}
              maxLength={1000}
              style={{
                fontSize: `${Math.max(12, Math.min(48, textEditor.fontSize * scale))}px`,
                fontWeight: textEditor.fontWeight,
                fontStyle: textEditor.fontStyle,
                textAlign: textEditor.align,
                color: resolveCanvasColor(textEditor.color, isDark)
              }}
              onChange={(e) => {
                const val = e.target.value;
                setTextEditor((prev) => ({ ...prev, text: val }));
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setTextEditor(null);
                } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  commitTextEditor();
                }
              }}
            />
          </div>
        </div>
      )}

      <div className="wb__zoom-controls">
        <span className="wb__coords mono" title="Infinite canvas offset">
          {centerWorldX}, {centerWorldY}
        </span>
        <span className="wb__divider" />
        <button title="Recenter origin (0, 0)" onClick={resetView}>
          <Crosshair size={15} />
        </button>
        <button title="Fit drawing" disabled={empty && !graph.figures.length} onClick={() => fit([...allStrokes.current,...graph.figures.flatMap(f=>f.nodes)])}>
          <Maximize size={15} /> Fit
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

      <div className="wb__area" style={gridStyle}>
        <div className="wb__glow-dots" style={gridStyle} aria-hidden="true" />
        <div className="wb__glow-spotlight" aria-hidden="true" />
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label="Whiteboard. Focus here to use drawing shortcuts."
          onBlur={() => setSpaceDown(false)}
          className={`wb__canvas ${canvasCursorClass}`}
          style={inlineCursor ? { cursor: inlineCursor } : undefined}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={locked ? undefined : handleDoubleClick}
          onPointerDown={(event) => {
            if (!loaded || expired) return;
            if (event.pointerType === 'touch') {
              try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
              touchPointersRef.current.set(event.pointerId, getPos(event));
              if (touchPointersRef.current.size === 2) {
                if (drawing.current && !hasStrokeSegments.current) {
                  drawing.current = false;
                  currentStrokeIdRef.current = null;
                  setCurrentShape(null);
                } else if (drawing.current) {
                  drawing.current = false;
                  outbox.flush();
                  hasStrokeSegments.current = false;
                  currentStrokeIdRef.current = null;
                }
                if (resizingRef.current) {
                  const { strokeId, origStrokes } = resizingRef.current;
                  let idx = 0;
                  allStrokes.current = allStrokes.current.map((s) =>
                    s.strokeId === strokeId ? origStrokes[idx++] || s : s
                  );
                  resizingRef.current = null;
                  setIsDraggingItem(false);
                  redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
                }
                if (draggingSelection.current) {
                  const { x: dx, y: dy } = dragTotalDelta.current;
                  const sid = selectedRef.current;
                  if (sid && (dx || dy)) {
                    allStrokes.current = allStrokes.current.map((s) =>
                      s.strokeId === sid
                        ? { ...s, x0: s.x0 - dx, y0: s.y0 - dy, x1: s.x1 - dx, y1: s.y1 - dy }
                        : s
                    );
                    redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
                  }
                  draggingSelection.current = false;
                  dragTotalDelta.current = { x: 0, y: 0 };
                  setIsDraggingItem(false);
                }
                if (nodeDrag.current) {
                  nodeDrag.current = null;
                  redrawAll(allStrokes.current, panRef.current, scaleRef.current, null);
                }
                if (panOverride.current) {
                  panOverride.current = false;
                  setIsPanning(false);
                }
                const pts = Array.from(touchPointersRef.current.values());
                pinchRef.current = {
                  dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
                  midX: (pts[0].x + pts[1].x) / 2,
                  midY: (pts[0].y + pts[1].y) / 2
                };
                return;
              }
              if (touchPointersRef.current.size > 2) return;
            }
            if (!event.isPrimary) return;
            event.currentTarget.focus({preventScroll:true});
            try { event.currentTarget.setPointerCapture(event.pointerId); } catch (_) {}
            onMouseDown(event);
          }}
          onPointerMove={(event) => {
            if (event.pointerType === 'touch' && touchPointersRef.current.has(event.pointerId)) {
              touchPointersRef.current.set(event.pointerId, getPos(event));
              if (touchPointersRef.current.size === 2) {
                const pts = Array.from(touchPointersRef.current.values());
                const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                const midX = (pts[0].x + pts[1].x) / 2;
                const midY = (pts[0].y + pts[1].y) / 2;
                const prev = pinchRef.current;
                if (prev && prev.dist > 0 && dist > 0) {
                  panBy(midX - prev.midX, midY - prev.midY);
                  zoomAt(scaleRef.current * (dist / prev.dist), midX, midY);
                }
                pinchRef.current = { dist, midX, midY };
                return;
              }
            }
            if (event.isPrimary) onMouseMove(event);
          }}
          onPointerUp={(event) => {
            if (event.pointerType === 'touch') {
              touchPointersRef.current.delete(event.pointerId);
              if (touchPointersRef.current.size < 2) pinchRef.current = null;
            }
          }}
          onPointerCancel={(event) => {
            if (event.pointerType === 'touch') {
              touchPointersRef.current.delete(event.pointerId);
              if (touchPointersRef.current.size < 2) pinchRef.current = null;
            }
          }}
          onLostPointerCapture={(event) => {
            if (event.pointerType === 'touch') {
              touchPointersRef.current.delete(event.pointerId);
              if (touchPointersRef.current.size < 2) pinchRef.current = null;
            }
            onMouseUp();
          }}
        />
      </div>
    </div>
  );
}
