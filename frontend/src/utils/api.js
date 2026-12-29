import axios from 'axios';

// All authenticated HTTP requests stay on this origin. The gateway chooses the upstream.
async function request(route, data, legacy, signal) {
  try {
    const response = await axios.post('/api/gateway', { route, data, legacy }, {
      signal, timeout: 10000, headers: { 'X-StudySync': '1', 'Content-Type': 'application/json' }
    });
    return response.data;
  } catch (err) {
    const status = err.response?.status;
    if (status === 401 && route !== '/auth/me') window.dispatchEvent(new Event('session-ended'));
    const error = new Error(err.response?.data?.message || 'Service unavailable. Please retry.');
    error.status = status;
    error.code = err.response?.data?.code;
    throw error;
  }
}

export const getMapProvider = () => request('/ai/status');
export const generateMap = (data,signal) => request('/ai/generate',data,undefined,signal);
export const createGuestSession = displayName => request('/auth/guest', { displayName });
export const logoutUser = () => request('/auth/logout');
export const getMe = legacy => request('/auth/me', undefined, legacy);
export const getSocketTicket = () => request('/auth/ticket');
export const createRoom = ({ subject, topic }) => request('/create', { subject, topic });
export const joinRoom = roomId => request('/join/' + roomId);
export const getRoom = roomId => request('/' + roomId);
export const getMyRooms = () => request('/my-rooms');
