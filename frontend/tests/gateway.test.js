'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const gateway = require('../api/gateway');

const origin = 'https://study.example';
process.env.APP_ORIGIN = origin;
process.env.REACT_APP_API_URL = 'https://separate.example.org/api';
process.env.NODE_ENV = 'production';

async function request(route, overrides = {}, method = 'POST') {
  const headers = { origin, 'x-studysync': '1', 'content-type': 'application/json',
    'sec-fetch-site': 'same-origin', ...overrides };
  const response = {
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    end(body) { this.body = JSON.parse(body); }
  };
  await gateway({ method, headers, body: { route } }, response);
  return response;
}

test('only same-origin JSON POST with explicit header reaches the upstream', async t => {
  const fetch = t.mock.method(global, 'fetch', async () => { throw Error('unexpected upstream'); });
  for (const bad of [{origin:undefined}, {origin:origin+'.other'}, {'x-studysync':undefined},
    {'sec-fetch-site':'cross-site'}, {'content-type':'text/plain'}]) {
    assert.equal((await request('/auth/guest',bad)).statusCode,403);
  }
  assert.equal((await request('/auth/guest',{},'GET')).statusCode,403);
  assert.equal((await request('/auth/unknown')).statusCode,400);
  assert.equal(fetch.mock.calls.length,0);
});

test('the gateway keeps the signed session out of JSON and clears it after logout', async t => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    calls.push({url, options});
    const data = url.endsWith('/guest') ?
      { token: 'test.session.only', expiresAt: Date.now()+60000, user:{id:'test'} } : {};
    return {status:200, ok:true, json: async () => ({success:true, data})};
  });
  const login = await request('/auth/guest');
  assert.equal(login.body.data.token,undefined);
  const cookie = login.headers['Set-Cookie'];
  assert.match(cookie,/^__Host-studysync=test\.session\.only; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  assert.match(login.headers['Cache-Control'],/no-store/);
  const result = await request('/auth/logout',{cookie:cookie.split(';')[0], authorization:'Bearer ignored'});
  assert.equal(calls[1].options.headers.Authorization,'Bearer test.session.only');
  assert.equal(calls[1].options.redirect,'error');
  assert.match(result.headers['Set-Cookie'],/Max-Age=0/);
});

test('fixed destinations, HTTPS configuration and deployment safeguards',async t=>{
  const config=require('../vercel.json');
  assert.equal(config.git.deploymentEnabled['studysync-phase-0-7'],false);
  assert.ok(config.headers[0].headers.some(h=>h.key==='Content-Security-Policy' && h.value.includes("frame-ancestors 'none'")));
  const upstream=t.mock.method(global,'fetch',async()=>{throw Error('unexpected upstream');});
  assert.equal((await request('https://example.invalid/')).statusCode,400);
  const api=process.env.REACT_APP_API_URL;
  try {
    process.env.REACT_APP_API_URL='http://example.invalid/api';
    assert.equal((await request('/auth/guest')).statusCode,503);
  } finally {process.env.REACT_APP_API_URL=api;}
  assert.equal(upstream.mock.calls.length,0);
});
