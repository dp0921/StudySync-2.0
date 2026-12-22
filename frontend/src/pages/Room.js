/**
 * StudySync — Room.js
 * CO5: React hooks (useState, useEffect, useParams, useLocation), props, component lifecycle
 * Protected session details integrated (SSDLC)
 */
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../hooks/useSocket';
import { getRoom } from '../utils/api';
import Whiteboard from '../components/Whiteboard';
import Notes      from '../components/Notes';
import Chat       from '../components/Chat';
import { Copy, FileText, Columns2, PenTool, Users, Check } from 'lucide-react';
import './Room.css';

export default function Room() {
  const { roomId }   = useParams();
  const navigate     = useNavigate();
  const { user }     = useAuth();
  
  // SSDLC: Use the authenticated username from global Auth context
  const userName     = user?.username || 'Guest';

  const [roomData, setRoomData] = useState(null);
  const [loading,  setLoading]  = useState(true);
  const [error,    setError]    = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [mode,     setMode]     = useState('split');

  // CO6: WebSocket hook (withCredentials session passed inside useSocket)
  const { socket, participants, isConnected } = useSocket(roomId, userName);

  // CO5: useEffect — fetch room on mount
  useEffect(() => {
    let cancelled = false;
    async function fetchRoom() {
      try {
        const res = await getRoom(roomId);
        if (!cancelled) setRoomData(res.data);
      } catch (err) {
        if (!cancelled) setError(err.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchRoom();
    return () => { cancelled = true; };
  }, [roomId]);

  function handleLeave() {
    socket?.emit('leave-room', { roomId });
    navigate('/');
  }

  // ── Copy room ID to clipboard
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

  if (loading) return (
    <div className="room-loading">
      <div className="spinner" />
      <p>Configuring secure workspace…</p>
    </div>
  );

  if (error) return (
    <div className="room-error">
      <h2>⚠️ {error}</h2>
      <p>The space you requested might have expired or does not exist.</p>
      <button className="btn-primary" onClick={() => navigate('/')}>← Return to Dashboard</button>
    </div>
  );

  return (
    <div className="room">

      <header className="room__header">
        <div className="room__identity">
          <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="9" fill="var(--accent)" />
            <path d="M7 18l9 5 9-5M7 13l9 5 9-5-9-5z" stroke="white" strokeWidth="2" strokeLinejoin="round" fill="none" />
          </svg>
          <strong>StudySync</strong>
          <span className="room__topic">{[roomData?.subject, roomData?.topic].filter(Boolean).join(' / ')}</span>
        </div>
        <div className="room__modes" role="group" aria-label="Workspace layout">
          {[['Doc', FileText], ['Split', Columns2], ['Canvas', PenTool]].map(([label, Icon]) => (
            <button key={label} aria-pressed={mode === label.toLowerCase()}
              onClick={() => setMode(label.toLowerCase())}><Icon size={16} />{label}</button>
          ))}
        </div>
        <div className="room__actions">
          <span role="status" className={isConnected ? 'online' : ''} title={isConnected ? 'Connected' : 'Connecting…'}>
            {isConnected ? 'Connected' : 'Connecting…'}
          </span>
          {/* Room roster */}
          {participants.length > 0 && (
            <details className="room__participants">
              <summary><Users size={16} /> People ({participants.length})</summary>
              <div className="room__participants-list">
                {participants.map((p, i) => (
                  <div key={p.socketId || i} className="room__participant">
                    <div
                      className="room__participant-avatar"
                      style={{ background: avatarColor(p.userName) }}
                    >
                      {p.userName.substring(0, 2).toUpperCase()}
                    </div>
                    <span className="room__participant-name">
                      {p.userName} {p.userName === userName ? ' (You)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}
          <button id="copy-room-id-btn" onClick={handleCopyId} title={`Copy room code ${roomId}`}>
            {copyStatus ? <Check size={16} /> : <Copy size={16} />}
            {copyStatus || 'Copy code'}
          </button>
          <button id="leave-btn" onClick={handleLeave}>Leave</button>
        </div>
      </header>

      <div className="room__body">
        <main className="room__workspace">
          {socket && (
            <>
              <div className="room__doc" hidden={mode === 'canvas'}>
                <Notes topic={roomData?.topic} key={roomId} socket={socket} roomId={roomId} userName={userName} />
              </div>
              <div className="room__board" hidden={mode === 'doc'}>
                <Whiteboard socket={socket} roomId={roomId} userName={userName} />
              </div>
            </>
          )}
        </main>
        {socket && <Chat socket={socket} roomId={roomId} userName={userName} />}
      </div>


    </div>
  );
}

const AVATAR_COLORS = ['#4285F4', '#34A853', '#FBBC04', '#EA4335', '#6C757D'];

function avatarColor(name = '') {
  const code = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return AVATAR_COLORS[code % AVATAR_COLORS.length];
}
