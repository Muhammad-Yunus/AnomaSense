import { and, desc, eq } from 'drizzle-orm';
import { ensureDatabaseReady, getDbDialect, getPgDb, getSqliteDb } from './index.ts';
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { sqliteTable, text as sqliteText, integer as sqliteInt } from 'drizzle-orm/sqlite-core';
import {
  dataSources,
  deployments,
  projects,
  telemetryLogs,
  users,
} from './schema.ts';

const migrationsPg = pgTable('sf_migrations', {
  id: text('id').primaryKey(),
  appliedAt: timestamp('applied_at').defaultNow().notNull(),
});

const migrationsSqlite = sqliteTable('sf_migrations', {
  id: sqliteText('id').primaryKey(),
  appliedAt: sqliteInt('applied_at', { mode: 'timestamp_ms' }).notNull(),
});
import {
  dataSourcesSqlite,
  deploymentsSqlite,
  projectsSqlite,
  telemetryLogsSqlite,
  usersSqlite,
} from './schema.sqlite.ts';
import {
  decryptSecret,
  encryptSecret,
  generateApiToken,
  hashApiToken,
} from '../server/auth.ts';
import { INITIAL_CONNECTIONS_SEED, TWENTY_PRESET_PROJECTS } from '../shared/presetProjects.ts';
import type {
  AuthUser,
  ConnectionCategory,
  ConnectionProtocol,
  ConnectionStatus,
  DataSourceConnection,
  DeploymentConfig,
  LogEntry,
  ProjectItem,
  ProjectStatus,
  SignalDomain,
  SignalFlowEdge,
  SignalFlowNode,
  TelemetrySummary,
  TrainedModelWeights,
  WindowFunction,
} from '../types/signalflow.ts';

function formatRelativeTime(d: Date | number): string {
  const ms = d instanceof Date ? d.getTime() : d;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Updated just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Updated ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `Updated ${days}d ago`;
}

function mapProjectRow(row: typeof projects.$inferSelect | typeof projectsSqlite.$inferSelect): ProjectItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status as ProjectStatus,
    domain: row.domain as SignalDomain,
    sourceLabel: row.sourceLabel,
    modelArch: row.modelArch,
    updatedAt: formatRelativeTime(row.updatedAt),
    sparklineKind: row.sparklineKind,
    sampleRateHz: row.sampleRateHz,
    windowSize: row.windowSize,
    hopSize: row.hopSize,
    fftBins: row.fftBins,
    windowFn: row.windowFn as WindowFunction,
    classes: JSON.parse(row.classesJson) as string[],
    faultDescription: row.faultDescription,
    modelVersion: row.modelVersion,
    accuracyPct: row.accuracyPct,
    endpointUrl: row.endpointUrl,
    mqttInputTopic: row.mqttInputTopic,
    mqttOutputTopic: row.mqttOutputTopic,
    nodes: JSON.parse(row.nodesJson) as SignalFlowNode[],
    edges: JSON.parse(row.edgesJson) as SignalFlowEdge[],
    trainedModel: row.trainedModelJson
      ? (JSON.parse(row.trainedModelJson) as TrainedModelWeights)
      : null,
  };
}

function mapConnectionRow(
  row: typeof dataSources.$inferSelect | typeof dataSourcesSqlite.$inferSelect
): DataSourceConnection {
  return {
    id: row.id,
    name: row.name,
    protocolType: row.protocolType as ConnectionProtocol,
    category: row.category as ConnectionCategory,
    status: row.status as ConnectionStatus,
    endpointSummary: row.endpointSummary,
    chips: JSON.parse(row.chipsJson) as string[],
    brokerUrl: row.brokerUrl,
    clientId: row.clientId,
    username: row.username,
    hasPassword: Boolean(row.passwordEnc),
    topicOrRegister: row.topicOrRegister,
    payloadParser: row.payloadParser,
    latencyMs: row.latencyMs,
    msgRate: row.msgRate,
    verified: Boolean(row.verified),
    baudRate: row.baudRate ?? null,
    slaveId: row.slaveId ?? null,
  };
}

export async function findUserByEmail(email: string) {
  try {
    await ensureDatabaseReady();
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb().select().from(users).where(eq(users.email, email));
      return rows[0] ?? null;
    }
    const rows = await getSqliteDb()
      .select()
      .from(usersSqlite)
      .where(eq(usersSqlite.email, email));
    return rows[0] ?? null;
  } catch (err) {
    console.error('findUserByEmail error:', err);
    throw new Error('Database lookup failed', { cause: err });
  }
}

export async function findUserById(userId: number): Promise<AuthUser | null> {
  try {
    await ensureDatabaseReady();
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb().select().from(users).where(eq(users.id, userId));
      const u = rows[0];
      return u
        ? {
            id: u.id,
            email: u.email,
            name: u.name,
            role: u.role,
            anomalyThreshold: u.anomalyThreshold,
          }
        : null;
    }
    const rows = await getSqliteDb()
      .select()
      .from(usersSqlite)
      .where(eq(usersSqlite.id, userId));
    const u = rows[0];
    return u
      ? {
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role,
          anomalyThreshold: u.anomalyThreshold,
        }
      : null;
  } catch (err) {
    console.error('findUserById error:', err);
    throw new Error('Database lookup failed', { cause: err });
  }
}

export async function updateUserThreshold(userId: number, threshold: number): Promise<void> {
  try {
    if (getDbDialect() === 'postgresql') {
      await getPgDb()
        .update(users)
        .set({ anomalyThreshold: threshold })
        .where(eq(users.id, userId));
      return;
    }
    await getSqliteDb()
      .update(usersSqlite)
      .set({ anomalyThreshold: threshold })
      .where(eq(usersSqlite.id, userId));
  } catch (err) {
    console.error('updateUserThreshold error:', err);
    throw new Error('Database update failed', { cause: err });
  }
}

