import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import type { AppVariables, AuthContext, UserRole } from '../types/hono.js';
import { AppError } from './error-handler.js';

const accessSecretKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshSecretKey = new TextEncoder().encode(env.JWT_REFRESH_SECRET);

export async function signAccessToken(payload: AuthContext): Promise<string> {
  return new SignJWT({
    clinicId: payload.clinicId,
    email: payload.email,
    role: payload.role,
    fullName: payload.fullName,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.doctorId)
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
    .sign(accessSecretKey);
}

export async function signRefreshToken(doctorId: string): Promise<string> {
  return new SignJWT({ type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(doctorId)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(env.JWT_REFRESH_EXPIRES_IN)
    .sign(refreshSecretKey);
}

export async function verifyRefreshToken(token: string): Promise<{ doctorId: string }> {
  const { payload } = await jwtVerify(token, refreshSecretKey);
  if (!payload.sub || payload.type !== 'refresh') {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }
  return { doctorId: payload.sub };
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export const requireAuth: MiddlewareHandler<{ Variables: AppVariables }> = async (c, next) => {
  const authHeader = c.req.header('authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid Authorization header');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  try {
    const { payload } = await jwtVerify(token, accessSecretKey);
    if (!payload.sub || !payload.clinicId || !payload.role || !payload.email) {
      throw new AppError(401, 'INVALID_TOKEN', 'Token payload is incomplete');
    }

    c.set('auth', {
      doctorId: payload.sub,
      clinicId: String(payload.clinicId),
      email: String(payload.email),
      role: String(payload.role) as UserRole,
      fullName: String(payload.fullName ?? ''),
    });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(401, 'TOKEN_EXPIRED_OR_INVALID', 'Access token is invalid or expired');
  }

  await next();
};

export function requireRole(...allowedRoles: UserRole[]): MiddlewareHandler<{ Variables: AppVariables }> {
  return async (c, next) => {
    const auth = c.get('auth');
    if (!auth || !allowedRoles.includes(auth.role)) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action');
    }
    await next();
  };
}
