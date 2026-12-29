/**
 * StudySync — server.js
 * CO2: Node.js event-driven architecture
 * CO3: Express.js framework — middleware, routing, error handling
 * Secure Application Initialization (SSDLC)
 */

'use strict';

// ── 1. Imports ─────────────────────────────────────────────────────────────
const express      = require('express');
const http         = require('http');
const { Server }   = require('socket.io');
const mongoose     = require('mongoose');
const cors         = require('cors');

const helmet       = require('helmet');
const rateLimit    = require('express-rate-limit');
if (process.env.SKIP_DOTENV !== '1') {
  require('dotenv').config();
}

const roomPersistence   = require('./services/roomPersistence');
const whiteboardHandler = require('./socket/whiteboardHandler');
const sessions = require('./services/sessions');

// ── 2. Express + HTTP server ────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

if (process.env.NODE_ENV === 'production' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

// ── 3. Strict CORS origins (supports comma-separated FRONTEND_URL) ──────────
function parseAllowedOrigins() {
  const raw = process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
  return raw
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s && s !== '*');
}

const allowedOrigins = parseAllowedOrigins();

function checkOrigin(origin, callback) {
  if (!origin) {
    return callback(null, true);
  }
  const normalized = origin.trim().replace(/\/+$/, '');
  if (origin === normalized && allowedOrigins.includes(origin)) {
    return callback(null, true);
  }
  const err = new Error('Origin not allowed by CORS');
  err.statusCode = 403;
  return callback(err);
}

// ── 4. Security Middlewares (SSDLC) ─────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      connectSrc: ["'self'", ...allowedOrigins, "wss://*", "https://*"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "blob:"]
    }
  }
}));



app.use(cors({
  origin: checkOrigin,
  credentials: false
}));

app.use('/api/ai',(req,res,next)=>{
  if (req.method==='POST' && !req.is('application/json'))
    return res.status(415).json({success:false,message:'JSON required.'});
  next();
},express.json({limit:'6kb'}));
app.use('/api/ai',(err,req,res,next)=>{
  res.status(err.status===413?413:400).json({success:false,message:'Invalid or oversized request.'});
});
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb' }));

// Request logger middleware (sanitized outputs)
app.use((req, _res, next) => {
  const sanitizedPath = req.path.replace(/[^\w\/\.\-]/g, '');
  console.log(`[${new Date().toISOString()}] ${req.method} ${sanitizedPath}`);
  next();
});

// ── 5. Rate Limiters (SSDLC: Brute force & DDoS mitigation) ────────────────
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { success: false, message: 'Too many authentication attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false
});

const roomMutationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  message: { success: false, message: 'Too many room requests. Please try again shortly.' },
  standardHeaders: true,
  legacyHeaders: false
});

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  message: { success: false, message: 'Too many requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false
});

app.use('/api/', generalLimiter);
app.use('/api/auth/guest', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/create', roomMutationLimiter);
app.use('/api/join', roomMutationLimiter);

// ── 6. Socket.io (CO2: event-driven real-time communication) ───────────────
const io = new Server(server, {
  maxHttpBufferSize: 1e6,
  allowRequest: (req, accept) => accept(null, allowedOrigins.includes(req.headers.origin)),
  cors: {
    origin: checkOrigin,
    methods: ['GET', 'POST'],
    credentials: false
  }
});

// The browser only presents a short, single-use ticket on the direct WebSocket.
io.use(async (socket, next) => {
  try {
    const session = await sessions.redeem(socket.handshake.auth?.ticket, socket.handshake.headers.origin);
    if (!session) return next(new Error('Authentication required'));
    socket.data.userId = session.sub;
    socket.data.username = session.username;
    socket.data.session = session;
    next();
  } catch (_) { next(new Error('Session store unavailable')); }
});

// ── 7. Routes (CO3: RESTful API) ───────────────────────────────────────────
const authRoutes = require('./routes/authRoutes');
const roomRoutes = require('./routes/roomRoutes');

app.get('/', (_req, res) => {
  res.json({
    message: 'StudySync API',
    version: '1.0.0',
    status: 'running'
  });
});

app.get('/api/health', (_req, res) => {
  const storageMode = roomPersistence.getStorageMode();
  const dbConnected = roomPersistence.isDbConnected();
  const healthy = storageMode === 'memory' || dbConnected;
  res.status(healthy ? 200 : 503).json({
    success: healthy,
    status: healthy ? 'ok' : 'degraded',
    storageMode,
    dbConnected
  });
});

app.use('/api/auth', authRoutes);
const mapMode=require('./services/mapProvider').mode(process.env);
app.use('/api/ai',require('./routes/mapRoutes')(mapMode));
app.use('/api', roomRoutes);

// ── 8. Socket.io handlers (CO2: event-driven architecture) ─────────────────
const socketHandler = require('./socket/socketHandler');
socketHandler(io);
console.log('✅ Socket.io handlers registered');

// ── 9. 404 handler ─────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// ── 10. Global error handler ───────────────────────────────────────────────
app.use((err, _req, res, _next) => {
  const statusCode = err.statusCode || err.status || 500;
  if (statusCode >= 500) {
    console.error('❌ Unhandled error:', err.name || 'Error');
  }
  const isDev = process.env.NODE_ENV === 'development';
  res.status(statusCode).json({
    success: false,
    message: statusCode < 500 || isDev ? err.message : 'Internal server error'
  });
});

// ── 11. Database connection & server startup ───────────────────────────────
async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 16) {
      console.error('❌ JWT_SECRET (min 16 characters) is required in production.');
      process.exit(1);
    }
    if (allowedOrigins.length === 0) {
      console.error('❌ FRONTEND_URL is required in production to restrict allowed CORS origins.');
      process.exit(1);
    }
  }

  const storageMode = roomPersistence.getStorageMode();

  if (storageMode === 'mongodb') {
    if (!process.env.MONGO_URI || !process.env.MONGO_URI.trim()) {
      console.error('❌ MONGO_URI is required in mongodb/production mode. Refusing to fall back to temporary memory.');
      process.exit(1);
    }

    mongoose.connection.on('disconnected', () => {
      console.error('❌ MongoDB disconnected — persistence unavailable until reconnected.');
    });
    mongoose.connection.on('reconnected', () => {
      console.log('✅ MongoDB reconnected');
    });

    try {
      await mongoose.connect(process.env.MONGO_URI, {
        serverSelectionTimeoutMS: 10000
      });
      console.log('✅ MongoDB Connected');
    } catch (err) {
      console.error(`❌ MongoDB connection failed (${err.name || 'ConnectionError'}). Refusing to fall back to temporary memory.`);
      process.exit(1);
    }
  } else {
    console.warn('⚠️  Running in explicit non-production IN-MEMORY mode (data is temporary).');
  }

  const PORT = process.env.PORT || 5001;
  await new Promise((resolve) => {
    server.listen(PORT, () => {
      console.log(`🚀 StudySync server running → http://localhost:${PORT}`);
      resolve();
    });
  });
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`⏹  ${signal} received — flushing buffers and closing server`);
  try {
    await whiteboardHandler.flushAllRooms();
  } catch (_) {
    console.error('Board flush failed at shutdown. Clients may need to retry.');
  }
  io.close();
  if (typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
  server.close(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close().catch(() => {});
    }
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

if (require.main === module) {
  startServer();
}

module.exports = { app, server, io, startServer };