async function seedUserWorkspaceData(userId: number): Promise<void> {
  const now = new Date();
  if (getDbDialect() === 'postgresql') {
    const projRows = TWENTY_PRESET_PROJECTS.map((preset) => ({
      userId,
      slug: preset.slug,
      name: preset.name,
      status: preset.status,
      domain: preset.domain,
      sourceLabel: preset.sourceLabel,
      modelArch: preset.modelArch,
      sparklineKind: preset.sparklineKind,
      sampleRateHz: preset.sampleRateHz,
      windowSize: preset.windowSize,
      hopSize: preset.hopSize,
      fftBins: preset.fftBins,
      windowFn: preset.windowFn,
      classesJson: JSON.stringify(preset.classes),
      faultDescription: preset.faultDescription,
      modelVersion: preset.modelVersion,
      accuracyPct: 0,
      endpointUrl: `/api/v1/predict/${preset.slug}`,
      mqttInputTopic: preset.mqttInputTopic,
      mqttOutputTopic: preset.mqttOutputTopic,
      nodesJson: JSON.stringify(preset.nodes),
      edgesJson: JSON.stringify(preset.edges),
      trainedModelJson: null,
    }));

    const insertedProjects = await getPgDb()
      .insert(projects)
      .values(projRows)
      .returning({ id: projects.id });

    const depRows = insertedProjects.map((ins, idx) => {
      const preset = TWENTY_PRESET_PROJECTS[idx];
      const tokenInfo = generateApiToken();
      return {
        projectId: ins.id,
        userId,
        apiMode: 'http',
        apiTokenHash: tokenInfo.hash,
        apiTokenPrefix: tokenInfo.prefix,
        mqttBroker: 'mqtts://broker.plant.local:8883',
        inputTopic: preset.mqttInputTopic,
        outputTopic: preset.mqttOutputTopic,
        apiRunning: preset.status === 'Deployed API',
        mcuTarget: 'ESP32-S3',
        quantization: 'INT8 Quantized (CMSIS / ESP-DSP)',
        enableEspDspFft: true,
        dspWindowing: preset.windowFn,
      };
    });
    if (depRows.length > 0) {
      await getPgDb().insert(deployments).values(depRows);
    }

    const connRows = INITIAL_CONNECTIONS_SEED.map((conn) => ({
      userId,
      name: conn.name,
      protocolType: conn.protocolType,
      category: conn.category,
      status: conn.status,
      endpointSummary: conn.endpointSummary,
      chipsJson: JSON.stringify(conn.chips),
      brokerUrl: conn.brokerUrl,
      clientId: conn.clientId,
      username: conn.username,
      passwordEnc: conn.username ? encryptSecret(`${conn.clientId}_secret`) : '',
      topicOrRegister: conn.topicOrRegister,
      payloadParser: conn.payloadParser,
      latencyMs: conn.latencyMs,
      msgRate: conn.msgRate,
      verified: conn.verified,
      baudRate: conn.baudRate ?? null,
      slaveId: conn.slaveId ?? null,
    }));
    if (connRows.length > 0) {
      await getPgDb().insert(dataSources).values(connRows);
    }
    return;
  }

  const projRowsSqlite = TWENTY_PRESET_PROJECTS.map((preset) => ({
    userId,
    slug: preset.slug,
    name: preset.name,
    status: preset.status,
    domain: preset.domain,
    sourceLabel: preset.sourceLabel,
    modelArch: preset.modelArch,
    sparklineKind: preset.sparklineKind,
    sampleRateHz: preset.sampleRateHz,
    windowSize: preset.windowSize,
    hopSize: preset.hopSize,
    fftBins: preset.fftBins,
    windowFn: preset.windowFn,
    classesJson: JSON.stringify(preset.classes),
    faultDescription: preset.faultDescription,
    modelVersion: preset.modelVersion,
    accuracyPct: 0,
    endpointUrl: `/api/v1/predict/${preset.slug}`,
    mqttInputTopic: preset.mqttInputTopic,
    mqttOutputTopic: preset.mqttOutputTopic,
    nodesJson: JSON.stringify(preset.nodes),
    edgesJson: JSON.stringify(preset.edges),
    trainedModelJson: null,
    updatedAt: now,
  }));

  const insertedProjectsSqlite = await getSqliteDb()
    .insert(projectsSqlite)
    .values(projRowsSqlite)
    .returning({ id: projectsSqlite.id });

  const depRowsSqlite = insertedProjectsSqlite.map((ins, idx) => {
    const preset = TWENTY_PRESET_PROJECTS[idx];
    const tokenInfo = generateApiToken();
    return {
      projectId: ins.id,
      userId,
      apiMode: 'http',
      apiTokenHash: tokenInfo.hash,
      apiTokenPrefix: tokenInfo.prefix,
      mqttBroker: 'mqtts://broker.plant.local:8883',
      inputTopic: preset.mqttInputTopic,
      outputTopic: preset.mqttOutputTopic,
      apiRunning: preset.status === 'Deployed API',
      mcuTarget: 'ESP32-S3',
      quantization: 'INT8 Quantized (CMSIS / ESP-DSP)',
      enableEspDspFft: true,
      dspWindowing: preset.windowFn,
      updatedAt: now,
    };
  });
  if (depRowsSqlite.length > 0) {
    await getSqliteDb().insert(deploymentsSqlite).values(depRowsSqlite);
  }

  const connRowsSqlite = INITIAL_CONNECTIONS_SEED.map((conn) => ({
    userId,
    name: conn.name,
    protocolType: conn.protocolType,
    category: conn.category,
    status: conn.status,
    endpointSummary: conn.endpointSummary,
    chipsJson: JSON.stringify(conn.chips),
    brokerUrl: conn.brokerUrl,
    clientId: conn.clientId,
    username: conn.username,
    passwordEnc: conn.username ? encryptSecret(`${conn.clientId}_secret`) : '',
    topicOrRegister: conn.topicOrRegister,
    payloadParser: conn.payloadParser,
    latencyMs: conn.latencyMs,
    msgRate: conn.msgRate,
    verified: conn.verified,
    baudRate: conn.baudRate ?? null,
    slaveId: conn.slaveId ?? null,
    updatedAt: now,
  }));
  if (connRowsSqlite.length > 0) {
    await getSqliteDb().insert(dataSourcesSqlite).values(connRowsSqlite);
  }
}

export async function createUserWithSeedData(
  email: string,
  name: string,
  passwordHash: string
): Promise<AuthUser> {
  try {
    await ensureDatabaseReady();
    const now = new Date();
    let createdUser: AuthUser;

    if (getDbDialect() === 'postgresql') {
      const [u] = await getPgDb()
        .insert(users)
        .values({ email, name, passwordHash, role: 'engineer', anomalyThreshold: 0.65 })
        .returning();
      createdUser = {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        anomalyThreshold: u.anomalyThreshold,
      };
    } else {
      const [u] = await getSqliteDb()
        .insert(usersSqlite)
        .values({
          email,
          name,
          passwordHash,
          role: 'engineer',
          anomalyThreshold: 0.65,
          createdAt: now,
        })
        .returning();
      createdUser = {
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        anomalyThreshold: u.anomalyThreshold,
      };
    }

    await seedUserWorkspaceData(createdUser.id);
    return createdUser;
  } catch (err) {
    console.error('createUserWithSeedData error:', err);
    throw new Error('Failed to initialize user workspace in database', { cause: err });
  }
}

