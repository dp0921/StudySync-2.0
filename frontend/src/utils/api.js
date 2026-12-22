/**
 * StudySync — api.js
 * CO5: Async/await, ES6+ modules (CO1)
 * CO3: Consuming the Express REST API with Bearer JWT session auth
 */
import axios from 'axios';

const BASE = process.env.REACT_APP_API_URL || 'http://localhost:5001/api';

const api = axios.create({
  baseURL: BASE,
  timeout: 8000,
  headers: {
    'Content-Type': 'application/json',
    'Bypass-Tunnel-Reminder': 'true'
  },
  withCredentials: true
});

export function getStoredToken() {
  const direct = localStorage.getItem('studysync_token');
  if (direct) return direct;
  const userJson = localStorage.getItem('studysync_user');
  if (userJson) {
    try {
      return JSON.parse(userJson)?.token || null;
    } catch (_) {
      return null;
    }
  }
  return null;
}

// Inject signed Bearer token on every API request
api.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function buildApiError(err) {
  const message = err?.response?.data?.message || err?.message || 'Unknown error';
  const wrapped = new Error(message);
  wrapped.status = err?.response?.status;
  wrapped.code = err?.response?.data?.code;
  return wrapped;
}

// ══════════════════════════════════════════════════════════════
// AUTH API
// ══════════════════════════════════════════════════════════════

/** POST /api/auth/guest */
export async function createGuestSession(displayName) {
  try {
    const { data } = await api.post('/auth/guest', { displayName });
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** POST /api/auth/register */
export async function registerUser({ username, email, password }) {
  try {
    const { data } = await api.post('/auth/register', { username, email, password });
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** POST /api/auth/login */
export async function loginUser({ emailOrUsername, password }) {
  try {
    const { data } = await api.post('/auth/login', { emailOrUsername, password });
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** POST /api/auth/logout */
export async function logoutUser() {
  try {
    const { data } = await api.post('/auth/logout');
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** GET /api/auth/me */
export async function getMe() {
  try {
    const { data } = await api.get('/auth/me');
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

// ══════════════════════════════════════════════════════════════
// ROOM API
// ══════════════════════════════════════════════════════════════

/** POST /api/create */
export async function createRoom({ subject, topic }) {
  try {
    const { data } = await api.post('/create', { subject, topic });
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** POST /api/join/:roomId */
export async function joinRoom(roomId) {
  try {
    const { data } = await api.post(`/join/${roomId}`);
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** GET /api/:roomId */
export async function getRoom(roomId) {
  try {
    const { data } = await api.get(`/${roomId}`);
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}

/** GET /api/my-rooms */
export async function getMyRooms() {
  try {
    const { data } = await api.get('/my-rooms');
    return data;
  } catch (err) {
    throw buildApiError(err);
  }
}
