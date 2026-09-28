import cookieParser from 'cookie-parser';
import express from 'express';

import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './routes/auth.routes';
import { workspaceRouter } from './routes/workspace.routes';

export const app = express();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

app.get('/health', (_req, res) => {
  return res.json({ status: 'ok' });
});

// Existing URLs ko preserve kiya hai, isliye frontend integration nahi tootega.
app.use(authRouter);
app.use('/workspaces', workspaceRouter);

app.use(notFoundHandler);
app.use(errorHandler);
