import { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '../generated/prisma';

import { AppError } from '../errors/AppError';

export const notFoundHandler: RequestHandler = (req, res) => {
  return res.status(404).json({
    error: `Route ${req.method} ${req.path} not found`,
  });
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (res.headersSent) return _next(error);
  if (error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON' });
  }
  if (error?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request body too large' });
  }
  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }

  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    ['P2002', 'P2034'].includes(error.code)
  ) {
    return res.status(409).json({
      error: error.code === 'P2034'
        ? 'Workspace changed during this request. Please retry.'
        : 'A record with this value already exists',
      code: 'CONFLICT',
    });
  }

  console.error(error);
  return res.status(500).json({
    error: 'Something went wrong',
  });
};