export async function resetUserWorkspace(userId: number): Promise<AuthUser | null> {
  try {
    await ensureDatabaseReady();
    if (getDbDialect() === 'postgresql') {
      await getPgDb().delete(telemetryLogs).where(eq(telemetryLogs.userId, userId));
      await getPgDb().delete(deployments).where(eq(deployments.userId, userId));
      await getPgDb().delete(projects).where(eq(projects.userId, userId));
      await getPgDb().delete(dataSources).where(eq(dataSources.userId, userId));
      await getPgDb()
        .update(users)
        .set({ anomalyThreshold: 0.65 })
        .where(eq(users.id, userId));
    } else {
      await getSqliteDb().delete(telemetryLogsSqlite).where(eq(telemetryLogsSqlite.userId, userId));
      await getSqliteDb().delete(deploymentsSqlite).where(eq(deploymentsSqlite.userId, userId));
      await getSqliteDb().delete(projectsSqlite).where(eq(projectsSqlite.userId, userId));
      await getSqliteDb().delete(dataSourcesSqlite).where(eq(dataSourcesSqlite.userId, userId));
      await getSqliteDb()
        .update(usersSqlite)
        .set({ anomalyThreshold: 0.65 })
        .where(eq(usersSqlite.id, userId));
    }

    await seedUserWorkspaceData(userId);
    return findUserById(userId);
  } catch (err) {
    console.error('resetUserWorkspace error:', err);
    throw new Error('Failed to reset user workspace', { cause: err });
  }
}

export async function deleteUserAccount(userId: number): Promise<boolean> {
  try {
    await ensureDatabaseReady();
    if (getDbDialect() === 'postgresql') {
      const deleted = await getPgDb()
        .delete(users)
        .where(eq(users.id, userId))
        .returning({ id: users.id });
      return deleted.length > 0;
    }
    const deleted = await getSqliteDb()
      .delete(usersSqlite)
      .where(eq(usersSqlite.id, userId))
      .returning({ id: usersSqlite.id });
    return deleted.length > 0;
  } catch (err) {
    console.error('deleteUserAccount error:', err);
    throw new Error('Failed to delete account', { cause: err });
  }
}

export async function runOneTimeAccountWorkspaceReset(migrationId: string): Promise<void> {
  try {
    await ensureDatabaseReady();
    if (getDbDialect() === 'postgresql') {
      const existing = await getPgDb()
        .select()
        .from(migrationsPg)
        .where(eq(migrationsPg.id, migrationId));
      if (existing.length > 0) return;

      const allUsers = await getPgDb().select({ id: users.id }).from(users);
      for (const u of allUsers) {
        await resetUserWorkspace(u.id);
      }
      await getPgDb().insert(migrationsPg).values({ id: migrationId });
      console.log(`[AnomaSense] One-time workspace reset '${migrationId}' applied for ${allUsers.length} account(s).`);
      return;
    }

    const existing = await getSqliteDb()
      .select()
      .from(migrationsSqlite)
      .where(eq(migrationsSqlite.id, migrationId));
    if (existing.length > 0) return;

    const allUsers = await getSqliteDb().select({ id: usersSqlite.id }).from(usersSqlite);
    for (const u of allUsers) {
      await resetUserWorkspace(u.id);
    }
    await getSqliteDb().insert(migrationsSqlite).values({ id: migrationId, appliedAt: new Date() });
    console.log(`[AnomaSense] One-time workspace reset '${migrationId}' applied for ${allUsers.length} account(s).`);
  } catch (err) {
    console.error('runOneTimeAccountWorkspaceReset warning:', err);
  }
}

export async function getUserProjects(userId: number): Promise<ProjectItem[]> {
  try {
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select()
        .from(projects)
        .where(eq(projects.userId, userId))
        .orderBy(projects.id);
      return rows.map(mapProjectRow);
    }
    const rows = await getSqliteDb()
      .select()
      .from(projectsSqlite)
      .where(eq(projectsSqlite.userId, userId))
      .orderBy(projectsSqlite.id);
    return rows.map(mapProjectRow);
  } catch (err) {
    console.error('getUserProjects error:', err);
    throw new Error('Failed to load projects', { cause: err });
  }
}

export async function getUserProjectById(
  userId: number,
  projectId: number
): Promise<ProjectItem | null> {
  try {
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select()
        .from(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
      return rows[0] ? mapProjectRow(rows[0]) : null;
    }
    const rows = await getSqliteDb()
      .select()
      .from(projectsSqlite)
      .where(and(eq(projectsSqlite.id, projectId), eq(projectsSqlite.userId, userId)));
    return rows[0] ? mapProjectRow(rows[0]) : null;
  } catch (err) {
    console.error('getUserProjectById error:', err);
    throw new Error('Failed to load project', { cause: err });
  }
}

export async function getProjectBySlugAndToken(slug: string, rawToken: string): Promise<{
  project: ProjectItem;
  userId: number;
  apiRunning: boolean;
} | null> {
  try {
    const tokenHash = hashApiToken(rawToken);
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select({ proj: projects, dep: deployments })
        .from(projects)
        .innerJoin(deployments, eq(deployments.projectId, projects.id))
        .where(and(eq(projects.slug, slug), eq(deployments.apiTokenHash, tokenHash)));
      const hit = rows[0];
      if (!hit) return null;
      return {
        project: mapProjectRow(hit.proj),
        userId: hit.proj.userId,
        apiRunning: hit.dep.apiRunning,
      };
    }
    const rows = await getSqliteDb()
      .select({ proj: projectsSqlite, dep: deploymentsSqlite })
      .from(projectsSqlite)
      .innerJoin(deploymentsSqlite, eq(deploymentsSqlite.projectId, projectsSqlite.id))
      .where(and(eq(projectsSqlite.slug, slug), eq(deploymentsSqlite.apiTokenHash, tokenHash)));
    const hit = rows[0];
    if (!hit) return null;
    return {
      project: mapProjectRow(hit.proj),
      userId: hit.proj.userId,
      apiRunning: Boolean(hit.dep.apiRunning),
    };
  } catch (err) {
    console.error('getProjectBySlugAndToken error:', err);
    throw new Error('Inference authentication check failed', { cause: err });
  }
}

