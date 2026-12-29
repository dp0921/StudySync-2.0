import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Network} from 'lucide-react';
import {getMapProvider,generateMap} from '../utils/api';

export default function GenerateSelection({enabled,editor,source,mapEditor,roomId,version,content}) {
  const dialog=useRef(), task=useRef();
  const [excerpt,setExcerpt]=useState(null);
  const [provider,mode]=useState('');
  const [error,report]=useState('');
  const [busy,wait]=useState(false);
  const [checked,agree]=useState(false);
  const host=document.querySelector('.room');
  const stale=excerpt && (!enabled || excerpt.version!==version);
  useEffect(()=>()=>task.current?.abort(),[]);
  useEffect(()=>{if (stale) task.current?.abort();},[stale]);
  async function open() {
    const {selectionStart:start,selectionEnd:end}=editor.current;
    const text=content.slice(start,end);
    const base=source.current.board?.().base;
    const controller=task.current=new AbortController();
    mode('');report('');agree(false);wait(false);
    dialog.current.showModal();
    if (text.trim().length<8 || text.length>1200 || text.trim()===content.trim() || base===undefined) {
      report('In Write, highlight 8–1,200 characters of saved notes. Leave part of the document unselected.');
      return;
    }
    setExcerpt({roomId: String(roomId || '').trim().toUpperCase(),start,end,text,version,base});
    try {
      const {data}=await getMapProvider();
      if (!controller.signal.aborted) mode(data.provider);
    } catch {if (!controller.signal.aborted) report('Cannot check generation availability.');}
  }
  function close() {
    task.current?.abort();
    dialog.current?.close();
    setExcerpt(null);
  }
  async function run() {
    const {signal}=task.current;
    wait(true);report('');
    try {
      const {data}=await generateMap({...excerpt,provider,consent:true},signal);
      if (!signal.aborted) {
        close();
        mapEditor.current.open(data.source,null,data);
      }
    } catch(e) {
      if (!signal.aborted) {report(e.message);agree(false);wait(false);}
    }
  }
  const mock=provider==='mock';
  const available=mock || provider==='gemini';
  return <>
    <button disabled={!enabled||!host} onClick={open}><Network size={16}/>Generate from selection</button>
    {host && createPortal(<dialog ref={dialog} className="concept generate" aria-labelledby="generate-title"
      onCancel={e=>{e.preventDefault();close();}}>
      <header><Network size={20}/><h2 id="generate-title">Generate from selection</h2></header>
      {excerpt && <article>
        <strong>{mock?'Local mock · No Google request':available?'Gemini · Google receives this excerpt':provider?'Generation disabled · Use Concept map instead':'Checking availability…'}</strong>
        <pre>{excerpt.text}</pre>
        <small>{excerpt.text.length} / 1,200 characters · No surrounding notes or chat included</small>
        {available && <><p>{mock?'The StudySync server will connect words in order for practice.':'Google may use free-tier content to improve its products. Only eligible adult professional use is permitted. Cancelling cannot recall sent text.'}</p>
          <label><input type="checkbox" disabled={busy||stale} checked={checked} onChange={e=>agree(e.target.checked)}/>
            I checked for names, secrets and sensitive data. I agree to send only this excerpt to {mock?'the local mock':'Google Gemini'}.</label></>}
      </article>}
      {(error||stale) && <p role="alert">{stale?'Source or access changed. Select again.':error}</p>}
      <footer><button onClick={close}>Cancel</button>
        <button className="concept-apply" disabled={!available||stale||!checked||busy} onClick={run}>
          {busy?'Preparing…':mock?'Run mock':'Generate preview'}</button></footer>
    </dialog>,host)}
  </>;
}
