/**
 * StudySync — canvasHitTest.js
 * Geometry helpers for interactive canvas selection, hover highlight, and drag-moving.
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
    const minY = Math.min(stroke.y0, stroke.y1) - 4;
    const maxY = Math.max(stroke.y0, stroke.y1) + 6;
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

  // pen or arrow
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