export async function createUserProject(
  userId: number,
  input: {
    name: string;
    domain: SignalDomain;
    sourceLabel: string;
    modelArch: string;
    nodes: SignalFlowNode[];
    edges: SignalFlowEdge[];
    sampleRateHz?: number;
    windowSize?: number;
    hopSize?: number;
    fftBins?: number;
    windowFn?: WindowFunction;
    classes?: string[];
  }
): Promise<ProjectItem> {
  try {
    const now = new Date();
    const slug = `${input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36)}`;
    const defaultClasses =
      input.domain === 'Biomedical / ECG'
        ? ['Normal (N)', 'Supraventricular (S)', 'Ventricular (V)']
        : input.domain === 'Power & Current'
        ? ['Harmonic Surge', 'Normal Grid', 'Phase Imbalance']
        : input.domain === 'Acoustic & Ultrasonic'
        ? ['Cavitation Burst', 'Normal Flow', 'Valve Chatter']
        : input.domain === 'Thermal & Process'
        ? ['Thermal Runaway', 'Nominal Temp', 'Sensor Drift']
        : input.domain === 'Aerospace & IMU'
        ? ['Rotor Flutter', 'Stable Flight', 'Turbulence']
        : input.domain === 'Structural & Seismic'
        ? ['Resonance Spike', 'Ambient Microtremor', 'Joint Slip']
        : input.domain === 'Hydraulic & Telemetry'
        ? ['Pressure Hammer', 'Nominal Pressure', 'Cavitation Drop']
        : ['Bearing Fault', 'Normal', 'Unbalance'];
    const classes =
      Array.isArray(input.classes) && input.classes.length >= 2
        ? input.classes.map((c) => String(c).trim()).filter(Boolean).slice(0, 6)
        : defaultClasses;

    const sampleRateHz =
      typeof input.sampleRateHz === 'number' && Number.isFinite(input.sampleRateHz)
        ? Math.max(50, Math.min(20000, Math.round(input.sampleRateHz)))
        : 500;
    const windowSize =
      typeof input.windowSize === 'number' && Number.isFinite(input.windowSize)
        ? Math.max(32, Math.min(2048, Math.round(input.windowSize)))
        : 256;
    const hopSize =
      typeof input.hopSize === 'number' && Number.isFinite(input.hopSize)
        ? Math.max(8, Math.min(windowSize, Math.round(input.hopSize)))
        : Math.max(16, Math.round(windowSize / 2));
    const fftBins =
      typeof input.fftBins === 'number' && Number.isFinite(input.fftBins)
        ? Math.max(16, Math.min(1024, Math.round(input.fftBins)))
        : Math.max(32, Math.round(windowSize / 2));
    const windowFn: WindowFunction =
      input.windowFn && ['Hanning', 'Hamming', 'Blackman', 'Rectangular'].includes(input.windowFn)
        ? input.windowFn
        : 'Hanning';

    const sparklineKind =
      input.domain === 'Biomedical / ECG'
        ? 'ecg'
        : input.domain === 'Power & Current'
        ? 'harmonics'
        : 'vibration';

    const tokenInfo = generateApiToken();

    if (getDbDialect() === 'postgresql') {
      const [row] = await getPgDb()
        .insert(projects)
        .values({
          userId,
          slug,
          name: input.name,
          status: 'Experiment',
          domain: input.domain,
          sourceLabel: input.sourceLabel,
          modelArch: input.modelArch,
          sparklineKind,
          sampleRateHz,
          windowSize,
          hopSize,
          fftBins,
          windowFn,
          classesJson: JSON.stringify(classes),
          faultDescription: `${input.domain} Anomaly`,
          modelVersion: 'v1',
          accuracyPct: 0,
          endpointUrl: `/api/v1/predict/${slug}`,
          mqttInputTopic: `sensors/${slug}/in`,
          mqttOutputTopic: `alerts/${slug}/anomaly`,
          nodesJson: JSON.stringify(input.nodes),
          edgesJson: JSON.stringify(input.edges),
        })
        .returning();

      await getPgDb().insert(deployments).values({
        projectId: row.id,
        userId,
        apiMode: 'http',
        apiTokenHash: tokenInfo.hash,
        apiTokenPrefix: tokenInfo.prefix,
        mqttBroker: 'mqtts://broker.plant.local:8883',
        inputTopic: row.mqttInputTopic,
        outputTopic: row.mqttOutputTopic,
        apiRunning: true,
        mcuTarget: 'ESP32-S3',
        quantization: 'INT8 Quantized (CMSIS / ESP-DSP)',
        enableEspDspFft: true,
        dspWindowing: 'Hanning',
      });
      return mapProjectRow(row);
    }

    const [row] = await getSqliteDb()
      .insert(projectsSqlite)
      .values({
        userId,
        slug,
        name: input.name,
        status: 'Experiment',
        domain: input.domain,
        sourceLabel: input.sourceLabel,
        modelArch: input.modelArch,
        sparklineKind,
        sampleRateHz,
        windowSize,
        hopSize,
        fftBins,
        windowFn,
        classesJson: JSON.stringify(classes),
        faultDescription: `${input.domain} Anomaly`,
        modelVersion: 'v1',
        accuracyPct: 0,
        endpointUrl: `/api/v1/predict/${slug}`,
        mqttInputTopic: `sensors/${slug}/in`,
        mqttOutputTopic: `alerts/${slug}/anomaly`,
        nodesJson: JSON.stringify(input.nodes),
        edgesJson: JSON.stringify(input.edges),
        updatedAt: now,
      })
      .returning();

    await getSqliteDb().insert(deploymentsSqlite).values({
      projectId: row.id,
      userId,
      apiMode: 'http',
      apiTokenHash: tokenInfo.hash,
      apiTokenPrefix: tokenInfo.prefix,
      mqttBroker: 'mqtts://broker.plant.local:8883',
      inputTopic: row.mqttInputTopic,
      outputTopic: row.mqttOutputTopic,
      apiRunning: true,
      mcuTarget: 'ESP32-S3',
      quantization: 'INT8 Quantized (CMSIS / ESP-DSP)',
      enableEspDspFft: true,
      dspWindowing: 'Hanning',
      updatedAt: now,
    });
    return mapProjectRow(row);
  } catch (err) {
    console.error('createUserProject error:', err);
    throw new Error('Failed to create project', { cause: err });
  }
}

