import { swaggerUI } from '@hono/swagger-ui';
import { OpenAPIHono } from '@hono/zod-openapi';
import { cors } from 'hono/cors';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestLoggerMiddleware } from './middleware/logger.js';
import { authRoutes } from './routes/auth.routes.js';
import { medicineRoutes } from './routes/medicine.routes.js';
import { patientRoutes } from './routes/patient.routes.js';
import { prescriptionRoutes } from './routes/prescription.routes.js';
import { templateRoutes } from './routes/template.routes.js';
import type { AppVariables } from './types/hono.js';

export function createApp() {
  const app = new OpenAPIHono<{ Variables: AppVariables }>();

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        return env.CORS_ORIGINS.includes(origin) ? origin : '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
      credentials: true,
    })
  );

  app.use('*', requestLoggerMiddleware);
  app.onError(errorHandler);

  app.openAPIRegistry.registerComponent('securitySchemes', 'BearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  app.get('/health', async (c) => {
    await pool.query('SELECT 1');
    return c.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.route('/api/auth', authRoutes);
  app.route('/api/patients', patientRoutes);
  app.route('/api/medicines', medicineRoutes);
  app.route('/api/templates', templateRoutes);
  app.route('/api/prescriptions', prescriptionRoutes);

  app.doc('/doc', {
    openapi: '3.1.0',
    info: {
      title: 'Sheresta PMS — Doctor Prescription & Clinic Workflow API',
      version: '1.0.0',
      description:
        'Strict TypeScript Hono + PostgreSQL + Zod OpenAPI backend for doctor prescriptions, patient directory, safety alerts, templates, and offline sync.',
    },
    servers: [{ url: `http://localhost:${env.PORT}`, description: 'Local API Server' }],
  });

  app.get('/docs', swaggerUI({ url: '/doc' }));

  return app;
}
