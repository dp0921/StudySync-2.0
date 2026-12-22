import { hitTestStrokes, getGroupBounds } from './canvasHitTest';

describe('canvasHitTest', () => {
  const strokes = [
    { strokeId: 'rect-1', type: 'rect', x0: 100, y0: 100, x1: 220, y1: 180, color: '#2866df', size: 2 },
    { strokeId: 'pen-1', type: 'pen', x0: 10, y0: 10, x1: 50, y1: 10, color: '#242424', size: 3 },
    { strokeId: 'pen-1', type: 'pen', x0: 50, y0: 10, x1: 50, y1: 40, color: '#242424', size: 3 },
    { strokeId: 'text-1', type: 'text', x0: 300, y0: 200, x1: 380, y1: 182, text: 'Hello', color: '#2866df', size: 2 }
  ];

  test('hits rectangle border and misses empty middle', () => {
    expect(hitTestStrokes(strokes, 100, 140, 1)).toBe('rect-1');
    expect(hitTestStrokes(strokes, 160, 140, 1)).toBeNull();
  });

  test('hits freehand stroke segments and text box', () => {
    expect(hitTestStrokes(strokes, 30, 11, 1)).toBe('pen-1');
    expect(hitTestStrokes(strokes, 330, 190, 1)).toBe('text-1');
  });

  test('computes combined bounds for multi-segment stroke groups', () => {
    expect(getGroupBounds(strokes, 'pen-1')).toEqual({
      minX: 10,
      minY: 10,
      maxX: 50,
      maxY: 40
    });
  });
});
