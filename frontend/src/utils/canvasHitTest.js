/**
 * StudySync — canvasHitTest.js
 * Geometry helpers for interactive canvas selection, hover highlight,
 * drag-moving, and 8-handle shape/stroke resizing.
 */

function distToSegment(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x0, py - y0);
  let t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

export function getStrokeBounds(stroke) {
  if (stroke.type === 'text') {
    const minX = Math.min(stroke.x0, stroke.x1);
    const maxX = Math.max(stroke.x0, stroke.x1, stroke.x0 + 40);
    const minY = Math.min(stroke.y0, stroke.y1);
    const maxY = Math.max(stroke.y0, stroke.y1, minY + 22);
    return { minX, minY, maxX, maxY };
  }
  if (typeof stroke.type === 'string' && stroke.type.startsWith('card-')) {
    return {
      minX: stroke.x0,
      minY: stroke.y0,
      maxX: stroke.x0 + 194,
      maxY: stroke.y0 + 66
    };
  }
  return {
    minX: Math.min(stroke.x0, stroke.x1),
    minY: Math.min(stroke.y0, stroke.y1),
    maxX: Math.max(stroke.x0, stroke.x1),
    maxY: Math.max(stroke.y0, stroke.y1)
  };
}

export function getGroupBounds(strokes, strokeId) {
  if (!strokeId) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;

  for (const s of strokes) {
    if (s.strokeId !== strokeId) continue;
    found = true;
    const b = getStrokeBounds(s);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }

  if (!found) return null;
  return { minX, minY, maxX, maxY };
}

export function getSelectionHandles(bounds, scale = 1) {
  if (!bounds) return [];
  const pad = 8 / Math.max(scale, 0.25);
  const x = bounds.minX - pad;
  const y = bounds.minY - pad;
  const r = bounds.maxX + pad;
  const b = bounds.maxY + pad;
  const mx = (x + r) / 2;
  const my = (y + b) / 2;

  return [
    { id: 'nw', x, y, cursor: 'nwse-resize' },
    { id: 'n', x: mx, y, cursor: 'ns-resize' },
    { id: 'ne', x: r, y, cursor: 'nesw-resize' },
    { id: 'e', x: r, y: my, cursor: 'ew-resize' },
    { id: 'se', x: r, y: b, cursor: 'nwse-resize' },
    { id: 's', x: mx, y: b, cursor: 'ns-resize' },
    { id: 'sw', x, y: b, cursor: 'nesw-resize' },
    { id: 'w', x, y: my, cursor: 'ew-resize' }
  ];
}

export function hitTestHandle(bounds, px, py, scale = 1) {
  const handles = getSelectionHandles(bounds, scale);
  const tol = 10 / Math.max(scale, 0.25);
  for (const h of handles) {
    if (Math.abs(px - h.x) <= tol && Math.abs(py - h.y) <= tol) {
      return h;
    }
  }
  return null;
}

export function resizeGroupStrokes(origStrokes, origBounds, handleId, dx, dy, keepAspect = false) {
  if (!origBounds || !origStrokes.length) return origStrokes;
  const minSize = 14;
  let { minX, minY, maxX, maxY } = origBounds;
  const origW = Math.max(1, maxX - minX);
  const origH = Math.max(1, maxY - minY);

  if (handleId.includes('w')) minX = Math.min(maxX - minSize, minX + dx);
  if (handleId.includes('e')) maxX = Math.max(minX + minSize, maxX + dx);
  if (handleId.includes('n')) minY = Math.min(maxY - minSize, minY + dy);
  if (handleId.includes('s')) maxY = Math.max(minY + minSize, maxY + dy);

  if (keepAspect && handleId.length === 2) {
    const aspect = origW / origH;
    const nextW = maxX - minX;
    const nextH = maxY - minY;
    if (nextW / nextH > aspect) {
      const targetW = Math.max(minSize, nextH * aspect);
      if (handleId.includes('w')) minX = maxX - targetW;
      else maxX = minX + targetW;
    } else {
      const targetH = Math.max(minSize, nextW / aspect);
      if (handleId.includes('n')) minY = maxY - targetH;
      else maxY = minY + targetH;
    }
  }

  const nextW = Math.max(minSize, maxX - minX);
  const nextH = Math.max(minSize, maxY - minY);

  const mapX = (x) =>
    origBounds.maxX - origBounds.minX > 0.5
      ? minX + ((x - origBounds.minX) / origW) * nextW
      : minX;
  const mapY = (y) =>
    origBounds.maxY - origBounds.minY > 0.5
      ? minY + ((y - origBounds.minY) / origH) * nextH
      : minY;

  return origStrokes.map((s) => {
    const next = {
      ...s,
      x0: mapX(s.x0),
      y0: mapY(s.y0),
      x1: mapX(s.x1),
      y1: mapY(s.y1)
    };
    if (s.type === 'text') {
      const baseFont = s.size >= 10 ? s.size : 18;
      const scaleRatio = nextH / origH;
      next.size = Math.max(10, Math.min(96, Math.round(baseFont * scaleRatio)));
    }
    return next;
  });
}

