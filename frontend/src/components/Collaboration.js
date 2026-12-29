import React,{useState,useRef} from 'react';
import {MessagesSquare,Users, X, ArrowUpRight} from 'lucide-react';
import './Collaboration.css';

export default function Collaboration({roomId,socket,role,online,team,own,figures,people,jump}) {
  const panel=useRef();
  const trigger=useRef();
  const [tab,show]=useState('Doubts');
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  const [selected,pick]=useState('');
  const [text,write]=useState({});
  const disabled=busy || !online || role==='viewer';
  const anchor=figures.find(f=>f.id===selected)||figures[0];
  const threads=team?.doubts||[];
  const total=threads.filter(d=>!d.resolved).length;
  function send(event,change,done) {
    wait(true);report('');
    socket.timeout(8000).emit(event,{roomId,...change},(err,result)=>{
      wait(false);
      if (err || !result?.ok) {
        report(result?.error||'Unconfirmed. Check the latest state before retrying.');
        socket.emit('get-collaboration',roomId);
      } else done?.();
    });
  }
  function form(thread) {
    const key=thread?.id||'new';
    const message=text[key]||'';
    return <form onSubmit={e=>{
      e.preventDefault();
      if (!message.trim() || disabled) return;
      send('doubt-change',{action:thread?'reply':'ask',thread:thread?.id,figureId:anchor?.id,text:message},
        ()=>write(prev=>({...prev,[key]:''})));
    }}>
      <textarea rows={2} maxLength={800} aria-label={thread?'Reply':'Question'} value={message}
        placeholder={thread?'Write a reply…':'What would you like to understand?'}
        onChange={e=>write({...text,[key]:e.target.value})} disabled={disabled}/>
      <button disabled={!message.trim()||disabled}>{thread?'Reply':'Ask question'}</button>
    </form>;
  }
  return <>
    <button className="team-open" ref={trigger} onClick={()=>panel.current.showModal()} aria-label="Doubts and access">
      <MessagesSquare size={16}/> <span>Doubts</span>{total>0 && <b>{total}</b>}
    </button>
    <dialog ref={panel} className="team" aria-label="Study group">
      <header><strong>Study group</strong><span>{role}</span>
        <button onClick={()=>panel.current.close()} aria-label="Close study group"><X size={18}/></button></header>
      <nav>{['Doubts','Access'].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>show(t)}>
        {t==='Access'?<Users size={16}/>:<MessagesSquare size={16}/>}{t}</button>)}</nav>
      {error && <p role="alert">{error}</p>}
      {!online && <p>Read only · Waiting for a live room</p>}
      {tab==='Access'?<>
        <p>{team?.restricted?'New guests join as viewers.':'Guests join as editors. The first role change makes future guests viewers.'} Only the owner can change access or clear the board.</p>
        {team?.members.map(m=><div key={m.id} className="team-row">
          <div><b>{m.name}{own===m.id?' (you)':''}</b>
            <small>{people.some(p=>p.authorId===m.id)?'Online':'Offline'} · {m.id.slice(-5)}</small></div>
          {role==='owner' && m.role!=='owner'?<select aria-label={'Role for '+m.name+' '+m.id.slice(-5)} disabled={busy||!online} value={m.role}
            onChange={e=>send('set-role',{member:m.id,role:e.target.value})}>
            <option value="editor">Editor</option><option value="viewer">Viewer</option>
          </select>:<span>{m.role}</span>}
        </div>)}
        <p>Editors can change shared work and discussions. Viewers can read, export and revise privately.</p>
      </>:<>
        <p>Questions stay with their figures until the room expires. Chat stays separate.</p>
        {role==='viewer'?<p>Viewer access · Read discussions and use Revise for private practice.</p>:
          anchor?<section><label>Ask about a figure
            <select value={anchor.id} onChange={e=>pick(e.target.value)}>
              {figures.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}
            </select></label>{form()}</section>:<p>Create a figure on the canvas to ask a question.</p>}
        {!threads.length && <p>No questions yet.</p>}
        {threads.map(d=><article key={d.id}>
          <div className="team-row">
            {d.orphan?<strong>Figure removed · {d.title}</strong>:<button onClick={()=>{
              panel.current.close();jump(d.figureId,trigger.current);
            }}>{d.title}<ArrowUpRight size={15}/></button>}
            <span>{d.resolved?'Resolved':'Open'}</span>
          </div>
          {d.messages.map((m,i)=><div className="team-msg" key={i}>
            <b>{m.by===own?'You':m.name}</b> <small>{new Date(m.at).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</small>
            <div>{m.text}</div>
          </div>)}
          {role!=='viewer' && <>
            {!d.resolved && form(d)}
            <button disabled={disabled} onClick={()=>send('doubt-change',{action:'resolve',thread:d.id,resolved:!d.resolved})}>
              {d.resolved?'Reopen':'Resolve'}
            </button>
          </>}
        </article>)}
      </>}
    </dialog>
  </>;
}
