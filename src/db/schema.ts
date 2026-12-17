import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  pgTable,
  real,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('sf_users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('engineer'),
  anomalyThreshold: real('anomaly_threshold').notNull().default(0.65),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projects = pgTable('sf_projects', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  slug: text('slug').notNull(),
  name: text('name').notNull(),
  status: text('status').notNull().default('Experiment'),
  domain: text('domain').notNull(),
  sourceLabel: text('source_label').notNull(),
  modelArch: text('model_arch').notNull(),
  sparklineKind: text('sparkline_kind').notNull().default('vibration'),
  sampleRateHz: integer('sample_rate_hz').notNull().default(500),
  windowSize: integer('window_size').notNull().default(256),
  hopSize: integer('hop_size').notNull().default(128),
  fftBins: integer('fft_bins').notNull().default(128),
  windowFn: text('window_fn').notNull().default('Hanning'),
  classesJson: text('classes_json').notNull(),
  faultDescription: text('fault_description').notNull(),
  modelVersion: text('model_version').notNull().default('v1'),
  accuracyPct: real('accuracy_pct').notNull().default(96.5),
  endpointUrl: text('endpoint_url').notNull(),
  mqttInputTopic: text('mqtt_input_topic').notNull(),
  mqttOutputTopic: text('mqtt_output_topic').notNull(),
  nodesJson: text('nodes_json').notNull(),
  edgesJson: text('edges_json').notNull(),
  trainedModelJson: text('trained_model_json'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const dataSources = pgTable('sf_data_sources', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  name: text('name').notNull(),
  protocolType: text('protocol_type').notNull(),
  category: text('category').notNull(),
  status: text('status').notNull().default('Connected'),
  endpointSummary: text('endpoint_summary').notNull(),
  chipsJson: text('chips_json').notNull(),
  brokerUrl: text('broker_url').notNull(),
  clientId: text('client_id').notNull(),
  username: text('username').notNull().default(''),
  passwordEnc: text('password_enc').notNull().default(''),
  topicOrRegister: text('topic_or_register').notNull(),
  payloadParser: text('payload_parser').notNull(),
  latencyMs: integer('latency_ms').notNull().default(0),
  msgRate: integer('msg_rate').notNull().default(0),
  verified: boolean('verified').notNull().default(false),
  baudRate: integer('baud_rate'),
  slaveId: integer('slave_id'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const deployments = pgTable('sf_deployments', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  apiMode: text('api_mode').notNull().default('http'),
  apiTokenHash: text('api_token_hash').notNull(),
  apiTokenPrefix: text('api_token_prefix').notNull(),
  mqttBroker: text('mqtt_broker').notNull(),
  inputTopic: text('input_topic').notNull(),
  outputTopic: text('output_topic').notNull(),
  apiRunning: boolean('api_running').notNull().default(true),
  mcuTarget: text('mcu_target').notNull().default('ESP32-S3'),
  quantization: text('quantization').notNull().default('INT8 Quantized (CMSIS / ESP-DSP)'),
  enableEspDspFft: boolean('enable_esp_dsp_fft').notNull().default(true),
  dspWindowing: text('dsp_windowing').notNull().default('Hanning'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const telemetryLogs = pgTable('sf_telemetry_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  level: text('level').notNull().default('INFO'),
  source: text('source').notNull(),
  message: text('message').notNull(),
  isAnomaly: boolean('is_anomaly').notNull().default(false),
  anomalyScore: real('anomaly_score'),
  predictedClass: text('predicted_class'),
  confidence: real('confidence'),
  rms: real('rms'),
  kurtosis: real('kurtosis'),
  latencyMs: real('latency_ms'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many }) => ({
  projects: many(projects),
  dataSources: many(dataSources),
  deployments: many(deployments),
  telemetryLogs: many(telemetryLogs),
}));

export const projectsRelations = relations(projects, ({ one, many }) => ({
  owner: one(users, { fields: [projects.userId], references: [users.id] }),
  deployment: one(deployments, {
    fields: [projects.id],
    references: [deployments.projectId],
  }),
  telemetryLogs: many(telemetryLogs),
}));
