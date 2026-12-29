# StudySync · Selection to concept map

**Use off or mock for ordinary student rooms.** Generation starts disabled. No provider account or key is needed to run StudySync, create manual maps, or test the mock. No billing should be enabled.

## Run locally

Use Node 24 and npm with MongoDB 7 running locally. Start in the extracted StudySync-2.0 directory. For a disposable database use a fresh empty local directory and start mongod bound to loopback. These examples use a POSIX shell.

```sh
mongod --bind_ip 127.0.0.1 --dbpath "$(mktemp -d)" --port 27019
```

In a second terminal run the backend. The temporary session signing secret changes on restart. This example deliberately ignores .env and forces mock mode.

```sh
cd backend
npm ci
SKIP_DOTENV=1 AI_MAPS=mock PORT=5001 FRONTEND_URL=http://localhost:3000 \
  MONGO_URI=mongodb://127.0.0.1:27019/studysync_demo \
  JWT_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")" npm start
```

In a third terminal run the frontend.

```sh
cd frontend
npm ci
npm start
```

Open http://localhost:3000 and create a room. In Write, enter the following lines and wait for Saved.

```text
# Energy transfer
Sunlight → Grass → Rabbit → Fox
Trace the arrows.
```

1. Highlight only the middle line. Choose **Insert → Generate from selection**. Confirm the excerpt and the local mock badge. Cancel leaves the board untouched.
2. Check the consent box and choose **Run mock**. This connects words in order. It does no reasoning. Compare the initial quotes and positions with the selection. The arrows may be wrong.
3. Edit the source if needed and choose **Preview map** again. **Apply to board** shares a new figure. Use **Figures → Undo figure edit** before another figure change. Existing sketches are preserved.
4. If notes, access or figures change, or two minutes pass, close and select again. For normal manual work choose **Insert → Concept map**. Generation needs an online room. Offline revision packs still work independently.

Stop the three processes with Ctrl+C. To disable generation restart the backend with AI_MAPS=off.

## Eligibility comes first

Read [Google's terms](https://ai.google.dev/gemini-api/terms), [regions](https://ai.google.dev/gemini-api/docs/available-regions) and [model pricing](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite#pricing) before considering a provider test. The developer must be 18 or older. The terms cover professional or business development and prohibit API clients directed toward or likely to be accessed by people under 18. Making an API client available in the EEA, Switzerland or UK requires paid service. **Leave Gemini disabled for those uses, a general school audience, or any uncertain case.** A checkbox cannot establish eligibility. Google may use unpaid-tier inputs and outputs to improve products. Never send personal, confidential or sensitive content.

Only for a separately reviewed, eligible adult professional test environment with restricted access and synthetic text:

1. Verify the specific project's current standard free model availability and quotas. Use a dedicated **unbilled** project in [Google AI Studio](https://aistudio.google.com/apikey). If billing is required, stop. Do not connect a billing account. Follow [Google's key guidance](https://ai.google.dev/gemini-api/docs/api-key). Restrict use to the required API.
2. Keep GEMINI_API_KEY in the backend secret environment only. Do not paste it into chat, frontend variables, URLs, shell history, source or logs. Set a stable private JWT_SECRET and MONGO_URI for one persistent backend. See backend/.env.example. Change AI_MAPS to gemini, GEMINI_FREE_TIER_CONFIRMED to yes and GEMINI_ELIGIBILITY_CONFIRMED to yes only after those checks. These are operator assertions. The software cannot inspect billing or confirm legal eligibility. Restart without the demo command's mock override.
3. For a future authorized smoke test, use only the synthetic excerpt above. Confirm the Google disclosure, send once and verify the schema, anchors, preview and quota dashboard. Stop on errors. No automatic retry or fallback is configured. Return AI_MAPS to off, remove the key from the environment and restart. Revoke test credentials when finished.

## Technical boundaries

The same-origin gateway forwards an authenticated status check and POST. The server checks the exact saved substring and note version, membership, session, editor rights and figure version. The provider receives static instructions, schema and selected text only. Participant names, room ID, links and common secret patterns are filtered. Filtering can reject harmless words or miss private information typed into prose. Always review the displayed excerpt. Cancellation is best effort after transmission.

The fixed [generateContent REST contract](https://aistudio.google.com/api-reference/generate-content) uses gemini-3.5-flash-lite with [structured JSON](https://ai.google.dev/gemini-api/docs/structured-output). No tools, grounding, paid fallback, application cache, batch or external URL retrieval. Limits are 8–1,200 characters (UTF-16, at most 3,600 bytes), 6 KiB JSON request, 1,024 output tokens, 32 KiB response, 6 KiB candidate text, 2–8 quoted nodes and 1–12 arrows. One attempt, six-second provider timeout. Three reservations per guest and twenty total per UTC day, including failed attempts. One in flight per guest and two per backend. Live counters use MongoDB with a two-day TTL and pseudonymous daily guest keys. Mock counters reset with the process. New guest sessions have new identities. Google limits may be lower.

The preview uses the Phase 6 compiler. Quote positions are one-based inclusive first matches in the excerpt. Manual changes invalidate the preview and can use ordinary Phase 6 limits. The original anchors remain labeled as initial evidence. A two-minute guest/room/version grant binds generated previews to a new figure. Apply consumes a socket-specific ticket and grant. MongoDB checks notes, board and figure versions on write. The accepted map becomes ordinary editable board content with normal room expiry. Grants and previews are ephemeral. Manual mapping remains available independently of generation.

Run backend npm test with mongod on PATH. In frontend run node --test tests/gateway.test.js, CI=true npm test -- --watchAll=false --runInBand and CI=true npm run build. Provider tests inject a transport. No live Google test has been performed. Production remains on hold.
