// Templates and Diagram-as-Code use the same world coordinates and undo group as hand-drawn marks.
const icons = {
  client: 'M3 3h18v14H3z M8 21h8 M12 17v4 M3 7h18',
  gateway: 'M3 7h17l-4-4 M21 17H4l4 4 M16 11l4-4 M8 13l-4 4',
  service: 'M3 3h18v7H3z M3 14h18v7H3z M7 6v1 M7 17v1',
  cache: 'M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5',
  database: 'M3 6C3 1 21 1 21 6S3 11 3 6V18C3 23 21 23 21 18V6 M3 12C3 17 21 17 21 12'
};

export function drawCard(ctx, { x0, y0, color, type, text }, isDark = false) {
  ctx.translate(x0, y0);
  ctx.beginPath();
  ctx.roundRect(0, 0, 194, 66, 12);
  ctx.shadowColor = isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(23, 23, 23, 0.08)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = isDark ? '#242424' : '#ffffff';
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = color + (isDark ? '18' : '0c');
  ctx.fill();
  ctx.strokeStyle = color + (isDark ? 'aa' : '88');
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.roundRect(14, 14, 38, 38, 9);
  ctx.fillStyle = color + (isDark ? '29' : '18');
  ctx.fill();

  ctx.font = '600 15px Inter, system-ui, sans-serif';
  ctx.fillStyle = isDark ? '#f1f1f1' : '#242424';
  ctx.fillText(text || 'Node', 62, 39, 120);

  ctx.translate(21, 21);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.stroke(new Path2D(icons[type.slice(5)] || icons.service));
}

export function architecture() {
  const card = (kind, text, color, x, y) => ({
    type: 'card-' + kind,
    text,
    color,
    size: 2,
    x0: x,
    y0: y,
    x1: x + 194,
    y1: y + 66
  });
  const arrow = (x0, y0, x1, y1) => ({
    type: 'arrow',
    x0,
    y0,
    x1,
    y1,
    size: 2,
    color: '#878787'
  });
  return [
    arrow(240, 66, 240, 127),
    arrow(240, 196, 240, 257),
    arrow(240, 326, 97, 412),
    arrow(240, 326, 383, 412),
    card('client', 'Web client', '#2866df', 143, 0),
    card('gateway', 'API gateway', '#7a5af8', 143, 130),
    card('service', 'Core service', '#c14d93', 143, 260),
    card('cache', 'Redis', '#cf741a', 0, 416),
    card('database', 'MongoDB', '#1a8a5b', 286, 416)
  ];
}
