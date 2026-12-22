/**
 * StudySync — Room.js
 * Eraser.io-inspired Split Document + Infinite Canvas + Chat Workspace
 */
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../hooks/useSocket';
import { getRoom, joinRoom } from '../utils/api';
import { BrandMark, ThemeToggle } from '../components/BrandMark';
import Whiteboard from '../components/Whiteboard';
import Notes from '../components/Notes';
import Chat from '../components/Chat';
import { Copy, FileText, Columns2, PenTool, Users, Check, LogOut } from 'lucide-react';
import './Room.css';

export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const userName = user?.username || 'Guest';

  const [roomData, setRoomData]     = useState(null);
  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [mode, setMode]             = useState('split');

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
          await logout();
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
  }, [roomId, logout, navigate]);

  const membershipReady = !loading && !error && Boolean(roomData);
  const { socket, participants, isConnected, isJoined, joinError } = useSocket(
    roomId,
    user?.token,
    membershipReady
  );

  function handleLeave() {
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

  if (error || joinError) {
    return (
      <div className="room-error">
        <h2>⚠️ {error || joinError}</h2>
        <p>The workspace you requested might have expired, does not exist, or access was denied.</p>
        <button className="btn-primary" onClick={() => navigate('/')}>
          ← Return to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="room">
      <header className="room__header">
        <div className="room__identity">
          <BrandMark size={24} />
          <strong>StudySync</strong>
          <span className="room__sep">/</span>
          <span className="room__topic">
            {[roomData?.subject, roomData?.topic].filter(Boolean).join(' / ')}
          </span>
        </div>

        <div className="room__modes" role="group" aria-label="Workspace layout">
          {[
            ['Doc', FileText],
            ['Split', Columns2],
            ['Canvas', PenTool]
          ].map(([label, Icon]) => (
            <button
              key={label}
              aria-pressed={mode === label.toLowerCase()}
              onClick={() => setMode(label.toLowerCase())}
            >
              <Icon size={14} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="room__actions">
          <span
            role="status"
            className={`room__status ${isConnected && isJoined ? 'online' : ''}`}
            title={isConnected && isJoined ? 'Connected' : 'Connecting…'}
          >
            {isConnected && isJoined ? 'Connected' : 'Connecting…'}
          </span>

          <ThemeToggle />

          {participants.length > 0 && (
            <details className="room__participants">
              <summary>
                <Users size={14} />
                <span className="room__people-label">People ({participants.length})</span>
              </summary>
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
                      {p.userName} {p.userName === userName ? '(You)' : ''}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          )}

          <button
            id="copy-room-id-btn"
            onClick={handleCopyId}
            title={`Copy room code ${roomId}`}
          >
            {copyStatus ? <Check size={14} /> : <Copy size={14} />}
            <span>{copyStatus || roomId}</span>
          </button>

          <button id="leave-btn" onClick={handleLeave} title="Leave workspace">
            <LogOut size={14} />
            <span>Leave</span>
          </button>
        </div>
      </header>

      <div className="room__body">
        <main className="room__workspace">
          {socket && (
            <>
              <div className="room__doc" hidden={mode === 'canvas'}>
                <Notes
                  topic={roomData?.topic}
                  key={roomId}
                  socket={socket}
                  roomId={roomId}
                  userName={userName}
                  isJoined={isJoined}
                />
              </div>
              <div className="room__board" hidden={mode === 'doc'}>
                <Whiteboard
                  socket={socket}
                  roomId={roomId}
                  userName={userName}
                  isJoined={isJoined}
                />
              </div>
            </>
          )}
        </main>
        {socket && (
          <Chat
            socket={socket}
            roomId={roomId}
            userName={userName}
            isJoined={isJoined}
          />
        )}
      </div>
    </div>
  );
}

const AVATAR_COLORS = ['#2866df', '#7a5af8', '#1a8a5b', '#cf741a', '#c51023'];

function avatarColor(name = '') {
  const code = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return AVATAR_COLORS[code % AVATAR_COLORS.length];
}
