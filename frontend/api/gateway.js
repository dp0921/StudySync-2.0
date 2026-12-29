'use strict';

// Same-origin browser boundary. Only the server knows the upstream route.
const reads = /^\/(ai\/status|auth\/me|my-rooms|[A-Za-z0-9_-]{4,16})$/;
const writes = /^\/(ai\/generate|auth\/(guest|logout|ticket)|create|join\/[A-Za-z0-9_-]{4,16})$/;

async function parseBody(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 8192) throw new Error('Too large');
  }
  return JSON.parse(raw);
}

module.exports = async function gateway(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json');
  const reply = (status, body) => {
    res.statusCode = status;
    res.end(JSON.stringify(typeof body === 'string' ? { success: false, message: body } : body));
  };
  const dev = process.env.NODE_ENV === 'development';
  const origin = process.env.APP_ORIGIN || (dev && 'http://localhost:3000');
  const api = process.env.REACT_APP_API_URL || (dev && 'http://localhost:5001/api');
  if (!origin || !api || (!dev && (!origin.startsWith('https://') || !api.startsWith('https://')))) {
    return reply(503, 'Gateway configuration required');
  }
  const headers = req.headers;
  if (req.method !== 'POST' || headers.origin !== origin ||
      (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') ||
      headers['x-studysync'] !== '1' || !/^application\/json(?:;|$)/i.test(headers['content-type'] || '')) {
    return reply(403, 'Request rejected');
  }

  let request;
  try { request = await parseBody(req); } catch (_) { return reply(400, 'Invalid JSON'); }
  const { route, data, legacy } = request || {};
  if (typeof route !== 'string' || !(reads.test(route) || writes.test(route))) return reply(400, 'Unknown operation');
  const secure = origin.startsWith('https://');
  const name = secure ? '__Host-studysync' : 'studysync_dev';
  const cookie = (headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith(name + '='));
  const current = cookie?.slice(name.length + 1);
  const migrating = !current && route === '/auth/me' && typeof legacy === 'string';
  const token = current || (migrating && legacy);
  const issue = route === '/auth/guest';
  const setSession = (value, seconds) => res.setHeader('Set-Cookie',
    name + '=' + value + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (secure ? '; Secure' : ''));
  if (!issue && (!token || !/^[A-Za-z0-9._-]{1,2048}$/.test(token))) return reply(401, 'Session required');

  try {
    const abort=new AbortController();
    res.once?.('close',()=>{if(!res.writableEnded)abort.abort();});
    const upstream = await fetch(api + route, {
      method: !writes.test(route) ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.any([abort.signal,AbortSignal.timeout(8000)]),
      headers: {
        Origin: origin, 'Content-Type': 'application/json',
        ...(!issue && { Authorization: 'Bearer ' + token })
      },
      body: !writes.test(route) ? undefined : JSON.stringify(data || {})
    });
    const result = await upstream.json();
    if (upstream.ok && (issue || migrating)) {
      const value = issue ? result.data.token : token;
      const remaining = Math.floor((result.data.expiresAt - Date.now()) / 1000);
      if (!value || !(remaining > 0)) return reply(401, 'Session expired');
      setSession(value, remaining);
    }
    if (route === '/auth/logout' && (upstream.ok || upstream.status === 401)) setSession('', 0);
    if (result.data) delete result.data.token;
    return reply(upstream.status, result);
  } catch (_) {
    return reply(502, 'StudySync API unavailable');
  }
};
