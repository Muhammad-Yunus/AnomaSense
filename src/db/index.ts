import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzleSqlite, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import { Pool } from 'pg';
import * as pgSchema from './schema.ts';
import * as sqliteSchema from './schema.sqlite.ts';

export type DbDialect = 'postgresql' | 'sqlite';

let _dialect: DbDialect | null = null;
let _pgPool: Pool | null = null;
let _pgDb: NodePgDatabase<typeof pgSchema> | null = null;
let _pgInitPromise: Promise<void> | null = null;
let _sqliteDb: SqliteRemoteDatabase<typeof sqliteSchema> | null = null;
let _sqliteRaw: DatabaseSync | null = null;
let _sqliteInitialized = false;

function resolvePgSsl(): boolean | { rejectUnauthorized: boolean } {
  const mode = process.env['DB_SSL']?.trim().toLowerCase();
  if (mode === 'true' || mode === 'require') return { rejectUnauthorized: true };
  if (mode === 'no-verify') return { rejectUnauthorized: false };
  return false;
}

export function getDbDialect(): DbDialect {
  if (_dialect) return _dialect;
  const hasPg = Boolean(process.env['DB_HOST']?.trim());
  _dialect = hasPg ? 'postgresql' : 'sqlite';
  return _dialect;
}

function getPgPool(): Pool {
  if (_pgPool) return _pgPool;
  const portRaw = Number(process.env['DB_PORT'] ?? 5432);
  const port = Number.isInteger(portRaw) && portRaw > 0 ? portRaw : 5432;

  _pgPool = new Pool({
    host: process.env['DB_HOST']?.trim(),
    port,
    database: process.env['DB_NAME']?.trim() || 'signalflow',
    user: process.env['DB_USER']?.trim(),
    password: process.env['DB_PASSWORD'],
    ssl: resolvePgSsl(),
    max: 10,
    connectionTimeoutMillis: 15000,
  });

  _pgPool.on('error', (err) => {
    console.error('Unexpected PostgreSQL pool error:', err);
  });

  return _pgPool;
}

export function getPgDb(): NodePgDatabase<typeof pgSchema> {
  if (_pgDb) return _pgDb;
  _pgDb = drizzlePg(getPgPool(), { schema: pgSchema });
  return _pgDb;
}

