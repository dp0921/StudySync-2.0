import React, {useState} from 'react';
import {Layers, X} from 'lucide-react';
import './Figures.css';

export default function Figures({mapEditor,figures,strokes,edit,disabled,undo,focus,error}) {
  const [open,toggle]=useState(false);
  const [members,select]=useState([]);
  const [current,pick]=useState('');
  const [source,setSource]=useState('');
  const objects=new Map(!open?[]:strokes.filter(s=>s.strokeId).map(s=>[s.strokeId,s]));
  const used=new Set(!open?[]:figures.flatMap(f=>f.members));
  const active=figures.find(f=>f.id===current)||figures.at(-1);
  const change=(action,data={})=>edit({action,id:active?.id,...data});
  const selected=members.filter(id=>objects.has(id) && !used.has(id));
  const start=active?.nodes.some(n=>n.id===source)?source:'';
  function ask(action,initial='',data={}) {
    const title=window.prompt(action==='create'?'Figure title':'New name',initial)?.trim();
    if (title) change(action,{title,...data});
  }
  function moves(node) {
    return <div className="fig-move">{[['←',-32,0],['↑',0,-32],['↓',0,32],['→',32,0]].map(([name,dx,dy])=>
      <button key={name} aria-label={'Move '+(node?.label||'figure')+' '+name}
        onClick={()=>change('move',{node:node?.id,dx,dy})}>{name}</button>)}</div>;
  }
  return <>
    <button className="fig-toggle" aria-expanded={open} onClick={()=>toggle(!open)}><Layers size={15}/> Figures</button>
    {open && <section className="fig-panel" aria-label="Canvas objects">
      <header><strong>Figures & objects</strong><button aria-label="Close figures" onClick={()=>toggle(false)}><X size={16}/></button></header>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={disabled}>
        <details className="fig-sketches" open={!figures.length || undefined}><summary>Sketches · {objects.size}</summary>
          <div className="fig-items">{Array.from(objects,([id,s],i)=>
            <label key={id}><input type="checkbox" disabled={used.has(id)} checked={members.includes(id)}
              onChange={e=>select(e.target.checked?[...members,id]:members.filter(x=>x!==id))}/>
              {s.text?.slice(0,24)||s.type} {i+1}{used.has(id)?' · grouped':''}</label>)}</div>
        </details>
        <button className="fig-create" onClick={async()=>{
          const title=window.prompt('Figure title')?.trim();
          if (title && await edit({action:'create',title,members:selected})) {select([]);pick('');setSource('');}
        }}>+ Create figure {selected.length?'('+selected.length+')':''}</button>
        <small>Select sketches above or start with a new node.</small>
        {active && <>
          <select aria-label="Active figure" value={active.id} onChange={e=>{pick(e.target.value);setSource('');}}>
            {figures.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}
          </select>
          <header><button onClick={()=>focus(active)}>Fit</button><button onClick={()=>ask('rename',active.title)}>Rename</button>
          <button onClick={()=>{if(window.confirm('Remove figure and nodes? Raw sketches stay.')) change('remove');}}>Remove</button></header>
          {moves()}
          <header><strong>Nodes</strong>{active.concept?<button onClick={()=>{toggle(false);mapEditor.current?.open(null,active);}}>Edit map</button>:<button onClick={()=>ask('add')}>+ Add node</button>}</header>
          {active.nodes.map(n=><div key={n.id} className="fig-node">
            <button title="Edit node label" onClick={()=>ask('label',n.label,{node:n.id})}>{n.label}</button>
            {moves(n)}
            <button aria-pressed={start===n.id} onClick={()=>{
              if (start && start!==n.id) change('connect',{node:start,to:n.id});
              setSource(start?'':n.id);
            }}>{start===n.id?'Cancel':start?'Connect here':'Connect from'}</button>
          </div>)}
          {active.edges.map(e=><button key={e.id} onClick={()=>change('disconnect',{edge:e.id})}>
            Unlink {active.nodes.find(n=>n.id===e.from).label} → {active.nodes.find(n=>n.id===e.to).label}</button>)}
        </>}
        <button disabled={!undo} onClick={()=>change('undo')}>Undo figure edit</button>
      </fieldset>
    </section>}
  </>;
}