export async function updateUserProject(
  userId: number,
  projectId: number,
  patch: Partial<{
    nodes: SignalFlowNode[];
    edges: SignalFlowEdge[];
    status: ProjectStatus;
    accuracyPct: number;
    trainedModel: TrainedModelWeights;
    classes: string[];
    windowSize: number;
    hopSize: number;
    fftBins: number;
    windowFn: WindowFunction;
  }>
): Promise<ProjectItem | null> {
  try {
    const now = new Date();
    const values: Record<string, unknown> = { updatedAt: now };
    if (patch.nodes !== undefined) values['nodesJson'] = JSON.stringify(patch.nodes);
    if (patch.edges !== undefined) values['edgesJson'] = JSON.stringify(patch.edges);
    if (patch.status !== undefined) values['status'] = patch.status;
    if (patch.accuracyPct !== undefined) values['accuracyPct'] = patch.accuracyPct;
    if (patch.trainedModel !== undefined)
      values['trainedModelJson'] = JSON.stringify(patch.trainedModel);
    if (Array.isArray(patch.classes) && patch.classes.length >= 2)
      values['classesJson'] = JSON.stringify(
        patch.classes.map((c) => String(c).trim()).filter(Boolean).slice(0, 6)
      );
    if (patch.windowSize !== undefined) values['windowSize'] = patch.windowSize;
    if (patch.hopSize !== undefined) values['hopSize'] = patch.hopSize;
    if (patch.fftBins !== undefined) values['fftBins'] = patch.fftBins;
    if (patch.windowFn !== undefined) values['windowFn'] = patch.windowFn;

    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .update(projects)
        .set(values)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning();
      return rows[0] ? mapProjectRow(rows[0]) : null;
    }
    const rows = await getSqliteDb()
      .update(projectsSqlite)
      .set(values)
      .where(and(eq(projectsSqlite.id, projectId), eq(projectsSqlite.userId, userId)))
      .returning();
    return rows[0] ? mapProjectRow(rows[0]) : null;
  } catch (err) {
    console.error('updateUserProject error:', err);
    throw new Error('Failed to update project', { cause: err });
  }
}

export async function deleteUserProject(userId: number, projectId: number): Promise<boolean> {
  try {
    if (getDbDialect() === 'postgresql') {
      const deleted = await getPgDb()
        .delete(projects)
        .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
        .returning({ id: projects.id });
      return deleted.length > 0;
    }
    const deleted = await getSqliteDb()
      .delete(projectsSqlite)
      .where(and(eq(projectsSqlite.id, projectId), eq(projectsSqlite.userId, userId)))
      .returning({ id: projectsSqlite.id });
    return deleted.length > 0;
  } catch (err) {
    console.error('deleteUserProject error:', err);
    throw new Error('Failed to delete project', { cause: err });
  }
}

// ---------- Data Sources ----------

export async function getUserConnections(userId: number): Promise<DataSourceConnection[]> {
  try {
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select()
        .from(dataSources)
        .where(eq(dataSources.userId, userId))
        .orderBy(dataSources.id);
      return rows.map(mapConnectionRow);
    }
    const rows = await getSqliteDb()
      .select()
      .from(dataSourcesSqlite)
      .where(eq(dataSourcesSqlite.userId, userId))
      .orderBy(dataSourcesSqlite.id);
    return rows.map(mapConnectionRow);
  } catch (err) {
    console.error('getUserConnections error:', err);
    throw new Error('Failed to load connections', { cause: err });
  }
}

export async function createUserConnection(
  userId: number,
  input: Omit<DataSourceConnection, 'id' | 'hasPassword'> & { password?: string }
): Promise<DataSourceConnection> {
  try {
    const now = new Date();
    const passwordEnc = input.password ? encryptSecret(input.password) : '';
    if (getDbDialect() === 'postgresql') {
      const [row] = await getPgDb()
        .insert(dataSources)
        .values({
          userId,
          name: input.name,
          protocolType: input.protocolType,
          category: input.category,
          status: input.status,
          endpointSummary: input.endpointSummary,
          chipsJson: JSON.stringify(input.chips),
          brokerUrl: input.brokerUrl,
          clientId: input.clientId,
          username: input.username,
          passwordEnc,
          topicOrRegister: input.topicOrRegister,
          payloadParser: input.payloadParser,
          latencyMs: input.latencyMs,
          msgRate: input.msgRate,
          verified: input.verified,
          baudRate: input.baudRate ?? null,
          slaveId: input.slaveId ?? null,
        })
        .returning();
      return mapConnectionRow(row);
    }
    const [row] = await getSqliteDb()
      .insert(dataSourcesSqlite)
      .values({
        userId,
        name: input.name,
        protocolType: input.protocolType,
        category: input.category,
        status: input.status,
        endpointSummary: input.endpointSummary,
        chipsJson: JSON.stringify(input.chips),
        brokerUrl: input.brokerUrl,
        clientId: input.clientId,
        username: input.username,
        passwordEnc,
        topicOrRegister: input.topicOrRegister,
        payloadParser: input.payloadParser,
        latencyMs: input.latencyMs,
        msgRate: input.msgRate,
        verified: input.verified,
        baudRate: input.baudRate ?? null,
        slaveId: input.slaveId ?? null,
        updatedAt: now,
      })
      .returning();
    return mapConnectionRow(row);
  } catch (err) {
    console.error('createUserConnection error:', err);
    throw new Error('Failed to create connection', { cause: err });
  }
}

export async function updateUserConnection(
  userId: number,
  connId: number,
  patch: Partial<DataSourceConnection> & { passwordInput?: string }
): Promise<DataSourceConnection | null> {
  try {
    const now = new Date();
    const values: Record<string, unknown> = { updatedAt: now };
    if (patch.name !== undefined) values['name'] = patch.name;
    if (patch.protocolType !== undefined) values['protocolType'] = patch.protocolType;
    if (patch.category !== undefined) values['category'] = patch.category;
    if (patch.status !== undefined) values['status'] = patch.status;
    if (patch.endpointSummary !== undefined) values['endpointSummary'] = patch.endpointSummary;
    if (patch.chips !== undefined) values['chipsJson'] = JSON.stringify(patch.chips);
    if (patch.brokerUrl !== undefined) values['brokerUrl'] = patch.brokerUrl;
    if (patch.clientId !== undefined) values['clientId'] = patch.clientId;
    if (patch.username !== undefined) values['username'] = patch.username;
    if (patch.passwordInput !== undefined && patch.passwordInput.trim().length > 0) {
      values['passwordEnc'] = encryptSecret(patch.passwordInput);
    }
    if (patch.topicOrRegister !== undefined) values['topicOrRegister'] = patch.topicOrRegister;
    if (patch.payloadParser !== undefined) values['payloadParser'] = patch.payloadParser;
    if (patch.latencyMs !== undefined) values['latencyMs'] = patch.latencyMs;
    if (patch.msgRate !== undefined) values['msgRate'] = patch.msgRate;
    if (patch.verified !== undefined) values['verified'] = patch.verified;
    if (patch.baudRate !== undefined) values['baudRate'] = patch.baudRate;
    if (patch.slaveId !== undefined) values['slaveId'] = patch.slaveId;

    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .update(dataSources)
        .set(values)
        .where(and(eq(dataSources.id, connId), eq(dataSources.userId, userId)))
        .returning();
      return rows[0] ? mapConnectionRow(rows[0]) : null;
    }
    const rows = await getSqliteDb()
      .update(dataSourcesSqlite)
      .set(values)
      .where(and(eq(dataSourcesSqlite.id, connId), eq(dataSourcesSqlite.userId, userId)))
      .returning();
    return rows[0] ? mapConnectionRow(rows[0]) : null;
  } catch (err) {
    console.error('updateUserConnection error:', err);
    throw new Error('Failed to update connection', { cause: err });
  }
}

