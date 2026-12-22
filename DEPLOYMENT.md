# StudySync 2.0 — Deployment Plan (Vercel Frontend + Persistent Node.js Backend)

> **Do not deploy** until all Milestone 1 & Milestone 2 tests, dependency audits, and the frontend production build have passed on your branch.

---

## 1. Architecture Overview

StudySync 2.0 requires **two separate hosting targets** plus MongoDB Atlas:

1. **Frontend (`frontend/`) → Vercel**
   - Static React 18 SPA (`react-scripts build`, output directory `build`).
   - SPA client-side routing rewrite is configured in `frontend/vercel.json`:
     `/(.*) -> /index.html`.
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
  - `FRONTEND_URL` on the backend must list exact allowed HTTPS origins (comma-separated if multiple, e.g. production + custom domain), with **no** trailing slashes and **no** wildcard `*` (since `credentials: true` is enabled).
  - Both Express CORS and Socket.IO CORS enforce `FRONTEND_URL` and reject unlisted browser origins with HTTP `403`.
- **Reverse Proxy**: `TRUST_PROXY=true` (enabled automatically when `NODE_ENV=production`) ensures `express-rate-limit` reads the real client IP from `X-Forwarded-For`.

---

## 3. Required Environment Variable Names (No Real Values)

### A. Vercel (`frontend/`)
Configure in Vercel Project Settings → Environment Variables (for Production & Preview as appropriate):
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
4. Deploy `backend/` first, confirm `GET https://<api-host>/api/health` returns `200` with `"dbConnected": true`.
5. Set `REACT_APP_API_URL` and `REACT_APP_SOCKET_URL` in Vercel, then deploy `frontend/`.
6. Verify two independent browser sessions over HTTPS/WSS: create room, join via code and direct `/room/:roomId` link, edit notes, draw/undo/clear, chat, and refresh/rejoin.
