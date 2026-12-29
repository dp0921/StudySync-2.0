/**
 * StudySync — Room.js
 * Study desk workspace
 */
import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../hooks/useSocket';
import { getRoom, joinRoom } from '../utils/api';
import { BrandMark, ThemeToggle } from '../components/BrandMark';
import Whiteboard from '../components/Whiteboard';
import Notes from '../components/Notes';
import Chat from '../components/Chat';
import { Clock3, Cloud, GripVertical, Ellipsis, UserPlus, ChevronRight, Copy, FileText, Columns2, PenTool, Users, Check, LogOut } from 'lucide-react';
import Revision from '../components/Revision';
import Collaboration from '../components/Collaboration';
import './Room.css';

export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const userName = user?.username || 'Guest';

  const [roomData, setRoomData]     = useState(null);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [mode, setMode]             = useState('split');

  const [narrow, setNarrow] = useState(() => window.innerWidth < 840);
  const [ratio, setRatio] = useState(45);
  const [noteState, setNoteState] = useState('Loading notes');
  const [boardState, setBoardState] = useState('Loading canvas');
  const [now, setNow] = useState(Date.now);
  const [attempt, retry] = useState(0);
  const [links,setLinks]=useState([]);
  const [jump,setJump]=useState(null);
  const origin=useRef(null);
  function openFigure(id,button) {
    origin.current={mode,button};
    setJump({id});
    setMode(narrow?'canvas':'split');
  }
  function returnToNote() {
    setMode(narrow?'doc':origin.current.mode);
    setJump(null);
    requestAnimationFrame(()=>origin.current.button.focus());
  }
  const mapEditor=useRef(null);
  const revision=useRef({});
  const workspace = useRef(null);
  const entered = useRef(false);
  const layout = narrow && mode === 'split' ? 'doc' : mode;

  useEffect(() => {
    const media = window.matchMedia('(max-width: 839px)');
    const change = () => setNarrow(media.matches);
    media.addEventListener('change', change);
    const clock = setInterval(() => setNow(Date.now()), 10000);
    const close = event => {
      document.querySelectorAll('.room details[open]:not(.fig-sketches)').forEach(menu => {
        if (event.key === 'Escape' || !menu.contains(event.target)) {
          if (event.key === 'Escape' && menu.contains(event.target)) menu.querySelector('summary').focus();
          menu.open = false;
        }
      });
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    document.addEventListener('keydown', closeEscape);
    function closeEscape(e) { if (e.key === 'Escape') close(e); }
    return () => {
      media.removeEventListener('change', change);
      clearInterval(clock);
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
      document.removeEventListener('keydown', closeEscape);
    };
  }, []);

  function adjust(value) {
    const min = Math.min(45, Math.max(25, 36000 / workspace.current.clientWidth));
    setRatio(Math.min(100 - min, Math.max(min, value)));
  }

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setRoomData(null);

    async function fetchOrJoinRoom() {
      try {
        const res = await getRoom(roomId);
        if (!cancelled) setRoomData(res.data);
      } catch (err) {
        if (err.status === 401) {
          if (!cancelled) navigate('/auth', { replace: true });
          return;
        }
        if (err.status === 403 || err.code === 'NOT_A_MEMBER') {
          try {
            await joinRoom(roomId);
            const joinedRes = await getRoom(roomId);
            if (!cancelled) setRoomData(joinedRes.data);
            return;
          } catch (joinErr) {
            if (!cancelled) setError(joinErr.message);
            return;
          }
        }
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchOrJoinRoom();
    return () => { cancelled = true; };
  }, [roomId, navigate, attempt]);

  const membershipReady = !loading && !error && Boolean(roomData);
  const { ownAuthorId, socket, participants, isConnected, isJoined, joinError } = useSocket(
    roomId,
    user?.id,
    membershipReady
  );

  useEffect(() => { if (isJoined) entered.current = true; }, [isJoined]);
  const [access,setAccess]=useState(null);
  const team=access?.roomId===roomId.toUpperCase()?access:null;
  const role=team?.members.find(m=>m.id===ownAuthorId)?.role || roomData?.role || 'viewer';
  const viewer=role==='viewer';
  useEffect(()=>{
    if (!socket || !isJoined) return;
    socket.on('collaboration',setAccess);
    socket.emit('get-collaboration',roomId);
    return ()=>socket.off('collaboration',setAccess);
  },[socket,isJoined,roomId]);
  const notes = useRef(null);
  const board = useRef(null);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    function guard(event) {
      if (notes.current?.dirty() || board.current?.dirty()) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, []);

  async function handleLeave() {
    if (leaving) return;
    if ((!remaining || viewer) && (notes.current?.dirty() || board.current?.dirty())) {
      if (window.confirm('Leave with unsaved work?')) navigate('/');
      return;
    }
    setLeaving(true);
    const [noteOK, boardOK] = await Promise.all([notes.current?.flush(), board.current?.flush()]);
    setLeaving(false);
    if (noteOK === false || notes.current?.dirty()) {
      setMode('doc');
      return;
    }
    if (boardOK === false || board.current?.dirty()) {
      setMode('canvas');
      return;
    }
    socket?.emit('leave-room', { roomId });
    navigate('/');
  }

  async function handleCopyId() {
    try {
      await navigator.clipboard.writeText(roomId);
      setCopyStatus('Copied');
    } catch {
      window.prompt('Copy this room code', roomId);
    }
  }

  useEffect(() => {
    if (!copyStatus) return;
    const timer = setTimeout(() => setCopyStatus(''), 2000);
    return () => clearTimeout(timer);
  }, [copyStatus]);

  if (loading) {
    return (
      <div className="room-loading">
        <div className="spinner" />
        <p>Loading workspace…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="room-error">
        <h2>{error}</h2>
        <p>The workspace you requested might have expired, does not exist, or access was denied.</p>
        <button className="btn-secondary" onClick={() => retry(x => x+1)}>Retry</button>
        <button className="btn-primary" onClick={() => navigate('/')}>
          ← Return to Dashboard
        </button>
      </div>
    );
  }

  const remaining = Math.max(0, Math.ceil((Date.parse(roomData.expiresAt) - now) / 60000));
  const expiry = remaining ? (remaining >= 60 ? Math.floor(remaining / 60) + 'h ' : '') + remaining % 60 + 'm left' : 'Expired';
  const online = isConnected && isJoined;
  const save = [noteState, boardState].filter(Boolean).join(' · ') || 'Saved';
  const connection = !remaining ? 'Expired' : online ? 'Connected' : entered.current ? 'Offline' : 'Joining…';
  return (
    <div className="room">
      <header className="room__header">
        <div className="room__identity">
          <button className="room__back" onClick={handleLeave} aria-label="Back to rooms" title="Back to rooms"><BrandMark size={30} /></button>
          <span>{roomData.subject}</span><ChevronRight size={14} />
          <strong title={roomData.topic}>{roomData.topic}</strong>
        </div>
        <div className="room__modes" role="group" aria-label="Workspace layout">
          {[['Doc', FileText], ['Split', Columns2], ['Canvas', PenTool]].map(([label, Icon]) =>
            (!narrow || label !== 'Split') && (
              <button key={label} aria-pressed={layout === label.toLowerCase()} onClick={() => setMode(label.toLowerCase())}>
                <Icon size={15} />{label}
              </button>
            ))}
        </div>
        <div className="room__actions">
          <details className="people">
            <summary aria-label={'People in room, ' + participants.length} title="People in room">
              {participants.slice(0,3).map((p,i) => <span key={p.socketId} className={'face face' + i}>{p.userName[0].toUpperCase()}</span>)}
              {participants.length > 3 && <span className="face">+{participants.length - 3}</span>}
              {!participants.length && <Users size={17} />}
            </summary>
            <div className="desk-menu">
              <small>In this room · {participants.length}</small>
              {participants.map((p,i) => <div className="person" key={p.socketId}>
                <span className={'face face' + i%3}>{p.userName[0].toUpperCase()}</span>
                {p.userName}{p.authorId === ownAuthorId ? ' (you)' : ''} · {team?.members.find(m=>m.id===p.authorId)?.role}
              </div>)}
            </div>
          </details>
          <details className="share">
            <summary aria-label="Share code"><UserPlus size={16}/><span>Share code</span></summary>
            <div className="desk-menu">
              <small>Room code</small>
              <button id="copy-room-id-btn" onClick={handleCopyId}><b>{roomId}</b>{copyStatus ? <Check size={16}/> : <Copy size={16}/>}{copyStatus || 'Copy'}</button>
              <p>New guests join as {team?.restricted?'viewers':'editors'} until expiry.</p>
            </div>
          </details>
          <details>
            <summary aria-label="Room menu" title="Room menu"><Ellipsis size={20}/></summary>
            <div className="desk-menu">
              <small>Room settings</small>
              <div className="person">Appearance <ThemeToggle /></div>
              <button id="leave-btn" disabled={leaving} onClick={handleLeave}><LogOut size={16}/> {leaving ? 'Saving…' : 'Leave room'}</button>
            </div>
          </details>
        </div>
      </header>
      {!remaining ? <div className="notice" role="alert">Room expired. Export your work before closing. <button onClick={() => {
        if ((!notes.current?.dirty() && !board.current?.dirty()) || window.confirm('Leave with unsaved work?')) navigate('/');
      }}>Back to rooms</button></div> :
        !online && <div className="notice" role="status">{joinError || (entered.current ? 'Offline · Waiting to sync' : 'Joining room…')}
          {socket && <button onClick={() => {
            if (!socket.connected) socket.disconnect().connect();
            else socket.emit('join-room', { roomId });
          }}>Reconnect</button>}
        </div>}
      <div className="room__body">
        <main ref={workspace} className="room__workspace" style={{'--split': ratio + '%'}} data-layout={layout}>
          {socket && <>
            <div className="room__doc" hidden={layout === 'canvas'}>
              <Notes mapEditor={mapEditor} viewer={viewer} source={revision} figures={links} openFigure={openFigure} saveRef={notes} userId={user.id} expiresAt={roomData.expiresAt} topic={roomData.topic}
                key={roomId} socket={socket} roomId={roomId} isJoined={isJoined} onStatus={setNoteState} expired={!remaining}/>
            </div>
            <div className="splitter" hidden={layout !== 'split'} role="separator" aria-label="Document width"
              aria-orientation="vertical" aria-valuenow={Math.round(ratio)} aria-valuemin={25} aria-valuemax={75}
              tabIndex={0} onDoubleClick={() => adjust(45)}
              onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
              onPointerMove={e => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const box = workspace.current.getBoundingClientRect();
                adjust((e.clientX - box.left) / box.width * 100);
              }}
              onKeyDown={e => {
                if (!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key)) return;
                e.preventDefault();
                adjust(({Home:0, End:100, Enter:45, ArrowLeft:ratio-2, ArrowRight:ratio+2})[e.key]);
              }}><GripVertical size={14}/></div>
            <div className="room__board" hidden={layout === 'doc'}>
              <Whiteboard mapEditor={mapEditor} showMap={()=>{if(layout==='doc') setMode(narrow?'canvas':'split');}} owner={role==='owner'} viewer={viewer} actor={ownAuthorId} source={revision} publish={setLinks} jump={jump} back={returnToNote} key={roomId} saveRef={board} socket={socket} roomId={roomId} userName={userName}
                isJoined={isJoined} visible={layout !== 'doc'} onStatus={setBoardState} expired={!remaining}/>
            </div>
          </>}
        </main>
      </div>
      <footer className="room__foot">
        <span className="room__status" data-online={online && !!remaining} title={connection}><i/>{connection}</span>
        <span role="status" className="desk-save" title={save}><Cloud size={15}/>{!remaining ? 'Read only' : online ? (viewer && save==='Saved'?'Viewer':save) : 'Sync paused'}</span>
        <Collaboration key={'team-'+roomId} roomId={roomId} socket={socket} role={role} online={online && !!remaining}
          team={team} own={ownAuthorId} figures={links} people={participants} jump={openFigure}/>
        <Revision key={roomId} source={revision} roomId={roomId} expiresAt={roomData.expiresAt}/>
        <span className="room__expiry" data-low={remaining <= 10} title={'Expires ' + new Date(roomData.expiresAt).toLocaleString()}><Clock3 size={14}/>{expiry}</span>
        {socket && <Chat viewer={viewer} ownAuthorId={ownAuthorId} socket={socket} roomId={roomId} userName={userName} isJoined={isJoined && !!remaining} />}
      </footer>
    </div>
  );
}
