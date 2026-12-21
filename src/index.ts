import 'dotenv/config';

import { app } from './app';
import { prisma } from './prisma';
import { closeRateLimiter } from './middleware/rateLimit';

const PORT = Number(process.env.PORT) || 4000;
for (const key of ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
  if (!process.env[key]) throw new Error(`Missing required environment variable: ${key}`);
}
if (process.env.NODE_ENV === 'production' && (
  !process.env.REDIS_URL ||
  process.env.JWT_ACCESS_SECRET!.length < 32 ||
  process.env.JWT_REFRESH_SECRET!.length < 32 ||
  process.env.JWT_ACCESS_SECRET === process.env.JWT_REFRESH_SECRET
)) throw new Error('Production requires Redis and distinct JWT secrets of at least 32 characters');

const server = app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

// Local restart ya container shutdown par DB connection cleanly close karo.
async function shutdown(signal: string) {
  console.log(`${signal} received. Shutting down...`);
  server.close(async () => {
    closeRateLimiter();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
