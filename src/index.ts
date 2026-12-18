import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { logger } from './middleware/logger.js';

const app = createApp();

const server = serve(
  {
    fetch: app.fetch,
    port: env.PORT,
  },
  (info) => {
    logger.info({ port: info.port, env: env.NODE_ENV }, 'pms_server_started');
    console.log(`PMS API running at http://localhost:${info.port}`);
    console.log(`OpenAPI Docs available at http://localhost:${info.port}/docs`);
  }
);

async function shutdown(signal: string) {
  logger.info({ signal }, 'pms_server_shutting_down');
  server.close(async () => {
    await pool.end();
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
