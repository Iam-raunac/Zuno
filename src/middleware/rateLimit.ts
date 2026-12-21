import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import { createClient } from 'redis';

let client: ReturnType<typeof createClient> | undefined;
let connecting: Promise<unknown> | undefined;

function getClient(url: string) {
  if (!client) {
    client = createClient({
      url, disableOfflineQueue: true,
      socket: { connectTimeout: 1500, reconnectStrategy: false },
    });
    client.on('error', () => {}); // The request handler reports outages as 503.
  }
  return client;
}

export function authLimit(action: string, limit: number): RequestHandler {
  return async (req, res, next) => {
    const url = process.env.REDIS_URL;
    if (!url && process.env.NODE_ENV !== 'production') return next();
    if (!url) return res.status(503).json({ error: 'Auth temporarily unavailable' });
    const redis = getClient(url);
    const seconds = 60;
    const now = Math.floor(Date.now() / 1000);
    const ip = createHash('sha256').update(req.ip ?? 'unknown').digest('hex');
    try {
      if (!redis.isReady) {
        connecting ??= redis.connect().finally(() => { connecting = undefined; });
        await connecting;
      }
      const count = await redis.eval(
        "local n = redis.call('INCR', KEYS[1]); if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return n",
        { keys: [`zuno:auth:${action}:${ip}:${Math.floor(now / seconds)}`], arguments: [String(seconds)] },
      );
      if (Number(count) > limit) {
        return res.set('Retry-After', String(seconds - now % seconds)).status(429).json({ error: 'Too many requests. Try again shortly.' });
      }
      next();
    } catch {
      res.set('Retry-After', '5').status(503).json({ error: 'Auth temporarily unavailable' });
    }
  };
}

export function closeRateLimiter() {
  if (client?.isOpen) client.destroy();
}
