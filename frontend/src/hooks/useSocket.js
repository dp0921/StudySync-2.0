/**
 * StudySync — useSocket.js
 * CO5: Custom React Hook (useState, useEffect)
 * CO6: Socket.io-client — authenticated WebSocket real-time connection
 */
import { useEffect, useState, useRef } from 'react';
import { getSocketTicket } from '../utils/api';
import { io } from 'socket.io-client';

const SOCKET_URL = process.env.REACT_APP_SOCKET_URL || 'http://localhost:5001';

export function useSocket(roomId, userId, enabled = true) {
  const [ownAuthorId, setAuthor] = useState(null);
  const [socket, setSocket]             = useState(null);
  const [participants, setParticipants] = useState([]);
  const [isConnected, setIsConnected]   = useState(false);
  const [isJoined, setIsJoined]         = useState(false);
  const [joinError, setJoinError]       = useState('');
  const socketRef = useRef(null);

  useEffect(() => {
    if (!enabled || !roomId || !userId) {
      setSocket(null);
      setIsConnected(false);
      setIsJoined(false);
      return;
    }

    const newSocket = io(SOCKET_URL, {
      transports:           ['websocket'],
      reconnectionAttempts: 5,
      reconnectionDelay:    1000,
      auth: async callback => {
        try {
          const { data } = await getSocketTicket();
          if (data.userId !== userId) {
            window.dispatchEvent(new Event('session-ended'));
            return callback({});
          }
          callback({ ticket: data.ticket });
        } catch (_) { callback({}); }
      },
      withCredentials: false
    });

    socketRef.current = newSocket;
    setSocket(newSocket);
    setJoinError('');
    setIsJoined(false);

    newSocket.on('session-ended', () => window.dispatchEvent(new Event('session-ended')));
    newSocket.on('connect', () => {
      setIsConnected(true);
      setJoinError('');
      newSocket.emit('join-room', { roomId });
    });

    newSocket.on('disconnect', () => {
      setIsConnected(false);
      setIsJoined(false);
    });

    newSocket.on('connect_error', (err) => {
      setIsConnected(false);
      setIsJoined(false);
      setJoinError(err.message || 'Authentication failed');
    });

    newSocket.on('join-success', ({ participants: list, ownAuthorId }) => {
      setAuthor(ownAuthorId);
      setJoinError('');
      setIsJoined(true);
      setParticipants(list);
    });

    newSocket.on('join-error', ({ message }) => {
      setIsJoined(false);
      setJoinError(message || 'Unable to join room');
    });

    newSocket.on('participants-update', (list) => {
      setParticipants(list);
    });

    return () => {
      newSocket.emit('leave-room', { roomId });
      newSocket.disconnect();
      setSocket(null);
      setIsConnected(false);
      setIsJoined(false);
    };
  }, [roomId, userId, enabled]);

  return { ownAuthorId, socket, participants, isConnected, isJoined, joinError };
}
