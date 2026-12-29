# StudySync 2.0 — Deployment Plan (Vercel Frontend + Persistent Node.js Backend)

> **Do not deploy** until all Milestone 1 & Milestone 2 tests, dependency audits, and the frontend production build have passed on your branch.

---

## Phase 1 decision · default provider domains

Use Node 24 LTS for both projects and the gateway. The MongoDB driver requires Node 20.19 or later. Install frontend build dependencies with npm ci --include=dev because react-scripts is build tooling. Never expose the development server publicly. The backend can use npm ci --omit=dev. Confirm MongoDB compatibility with driver 7 and validate existing indexes on an isolated copy before rollout.

Use one Vercel project rooted at frontend and one persistent Node process with MongoDB. Keep their unrelated HTTPS hostnames. The frontend needs Vercel Node Functions support, not static-only hosting. No custom domain, external forwarding service or third-party cookie is needed.

- Browser → same-origin POST /api/gateway for the allowlisted REST operations, including /auth/me. A host-only HttpOnly SameSite=Lax cookie holds the signed session for up to 24 hours. Secure and __Host- prefix on HTTPS. Require the exact configured app Origin, JSON, a custom header and same-origin Fetch Metadata when available. No browser CORS on this route. Never cache responses.
- Gateway → fixed backend /api over TLS with the session in Authorization. No redirects, general proxying or forwarding arbitrary client headers. The backend ignores cookies. Direct API clients still require a bearer for private operations. For a one-time Phase 0 upgrade, remove old local storage copies and validate the old bearer through /me before setting the cookie. Keep the same JWT_SECRET and database to preserve membership. A failed migration may require entering a nickname again.
- WebSocket → direct WSS from the browser to Node, never through a function. On every connection request a single-use, origin-bound 30-second ticket via the gateway. Send it in the Socket.IO auth frame. No session in URLs or browser storage. The server binds the socket to the remaining session lifetime. Logout revokes the guest ID until expiration and disconnects its sockets. Each guest login creates a unique ID. Mongo retains revocations across restarts. Memory mode is temporary.
- Tradeoffs include a REST round trip and function usage. An injected script could still act as the current user or obtain a short ticket. Keep the app origin dedicated and review scripts. The API host sees gateway IPs for REST limits, so monitor shared rate limits. Keep a single backend replica for ticket redemption, disconnects and Phase 0 room ordering. Staging must verify TLS, rate limits, function routing and caching before release.

### Configuration

On Vercel set APP_ORIGIN to the exact canonical frontend HTTPS origin, REACT_APP_API_URL to the backend HTTPS URL ending in /api and REACT_APP_SOCKET_URL to the backend HTTPS origin. Expose APP_ORIGIN and API URL to the function runtime. Set FRONTEND_URL on Node to the same app origin. No wildcard previews. Each separate preview needs its own matching configuration. Keep JWT_SECRET and MONGO_URI on Node only. Node 22+ recommended. For local development npm start in frontend mounts the identical gateway via setupProxy.js on http://localhost:3000 targeting http://localhost:5001/api. Use localhost consistently. The API must already be running. Serve production builds with the function, not a plain static file server.

## 1. Architecture Overview

StudySync 2.0 requires **two separate hosting targets** plus MongoDB Atlas:

1. **Frontend (`frontend/`) → Vercel**
   - React 18 SPA plus the first-party /api/gateway function (`react-scripts build`, output directory `build`).
   - SPA client-side routing rewrite is configured in `frontend/vercel.json`:
     `/auth` and `/room/:id` resolve to `/index.html`. Keep `/api/gateway` reserved for the function.
   - **Root Directory in Vercel**: `frontend`.
2. **Backend (`backend/`) → Persistent Node.js Host (Render, Railway, or Fly.io)**
   - **Why not Vercel Functions?** Socket.IO requires long-lived stateful WebSocket connections and in-memory write-behind stroke buffers / per-room queues. Serverless functions terminate between requests and do not support persistent Socket.IO rooms.
   - **Root Directory**: `backend`
   - **Start Command**: `npm start` (`node server.js`)
   - **Health Check Path**: `/api/health` (returns HTTP `200` when MongoDB is connected, `503` when disconnected).
