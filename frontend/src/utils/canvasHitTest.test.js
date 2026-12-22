import {
  hitTestStrokes,
  getGroupBounds,
  getSelectionHandles,
  hitTestHandle,
  resizeGroupStrokes
} from './canvasHitTest';

describe('canvasHitTest & resizing', () => {
  const strokes = [
    { strokeId: 'rect-1', type: 'rect', x0: 100, y0: 100, x1: 220, y1: 180, color: '#2866df', size: 2 },
    { strokeId: 'pen-1', type: 'pen', x0: 10, y0: 10, x1: 50, y1: 10, color: '#242424', size: 3 },
    { strokeId: 'pen-1', type: 'pen', x0: 50, y0: 10, x1: 50, y1: 40, color: '#242424', size: 3 },
    { strokeId: 'text-1', type: 'text', x0: 300, y0: 180, x1: 390, y1: 210, text: 'Hello', color: '#2866df', size: 18 }
  ];

  test('hits rectangle border and misses empty middle', () => {
    expect(hitTestStrokes(strokes, 100, 140, 1)).toBe('rect-1');
    expect(hitTestStrokes(strokes, 160, 140, 1)).toBeNull();
  });

  test('hits freehand stroke segments and text box', () => {
    expect(hitTestStrokes(strokes, 30, 11, 1)).toBe('pen-1');
    expect(hitTestStrokes(strokes, 330, 195, 1)).toBe('text-1');
  });

  test('detects 8 selection handles and resizes shapes proportionally', () => {
    const bounds = getGroupBounds(strokes, 'rect-1');
    const handles = getSelectionHandles(bounds, 1);
    expect(handles).toHaveLength(8);
    const se = handles.find((h) => h.id === 'se');
    expect(hitTestHandle(bounds, se.x, se.y, 1)?.id).toBe('se');

    const resized = resizeGroupStrokes(
      strokes.filter((s) => s.strokeId === 'rect-1'),
      bounds,
      'se',
      80,
      40
    );
    expect(resized[0]).toMatchObject({ x0: 100, y0: 100, x1: 300, y1: 220 });
  });
});