export async function deleteUserConnection(userId: number, connId: number): Promise<boolean> {
  try {
    if (getDbDialect() === 'postgresql') {
      const deleted = await getPgDb()
        .delete(dataSources)
        .where(and(eq(dataSources.id, connId), eq(dataSources.userId, userId)))
        .returning({ id: dataSources.id });
      return deleted.length > 0;
    }
    const deleted = await getSqliteDb()
      .delete(dataSourcesSqlite)
      .where(and(eq(dataSourcesSqlite.id, connId), eq(dataSourcesSqlite.userId, userId)))
      .returning({ id: dataSourcesSqlite.id });
    return deleted.length > 0;
  } catch (err) {
    console.error('deleteUserConnection error:', err);
    throw new Error('Failed to delete connection', { cause: err });
  }
}

export async function getUserConnectionById(
  userId: number,
  connId: number
): Promise<DataSourceConnection | null> {
  try {
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select()
        .from(dataSources)
        .where(and(eq(dataSources.id, connId), eq(dataSources.userId, userId)));
      return rows[0] ? mapConnectionRow(rows[0]) : null;
    }
    const rows = await getSqliteDb()
      .select()
      .from(dataSourcesSqlite)
      .where(and(eq(dataSourcesSqlite.id, connId), eq(dataSourcesSqlite.userId, userId)));
    return rows[0] ? mapConnectionRow(rows[0]) : null;
  } catch (err) {
    console.error('getUserConnectionById error:', err);
    throw new Error('Failed to load connection', { cause: err });
  }
}

export async function getUserConnectionWithSecret(
  userId: number,
  connId: number
): Promise<(DataSourceConnection & { passwordPlain: string }) | null> {
  try {
    const row =
      getDbDialect() === 'postgresql'
        ? (
            await getPgDb()
              .select()
              .from(dataSources)
              .where(and(eq(dataSources.id, connId), eq(dataSources.userId, userId)))
          )[0]
        : (
            await getSqliteDb()
              .select()
              .from(dataSourcesSqlite)
              .where(
                and(eq(dataSourcesSqlite.id, connId), eq(dataSourcesSqlite.userId, userId))
              )
          )[0];
    if (!row) return null;
    return {
      ...mapConnectionRow(row),
      passwordPlain: row.passwordEnc ? decryptSecret(row.passwordEnc) : '',
    };
  } catch (err) {
    console.error('getUserConnectionWithSecret error:', err);
    throw new Error('Failed to load connection credentials', { cause: err });
  }
}

// ---------- Deployments ----------

export async function getDeploymentForProject(
  userId: number,
  projectId: number
): Promise<DeploymentConfig | null> {
  try {
    if (getDbDialect() === 'postgresql') {
      const rows = await getPgDb()
        .select({ dep: deployments, proj: projects })
        .from(deployments)
        .innerJoin(projects, eq(deployments.projectId, projects.id))
        .where(and(eq(deployments.projectId, projectId), eq(deployments.userId, userId)));
      const hit = rows[0];
      if (!hit) return null;
      return {
        projectId: hit.dep.projectId,
        apiMode: hit.dep.apiMode as 'http' | 'mqtt',
        endpointUrl: hit.proj.endpointUrl,
        apiTokenPrefix: hit.dep.apiTokenPrefix,
        mqttBroker: hit.dep.mqttBroker,
        inputTopic: hit.dep.inputTopic,
        outputTopic: hit.dep.outputTopic,
        apiRunning: hit.dep.apiRunning,
        mcuTarget: hit.dep.mcuTarget as 'ESP32' | 'ESP32-S3',
        quantization: hit.dep.quantization as DeploymentConfig['quantization'],
        enableEspDspFft: hit.dep.enableEspDspFft,
        dspWindowing: hit.dep.dspWindowing as WindowFunction,
      };
    }

    const rows = await getSqliteDb()
      .select({ dep: deploymentsSqlite, proj: projectsSqlite })
      .from(deploymentsSqlite)
      .innerJoin(projectsSqlite, eq(deploymentsSqlite.projectId, projectsSqlite.id))
      .where(and(eq(deploymentsSqlite.projectId, projectId), eq(deploymentsSqlite.userId, userId)));
    const hit = rows[0];
    if (!hit) return null;
    return {
      projectId: hit.dep.projectId,
      apiMode: hit.dep.apiMode as 'http' | 'mqtt',
      endpointUrl: hit.proj.endpointUrl,
      apiTokenPrefix: hit.dep.apiTokenPrefix,
      mqttBroker: hit.dep.mqttBroker,
      inputTopic: hit.dep.inputTopic,
      outputTopic: hit.dep.outputTopic,
      apiRunning: Boolean(hit.dep.apiRunning),
      mcuTarget: hit.dep.mcuTarget as 'ESP32' | 'ESP32-S3',
      quantization: hit.dep.quantization as DeploymentConfig['quantization'],
      enableEspDspFft: Boolean(hit.dep.enableEspDspFft),
      dspWindowing: hit.dep.dspWindowing as WindowFunction,
    };
  } catch (err) {
    console.error('getDeploymentForProject error:', err);
    throw new Error('Failed to load deployment config', { cause: err });
  }
}

