import { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '../generated/prisma';

import { AppError } from '../errors/AppError';

export const notFoundHandler: RequestHandler = (req, res) => {
  return res.status(404).json({
    error: `Route ${req.method} ${req.path} not found`,
  });
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
    });
  }

  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    return res.status(409).json({
      error: 'A record with this value already exists',
      code: 'CONFLICT',
    });
  }

  console.error(error);
  return res.status(500).json({
    error: 'Something went wrong',
  });
};
