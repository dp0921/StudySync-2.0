/**
 * Minimal Socket.IO v4 / Engine.IO v4 WebSocket test client using ws for explicit Origin headers.
 * Enables repeatable offline integration tests without extra dependencies.
 */

'use strict';

const WebSocket = require('ws');

class TestSocketClient {
  constructor(baseUrl, auth = {}, origin = 'http://localhost:3000') {
    this.origin = origin;
    this.baseUrl = baseUrl;
    this.wsUrl = baseUrl.replace(/^http/, 'ws') + '/socket.io/?EIO=4&transport=websocket';
    this.auth = auth;
    this.ws = null;
    this.nextAckId = 1;
    this.pendingAcks = new Map();
    this.listeners = new Map();
    this.connected = false;
  }

  async connect(timeoutMs = 8000) {
    if (this.auth.token) {
      const res = await fetch(this.baseUrl + '/api/auth/ticket', {
        method: 'POST', headers: { Origin: this.origin, Authorization: 'Bearer ' + this.auth.token }
      });
      if (!res.ok) throw new Error('Authentication required');
      this.auth = { ticket: (await res.json()).data.ticket };
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, this.origin ? { origin: this.origin } : {});
      this.ws = ws;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          ws.close();
          reject(new Error('Socket connect timeout'));
        }
      }, timeoutMs);

      ws.addEventListener('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(err?.message || 'WebSocket error'));
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        for (const { reject: rej } of this.pendingAcks.values()) {
          rej(new Error('Socket closed before ack'));
        }
        this.pendingAcks.clear();
      });

      ws.addEventListener('message', (event) => {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);

        // Engine.IO PING -> PONG
        if (raw === '2') {
          if (ws.readyState === WebSocket.OPEN) ws.send('3');
          return;
        }

        // Engine.IO OPEN -> send Socket.IO CONNECT with auth
        if (raw.startsWith('0')) {
          ws.send(`40${JSON.stringify(this.auth)}`);
          return;
        }

        // Socket.IO CONNECT ACK
        if (raw.startsWith('40')) {
          this.connected = true;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(this);
          }
          return;
        }

        // Socket.IO CONNECT ERROR
        if (raw.startsWith('44')) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error(raw.slice(2) || 'Socket connect_error'));
          }
          return;
        }

        // Socket.IO ACK: 43<id>[...]
        if (raw.startsWith('43')) {
          const match = /^43(\d+)([\s\S]*)$/.exec(raw);
          if (match) {
            const ackId = Number(match[1]);
            const args = JSON.parse(match[2]);
            const entry = this.pendingAcks.get(ackId);
            if (entry) {
              this.pendingAcks.delete(ackId);
              entry.resolve(args[0]);
            }
          }
          return;
        }

        // Socket.IO EVENT: 42["name", ...]
        if (raw.startsWith('42')) {
          const arr = JSON.parse(raw.slice(2));
          const [eventName, ...args] = arr;
          const handlers = this.listeners.get(eventName) || [];
          for (const fn of [...handlers]) {
            fn(...args);
          }
        }
      });
    });
  }

  on(eventName, fn) {
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName).push(fn);
  }

  once(eventName, fn) {
    const wrapper = (...args) => {
      this.off(eventName, wrapper);
      fn(...args);
    };
    this.on(eventName, wrapper);
  }

  off(eventName, fn) {
    const list = this.listeners.get(eventName);
    if (!list) return;
    this.listeners.set(eventName, list.filter((h) => h !== fn));
  }

  emitAck(eventName, payload, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new Error('Socket is not connected'));
      }
      const id = this.nextAckId++;
      const timer = setTimeout(() => {
        this.pendingAcks.delete(id);
        reject(new Error(`Timed out waiting for ack of ${eventName}`));
      }, timeoutMs);

      this.pendingAcks.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        }
      });

      this.ws.send(`42${id}${JSON.stringify([eventName, payload])}`);
    });
  }

  disconnect() {
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN) {
          this.ws.send('41');
        }
        this.ws.close();
      } catch (_) {}
      this.ws = null;
      this.connected = false;
    }
  }
}

module.exports = { TestSocketClient };
