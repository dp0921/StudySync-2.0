'use strict';

// This language has no expression, URL, style, import or execution mechanism.
const {randomUUID}=require('node:crypto');
const identifier=/^[A-Za-z][A-Za-z0-9_]{0,19}$/;
function fail(line,message) {
  throw new Error('Line '+line+' · '+message);
}
function plain(value,line) {
  if (!value || value.length>48 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ,’'-]*$/u.test(value))
    fail(line,'Use 1–48 plain characters. No markup, scripts, links or expressions.');
  return value;
}
function parse(source) {
  if (typeof source!=='string' || Buffer.byteLength(source)>8192) fail(1,'Maximum 8 KiB of map source.');
  const lines=source.split(/\r?\n/);
  if (lines.length>96) fail(97,'Maximum 96 lines.');
  const nodes=new Map(), edges=[], pairs=new Set();
  let title;
  lines.forEach((raw,i)=>{
    const line=i+1;
    if (raw.length>100 || /[\x00-\x08\x0a-\x1f\x7f]/.test(raw)) fail(line,'Use at most 100 printable characters.');
    const text=raw.trim();
    if (!text) return;
    if (!title) {
      if (!text.startsWith('map ')) fail(line,'Start with map followed by a title.');
      title=plain(text.slice(4).trim(),line);
      return;
    }
    const match=/^([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(text);
    if (match) {
      const [,key,label]=match;
      if (!identifier.test(key)) fail(line,'IDs may contain up to 20 letters, digits or underscores.');
      if (nodes.has(key)) fail(line,'Duplicate ID '+key+'. First declared on line '+nodes.get(key).line+'.');
      if (nodes.size===24) fail(line,'Maximum 24 concepts.');
      nodes.set(key,{key,label:plain(label,line),line});
      return;
    }
    const pair=text.split('->').map(s=>s.trim());
    if (pair.length!==2 || !pair.every(k=>identifier.test(k))) fail(line,'Expected id = Label or source -> target.');
    const [from,to]=pair;
    if (from===to) fail(line,'Use two different concepts.');
    if (pairs.has(pair.join(':'))) fail(line,'Duplicate relationship.');
    if (edges.length===48) fail(line,'Maximum 48 relationships.');
    edges.push({from,to,line});
    pairs.add(pair.join(':'));
  });
  if (!title || !nodes.size) fail(1,'Add a map title and at least one concept.');
  for (const edge of edges) for (const key of [edge.from,edge.to])
    if (!nodes.has(key)) fail(edge.line,'Unknown ID '+key+'. Define it first.');
  return {title,nodes:[...nodes.values()].map(({key,label})=>({key,label})),
    edges:edges.map(({from,to})=>({from,to}))};
}
function serialize(model) {
  return ['map '+model.title,...model.nodes.map(n=>n.key+' = '+n.label),
    ...model.edges.map(e=>e.from+' -> '+e.to)].join('\n');
}
function sourceFor(f) {
  const keys=new Map(f.nodes.map(n=>[n.id,n.key]));
  return serialize({...f,edges:f.edges.map(e=>({from:keys.get(e.from),to:keys.get(e.to)}))});
}

// Breadth-first columns in declaration order. Start a new traversal for
// unreachable components, including closed cycles. Visit each ID only once.
function layout(model,prior,origin) {
  const depth=new Map();
  const roots=model.nodes.filter(n=>!model.edges.some(e=>e.to===n.key));
  const queue=roots.map(n=>[n.key,0]);
  for (const n of [...roots,...model.nodes]) {
    if (!queue.length && !depth.has(n.key)) queue.push([n.key,0]);
    while (queue.length) {
      const [key,d]=queue.shift();
      if (depth.has(key)) continue;
      depth.set(key,d);
      for (const edge of model.edges) if (edge.from===key) queue.push([edge.to,d+1]);
    }
  }
  const previous=new Map((prior?.nodes||[]).map(n=>[n.key,n]));
  const positions=model.nodes.map(n=>previous.get(n.key)).filter(Boolean);
  const counts=new Map();
  const nodes=model.nodes.map(({key,label})=>{
    const saved=previous.get(key);
    if (saved) return {...saved,label};
    const d=depth.get(key);
    const row=counts.get(d)||0;
    counts.set(d,row+1);
    const columnSize=[...depth.values()].filter(x=>x===d).length;
    const x0=origin.x+232*d;
    let y0=origin.y+128*(row-(columnSize-1)/2);
    while (positions.some(p=>Math.abs(p.x0-x0)<184 && Math.abs(p.y0-y0)<80)) y0+=128;
    if (Math.abs(x0)>99800 || Math.abs(y0)>99900) fail(1,'Map would exceed canvas limits.');
    const node={id:randomUUID(),key,label,x0,y0,x1:x0+160,y1:y0+56};
    positions.push(node);
    return node;
  });
  const ids=new Map(nodes.map(n=>[n.key,n.id]));
  const edges=model.edges.map(e=>{
    const from=ids.get(e.from),to=ids.get(e.to);
    const old=prior?.edges.find(item=>item.from===from && item.to===to);
    return {id:old?.id||randomUUID(),from,to};
  });
  return {id:prior?.id||randomUUID(),concept:true,title:model.title,nodes,edges,members:[]};
}
function preview(room,request) {
  const base=room.figureVersion||0;
  if (base!==request.base) throw Error('Figures changed. Load the latest version and preview again.');
  const model=parse(request.source);
  const figures=room.figures||[];
  const prior=figures.find(f=>f.id===request.target);
  if (request.target && !prior?.concept) throw Error('Choose an existing concept map in this room.');
  if (!prior && figures.length>=32) throw Error('Room limit of 32 figures reached.');
  const origin={x:80,y:260};
  if (prior) {
    origin.x=Math.min(...prior.nodes.map(n=>n.x0));
    origin.y=prior.nodes[0].y0;
  } else {
    for (const f of figures) for (const n of f.nodes) origin.y=Math.max(origin.y,n.y1+200);
  }
  const figure=layout(model,prior,origin);
  return {base,figure,removed:(prior?.nodes||[]).filter(n=>!figure.nodes.some(x=>x.id===n.id)).map(n=>n.key)};
}
module.exports={parse,serialize,sourceFor,preview};
