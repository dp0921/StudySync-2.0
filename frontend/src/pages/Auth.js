/**
 * StudySync — Auth.js
 * Eraser.io-inspired Landing & Guest Workspace Sign-In
 */
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  Workflow,
  Code2,
  Users,
  ArrowRight,
  Download,
  Layers,
  Terminal,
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
            <a href="#diagram-as-code">Diagram-as-Code</a>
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
            <p className="eyebrow-mono hero-eyebrow">COLLABORATIVE ENGINEERING &amp; STUDY WORKSPACE</p>
            <h1 className="hero-title">
              Documents &amp; diagrams
              <br />
              <span className="hero-title--muted">for study teams</span>
            </h1>
            <p className="hero-lede">
              Combine{' '}
              <span className="inline-mark inline-mark--blue">
                <FileText size={13} /> Markdown docs
              </span>
              ,{' '}
              <span className="inline-mark inline-mark--violet">
                <Code2 size={13} /> diagram-as-code
              </span>
              ,{' '}
              <span className="inline-mark inline-mark--amber">
                <Workflow size={13} /> infinite canvas
              </span>
              , and{' '}
              <span className="inline-mark inline-mark--emerald">
                <Users size={13} /> live sync
              </span>{' '}
              — all in one keyboard-first workspace.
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

        {/* ── Live Workspace Architectural Preview Frame ── */}
        <section id="workspace" className="preview-stage">
          <div className="preview-frame">
            <span className="grid-tick grid-tick--tl">+</span>
            <span className="grid-tick grid-tick--tr">+</span>
            <span className="grid-tick grid-tick--bl">+</span>
            <span className="grid-tick grid-tick--br">+</span>

            <div className="preview-topbar">
              <div className="preview-crumbs">
                <BrandMark size={18} />
                <span className="mono">workspace / systems / distributed-cache</span>
              </div>
              <div className="preview-modes">
                <span>Doc</span>
                <span className="is-active">Split</span>
                <span>Canvas</span>
              </div>
              <div className="preview-status">
                <span className="status-dot" /> 3 synced
              </div>
            </div>

            <div className="preview-split">
              <div className="preview-doc">
                <div className="preview-doc__bar">
                  <span className="eyebrow-mono">MARKDOWN SPEC</span>
                  <span className="preview-badge">Saved</span>
                </div>
                <h3># Read-Through Cache Design</h3>
                <p>
                  Requests hit <code>API Gateway</code> before checking the low-latency{' '}
                  <code>Redis</code> cluster.
                </p>
                <ul>
                  <li>
                    <span className="check-box" /> Cache miss falls back to primary{' '}
                    <code>MongoDB</code>
                  </li>
                  <li>
                    <span className="check-box" /> Write-behind buffer flushes every{' '}
                    <code>250ms</code>
                  </li>
                </ul>
                <pre className="preview-code">{`client Web App\ngateway API Gateway\ncache Redis\ndatabase MongoDB\n\nWeb App -> API Gateway\nAPI Gateway -> Redis\nAPI Gateway -> MongoDB`}</pre>
              </div>

              <div id="diagram-as-code" className="preview-canvas">
                <div className="preview-canvas__hud">
                  <span>Diagram-as-Code</span>
                  <span className="mono">100%</span>
                </div>
                <div className="diagram-flow">
                  <div className="diag-node diag-node--blue">
                    <span className="diag-node__tag">client</span>
                    <strong>Web App</strong>
                  </div>
                  <div className="diag-arrow">↓</div>
                  <div className="diag-node diag-node--violet">
                    <span className="diag-node__tag">gateway</span>
                    <strong>API Gateway</strong>
                  </div>
                  <div className="diag-branches">
                    <div className="diag-branch">
                      <div className="diag-arrow">↙</div>
                      <div className="diag-node diag-node--amber">
                        <span className="diag-node__tag">cache</span>
                        <strong>Redis Cache</strong>
                      </div>
                    </div>
                    <div className="diag-branch">
                      <div className="diag-arrow">↘</div>
                      <div className="diag-node diag-node--emerald">
                        <span className="diag-node__tag">database</span>
                        <strong>MongoDB</strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Hairline Architectural Feature Grid ── */}
        <section id="capabilities" className="bento-section">
          <p className="eyebrow-mono bento-eyebrow">BUILT LIKE ERASER — TUNED FOR LIVE STUDY ROOMS</p>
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
                Write structured specs, checklists, headings, and fenced code blocks with real-time
                optimistic version sync across peers.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--violet">
                <Terminal size={18} />
              </div>
              <h3>Diagram-as-Code Generator</h3>
              <p>
                Define nodes and arrows in plain text and render clean, auto-laid-out architecture
                cards directly onto the shared canvas.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--amber">
                <Layers size={18} />
              </div>
              <h3>Infinite Dot-Grid Canvas</h3>
              <p>
                Pan, zoom, sketch freehand, drop flowchart shapes, add labels, and undo stroke groups
                with full MongoDB persistence.
              </p>
            </article>

            <article className="hair-cell">
              <div className="hair-cell__icon hair-cell__icon--emerald">
                <Download size={18} />
              </div>
              <h3>Instant PDF &amp; PNG Export</h3>
              <p>
                Export clean study docs to PDF and high-resolution canvas snapshots to PNG—plus
                built-in live room chat.
              </p>
            </article>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer__inner">
          <span className="mono"><Sparkles size={13} /> StudySync 2.0</span>
          <span>Docs, diagrams, and real-time rooms</span>
        </div>
      </footer>
    </div>
  );
}
