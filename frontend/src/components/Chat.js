/**
 * StudySync — Chat.js
 * CO5: useState, useEffect, useRef hooks; CO6: socket.io real-time events
 */
import React, { useState, useEffect, useRef } from 'react';
import { MessageCircle, X } from 'lucide-react';
import './Chat.css';

export default function Chat({ viewer, ownAuthorId, socket, roomId, userName, isJoined = true }) {
  const [messages,    setMessages   ] = useState([]);
  const [input,       setInput      ] = useState('');
  const [typingUsers, setTypingUsers ] = useState(new Set());
  const [isTyping,    setIsTyping   ] = useState(false);
  const [collapsed,   setCollapsed  ] = useState(true);
  const [unread,      setUnread     ] = useState(0);
  const [chatError,   setChatError  ] = useState('');

  const sheet = useRef(null);
  const bottomRef    = useRef(null);
  const typingTimer  = useRef(null);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  // CO6: Socket events (stable subscription per socket + roomId)
  useEffect(() => {
    if (!socket) return;

    const onHistory = (hist) => {
      setMessages(Array.isArray(hist) ? hist : []);
      setChatError('');
    };

    const onReceive = (msg) => {
      setChatError('');
      setMessages((prev) => {
        if (msg?.id && prev.some((m) => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
      if (collapsedRef.current) {
        setUnread((prev) => prev + 1);
      }
    };

    const onChatError = (err) => {
      setChatError(err?.message || 'Chat unavailable');
    };

    const onTyping = (user) => {
      setTypingUsers((prev) => new Set([...prev, user]));
    };

    const onStopTyping = (user) => {
      setTypingUsers((prev) => {
        const s = new Set(prev);
        s.delete(user);
        return s;
      });
    };

    socket.on('chat-history', onHistory);
    socket.on('receive-message', onReceive);
    socket.on('chat-error', onChatError);
    socket.on('user-typing', onTyping);
    socket.on('user-stopped-typing', onStopTyping);

    return () => {
      socket.off('chat-history', onHistory);
      socket.off('receive-message', onReceive);
      socket.off('chat-error', onChatError);
      socket.off('user-typing', onTyping);
      socket.off('user-stopped-typing', onStopTyping);
    };
  }, [socket, roomId]);

  useEffect(() => {
    if (!socket || !isJoined) return;
    socket.emit('get-chat-history', roomId);
  }, [socket, roomId, isJoined]);

  // Auto-scroll on new messages
  useEffect(() => {
    const list = bottomRef.current?.parentElement;
    if (list && !collapsed) list.scrollTop = list.scrollHeight;
  }, [messages, typingUsers, collapsed]);

  useEffect(() => {
    if (collapsed) sheet.current.close();
    else sheet.current.showModal();
  }, [collapsed]);

  function toggleChat() {
    setCollapsed((prev) => {
      if (prev) setUnread(0);
      return !prev;
    });
  }

  function handleInput(e) {
    setInput(e.target.value);

    if (!isTyping) {
      setIsTyping(true);
      socket.emit('typing-start', { roomId, userName });
    }
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      setIsTyping(false);
      socket.emit('typing-stop', { roomId, userName });
    }, 1200);
  }

  function handleSend(e) {
    e.preventDefault();
    const text = input.trim();
    if (viewer || !text || !isJoined) return;
    setChatError('');
    setInput('');
    setIsTyping(false);
    socket.emit('typing-stop', { roomId, userName });
    clearTimeout(typingTimer.current);

    socket.emit('send-message', { roomId, message: { userName, message: text } }, (ack) => {
      if (ack && !ack.ok) {
        setChatError(ack.error || 'Message could not be sent');
        setInput((curr) => curr || text);
      }
    });
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  }

  const typingArr = [...typingUsers];

  return (
    <div className={`chat-wrapper ${collapsed ? 'chat-wrapper--collapsed' : ''}`}>
      <button
        className="chat__toggle"
        onClick={toggleChat}
        title={collapsed ? 'Show Chat' : 'Hide Chat'}
        aria-label={collapsed ? 'Show Chat' : 'Hide Chat'}
      >
        <span className="chat__toggle-icon">
          <MessageCircle size={16}/> Chat
        </span>
        {collapsed && unread > 0 && (
          <span className="chat__toggle-badge">{unread}</span>
        )}
      </button>

      <dialog ref={sheet} className="chat" aria-label="Room chat" onCancel={() => setCollapsed(true)} onClick={e => {if (e.target===sheet.current && e.clientX<sheet.current.getBoundingClientRect().left) setCollapsed(true);}}>
        <div className="chat__header">
          <span className="chat__title">Room chat</span>
          <span className="chat__count">{messages.length}</span>
          <button className="chat-close" onClick={toggleChat} aria-label="Close chat"><X size={18}/></button>
        </div>

        <div className="chat__messages">
          {chatError && (
            <div className="chat__empty" role="alert">
              ⚠️ {chatError}
            </div>
          )}
          {messages.length === 0 && !chatError && (
            <div className="chat__empty">
              No messages yet. Start the conversation!
            </div>
          )}
          {messages.map((msg, i) => {
            const own = ownAuthorId && msg.authorId === ownAuthorId;
            return (
              <div
                key={msg.id || i}
                className={`chat__msg ${own ? 'chat__msg--own' : ''}`}
              >
                <div className="chat__bubble">
                  <div className="chat__meta">
                    <span className="chat__name">{own ? 'You' : msg.authorId ? msg.userName : 'Earlier participant'}</span>
                    <span className="chat__time">
                      {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <p className="chat__text">{msg.message}</p>
                </div>
              </div>
            );
          })}

          {typingArr.length > 0 && (
            <div className="chat__typing">
              <span>
                {typingArr.join(', ')} {typingArr.length === 1 ? 'is' : 'are'} typing…
              </span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        <form className="chat__form" onSubmit={handleSend}>
          <label htmlFor="chat-input" className="visually-hidden">Type a message…</label>
          <input
            id="chat-input"
            name="message"
            type="text"
            className="chat__input"
            disabled={viewer}
            placeholder={viewer ? 'Viewer · Read only' : isJoined ? "Type a message…" : "Waiting for connection…"}
            value={input}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
            maxLength={500}
            autoComplete="off"
          />
          <button
            id="chat-send-btn"
            type="submit"
            className="chat__send"
            disabled={viewer || !input.trim() || !isJoined}
            aria-label="Send message"
          >
            ↑
          </button>
        </form>
      </dialog>
    </div>
  );
}