export async function updateDeploymentForProject(
  userId: number,
  projectId: number,
  patch: Partial<DeploymentConfig> & { rotateToken?: boolean }
): Promise<DeploymentConfig | null> {
  try {
    const now = new Date();
    const values: Record<string, unknown> = { updatedAt: now };
    let newPlaintext: string | undefined;

    if (patch.apiMode !== undefined) values['apiMode'] = patch.apiMode;
    if (patch.mqttBroker !== undefined) values['mqttBroker'] = patch.mqttBroker;
    if (patch.inputTopic !== undefined) values['inputTopic'] = patch.inputTopic;
    if (patch.outputTopic !== undefined) values['outputTopic'] = patch.outputTopic;
    if (patch.apiRunning !== undefined) values['apiRunning'] = patch.apiRunning;
    if (patch.mcuTarget !== undefined) values['mcuTarget'] = patch.mcuTarget;
    if (patch.quantization !== undefined) values['quantization'] = patch.quantization;
    if (patch.enableEspDspFft !== undefined)
      values['enableEspDspFft'] = patch.enableEspDspFft;
    if (patch.dspWindowing !== undefined) values['dspWindowing'] = patch.dspWindowing;
    if (patch.rotateToken) {
      const tok = generateApiToken();
      values['apiTokenHash'] = tok.hash;
      values['apiTokenPrefix'] = tok.prefix;
      newPlaintext = tok.rawToken;
    }

    if (getDbDialect() === 'postgresql') {
      await getPgDb()
        .update(deployments)
        .set(values)
        .where(and(eq(deployments.projectId, projectId), eq(deployments.userId, userId)));
    } else {
      await getSqliteDb()
        .update(deploymentsSqlite)
        .set(values)
        .where(
          and(
            eq(deploymentsSqlite.projectId, projectId),
            eq(deploymentsSqlite.userId, userId)
          )
        );
    }

    const updated = await getDeploymentForProject(userId, projectId);
    if (updated && newPlaintext) {
      updated.plaintextToken = newPlaintext;
    }
    return updated;
  } catch (err) {
    console.error('updateDeploymentForProject error:', err);
    throw new Error('Failed to update deployment config', { cause: err });
  }
}

// ---------- Telemetry Logs & Real Aggregations ----------

export async function insertTelemetryLog(input: {
  userId: number;
  projectId: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  source: string;
  message: string;
  isAnomaly: boolean;
  anomalyScore?: number | null;
  predictedClass?: string | null;
  confidence?: number | null;
  rms?: number | null;
  kurtosis?: number | null;
  latencyMs?: number | null;
}): Promise<LogEntry> {
  try {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    if (getDbDialect() === 'postgresql') {
      const [row] = await getPgDb()
        .insert(telemetryLogs)
        .values({
          userId: input.userId,
          projectId: input.projectId,
          level: input.level,
          source: input.source,
          message: input.message,
          isAnomaly: input.isAnomaly,
          anomalyScore: input.anomalyScore ?? null,
          predictedClass: input.predictedClass ?? null,
          confidence: input.confidence ?? null,
          rms: input.rms ?? null,
          kurtosis: input.kurtosis ?? null,
          latencyMs: input.latencyMs ?? null,
        })
        .returning();
      return {
        id: String(row.id),
        timestamp: ts,
        level: row.level as LogEntry['level'],
        source: row.source,
        message: row.message,
        isAnomaly: row.isAnomaly,
        anomalyScore: row.anomalyScore,
        predictedClass: row.predictedClass,
        confidence: row.confidence,
        latencyMs: row.latencyMs,
        rms: row.rms,
        kurtosis: row.kurtosis,
      };
    }

    const [row] = await getSqliteDb()
      .insert(telemetryLogsSqlite)
      .values({
        userId: input.userId,
        projectId: input.projectId,
        level: input.level,
        source: input.source,
        message: input.message,
        isAnomaly: input.isAnomaly,
        anomalyScore: input.anomalyScore ?? null,
        predictedClass: input.predictedClass ?? null,
        confidence: input.confidence ?? null,
        rms: input.rms ?? null,
        kurtosis: input.kurtosis ?? null,
        latencyMs: input.latencyMs ?? null,
        createdAt: now,
      })
      .returning();

    return {
      id: String(row.id),
      timestamp: ts,
      level: row.level as LogEntry['level'],
      source: row.source,
      message: row.message,
      isAnomaly: Boolean(row.isAnomaly),
      anomalyScore: row.anomalyScore,
      predictedClass: row.predictedClass,
      confidence: row.confidence,
      latencyMs: row.latencyMs,
      rms: row.rms,
      kurtosis: row.kurtosis,
    };
  } catch (err) {
    console.error('insertTelemetryLog error:', err);
    throw new Error('Failed to write telemetry log', { cause: err });
  }
}

export async function getTelemetryForProject(
  userId: number,
  projectId: number
): Promise<{ logs: LogEntry[]; summary: TelemetrySummary }> {
  try {
    const rawRows =
      getDbDialect() === 'postgresql'
        ? await getPgDb()
            .select()
            .from(telemetryLogs)
            .where(
              and(
                eq(telemetryLogs.userId, userId),
                eq(telemetryLogs.projectId, projectId)
              )
            )
            .orderBy(desc(telemetryLogs.id))
            .limit(120)
        : await getSqliteDb()
            .select()
            .from(telemetryLogsSqlite)
            .where(
              and(
                eq(telemetryLogsSqlite.userId, userId),
                eq(telemetryLogsSqlite.projectId, projectId)
              )
            )
            .orderBy(desc(telemetryLogsSqlite.id))
            .limit(120);

    const chronological = [...rawRows].reverse();
    const logs: LogEntry[] = chronological.map((r) => {
      const dt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      return {
        id: String(r.id),
        timestamp: dt.toTimeString().slice(0, 8),
        level: r.level as LogEntry['level'],
        source: r.source,
        message: r.message,
        isAnomaly: Boolean(r.isAnomaly),
        anomalyScore: r.anomalyScore,
        predictedClass: r.predictedClass,
        confidence: r.confidence,
        latencyMs: r.latencyMs,
        rms: r.rms,
        kurtosis: r.kurtosis,
      };
    });

    const inferenceLogs = chronological.filter(
      (r) =>
        r.latencyMs !== null ||
        r.predictedClass !== null ||
        Boolean(r.isAnomaly)
    );
    const totalRequests = inferenceLogs.length;
    const anomalyCount = inferenceLogs.filter((r) => Boolean(r.isAnomaly)).length;
    const errorCount = chronological.filter((r) => r.level === 'ERROR').length;
    const anomalyRatePct =
      totalRequests > 0 ? Number(((anomalyCount / totalRequests) * 100).toFixed(2)) : 0;

    const latencies = inferenceLogs
      .map((r) => r.latencyMs)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      .sort((a, b) => a - b);

    const pctAt = (p: number) => {
      if (latencies.length === 0) return 0;
      const idx = Math.min(latencies.length - 1, Math.floor(p * latencies.length));
      return Number(latencies[idx].toFixed(1));
    };

    const classCounts = new Map<string, number>();
    for (const r of inferenceLogs) {
      if (r.predictedClass) {
        classCounts.set(r.predictedClass, (classCounts.get(r.predictedClass) ?? 0) + 1);
      }
    }
    const classTotal = Math.max(
      1,
      Array.from(classCounts.values()).reduce((a, b) => a + b, 0)
    );
    const classBreakdown = Array.from(classCounts.entries()).map(([label, count]) => ({
      label,
      count,
      pct: Number(((count / classTotal) * 100).toFixed(1)),
    }));

    const recentSeries = inferenceLogs.slice(-28).map((r) => {
      const dt = r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt);
      return {
        timestamp: dt.toTimeString().slice(0, 8),
        msgRate: r.latencyMs ? Math.round(1000 / Math.max(1, r.latencyMs)) : 0,
        latencyMs: r.latencyMs ?? 0,
        anomalyCount: r.isAnomaly ? 1 : 0,
        anomalyScore: Number((r.anomalyScore ?? (r.isAnomaly ? 0.75 : 0.0)).toFixed(3)),
      };
    });

    const avgMsgRate =
      recentSeries.length > 0
        ? Number(
            (
              recentSeries.reduce((a, b) => a + b.msgRate, 0) / recentSeries.length
            ).toFixed(1)
          )
        : 0;

    return {
      logs,
      summary: {
        totalRequests,
        anomalyCount,
        errorCount,
        anomalyRatePct,
        p50LatencyMs: pctAt(0.5),
        p95LatencyMs: pctAt(0.95),
        p99LatencyMs: pctAt(0.99),
        avgMsgRate,
        classBreakdown,
        recentSeries,
      },
    };
  } catch (err) {
    console.error('getTelemetryForProject error:', err);
    throw new Error('Failed to load telemetry', { cause: err });
  }
}

