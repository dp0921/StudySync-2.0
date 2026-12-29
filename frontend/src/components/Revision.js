import React,{useRef,useState} from 'react';
import {BookOpenCheck, X, Eye, EyeOff, Download} from 'lucide-react';
import {loadFont,pack,pdf,picture,download,sections} from './studyExport';
import './Revision.css';

export function snapshot(source,roomId) {
  if (!source.current?.ready || !source.current?.board) throw Error('Wait for the document and board to load.');
  const board=source.current.board();
  if (!board.ready) throw Error('Wait for the board to load.');
  const blocks=sections(source.current.content,roomId,board.figures);
  return {...board,roomId,blocks};
}

export default function Revision({source,roomId,expiresAt}) {
  const modal=useRef();
  const [data,setData]=useState(null);
  const [scope,setScope]=useState('all');
  const [hidden,hide]=useState(true);
  const [error,report]=useState('');
  const [busy,setBusy]=useState(false);
  const [again,mark]=useState([]);
  const [only,filter]=useState(false);
  async function run(task) {
    report('');setBusy(true);
    try {await task();}
    catch(e) {report(e.message||'Could not finish. Try a smaller selection.');}
    finally {setBusy(false);}
  }
  function open() {
    modal.current.showModal();
    setData(null);setScope('all');filter(false);
    run(async()=>{
      const current=snapshot(source,roomId);
      await loadFont();
      const previews=new Map();
      for (const {figure} of current.blocks) {
        if (!figure || previews.has(figure.id)) continue;
        previews.set(figure.id,[true,false].map(mask=>picture(current,figure,mask,900)?.toDataURL()));
      }
      setData({...current,previews});
    });
  }
  function toggle(id) {
    mark(prev=>prev.includes(id)?prev.filter(v=>v!==id):[...prev,id]);
  }
  const concepts=[];
  let current;
  data?.blocks.forEach((block,i)=>{
    if (block.kind==='break') return;
    if (!current || block.kind.startsWith('h')) {
      const title=block.kind.startsWith('h')?block.text:'Study notes';
      current={title,id:title+'#'+concepts.filter(c=>c.title===title).length,index:i,items:[]};
      concepts.push(current);
    }
    if (!block.kind.startsWith('h')) current.items.push(block);
  });
  const marked=concepts.filter(c=>again.includes(c.id));
  const links=data?.blocks.filter(b=>b.figure).length;
  return <>
    <button className="rev-open" onClick={open}><BookOpenCheck size={16}/> Revise</button>
    <dialog className="revision" aria-labelledby="rev-title" ref={modal} onClose={()=>setData(null)}>
      <header><div><small>STUDYSYNC &nbsp; / &nbsp; PRIVATE PRACTICE</small><h2 id="rev-title">Revision desk</h2></div>
        <button aria-label="Close revision" onClick={()=>modal.current.close()}><X size={20}/></button></header>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Preparing your copy…</p>}
      {data && <div className="rev-grid">
        <main>
          <div className="rev-controls">
            <button onClick={()=>hide(!hidden)}>{hidden?<Eye size={16}/>:<EyeOff size={16}/>}{hidden?'Reveal labels':'Hide labels'}</button>
            <button aria-pressed={only} onClick={()=>filter(!only)}>Try again · {marked.length}</button>
          </div>
          <small>Only you see these changes. Marks last until you leave. Add headings to separate concepts.</small>
          {!concepts.length && <p>Add notes or insert a linked figure to begin.</p>}
          {only && !marked.length && <p>Mark a concept first. Choose Try again to see all topics.</p>}
          {(only?marked:concepts).map(c=><section key={c.id}>
            <label><input checked={again.includes(c.id)} type="checkbox" onChange={()=>toggle(c.id)}/> Try again</label>
            <h3>{c.title}</h3>
            {c.items.map(({kind,text,figure},i)=>{
              if (!figure) return <p className={kind} key={i}>{text}</p>;
              const image=data.previews.get(figure.id)?.[hidden?0:1];
              return image?<figure key={i}><figcaption>{text}</figcaption><img alt={text} src={image}/></figure>:<p key={i}>Figure unavailable</p>;
            })}
          </section>)}
        </main>
        <aside>
          <small>KEEP A COPY</small>
          <p>Room expires <b>{new Date(expiresAt).toLocaleString()}</b>. Downloads stay on your device.</p>
          <p>Snapshot when opened, including local edits. Reopen to refresh.</p>
          <fieldset disabled={busy}>
            <strong>All notes · {links} linked {links===1?'diagram':'diagrams'}</strong>
            <button disabled={!concepts.length} onClick={()=>run(()=>pdf(data))}><Download size={15}/> PDF · answers shown</button>
            <button disabled={!concepts.length} onClick={()=>run(()=>pack(data,marked.map(c=>c.index)))}><Download size={15}/> Offline pack · HTML</button>
            <small>Pack includes hidden and revealed labels, plus your retry marks.</small>
            <strong>Canvas image · labels shown</strong>
            <select aria-label="PNG scope" value={scope} onChange={e=>setScope(e.target.value)}>
              <option value="all">Full board</option>
              {data.selected && <option value="selected">Selected sketch</option>}
              {data.figures.map(f=><option key={f.id} value={f.id}>Figure · {f.title}</option>)}
            </select>
            <button onClick={()=>run(async()=>{
              const canvas=picture(data,data.figures.find(f=>f.id===scope)||scope);
              if (!canvas) throw Error('No objects in this scope.');
              download(await new Promise(resolve=>canvas.toBlob(resolve)),'drawing.png');
            })}><Download size={15}/> Save PNG</button>
            <small>Up to 4,096 px per side, 8 MP and 50,000 segments. Large boards scale down.</small>
          </fieldset>
          <p>No chat, participants or sign-in details. Check what you wrote or drew before sharing.</p>
        </aside>
      </div>}
    </dialog>
  </>;
}
