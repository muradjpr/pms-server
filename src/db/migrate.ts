import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function migrate() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = await fs.readFile(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('Database migration completed successfully.');
}

migrate()
  .catch((err) => {
    console.error('Database migration failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await pool.end();
  });
