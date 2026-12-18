import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import pino from 'pino';
import { env } from '../config/env.js';
import type { AppVariables } from '../types/hono.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'passwordHash',
      'refreshToken',
      'accessToken',
      'patient',
      'allergies',
      'vitals',
      'chiefComplaints',
      'provisionalDiagnosis',
      'clinicalNotes',
    ],
    censor: '[REDACTED]',
  },
});

/**
 * Structured request logger. Intentionally logs only operational metadata
 * (requestId, method, path, status, durationMs, actorId) and never logs
 * request or response bodies to protect patient health information (PHI).
 */
export const requestLoggerMiddleware: MiddlewareHandler<{ Variables: AppVariables }> = async (
  c,
  next
) => {
  const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
  c.set('requestId', requestId);
  c.header('x-request-id', requestId);

  const startedAt = performance.now();
  await next();
  const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;

  const auth = c.get('auth');
  logger.info(
    {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs,
      actorId: auth?.doctorId,
      clinicId: auth?.clinicId,
    },
    'http_request'
  );
};
