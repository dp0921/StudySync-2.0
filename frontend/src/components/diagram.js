// Legacy card renderer preserved for any existing stored card-* strokes.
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

  ctx.font = '600 15px StudyGujarati, Inter, system-ui, sans-serif';
  ctx.fillStyle = isDark ? '#f1f1f1' : '#242424';
  ctx.fillText(text || 'Node', 62, 39, 120);

  ctx.translate(21, 21);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.stroke(new Path2D(icons[type.slice(5)] || icons.service));
}

// Resolve anchors at paint time so endpoints follow node edits.
export function drawGraph(ctx, f, dark) {
  ctx.save();
  ctx.lineWidth=2;
  ctx.strokeStyle=dark?'#70ddca':'#138276';
  for (const edge of f.edges) {
    const a=f.nodes.find(n=>n.id===edge.from), b=f.nodes.find(n=>n.id===edge.to);
    if (!a || !b) continue;
    const dx=b.x0-a.x0,dy=b.y0-a.y0;
    const k=Math.max(Math.abs(dx)/80,Math.abs(dy)/28);
    if (k<=2) continue;
    const x=b.x0+80-dx/k,y=b.y0+28-dy/k;
    ctx.beginPath();
    ctx.moveTo(a.x0+80,a.y0+28);
    ctx.lineTo(x,y);
    ctx.stroke();
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(Math.atan2(dy,dx));
    ctx.beginPath();
    ctx.moveTo(-10,-5);
    ctx.lineTo(0,0);
    ctx.lineTo(-10,5);
    ctx.stroke();
    ctx.restore();
  }
  for (const n of f.nodes) {
    ctx.fillStyle=dark?'#19403c':'#e1f5ef';
    ctx.beginPath();
    ctx.roundRect(n.x0,n.y0,160,56,12);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle=dark?'#ecfffb':'#134842';
    ctx.font='600 16px StudyGujarati, sans-serif';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    ctx.fillText(n.label,n.x0+80,n.y0+28,140);
  }
  ctx.restore();
}