3. **Database → MongoDB Atlas**
   - Configure Atlas Network Access (allow your Node.js host outbound IPs or secure VPC peering).

---

## 2. HTTPS, Secure WebSockets (`wss://`), and Allowed Origins

- **HTTPS everywhere**: Both the Vercel frontend (`https://<your-vercel-domain>`) and the Node.js backend (`https://<your-api-domain>`) must terminate TLS with valid certificates.
- **Secure WebSockets (`wss://`)**: Socket.IO automatically upgrades `https://<your-api-domain>` to `wss://<your-api-domain>` when `REACT_APP_SOCKET_URL` uses `https://` (or `wss://`). Mixed `http://` / `ws://` from an `https://` Vercel page is blocked by browsers.
- **Allowed Origins (CORS)**:
  - `FRONTEND_URL` on the backend must list exact allowed HTTPS origins (comma-separated if multiple, e.g. production + custom domain), with **no** trailing slashes and **no** wildcard `*`.
  - Express CORS and the explicit Socket.IO allowRequest check enforce `FRONTEND_URL` and reject unlisted browser origins with HTTP `403`.
- **Reverse Proxy**: `TRUST_PROXY=true` (enabled automatically when `NODE_ENV=production`) trusts one reverse proxy hop. Verify the real proxy chain and prevent direct origin bypass. Gateway traffic may share an egress IP. Check rate-limit fairness before release.

---

## 3. Required Environment Variable Names (No Real Values)

### A. Vercel (`frontend/`)
Configure in Vercel Project Settings → Environment Variables (for Production & Preview as appropriate):
- `APP_ORIGIN` — Exact public frontend HTTPS origin without a path or trailing slash, available to the function.
- `REACT_APP_API_URL` — Full HTTPS base URL of the Node.js backend API ending with `/api` (e.g. `https://<api-host>/api`).
- `REACT_APP_SOCKET_URL` — Full HTTPS origin of the Node.js backend for Socket.IO (e.g. `https://<api-host>`).

### B. Persistent Node.js Host (`backend/`)
Configure in your Node.js host's secret/environment settings:
- `NODE_ENV` — `production`
- `PORT` — Listening port provided by the host (default `5001` locally)
- `MONGO_URI` — MongoDB Atlas connection string (server-side only; never expose to frontend)
- `JWT_SECRET` — Strong random secret (>= 16 characters; used to sign 24h guest session JWTs)
- `FRONTEND_URL` — Exact comma-separated HTTPS origin(s) of the Vercel frontend (no trailing slash)
- `TRUST_PROXY` — `true` (optional; automatically enabled in `production`)

---

## 4. Pre-Deploy Verification Checklist

1. Run `cd backend && npm audit` and `cd frontend && npm audit` (without `--force`) and resolve compatible runtime vulnerabilities.
2. Run `cd backend && npm test` against an isolated test MongoDB instance and confirm all persistence & security tests pass.
3. Run `cd frontend && npm ci && npm run build` and verify zero build errors.
4. Coordinate both releases with a maintenance window. Phase 0 sockets require the older handshake. Deploy `backend/` first, confirm `GET https://<api-host>/api/health` returns `200` with `"dbConnected": true`.
5. Set `APP_ORIGIN`, `REACT_APP_API_URL` and `REACT_APP_SOCKET_URL` in Vercel, then deploy `frontend/`.
6. Verify two independent browser sessions over HTTPS/WSS: create room, join via code and direct `/room/:roomId` link, edit notes, draw/undo/clear, chat, and refresh/rejoin.


### Local verification for Phase 1

Run npm ci separately in both folders. In backend run npm test with mongod on PATH. In frontend run node --test tests/gateway.test.js then CI=true npm test -- --watchAll=false --runInBand and npm run build. The gateway unit tests run in Node separately from the React suite. Test two browser identities and a second tab of the first identity with third-party cookies disabled. Check that the second tab logs out, overlapping nicknames stay distinct and the peer remains connected. Test blocked Origins and expired sockets before release.

References for the deployment model are [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js), [Socket.IO origin controls](https://socket.io/docs/v4/handling-cors/) and [OWASP CSRF guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
