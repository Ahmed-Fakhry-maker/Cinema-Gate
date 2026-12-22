import type { Request } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

/**
 * The visitor's address. Behind a host's proxy the socket address belongs to the proxy, so use the
 * header that host overwrites on every request. X-Forwarded-For is never trusted: clients can set it.
 */
function clientKey(req: Request): string {
  const header = process.env.VERCEL === '1' ? 'x-real-ip'
    : process.env.RENDER === 'true' ? 'cf-connecting-ip'
    : undefined;
  const address = (header && req.get(header)) || req.socket.remoteAddress;
  return address ? ipKeyGenerator(address) : 'unknown';
}

/**
 * Allows `limit` requests per visitor per minute. Counts are kept in this process: on Vercel each
 * function instance counts separately, so this slows abuse there rather than capping it exactly.
 */
export function limitPerMinute(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: clientKey,
    message: { error: 'Too many requests. Please wait a minute and try again.', code: 'RATE_LIMITED' },
  });
}

/** Counts like `limitPerMinute`, but lets every request through, marking those past the limit `res.locals.overLimit`. */
export function markPerMinute(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: clientKey,
    handler: (_req, res, next) => {
      res.locals.overLimit = true;
      next();
    },
  });
}
