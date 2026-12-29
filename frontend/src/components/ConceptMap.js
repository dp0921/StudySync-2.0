import React,{useEffect,useRef,useState,useImperativeHandle} from 'react';
import {createPortal} from 'react-dom';
import {Network,ArrowRight,X} from 'lucide-react';
import {drawGraph} from './diagram';
import './ConceptMap.css';

const sample=`map Energy in a meadow
sun = Sunlight
grass = Grass
rabbit = Rabbit
mouse = Field mouse
fox = Fox

sun -> grass
grass -> rabbit
grass -> mouse
rabbit -> fox
mouse -> fox`;

function Preview({figure}) {
  const canvas=useRef();
  useEffect(()=>{
    const ctx=canvas.current.getContext('2d');
    const left=Math.min(...figure.nodes.map(n=>n.x0));
    const right=Math.max(...figure.nodes.map(n=>n.x1));
    const top=Math.min(...figure.nodes.map(n=>n.y0));
    const bottom=Math.max(...figure.nodes.map(n=>n.y1));
    const z=Math.min(3,1140/(right-left),590/(bottom-top));
    ctx.clearRect(0,0,1240,700);
    ctx.save();
    ctx.translate(620,350);
    ctx.scale(z,z);
    ctx.translate(-(left+right)/2,-(top+bottom)/2);
    drawGraph(ctx,figure,false);
    ctx.restore();
  },[figure]);
  return <canvas ref={canvas} width="1240" height="700" aria-label={figure.title}/>;
}

export default function ConceptMap({control,socket,roomId,graph,enabled,commit,applied}) {
  const modal=useRef();
  const [draft,setDraft]=useState(null);
  const [result,show]=useState(null);
  const [error,report]=useState('');
  const [waiting,setWaiting]=useState(false);
  const [dirty,mark]=useState(false);
  const [zoom,setZoom]=useState(false);
  const input=useRef();
  const current=graph.figures.find(f=>f.id===draft?.target);
  const stale=draft && draft.base!==graph.version;
  function reset(text,target='') {
    setDraft({text,target,base:graph.version});
    show(null);report('');mark(false);setZoom(false);
  }
  useImperativeHandle(control,()=>({open(text,figure,generated) {
    if (!modal.current || modal.current.open) return;
    reset(figure?.source??text??sample,figure?.id);
    modal.current.showModal();
    if (generated) {
      const next={text,target:'',base:generated.base,generated};
      setDraft(next);
      preview(next);
    }
  }}));
  function close() {
    if (!waiting && (!dirty || window.confirm('Discard your unapplied map edits?'))) modal.current.close();
  }
  function choose(id) {
    if (dirty && !window.confirm('Replace your unapplied draft with the selected map?')) return;
    reset(graph.figures.find(f=>f.id===id)?.source??sample,id);
  }
  async function preview(item) {
    setWaiting(true);show(null);report('');
    try {
      const data=await socket.timeout(7000).emitWithAck('preview-concept',{
        roomId,source:item.text,target:item.target,base:item.base,grant:item.generated?.grant
      });
      if (data.ok) show(data);
      else report(data.error);
    } catch {report('Preview unavailable. Reconnect and try again.');}
    finally {setWaiting(false);}
  }
  async function apply() {
    setWaiting(true);
    try {
      const ok=await commit({action:'concept',ticket:result.ticket,base:result.base});
      if (!ok) {
        report('Apply not confirmed. Check the current figures before previewing again.');
        show(null);
        return;
      }
      modal.current.close();
      applied(result.figure);
    } finally {setWaiting(false);}
  }
  const line=Number(/^Line (\d+)/.exec(error)?.[1]);
  const host=document.querySelector('.room');
  if (!host) return null;
  return createPortal(<dialog ref={modal} className="concept" aria-labelledby="concept-title"
    onCancel={e=>{e.preventDefault();close();}} onClose={()=>setDraft(null)}>
    <header><Network size={22}/><h2 id="concept-title">Concept map</h2>
      <button aria-label="Close concept map" disabled={waiting} onClick={close}><X size={19}/></button></header>
    {draft && <>
      {draft.generated && <div className="anchor-strip">
        <strong>{draft.generated.provider==='mock'?'Local mock':'Gemini'} · Initial quotes</strong>
        {draft.generated.anchors.map(a=><span key={a.key}>{a.label} · {a.start+1}–{a.end}</span>)}
        <small>Positions in the excerpt before edits. Arrows are guesses. Check them before sharing. Apply within two minutes.</small>
      </div>}
      <div className="concept-layout">
        <section>
          <label>Destination
            <select disabled={waiting||!!draft.generated} value={draft.target} onChange={e=>choose(e.target.value)}>
              <option value="">New figure</option>
              {graph.figures.filter(f=>f.concept).map(f=><option value={f.id} key={f.id}>{f.title}</option>)}
            </select>
          </label>
          <textarea ref={input} spellCheck={false} aria-label="Map source" value={draft.text} disabled={waiting}
            onChange={e=>{setDraft({...draft,text:e.target.value});mark(true);show(null);report('');}}/>
          <small>Start with <code>map Title</code>. Use <code>id = Label</code> and <code>a -&gt; b</code>.
            Up to 24 concepts, 48 arrows and 8 KiB.</small>
        </section>
        <section>
          <div className="concept-heading"><h3>{result?.figure.title||'Preview'}</h3>
            {result && <button onClick={()=>setZoom(!zoom)} aria-pressed={zoom}>{zoom?'Fit':'Enlarge'}</button>}
          </div>
          <div className="concept-sheet" data-zoom={zoom && !!result} tabIndex={result?0:-1}>
            {result?<Preview figure={result.figure}/>:<div>
              <Network size={32}/><p>{error?'Check the map source':'Preview before adding to the board'}</p>
              <small>Your shared canvas stays unchanged until you apply.</small>
            </div>}
          </div>
          {result && <p>{result.figure.nodes.length} concepts · {result.figure.edges.length} directed arrows</p>}
          {result?.removed.length>0 && <p role="alert">Applying removes these IDs and their connections: {result.removed.join(', ')}</p>}
          <small>{draft.target?'Matching IDs keep their positions. Omitted concepts and arrows are removed.':'Creates an editable figure. Link it to your notes from Insert.'}</small>
        </section>
      </div>
      {error && <p role="alert">{error} {line>0 && <button onClick={()=>{
        const start=draft.text.split('\n').slice(0,line-1).reduce((n,s)=>n+s.length+1,0);
        input.current.focus();
        input.current.setSelectionRange(start,start+(draft.text.split('\n')[line-1]?.length||0));
      }}>Select line</button>}</p>}
      {!enabled && !waiting && <p role="alert">Editing requires a live room and editor access.</p>}
      {stale && !waiting && <div role="alert">Figures changed. Your draft has not been applied.
        {current && <button onClick={()=>choose(current.id)}>Load latest map</button>}
        {draft.generated?' Generate again.':<button onClick={()=>{reset(draft.text);mark(true);}}>Keep as new figure</button>}
      </div>}
      <footer><button disabled={waiting} onClick={close}>Cancel</button>
        <button disabled={!enabled||waiting||stale} onClick={()=>preview(draft)}>Preview map</button>
        <button className="concept-apply" disabled={!enabled||waiting||stale||!result} onClick={apply}>
          {draft.target?'Update figure':'Apply to board'} <ArrowRight size={16}/></button></footer>
    </>}
  </dialog>,host);
}
