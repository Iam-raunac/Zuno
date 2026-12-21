import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';

import {
  clearRefreshCookieOptions,
  refreshCookieOptions,
} from '../config/cookies';
import { AppError } from '../errors/AppError';
import { prisma } from '../prisma';
import {
  createAccessToken,
  createRefreshToken,
  getRefreshTokenExpiry,
  hashToken,
  verifyRefreshToken,
} from '../utils/tokens';

export async function signup(req: Request, res: Response) {
  const { email, password } = req.body as {
    email: string;
    password: string;
  };

  const existingUser = await prisma.user.findUnique({ where: { email } });

  if (existingUser) {
    throw new AppError(409, 'Email is already registered', 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await prisma.user.create({
    data: { email, passwordHash },
  });

  return res.status(201).json({
    id: user.id,
    email: user.email,
    createdAt: user.createdAt,
  });
}

export async function login(req: Request, res: Response) {
  const { email, password } = req.body as {
    email: string;
    password: string;
  };

  const user = await prisma.user.findUnique({ where: { email } });
  const isPasswordValid = user
    ? await bcrypt.compare(password, user.passwordHash)
    : false;

  // Email existence expose na ho, isliye dono failures par same response.
  if (!user || !isPasswordValid) {
    throw new AppError(401, 'Invalid email or password');
  }

  const sessionId = randomUUID();
  const accessToken = createAccessToken(user);
  const refreshToken = createRefreshToken(user.id, sessionId);

  await prisma.session.create({
    data: {
      id: sessionId,
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
      expiresAt: getRefreshTokenExpiry(),
    },
  });

  res.cookie('refreshToken', refreshToken, refreshCookieOptions);
  return res.set('Cache-Control', 'no-store').json({ accessToken });
}

export async function refresh(req: Request, res: Response) {
  const refreshToken = req.cookies.refreshToken as string | undefined;

  if (!refreshToken) {
    throw new AppError(401, 'Refresh token required');
  }

  let payload;
  try {
    payload = verifyRefreshToken(refreshToken);
  } catch {
    res.clearCookie('refreshToken', clearRefreshCookieOptions);
    throw new AppError(401, 'Invalid or expired refresh token');
  }
  try {
    const session = await prisma.session.findUnique({
      where: { id: payload.sessionId },
      include: { user: true },
    });
    const now = new Date();

    if (
      !session ||
      session.userId !== payload.userId ||
      session.revokedAt ||
      session.expiresAt <= now
    ) {
      throw new AppError(401, 'Invalid refresh session');
    }

    const currentTokenHash = hashToken(refreshToken);

    if (session.refreshTokenHash !== currentTokenHash) {
      await prisma.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: now },
      });
      throw new AppError(401, 'Invalid refresh session');
    }

    const nextRefreshToken = createRefreshToken(session.userId, session.id);
    const accessToken = createAccessToken(session.user);

    // Current hash condition concurrent reuse ko prevent karti hai.
    const updatedSession = await prisma.session.updateMany({
      where: {
        id: session.id,
        refreshTokenHash: currentTokenHash,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { refreshTokenHash: hashToken(nextRefreshToken) },
    });

    if (updatedSession.count !== 1) {
      throw new AppError(401, 'Invalid refresh session');
    }

    res.cookie('refreshToken', nextRefreshToken, refreshCookieOptions);
    return res.set('Cache-Control', 'no-store').json({ accessToken });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) {
      res.clearCookie('refreshToken', clearRefreshCookieOptions);
    }
    throw error;
  }
}

export async function logout(req: Request, res: Response) {
  const refreshToken = req.cookies.refreshToken as string | undefined;

  if (refreshToken) {
    let payload;
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      // Invalid/missing cookie still results in a client-side logout.
    }
    if (payload) {
      await prisma.session.updateMany({
        where: {
          id: payload.sessionId,
          userId: payload.userId,
          refreshTokenHash: hashToken(refreshToken),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    }
  }

  res.clearCookie('refreshToken', clearRefreshCookieOptions);
  return res.status(204).send();
}

export async function me(req: Request, res: Response) {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.userId },
    select: { id: true, email: true, createdAt: true },
  });

  if (!user) {
    throw new AppError(404, 'User not found');
  }

  return res.json({ user });
}