async function ensurePgTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sf_users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL DEFAULT 'Engineer',
      password_hash TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'engineer',
      anomaly_threshold REAL NOT NULL DEFAULT 0.65,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sf_users ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT 'Engineer';
    ALTER TABLE sf_users ADD COLUMN IF NOT EXISTS password_hash TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'engineer';
    ALTER TABLE sf_users ADD COLUMN IF NOT EXISTS anomaly_threshold REAL NOT NULL DEFAULT 0.65;
    ALTER TABLE sf_users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

    CREATE TABLE IF NOT EXISTS sf_projects (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Experiment',
      domain TEXT NOT NULL,
      source_label TEXT NOT NULL,
      model_arch TEXT NOT NULL,
      sparkline_kind TEXT NOT NULL DEFAULT 'vibration',
      sample_rate_hz INTEGER NOT NULL DEFAULT 500,
      window_size INTEGER NOT NULL DEFAULT 256,
      hop_size INTEGER NOT NULL DEFAULT 128,
      fft_bins INTEGER NOT NULL DEFAULT 128,
      window_fn TEXT NOT NULL DEFAULT 'Hanning',
      classes_json TEXT NOT NULL DEFAULT '[]',
      fault_description TEXT NOT NULL DEFAULT '',
      model_version TEXT NOT NULL DEFAULT 'v1',
      accuracy_pct REAL NOT NULL DEFAULT 96.5,
      endpoint_url TEXT NOT NULL DEFAULT '',
      mqtt_input_topic TEXT NOT NULL DEFAULT '',
      mqtt_output_topic TEXT NOT NULL DEFAULT '',
      nodes_json TEXT NOT NULL DEFAULT '[]',
      edges_json TEXT NOT NULL DEFAULT '[]',
      trained_model_json TEXT,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS sparkline_kind TEXT NOT NULL DEFAULT 'vibration';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS sample_rate_hz INTEGER NOT NULL DEFAULT 500;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS window_size INTEGER NOT NULL DEFAULT 256;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS hop_size INTEGER NOT NULL DEFAULT 128;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS fft_bins INTEGER NOT NULL DEFAULT 128;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS window_fn TEXT NOT NULL DEFAULT 'Hanning';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS classes_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS fault_description TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'v1';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS accuracy_pct REAL NOT NULL DEFAULT 96.5;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS endpoint_url TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS mqtt_input_topic TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS mqtt_output_topic TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS nodes_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS edges_json TEXT NOT NULL DEFAULT '[]';
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS trained_model_json TEXT;
    ALTER TABLE sf_projects ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

    CREATE TABLE IF NOT EXISTS sf_data_sources (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      protocol_type TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Connected',
      endpoint_summary TEXT NOT NULL,
      chips_json TEXT NOT NULL DEFAULT '[]',
      broker_url TEXT NOT NULL,
      client_id TEXT NOT NULL,
      username TEXT NOT NULL DEFAULT '',
      password_enc TEXT NOT NULL DEFAULT '',
      topic_or_register TEXT NOT NULL,
      payload_parser TEXT NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      msg_rate INTEGER NOT NULL DEFAULT 0,
      verified BOOLEAN NOT NULL DEFAULT FALSE,
      baud_rate INTEGER,
      slave_id INTEGER,
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sf_data_sources ADD COLUMN IF NOT EXISTS password_enc TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_data_sources ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE sf_data_sources ADD COLUMN IF NOT EXISTS baud_rate INTEGER;
    ALTER TABLE sf_data_sources ADD COLUMN IF NOT EXISTS slave_id INTEGER;
    ALTER TABLE sf_data_sources ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

    CREATE TABLE IF NOT EXISTS sf_deployments (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL UNIQUE REFERENCES sf_projects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      api_mode TEXT NOT NULL DEFAULT 'http',
      api_token_hash TEXT NOT NULL,
      api_token_prefix TEXT NOT NULL,
      mqtt_broker TEXT NOT NULL,
      input_topic TEXT NOT NULL,
      output_topic TEXT NOT NULL,
      api_running BOOLEAN NOT NULL DEFAULT TRUE,
      mcu_target TEXT NOT NULL DEFAULT 'ESP32-S3',
      quantization TEXT NOT NULL DEFAULT 'INT8 Quantized (CMSIS / ESP-DSP)',
      enable_esp_dsp_fft BOOLEAN NOT NULL DEFAULT TRUE,
      dsp_windowing TEXT NOT NULL DEFAULT 'Hanning',
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS api_mode TEXT NOT NULL DEFAULT 'http';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS api_token_hash TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS api_token_prefix TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS mqtt_broker TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS input_topic TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS output_topic TEXT NOT NULL DEFAULT '';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS api_running BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS mcu_target TEXT NOT NULL DEFAULT 'ESP32-S3';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS quantization TEXT NOT NULL DEFAULT 'INT8 Quantized (CMSIS / ESP-DSP)';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS enable_esp_dsp_fft BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS dsp_windowing TEXT NOT NULL DEFAULT 'Hanning';
    ALTER TABLE sf_deployments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP NOT NULL DEFAULT NOW();

    CREATE TABLE IF NOT EXISTS sf_telemetry_logs (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES sf_projects(id) ON DELETE CASCADE,
      level TEXT NOT NULL DEFAULT 'INFO',
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      is_anomaly BOOLEAN NOT NULL DEFAULT FALSE,
      anomaly_score REAL,
      predicted_class TEXT,
      confidence REAL,
      rms REAL,
      kurtosis REAL,
      latency_ms REAL,
      created_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS level TEXT NOT NULL DEFAULT 'INFO';
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS is_anomaly BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS anomaly_score REAL;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS predicted_class TEXT;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS confidence REAL;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS rms REAL;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS kurtosis REAL;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS latency_ms REAL;
    ALTER TABLE sf_telemetry_logs ADD COLUMN IF NOT EXISTS created_at TIMESTAMP NOT NULL DEFAULT NOW();

    CREATE INDEX IF NOT EXISTS idx_sf_projects_user ON sf_projects(user_id);
    CREATE INDEX IF NOT EXISTS idx_sf_sources_user ON sf_data_sources(user_id);
    CREATE INDEX IF NOT EXISTS idx_sf_telemetry_proj ON sf_telemetry_logs(project_id, created_at);

    CREATE TABLE IF NOT EXISTS sf_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT NOW()
    );
  `);
}

export async function ensureDatabaseReady(): Promise<void> {
  if (getDbDialect() === 'sqlite') {
    getSqliteDb();
    return;
  }
  if (!_pgInitPromise) {
    _pgInitPromise = ensurePgTables(getPgPool()).catch((err) => {
      _pgInitPromise = null;
      throw err;
    });
  }
  await _pgInitPromise;
}

function toSqliteBind(val: unknown): SQLInputValue {
  if (val === undefined || val === null) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (val instanceof Date) return val.getTime();
  if (typeof val === 'number' || typeof val === 'string' || typeof val === 'bigint') {
    return val;
  }
  if (val instanceof Uint8Array) return val;
  return String(val);
}

function ensureSqliteTables(db: DatabaseSync): void {
  if (_sqliteInitialized) return;
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS sf_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'engineer',
      anomaly_threshold REAL NOT NULL DEFAULT 0.65,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sf_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      slug TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Experiment',
      domain TEXT NOT NULL,
      source_label TEXT NOT NULL,
      model_arch TEXT NOT NULL,
      sparkline_kind TEXT NOT NULL DEFAULT 'vibration',
      sample_rate_hz INTEGER NOT NULL DEFAULT 500,
      window_size INTEGER NOT NULL DEFAULT 256,
      hop_size INTEGER NOT NULL DEFAULT 128,
      fft_bins INTEGER NOT NULL DEFAULT 128,
      window_fn TEXT NOT NULL DEFAULT 'Hanning',
      classes_json TEXT NOT NULL,
      fault_description TEXT NOT NULL,
      model_version TEXT NOT NULL DEFAULT 'v1',
      accuracy_pct REAL NOT NULL DEFAULT 96.5,
      endpoint_url TEXT NOT NULL,
      mqtt_input_topic TEXT NOT NULL,
      mqtt_output_topic TEXT NOT NULL,
      nodes_json TEXT NOT NULL,
      edges_json TEXT NOT NULL,
      trained_model_json TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sf_data_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      protocol_type TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Connected',
      endpoint_summary TEXT NOT NULL,
      chips_json TEXT NOT NULL,
      broker_url TEXT NOT NULL,
      client_id TEXT NOT NULL,
      username TEXT NOT NULL DEFAULT '',
      password_enc TEXT NOT NULL DEFAULT '',
      topic_or_register TEXT NOT NULL,
      payload_parser TEXT NOT NULL,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      msg_rate INTEGER NOT NULL DEFAULT 0,
      verified INTEGER NOT NULL DEFAULT 0,
      baud_rate INTEGER,
      slave_id INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sf_deployments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL UNIQUE REFERENCES sf_projects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      api_mode TEXT NOT NULL DEFAULT 'http',
      api_token_hash TEXT NOT NULL,
      api_token_prefix TEXT NOT NULL,
      mqtt_broker TEXT NOT NULL,
      input_topic TEXT NOT NULL,
      output_topic TEXT NOT NULL,
      api_running INTEGER NOT NULL DEFAULT 1,
      mcu_target TEXT NOT NULL DEFAULT 'ESP32-S3',
      quantization TEXT NOT NULL DEFAULT 'INT8 Quantized (CMSIS / ESP-DSP)',
      enable_esp_dsp_fft INTEGER NOT NULL DEFAULT 1,
      dsp_windowing TEXT NOT NULL DEFAULT 'Hanning',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sf_telemetry_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES sf_users(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES sf_projects(id) ON DELETE CASCADE,
      level TEXT NOT NULL DEFAULT 'INFO',
      source TEXT NOT NULL,
      message TEXT NOT NULL,
      is_anomaly INTEGER NOT NULL DEFAULT 0,
      anomaly_score REAL,
      predicted_class TEXT,
      confidence REAL,
      rms REAL,
      kurtosis REAL,
      latency_ms REAL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sf_projects_user ON sf_projects(user_id);
    CREATE INDEX IF NOT EXISTS idx_sf_sources_user ON sf_data_sources(user_id);
    CREATE INDEX IF NOT EXISTS idx_sf_telemetry_proj ON sf_telemetry_logs(project_id, created_at);

    CREATE TABLE IF NOT EXISTS sf_migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);
  _sqliteInitialized = true;
}

export function getSqliteDb(): SqliteRemoteDatabase<typeof sqliteSchema> {
  if (_sqliteDb) return _sqliteDb;
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const dbPath = path.join(dataDir, 'signalflow.db');
  const raw = new DatabaseSync(dbPath);
  ensureSqliteTables(raw);
  _sqliteRaw = raw;

  _sqliteDb = drizzleSqlite(
    async (sql, params, method) => {
      const stmt = _sqliteRaw!.prepare(sql);
      const safeParams = params.map(toSqliteBind);
      if (method === 'run') {
        stmt.run(...safeParams);
        return { rows: [] };
      }
      stmt.setReturnArrays(true);
      if (method === 'get') {
        const row = stmt.get(...safeParams) as unknown[] | undefined;
        return { rows: row ?? [] };
      }
      const rows = stmt.all(...safeParams) as unknown as unknown[][];
      return { rows };
    },
    { schema: sqliteSchema }
  );

  return _sqliteDb;
}