export async function clearTelemetryForProject(
  userId: number,
  projectId: number
): Promise<void> {
  try {
    if (getDbDialect() === 'postgresql') {
      await getPgDb()
        .delete(telemetryLogs)
        .where(
          and(
            eq(telemetryLogs.userId, userId),
            eq(telemetryLogs.projectId, projectId)
          )
        );
      return;
    }
    await getSqliteDb()
      .delete(telemetryLogsSqlite)
      .where(
        and(
          eq(telemetryLogsSqlite.userId, userId),
          eq(telemetryLogsSqlite.projectId, projectId)
        )
      );
  } catch (err) {
    console.error('clearTelemetryForProject error:', err);
    throw new Error('Failed to clear telemetry logs', { cause: err });
  }
}

export async function syncEcgPresetToCsvDataset(): Promise<void> {
  const ecgPreset = TWENTY_PRESET_PROJECTS.find(
    (p) => p.slug === 'ecg-arrhythmia-monitor'
  );
  const ecgConn = INITIAL_CONNECTIONS_SEED.find(
    (c) => c.name === 'MIT_BIH_ECG_Arrhythmia_CSV'
  );
  if (!ecgPreset) return;

  try {
    const now = new Date();
    if (getDbDialect() === 'postgresql') {
      const existingRows = await getPgDb()
        .select()
        .from(projects)
        .where(eq(projects.slug, 'ecg-arrhythmia-monitor'));
      for (const row of existingRows) {
        if (!row.nodesJson.includes('ecg_arrhythmia_timeseries_dataset_83524e50.csv')) {
          await getPgDb()
            .update(projects)
            .set({
              sourceLabel: ecgPreset.sourceLabel,
              sampleRateHz: ecgPreset.sampleRateHz,
              windowSize: ecgPreset.windowSize,
              hopSize: ecgPreset.hopSize,
              fftBins: ecgPreset.fftBins,
              windowFn: ecgPreset.windowFn,
              classesJson: JSON.stringify(ecgPreset.classes),
              faultDescription: ecgPreset.faultDescription,
              nodesJson: JSON.stringify(ecgPreset.nodes),
              edgesJson: JSON.stringify(ecgPreset.edges),
              trainedModelJson: null,
              accuracyPct: 0,
              updatedAt: now,
            })
            .where(eq(projects.id, row.id));
        }
      }
      if (ecgConn) {
        await getPgDb()
          .update(dataSources)
          .set({
            status: ecgConn.status,
            endpointSummary: ecgConn.endpointSummary,
            chipsJson: JSON.stringify(ecgConn.chips),
            brokerUrl: ecgConn.brokerUrl,
            topicOrRegister: ecgConn.topicOrRegister,
            payloadParser: ecgConn.payloadParser,
            latencyMs: ecgConn.latencyMs,
            msgRate: ecgConn.msgRate,
            verified: ecgConn.verified,
            updatedAt: now,
          })
          .where(
            and(
              eq(dataSources.name, 'MIT_BIH_ECG_Arrhythmia_CSV'),
              eq(dataSources.brokerUrl, 'local-upload://select-ecg-csv')
            )
          );
      }
      return;
    }

    const existingRows = await getSqliteDb()
      .select()
      .from(projectsSqlite)
      .where(eq(projectsSqlite.slug, 'ecg-arrhythmia-monitor'));
    for (const row of existingRows) {
      if (!row.nodesJson.includes('ecg_arrhythmia_timeseries_dataset_83524e50.csv')) {
        await getSqliteDb()
          .update(projectsSqlite)
          .set({
            sourceLabel: ecgPreset.sourceLabel,
            sampleRateHz: ecgPreset.sampleRateHz,
            windowSize: ecgPreset.windowSize,
            hopSize: ecgPreset.hopSize,
            fftBins: ecgPreset.fftBins,
            windowFn: ecgPreset.windowFn,
            classesJson: JSON.stringify(ecgPreset.classes),
            faultDescription: ecgPreset.faultDescription,
            nodesJson: JSON.stringify(ecgPreset.nodes),
            edgesJson: JSON.stringify(ecgPreset.edges),
            trainedModelJson: null,
            accuracyPct: 0,
            updatedAt: now,
          })
          .where(eq(projectsSqlite.id, row.id));
      }
    }
    if (ecgConn) {
      await getSqliteDb()
        .update(dataSourcesSqlite)
        .set({
          status: ecgConn.status,
          endpointSummary: ecgConn.endpointSummary,
          chipsJson: JSON.stringify(ecgConn.chips),
          brokerUrl: ecgConn.brokerUrl,
          topicOrRegister: ecgConn.topicOrRegister,
          payloadParser: ecgConn.payloadParser,
          latencyMs: ecgConn.latencyMs,
          msgRate: ecgConn.msgRate,
          verified: ecgConn.verified,
          updatedAt: now,
        })
        .where(
          and(
            eq(dataSourcesSqlite.name, 'MIT_BIH_ECG_Arrhythmia_CSV'),
            eq(dataSourcesSqlite.brokerUrl, 'local-upload://select-ecg-csv')
          )
        );
    }
  } catch (err) {
    console.error('syncEcgPresetToCsvDataset warning:', err);
  }
}

