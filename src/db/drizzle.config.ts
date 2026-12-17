import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const dbHost = process.env['DB_HOST']?.trim() || 'localhost';
const dbPortRaw = Number(process.env['DB_PORT'] ?? 5432);
const dbPort = Number.isInteger(dbPortRaw) && dbPortRaw > 0 ? dbPortRaw : 5432;
const dbName = process.env['DB_NAME']?.trim() || 'signalflow';
const dbUser = process.env['DB_USER']?.trim() || 'postgres';
const dbPassword = process.env['DB_PASSWORD'] ?? '';
const sslMode = process.env['DB_SSL']?.trim().toLowerCase();
const dbSsl =
  sslMode === 'true' || sslMode === 'require'
    ? ('require' as const)
    : sslMode === 'no-verify'
    ? ({ rejectUnauthorized: false } as const)
    : false;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: dbHost,
    port: dbPort,
    user: dbUser,
    password: dbPassword,
    database: dbName,
    ssl: dbSsl,
  },
  verbose: true,
});
