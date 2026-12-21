import cookieParser from 'cookie-parser';
import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { prisma } from './prisma';

import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './routes/auth.routes';
import { workspaceRouter } from './routes/workspace.routes';
import { acceptInviteRouter } from './workspace/teamRoutes';

export const app = express();
const api = express.Router();

app.disable('x-powered-by');
// Enable only when the API is private behind the one Compose reverse proxy.
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

api.get('/health', (_req, res) => {
  return res.json({ status: 'ok' });
});
api.get('/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ready' });
  } catch {
    res.status(503).json({ status: 'not ready' });
  }
});
api.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

api.use(authRouter);
api.use(acceptInviteRouter);
api.use('/workspaces', workspaceRouter);
app.use('/api', api, notFoundHandler);
app.use(api); // Existing curl clients can still use the original URLs.

const web = resolve('web/dist');
if (existsSync(resolve(web, 'index.html'))) {
  app.use(express.static(web));
  app.get('/{*path}', (req, res, next) => {
    if (!req.accepts('html')) return next();
    res.sendFile(resolve(web, 'index.html'), { headers: { 'Cache-Control': 'no-cache' } });
  });
}

app.use(notFoundHandler);
app.use(errorHandler);
