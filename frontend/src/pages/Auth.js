/**
 * StudySync — Auth.js
 * Eraser.io-inspired Landing & Guest Workspace Sign-In (no default diagram or diagram-code)
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  PenTool,
  Move,
  Users,
  ArrowRight,
  Download,
  Layers,
  MessageSquare,
  Sparkles,
  CheckCircle2
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandMark, ThemeToggle } from '../components/BrandMark';
import './Auth.css';

export default function Auth() {
  const navigate = useNavigate();
  const { user, loginNickname, error, clearError, loading } = useAuth();

  const [nickname, setNickname] = useState('');
  const [formError, setFormError] = useState('');
  const [submitLoading, setSubmitLoading] = useState(false);

  useEffect(() => {
    if (user) {
      navigate('/', { replace: true });
    }
  }, [user, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    clearError();

    const name = nickname.trim();
    if (!name) {
      setFormError('Please enter a display name.');
      return;
    }
    if (name.length < 3) {
      setFormError('Name must be at least 3 characters.');
      return;
    }
    if (name.length > 20) {
      setFormError('Name cannot exceed 20 characters.');
      return;
    }

    setSubmitLoading(true);
    try {
      await loginNickname(name);
      navigate('/', { replace: true });
    } catch (err) {
      setFormError(err.message || 'Failed to set display name.');
    } finally {
      setSubmitLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="auth-container">
        <div className="spinner" />
      </div>
    );
  }

  return (
    <div className="eraser-landing">
      {/* ── Sticky Translucent Nav ── */}
      <nav className="landing-nav" aria-label="Primary">
        <div className="landing-nav__left">
          <a href="#top" className="landing-brand">
            <BrandMark size={24} />
            <span>StudySync</span>
          </a>
          <div className="landing-nav__links">
            <a href="#workspace">Workspace</a>
            <a href="#capabilities">Capabilities</a>
          </div>
        </div>
        <div className="landing-nav__right">
          <ThemeToggle />
          <a href="#signin-box" className="btn-primary landing-nav__cta">
            Open Workspace <ArrowRight size={14} />
          </a>
        </div>
      </nav>

      {/* ── Hero + Direct Sign-In ── */}
      <main id="top" className="landing-main">
        <section className="hero-section">
          <div className="hero-copy">
            <p className="eyebrow-mono hero-eyebrow">COLLABORATIVE DOCS &amp; INFINITE CANVAS</p>
            <h1 className="hero-title">
              Documents &amp; whiteboards
              <br />
              <span className="hero-title--muted">for study teams</span>
            </h1>
            <p className="hero-lede">
              Combine{' '}
              <span className="inline-mark inline-mark--blue">
                <FileText size={13} /> Markdown docs
              </span>
              ,{' '}
              <span className="inline-mark inline-mark--amber">
                <Move size={13} /> infinite moveable canvas
              </span>
              ,{' '}
              <span className="inline-mark inline-mark--violet">
                <PenTool size={13} /> interactive shapes
              </span>
              , and{' '}
              <span className="inline-mark inline-mark--emerald">
                <Users size={13} /> live sync
              </span>{' '}
              — for any subject you choose.
            </p>
          </div>

          {/* ── Guest Entry Card ── */}
          <div id="signin-box" className="signin-sheet glass-panel">
            <div className="signin-sheet__head">
              <span className="eyebrow-mono">INSTANT WORKSPACE ACCESS</span>
              <h2>Start a session</h2>
              <p>Enter a display name to create or join a live collaborative room.</p>
            </div>

            {(formError || error) && (
              <div className="auth-error-alert" role="alert">
                <span>⚠️</span> {formError || error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="auth-form">
              <div className="auth-input-wrapper">
                <label htmlFor="nickname">Display Name</label>
                <input
                  id="nickname"
                  name="nickname"
                  type="text"
                  placeholder="e.g., Daksh, Alice"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  maxLength={20}
                  required
                  autoFocus
                />
              </div>

              <button
                type="submit"
                className="btn-primary auth-submit-btn"
                disabled={submitLoading}
              >
                {submitLoading && <span className="btn-spinner" />}
                {submitLoading ? 'Entering Workspace…' : 'Enter StudySync'}
                {!submitLoading && <ArrowRight size={15} />}
              </button>
            </form>

            <div className="signin-sheet__meta">
              <span><CheckCircle2 size={13} /> No password required</span>
              <span><CheckCircle2 size={13} /> 24h persistent rooms</span>
            </div>
          </div>
        </section>

        {/* ── Live Workspace Preview Frame ── */}
        <section id="workspace" className="preview-stage">
          <div className="preview-frame">
            <span className="grid-tick grid-tick--tl">+</span>
            <span className="grid-tick grid-tick--tr">+</span>
            <span className="grid-tick grid-tick--bl">+</span>
            <span className="grid-tick grid-tick--br">+</span>

            <div className="preview-topbar">
              <div className="preview-crumbs">
                <BrandMark size={18} />
                <span className="mono">workspace / your-subject / session-notes</span>
              </div>
              <div className="preview-modes">
                <span>Doc</span>
                <span className="is-active">Split</span>
                <span>Canvas</span>
              </div>
              <div className="preview-status">
                <span className="status-dot" /> Live sync
              </div>
            </div>

            <div className="preview-split">
              <div className="preview-doc">
                <div className="preview-doc__bar">
                  <span className="eyebrow-mono">SHARED DOCUMENT</span>
                  <span className="preview-badge">Saved</span>
                </div>
                <h3># Study Session Outline</h3>
                <p>
                  Capture structured Markdown notes, formulas, and checklists alongside an open
                  infinite canvas.
                </p>
                <ul>
                  <li>
                    <span className="check-box" /> Live Markdown Write &amp; Preview modes
                  </li>
                  <li>
                    <span className="check-box" /> Automatic versioned sync across all peers
                  </li>
                  <li>
                    <span className="check-box" /> One-click export to clean PDF &amp; PNG
                  </li>
                </ul>
              </div>

              <div className="preview-canvas preview-canvas--blank">
                <div className="preview-canvas__hud">
                  <span>Infinite Canvas</span>
                  <span className="mono">0, 0 · 100%</span>
                </div>
                <div className="preview-canvas__glow" aria-hidden="true" />
                <div className="preview-canvas__note">
                  <span className="eyebrow-mono">INTERACTIVE CANVAS</span>
                  <p>Pan anywhere, zoom smoothly, draw freely, and select or move objects in real time.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Hairline Architectural Feature Grid ── */}
        <section id="capabilities" className="bento-section">
          <p className="eyebrow-mono bento-eyebrow">BUILT FOR LIVE STUDY COLLABORATION</p>
          <div className="hair-grid">
            <span className="grid-tick" style={{ left: '50%', top: '0%' }}>+</span>
            <span className="grid-tick" style={{ left: '50%', top: '50%' }}>+</span>
            <span className="grid-tick" style={{ left: '50%', top: '100%' }}>+</span>
            <span className="grid-tick" style={{ left: '0%', top: '50%' }}>+</span>
            <span className="grid-tick" style={{ left: '100%', top: '50%' }}>+</span>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--blue">
                <FileText size={18} />
              </div>
              <h3>Markdown Notes &amp; Live Preview</h3>
              <p>
                Write structured specs, checklists, headings, and code blocks with real-time
                optimistic version sync across peers.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--violet">
                <Layers size={18} />
              </div>
              <h3>Infinite Moveable &amp; Interactive Canvas</h3>
              <p>
                Pan and zoom across an unbounded dot-grid, select and drag elements anywhere, and
                enjoy subtle cursor glow feedback as you explore.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--amber">
                <MessageSquare size={18} />
              </div>
              <h3>Any Subject &amp; Live Room Chat</h3>
              <p>
                Create rooms for any subject you choose, invite peers via code or URL, and discuss
                changes in the collapsible room chat drawer.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--emerald">
                <Download size={18} />
              </div>
              <h3>Instant PDF &amp; PNG Export</h3>
              <p>
                Export study documents to PDF and canvas snapshots to PNG anytime, backed by
                durable MongoDB room persistence.
              </p>
            </article>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer__inner">
          <span className="mono"><Sparkles size={13} /> StudySync 2.0</span>
          <span>Docs, interactive canvas, and real-time rooms</span>
        </div>
      </footer>
    </div>
  );
}
