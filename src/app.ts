import express, { type RequestHandler } from 'express';
import { errorHandler, notFoundRoute } from './http/errors.ts';
import { api } from './routes/index.ts';

export function createApp(options: { corsOrigins: string[]; trustProxy?: string }) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy (HTTPS in production), trust it for the client IP used in rate limiting.
  app.set('trust proxy', (options.trustProxy ?? 'loopback').split(',').map((s) => s.trim()).filter(Boolean));

  app.use(requestLog);
  if (options.corsOrigins.length > 0) app.use(cors(options.corsOrigins));
  // A full snapshot (PUT /api/data) can be a few MB after years of training.
  app.use(express.json({ limit: '20mb' }));

  app.use('/api', api);
  app.use(notFoundRoute);
  app.use(errorHandler);
  return app;
}

const requestLog: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.on('finish', () => {
    const ms = (performance.now() - start).toFixed(0);
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
  });
  next();
};

/** Minimal CORS for an explicit allow-list (not needed when the Vite proxy is used). */
function cors(origins: string[]): RequestHandler {
  const allowed = new Set(origins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowed.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}
