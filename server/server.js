const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');

const contactRoutes = require('./routes/contact');
const authRoutes = require('./routes/auth');

const app = express();
const PORT = Number(process.env.PORT) || 5000;

const normalizeOrigin = (origin) => origin.trim().replace(/\/+$/, '');

const allowedOrigins = Array.from(
  new Set(
    [
      ...(process.env.CLIENT_URL || 'http://localhost:5173').split(','),
      process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
      process.env.VERCEL_PROJECT_PRODUCTION_URL
        ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
        : '',
    ]
      .map(normalizeOrigin)
      .filter(Boolean)
  )
);

let connectionPromise = null;

const connectToDatabase = async () => {
  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  const mongodbUri = process.env.MONGODB_URI;
  if (!mongodbUri) {
    throw new Error('Missing MONGODB_URI in environment variables.');
  }

  if (!connectionPromise) {
    connectionPromise = mongoose
      .connect(mongodbUri, { serverSelectionTimeoutMS: 10000 })
      .then((instance) => {
        console.log('✅ Connected to MongoDB');
        return instance.connection;
      })
      .finally(() => {
        connectionPromise = null;
      });
  }

  return connectionPromise;
};

const ensureDatabaseConnection = async (_req, res, next) => {
  try {
    await connectToDatabase();
    return next();
  } catch (error) {
    console.error('MongoDB connection unavailable:', error.message);
    return res.status(503).json({
      success: false,
      error: 'Database connection unavailable. Please try again later.',
    });
  }
};

// Middleware
app.use(cors({ origin: allowedOrigins }));
app.use(express.json({ limit: '10kb' }));

// Routes
app.use('/api/contact', ensureDatabaseConnection, contactRoutes);
app.use('/api/auth', ensureDatabaseConnection, authRoutes);

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    await connectToDatabase();
  } catch (error) {
    console.warn('Health check database unavailable:', error.message);
  }

  const databaseReady = mongoose.connection.readyState === 1;
  res.status(databaseReady ? 200 : 503).json({
    status: databaseReady ? 'ok' : 'degraded',
    database: databaseReady ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ success: false, error: 'API route not found.' });
});

app.use((err, _req, res, _next) => {
  if (err instanceof SyntaxError && err.status === 400 && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, error: 'Invalid JSON request.' });
  }
  console.error('Unhandled server error:', err);
  return res.status(500).json({ success: false, error: 'Server error. Please try again later.' });
});

const startServer = () => {
  const server = app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Stop the current process or change PORT in .env.`);
      process.exit(1);
    }
    throw error;
  });

  const shutdown = async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
    server.close(() => process.exit(0));
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
};

if (require.main === module) {
  connectToDatabase()
    .then(() => startServer())
    .catch((error) => {
      console.warn('⚠️ MongoDB connection unavailable:', error.message);
      console.warn('Fix the MongoDB URI in .env or start a reachable MongoDB instance before retrying.');
      process.exit(1);
    });
}

module.exports = app;
