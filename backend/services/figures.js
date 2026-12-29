'use strict';
const concept = require('./conceptMap');
const { randomUUID } = require('node:crypto');
function check(ok, message = 'Invalid figure edit') {
  if (!ok) throw new Error(message);
}
function label(value) {
  check(typeof value === 'string' && value.trim() && value.length <= 80 && !/[\x00-\x1f]/.test(value));
  return value.trim();
}
function shift(item, dx, dy) {
  check([dx,dy].every(Number.isFinite));
  for (const key of ['x0','y0','x1','y1']) {
    item[key] += key.startsWith('x') ? dx : dy;
    check(Math.abs(item[key]) <= 100000);
  }
}
// Bounds are a projection. Legacy board edits cannot leave a stale rectangle.
function project(figures, strokes) {
  const groups = new Map();
  for (const s of strokes) {
    if (!groups.has(s.strokeId)) groups.set(s.strokeId, []);
    groups.get(s.strokeId).push(s);
  }
  return figures.map(f => {
    const items = [...f.nodes, ...f.members.flatMap(id => groups.get(id) || [])];
    let bounds = null;
    for (const s of items) {
      bounds ||= {x0:Infinity,y0:Infinity,x1:-Infinity,y1:-Infinity};
      bounds.x0 = Math.min(bounds.x0,s.x0,s.x1);
      bounds.y0 = Math.min(bounds.y0,s.y0,s.y1);
      bounds.x1 = Math.max(bounds.x1,s.x0,s.x1);
      bounds.y1 = Math.max(bounds.y1,s.y0,s.y1);
    }
    return {...f,bounds,...(f.concept?{source:concept.sourceFor(f)}:{})};
  });
}
function edit(room,p) {
  const figures = structuredClone(room.figures || []);
  const strokes = room.whiteboardStrokes || [];
  const version = room.figureVersion || 0;
  check(p.base === version, 'Figures changed. Review the latest version.');
  const undo = { actor:p.actor, figures:room.figures || [], board:room.whiteboardVersion || 0 };
  let next = figures;
  let moved = false;
  if (p.action === 'undo') {
    const prev = room.figureUndo;
    check(prev?.actor && prev.actor===p.actor, "Only your latest figure change can be undone");
    check(prev && prev.board === undo.board, 'Board changed. Undo unavailable.');
    next = prev.figures;
    if (prev.move) {
      for (const s of strokes) if (prev.move.ids.includes(s.strokeId)) shift(s,-prev.move.dx,-prev.move.dy);
      moved = true;
    }
  } else if (p.action==='concept') {
    const candidate=p.prepared;
    check(candidate?.concept,'Preview the concept map before applying.');
    const index=figures.findIndex(f=>f.id===candidate.id);
    if (index<0) {
      check(figures.length<32);
      figures.push(candidate);
    } else {
      check(figures[index].concept);
      figures[index]=candidate;
    }
  } else if (p.action === 'create') {
    const ids = p.members;
    check(Array.isArray(ids) && ids.length <= 128 && figures.length < 32,'Limit of 32 figures and 128 objects per figure');
    const available = new Set(strokes.map(s=>s.strokeId));
    check(ids.every(id=>typeof id==='string' && available.has(id) && !figures.some(f=>f.members.includes(id))), 'Object missing or already grouped');
    const nodes = [];
    if (!ids.length) {
      check(Number.isFinite(p.x) && Number.isFinite(p.y) && Math.abs(p.x)<99000 && Math.abs(p.y)<99000);
      nodes.push({id:randomUUID(),label:label(p.title),x0:p.x,y0:p.y,x1:p.x+160,y1:p.y+56});
    }
    figures.push({id:randomUUID(),title:label(p.title),members:[...new Set(ids)],nodes,edges:[]});
  } else {
    const f = figures.find(x=>x.id===p.id);
    check(f,'Figure missing in this room');
    const node = f.nodes.find(n=>n.id===p.node);
    if (f.concept && p.action==='add') throw Error('Add concepts in the map editor to assign stable IDs.');
    switch (p.action) {
      case 'rename': f.title=label(p.title); break;
      case 'label': check(node); node.label=label(p.title); break;
      case 'add': {
        check(f.nodes.length<64);
        const b=project([f],strokes)[0].bounds;
        const x=b ? b.x1+64 : 0, y=b?.y0 || 0;
        check(x<99840);
        f.nodes.push({id:randomUUID(),label:label(p.title),x0:x,y0:y,x1:x+160,y1:y+56});
        break;
      }
      case 'connect':
        check(node && p.to!==node.id && f.nodes.some(n=>n.id===p.to));
        check(f.edges.length<128 && !f.edges.some(e=>e.from===p.node && e.to===p.to));
        f.edges.push({id:randomUUID(),from:p.node,to:p.to});
        break;
      case 'disconnect': f.edges=f.edges.filter(e=>e.id!==p.edge); break;
      case 'move':
        check(!p.node || node);
        for (const n of node?[node]:f.nodes) shift(n,p.dx,p.dy);
        if (!node && f.members.length) {
          for (const s of strokes) if (f.members.includes(s.strokeId)) {shift(s,p.dx,p.dy); if(s.authorId!==p.actor) s.peerEdited=true;}
          moved=true;
          undo.board++;
          undo.move={ids:f.members,dx:p.dx,dy:p.dy};
        }
        break;
      case 'remove': next=figures.filter(x=>x!==f); break;
      default: check(false);
    }
  }
  for (const f of next) if (f.concept) concept.parse(concept.sourceFor(f));
  check(Buffer.byteLength(JSON.stringify(next))<=131072,'Figure storage full (128 KiB)');
  return {figures:next,figureVersion:version+1,figureUndo:p.action==='undo'?null:undo,
    ...(moved?{whiteboardStrokes:strokes,whiteboardVersion:(room.whiteboardVersion||0)+1}:{})};
}
module.exports={edit,project};