function hitTestSingleStroke(s, px, py, tol) {
  if (!s || !s.strokeId || s.color === 'eraser') return false;
  const pad = Math.max(tol, (s.size || 2) / 2 + 4);

  if (s.type === 'text' || (typeof s.type === 'string' && s.type.startsWith('card-'))) {
    const b = getStrokeBounds(s);
    return px >= b.minX - pad && px <= b.maxX + pad && py >= b.minY - pad && py <= b.maxY + pad;
  }

  if (s.type === 'rect') {
    const b = getStrokeBounds(s);
    const inOuter = px >= b.minX - pad && px <= b.maxX + pad && py >= b.minY - pad && py <= b.maxY + pad;
    const inInner = px >= b.minX + pad && px <= b.maxX - pad && py >= b.minY + pad && py <= b.maxY - pad;
    return inOuter && !inInner;
  }

  if (s.type === 'circle') {
    const cx = (s.x0 + s.x1) / 2;
    const cy = (s.y0 + s.y1) / 2;
    const rx = Math.max(4, Math.abs(s.x1 - s.x0) / 2);
    const ry = Math.max(4, Math.abs(s.y1 - s.y0) / 2);
    const norm = Math.sqrt(((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2);
    const avgR = (rx + ry) / 2;
    return Math.abs(norm - 1) * avgR <= pad + 4;
  }

  if (s.type === 'diamond') {
    const cx = (s.x0 + s.x1) / 2;
    const cy = (s.y0 + s.y1) / 2;
    const minY = Math.min(s.y0, s.y1);
    const maxY = Math.max(s.y0, s.y1);
    const minX = Math.min(s.x0, s.x1);
    const maxX = Math.max(s.x0, s.x1);
    return (
      distToSegment(px, py, cx, minY, maxX, cy) <= pad ||
      distToSegment(px, py, maxX, cy, cx, maxY) <= pad ||
      distToSegment(px, py, cx, maxY, minX, cy) <= pad ||
      distToSegment(px, py, minX, cy, cx, minY) <= pad
    );
  }

  return distToSegment(px, py, s.x0, s.y0, s.x1, s.y1) <= pad;
}

export function hitTestStrokes(strokes, px, py, scale = 1) {
  const tol = Math.max(8, 10 / Math.max(scale, 0.25));
  for (let i = strokes.length - 1; i >= 0; i--) {
    if (hitTestSingleStroke(strokes[i], px, py, tol)) {
      return strokes[i].strokeId;
    }
  }
  return null;
}

export function figureBounds(figure, strokes) {
  const members = new Set(figure.members);
  let box = null;
  for (const s of [...figure.nodes, ...strokes.filter(item=>members.has(item.strokeId))]) {
    const b = figure.nodes.includes(s) ? {minX:s.x0,minY:s.y0,maxX:s.x1,maxY:s.y1} : getStrokeBounds(s);
    if (!box) box = {x0:b.minX,y0:b.minY,x1:b.maxX,y1:b.maxY};
    box.x0=Math.min(box.x0,b.minX);
    box.y0=Math.min(box.y0,b.minY);
    box.x1=Math.max(box.x1,b.maxX);
    box.y1=Math.max(box.y1,b.maxY);
  }
  return box;
}

export function hitNode(figures, point) {
  for (let i=figures.length-1;i>=0;i--) {
    const f=figures[i];
    for (let j=f.nodes.length-1;j>=0;j--) {
      const n=f.nodes[j];
      if (point.x>=n.x0 && point.x<=n.x1 && point.y>=n.y0 && point.y<=n.y1) {
        return {id:f.id,node:n.id};
      }
    }
  }
  return null;
}
