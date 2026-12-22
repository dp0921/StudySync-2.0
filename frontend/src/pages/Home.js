/**
 * StudySync — Home.js
 * Eraser.io-inspired Workspace Console & Room Management
 */

import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Globe,
  Cpu,
  BarChart3,
  Sigma,
  Server,
  Plus,
  KeyRound,
  ArrowRight,
  LogOut,
  FileCode2,
  Clock,
  Users,
  FolderOpen
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { createRoom, joinRoom, getMyRooms } from '../utils/api';
import { BrandMark, ThemeToggle } from '../components/BrandMark';
import './Home.css';

const SUBJECT_OPTIONS = [
  { id: 'Web Development', label: 'Web Dev', Icon: Globe, accent: 'var(--accent)' },
  { id: 'Artificial Intelligence', label: 'AI & ML', Icon: Cpu, accent: 'var(--pill-violet)' },
  { id: 'Data Science', label: 'Data Science', Icon: BarChart3, accent: 'var(--pill-emerald)' },
  { id: 'Mathematics', label: 'Mathematics', Icon: Sigma, accent: 'var(--pill-amber)' },
  { id: 'Computer Systems', label: 'Systems', Icon: Server, accent: 'var(--danger)' }
];

export default function Home() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const [subject, setSubject] = useState(SUBJECT_OPTIONS[0].id);
  const [topic, setTopic] = useState('');
  const [createErr, setCreateErr] = useState('');
  const [createLoading, setCreateLoading] = useState(false);

  const [roomIdInput, setRoomIdInput] = useState('');
  const [joinErr, setJoinErr] = useState('');
  const [joinLoading, setJoinLoading] = useState(false);

  const [myRooms, setMyRooms] = useState([]);
  const [myRoomsLoading, setMyRoomsLoading] = useState(true);

  useEffect(() => {
    async function fetchMyRooms() {
      try {
        const res = await getMyRooms();
        if (res.success && res.data) {
          setMyRooms(res.data);
        }
      } catch (err) {
        console.error('Failed to load my rooms:', err.message);
      } finally {
        setMyRoomsLoading(false);
      }
    }
    fetchMyRooms();
  }, []);

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setCreateErr('');
    if (!topic.trim()) {
      setCreateErr('Topic is required');
      return;
    }

    setCreateLoading(true);
    try {
      const res = await createRoom({ subject, topic: topic.trim() });
      if (res.success && res.data) {
        navigate(`/room/${res.data.roomId}`);
      }
    } catch (err) {
      setCreateErr(err.message);
    } finally {
      setCreateLoading(false);
    }
  };

  const handleJoinRoom = async (e) => {
    e.preventDefault();
    setJoinErr('');
    const id = roomIdInput.trim().toUpperCase();
    if (!id) {
      setJoinErr('Room ID is required');
      return;
    }

    setJoinLoading(true);
    try {
      const res = await joinRoom(id);
      if (res.success && res.data) {
        navigate(`/room/${res.data.roomId}`);
      }
    } catch (err) {
      setJoinErr(err.message);
    } finally {
      setJoinLoading(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  return (
    <div className="dashboard-page">
      {/* ── Architectural Workspace Header ── */}
      <header className="dashboard-header">
        <div className="dashboard-header__left">
          <BrandMark size={24} />
          <h1 className="brand-logo">StudySync</h1>
          <span className="header-sep">/</span>
          <span className="eyebrow-mono">WORKSPACE</span>
        </div>

        <div className="dashboard-header__right">
          <ThemeToggle />
          <div className="user-badge">
            <div className="user-badge__avatar">
              {user?.username?.substring(0, 2).toUpperCase()}
            </div>
            <div className="user-badge__info">
              <span className="user-badge__name">{user?.username}</span>
              <span className="user-badge__role mono">guest-session</span>
            </div>
          </div>
          <button onClick={handleLogout} className="btn-secondary btn-logout">
            <LogOut size={14} /> Logout
          </button>
        </div>
      </header>

      {/* ── Content Grid ── */}
      <main className="dashboard-container">
        <div className="dashboard-intro">
          <div>
            <p className="eyebrow-mono">DOCUMENTS &amp; DIAGRAMS</p>
            <h2>Your study workspaces</h2>
          </div>
        </div>

        <div className="dashboard-grid">
          {/* Left Panel: Creator & Joiner */}
          <div className="dashboard-left-col">
            <div className="dashboard-card glass-panel">
              <div className="card-eyebrow-row">
                <span className="eyebrow-mono">01 / NEW WORKSPACE</span>
                <Plus size={14} className="card-eyebrow-icon" />
              </div>
              <h2 className="card-title">Create Study Room</h2>
              <p className="card-description">
                Spin up a synchronized doc + diagram canvas. Invite peers via code or link.
              </p>

              {createErr && <div className="panel-error">⚠️ {createErr}</div>}

              <form onSubmit={handleCreateRoom} className="dashboard-form">
                <div className="form-group">
                  <span className="form-group-label">Subject Domain</span>
                  <div className="subject-selectors">
                    {SUBJECT_OPTIONS.map(({ id, label, Icon, accent }) => (
                      <button
                        key={id}
                        type="button"
                        className={`subject-pill ${subject === id ? 'subject-pill--active' : ''}`}
                        onClick={() => setSubject(id)}
                        style={{ '--pill-accent': accent }}
                      >
                        <Icon size={14} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="form-group">
                  <label htmlFor="topic-input">Document &amp; Diagram Topic</label>
                  <input
                    id="topic-input"
                    name="topic"
                    type="text"
                    placeholder="e.g., Session 4: Designing REST endpoints"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    maxLength={150}
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="btn-primary form-submit"
                  disabled={createLoading}
                >
                  {createLoading && <span className="btn-spinner" />}
                  {createLoading ? 'Creating Workspace…' : 'Launch Workspace'}
                  {!createLoading && <ArrowRight size={15} />}
                </button>
              </form>
            </div>

            <div className="dashboard-card glass-panel">
              <div className="card-eyebrow-row">
                <span className="eyebrow-mono">02 / JOIN SESSION</span>
                <KeyRound size={14} className="card-eyebrow-icon" />
              </div>
              <h2 className="card-title">Join by Room Code</h2>
              <p className="card-description">
                Enter a 6-character workspace code to collaborate in real time.
              </p>

              {joinErr && <div className="panel-error">⚠️ {joinErr}</div>}

              <form onSubmit={handleJoinRoom} className="dashboard-form join-form-inline">
                <label htmlFor="room-code-input" className="visually-hidden">
                  Room Access Code
                </label>
                <input
                  id="room-code-input"
                  name="roomId"
                  type="text"
                  placeholder="CODE (e.g., AD3E7G)"
                  value={roomIdInput}
                  onChange={(e) => setRoomIdInput(e.target.value)}
                  maxLength={6}
                  required
                  className="code-input"
                />
                <button
                  type="submit"
                  className="btn-primary join-submit"
                  disabled={joinLoading}
                >
                  {joinLoading && <span className="btn-spinner" />}
                  {joinLoading ? 'Joining…' : 'Join'}
                </button>
              </form>
            </div>
          </div>

          {/* Right Panel: Metrics & Active Workspace Files */}
          <div className="dashboard-right-col">
            <div className="stats-strip glass-panel">
              <div className="stat-card">
                <span className="stat-card__val">{myRooms.length}</span>
                <span className="stat-card__lbl">Workspaces</span>
              </div>
              <div className="stat-card">
                <span className="stat-card__val">24h</span>
                <span className="stat-card__lbl">Room TTL</span>
              </div>
              <div className="stat-card">
                <span className="stat-card__val stat-card__val--ok">Online</span>
                <span className="stat-card__lbl">Sync Engine</span>
              </div>
            </div>

            <div className="dashboard-card my-rooms-card glass-panel">
              <div className="card-eyebrow-row">
                <span className="eyebrow-mono">03 / WORKSPACE FILES</span>
                <FileCode2 size={14} className="card-eyebrow-icon" />
              </div>
              <h2 className="card-title">Active Rooms</h2>
              <p className="card-description">
                Resume a recent document and diagram session.
              </p>

              {myRoomsLoading ? (
                <div className="my-rooms-spinner-wrap">
                  <div className="spinner" />
                </div>
              ) : myRooms.length === 0 ? (
                <div className="my-rooms-empty hatched-bg">
                  <FolderOpen size={28} className="empty-icon" />
                  <h3>No Active Workspaces</h3>
                  <p>Rooms you create appear here for 24 hours until expiration.</p>
                </div>
              ) : (
                <div className="my-rooms-list">
                  {myRooms.map((room) => (
                    <button
                      type="button"
                      key={room.roomId}
                      className="room-list-item"
                      onClick={() => navigate(`/room/${room.roomId}`)}
                    >
                      <div className="room-list-item__left">
                        <div className="room-list-item__subj-tag">
                          {room.subject}
                        </div>
                        <h4 className="room-list-item__topic">{room.topic}</h4>
                        <div className="room-list-item__meta">
                          <span>
                            <Clock size={11} /> Expires{' '}
                            {new Date(room.expiresAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </span>
                          <span>·</span>
                          <span>
                            <Users size={11} /> {room.participantCount} active
                          </span>
                        </div>
                      </div>
                      <div className="room-list-item__right">
                        <span className="room-code-tag">{room.roomId}</span>
                        <ArrowRight size={14} className="room-list-item__arrow" />
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
