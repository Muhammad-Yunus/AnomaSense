import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express from 'express';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { ensureDatabaseReady, getDbDialect } from './src/db/index.ts';
import {
  clearTelemetryForProject,
  createUserConnection,
  createUserProject,
  createUserWithSeedData,
  deleteUserAccount,
  deleteUserConnection,
  deleteUserProject,
  findUserByEmail,
  findUserById,
  getDeploymentForProject,
  getProjectBySlugAndToken,
  getTelemetryForProject,
  getUserConnectionById,
  getUserConnections,
  getUserConnectionWithSecret,
  getUserProjectById,
  getUserProjects,
  insertTelemetryLog,
  resetUserWorkspace,
  runOneTimeAccountWorkspaceReset,
  syncEcgPresetToCsvDataset,
  updateDeploymentForProject,
  updateUserConnection,
  updateUserProject,
  updateUserThreshold,
} from './src/db/repository.ts';
import {
  type AuthRequest,
  clearSessionCookie,
  hashPassword,
  requireAuth,
  SESSION_COOKIE_NAME,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './src/server/auth.ts';
import {
  decodeModbusRegisterPayload,
  MqttIngestManager,
  parseIngestedPayload,
  parseRegisterSpec,
  probeMqttBroker,
  SampleRingBufferStore,
} from './src/server/payloadIngestor.ts';
import {
  executePipelineGraph,
  generateCalibratedSineFromNode,
  hasCalibratedSignalGenerator,
  trainPipelineModel,
} from './src/shared/dspEngine.ts';
import { buildPipelineGraphForConfig } from './src/shared/presetProjects.ts';
import type {
  ConnectionCategory,
  ConnectionProtocol,
  LiveSignalFrame,
  ProjectStatus,
  SignalDomain,
  SignalFlowEdge,
  SignalFlowNode,
  WindowFunction,
} from './src/types/signalflow.ts';

dotenv.config();

const PORT = Number(process.env['PORT'] ?? 3000);
const IS_PROD = process.env['NODE_ENV'] === 'production';

function parsePositiveId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 0) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  return (
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  );
}

async function safeValidateWebhookUrl(rawUrl: string): Promise<{ ok: boolean; reason?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL syntax' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http: and https: protocols are allowed' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === '169.254.169.254') {
    return { ok: false, reason: 'Private or local hostnames are blocked for outbound probes' };
  }
  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
    return { ok: false, reason: 'Private IP ranges are blocked for outbound probes' };
  }
  try {
    const resolved = await dns.lookup(host);
    if (isPrivateOrLoopbackIp(resolved.address)) {
      return { ok: false, reason: 'Resolved to private/loopback address' };
    }
  } catch {
    return { ok: false, reason: 'DNS resolution failed for hostname' };
  }
  return { ok: true };
}

// Per-project latest live ingested frame (from real HTTP webhook, Web Serial, CSV, MQTT, or Modbus TCP)
const liveFrameStore = new Map<number, LiveSignalFrame>();
const mqttIngestManager = new MqttIngestManager();
const httpSampleRingStore = new SampleRingBufferStore();

function buildOutboundAuthHeader(username?: string, password?: string): string | undefined {
  if (username && password) {
    return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
  }
  if (password) {
    return password.startsWith('Bearer ') ? password : `Bearer ${password}`;
  }
  return undefined;
}

function isLoopbackOrMetadataIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 127 || (a === 169 && b === 254) || a === 0;
  }
  const lower = ip.toLowerCase();
  return lower === '::1' || lower.startsWith('fe80');
}

async function assertNonLoopbackHost(rawHost: string): Promise<string> {
  const cleanHost = rawHost.trim();
  const lower = cleanHost.toLowerCase();
  if (!cleanHost || lower === 'localhost' || lower.endsWith('.localhost')) {
    throw new Error('Loopback/metadata endpoints are blocked');
  }
  if (net.isIP(cleanHost)) {
    if (isLoopbackOrMetadataIp(cleanHost)) {
      throw new Error('Loopback/metadata endpoints are blocked');
    }
    return cleanHost;
  }
  const resolved = await dns.lookup(cleanHost);
  if (isLoopbackOrMetadataIp(resolved.address)) {
    throw new Error(`Host resolves to blocked loopback/metadata IP (${resolved.address})`);
  }
  return resolved.address;
}

async function readModbusTcpRegisters(opts: {
  host: string;
  port: number;
  unitId: number;
  functionCode?: 3 | 4;
  startRegister: number;
  count: number;
  scale: number;
  format?: string;
}): Promise<number[]> {
  const cleanHost = opts.host.trim();
  if (!cleanHost) throw new Error('Modbus TCP host is not configured');
  const connectHost = await assertNonLoopbackHost(cleanHost);
  const count = Math.max(16, Math.min(125, Math.round(opts.count)));
  const port = Math.max(1, Math.min(65535, Math.round(opts.port)));
  const unitId = Math.max(0, Math.min(255, Math.round(opts.unitId)));
  const fc = opts.functionCode === 4 ? 4 : 3;
  const startReg = Math.max(0, Math.min(65535, Math.round(opts.startRegister)));

  return new Promise<number[]>((resolve, reject) => {
    const socket = net.createConnection({ host: connectHost, port, timeout: 1600 });
    const chunks: Buffer[] = [];
    let settled = false;

    const finish = (err: Error | null, res?: number[]) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(res ?? []);
    };

    socket.once('connect', () => {
      const txId = Math.floor(Math.random() * 65535);
      const adu = Buffer.alloc(12);
      adu.writeUInt16BE(txId, 0);
      adu.writeUInt16BE(0, 2); // Protocol ID = 0 (Modbus)
      adu.writeUInt16BE(6, 4); // Length
      adu.writeUInt8(unitId, 6);
      adu.writeUInt8(fc, 7); // FC 0x03 Holding or FC 0x04 Input Registers
      adu.writeUInt16BE(startReg, 8);
      adu.writeUInt16BE(count, 10);
      socket.write(adu);
    });

    socket.on('data', (chunk) => {
      chunks.push(chunk);
      const buf = Buffer.concat(chunks);
      if (buf.length < 9) return;
      const byteCount = buf.readUInt8(8);
      const respFc = buf.readUInt8(7);
      if (respFc >= 0x80) {
        finish(new Error(`Modbus exception code 0x${byteCount.toString(16)}`));
        return;
      }
      if (buf.length >= 9 + byteCount) {
        const samples = decodeModbusRegisterPayload(buf, byteCount, {
          scale: opts.scale,
          format: opts.format,
        });
        finish(null, samples);
      }
    });

    socket.once('timeout', () => {
      finish(new Error(`Modbus TCP timeout connecting to ${cleanHost}:${port}`));
    });
    socket.once('error', (err) => {
      finish(new Error(`Modbus TCP unreachable (${cleanHost}:${port}): ${err.message}`));
    });
  });
}

async function startServer() {
  try {
    await ensureDatabaseReady();
    await runOneTimeAccountWorkspaceReset('reset_accounts_presets_v2');
    await syncEcgPresetToCsvDataset();
  } catch (err) {
    console.error('Database initialization warning:', err);
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));
  app.use(express.text({ type: ['text/plain', 'text/csv'], limit: '2mb' }));
  app.use(cookieParser());

  app.get('/api/health', async (_req, res) => {
    try {
      await ensureDatabaseReady();
      res.json({ ok: true, dialect: getDbDialect() });
    } catch (err) {
      console.error('Database health check failed:', err);
      res.status(500).json({ ok: false, dialect: getDbDialect(), error: 'Database initialization failed' });
    }
  });

  // ---------- Authentication Routes ----------

  app.post('/api/auth/register', async (req, res) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const name = String(req.body?.name ?? '').trim() || email.split('@')[0] || 'Engineer';
      const password = String(req.body?.password ?? '');

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const existing = await findUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const passwordHash = hashPassword(password);
      const user = await createUserWithSeedData(email, name.slice(0, 64), passwordHash);
      const token = signSessionToken(user.id, user.email);
      setSessionCookie(req, res, token);
      res.status(201).json({ user, token });
    } catch (error) {
      console.error('Register error:', error);
      res.status(500).json({ error: 'Failed to create account.' });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const record = await findUserByEmail(email);
      if (!record || !verifyPassword(password, record.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = signSessionToken(record.id, record.email);
      setSessionCookie(req, res, token);
      res.json({
        user: {
          id: record.id,
          email: record.email,
          name: record.name,
          role: record.role,
          anomalyThreshold: record.anomalyThreshold,
        },
        token,
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Authentication failed.' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    try {
      const authHeader = req.headers.authorization;
      let token = authHeader?.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : undefined;
      if (!token) {
        token = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      }
      if (!token) {
        res.json({ user: null });
        return;
      }
      const payload = verifySessionToken(token);
      if (!payload) {
        res.json({ user: null });
        return;
      }
      const user = await findUserById(payload.uid);
      res.json({ user });
    } catch (error) {
      console.error('Me error:', error);
      res.status(500).json({ error: 'Failed to verify session' });
    }
  });

  app.patch('/api/auth/settings', requireAuth, async (req: AuthRequest, res) => {
    try {
      const raw = Number(req.body?.anomalyThreshold);
      if (!Number.isFinite(raw) || raw < 0.1 || raw > 0.99) {
        res.status(400).json({ error: 'Threshold must be between 0.10 and 0.99.' });
        return;
      }
      await updateUserThreshold(req.authUser!.uid, Number(raw.toFixed(2)));
      const user = await findUserById(req.authUser!.uid);
      res.json({ user });
    } catch (error) {
      console.error('Settings error:', error);
      res.status(500).json({ error: 'Failed to update settings' });
    }
  });

  app.post('/api/auth/reset-workspace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const userProjects = await getUserProjects(uid);
      for (const proj of userProjects) {
        liveFrameStore.delete(proj.id);
        mqttIngestManager.stop(proj.id);
        httpSampleRingStore.clear(proj.id);
      }
      const user = await resetUserWorkspace(uid);
      if (!user) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json({ ok: true, user });
    } catch (error) {
      console.error('Reset workspace error:', error);
      res.status(500).json({ error: 'Failed to reset workspace' });
    }
  });

  app.delete('/api/auth/account', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.authUser!.uid;
      const userProjects = await getUserProjects(uid);
      const deleted = await deleteUserAccount(uid);
      clearSessionCookie(req, res);
      if (!deleted) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      for (const proj of userProjects) {
        liveFrameStore.delete(proj.id);
        mqttIngestManager.stop(proj.id);
        httpSampleRingStore.clear(proj.id);
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete account error:', error);
      res.status(500).json({ error: 'Failed to delete account' });
    }
  });

  // ---------- Projects Routes ----------

  app.get('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await getUserProjects(req.authUser!.uid);
      res.json({ projects: list });
    } catch (error) {
      console.error('Get projects error:', error);
      res.status(500).json({ error: 'Failed to load projects' });
    }
  });

  app.post('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const name = String(req.body?.name ?? '').trim().slice(0, 80);
      const domain = String(req.body?.domain ?? 'Vibration') as SignalDomain;
      const sourceLabel = String(req.body?.sourceLabel ?? 'Modbus TCP').slice(0, 48);
      const modelArch = String(req.body?.modelArch ?? 'Isolation Forest + 1D-CNN').slice(0, 64);

      if (!name) {
        res.status(400).json({ error: 'Project name is required' });
        return;
      }

      const hasExplicitGraph =
        Array.isArray(req.body?.nodes) &&
        req.body.nodes.length > 0 &&
        Array.isArray(req.body?.edges);

      const generated = hasExplicitGraph
        ? null
        : buildPipelineGraphForConfig({
            domain,
            sourceLabel,
            modelArch,
            sampleRateHz: typeof req.body?.sampleRateHz === 'number' ? req.body.sampleRateHz : undefined,
            windowSize: typeof req.body?.windowSize === 'number' ? req.body.windowSize : undefined,
            hopSize: typeof req.body?.hopSize === 'number' ? req.body.hopSize : undefined,
            fftBins: typeof req.body?.fftBins === 'number' ? req.body.fftBins : undefined,
            windowFn: typeof req.body?.windowFn === 'string' ? (req.body.windowFn as WindowFunction) : undefined,
          });

      const nodes: SignalFlowNode[] = hasExplicitGraph ? req.body.nodes : generated!.nodes;
      const edges: SignalFlowEdge[] = hasExplicitGraph ? req.body.edges : generated!.edges;

      const created = await createUserProject(req.authUser!.uid, {
        name,
        domain,
        sourceLabel,
        modelArch,
        nodes,
        edges,
        sampleRateHz:
          typeof req.body?.sampleRateHz === 'number'
            ? req.body.sampleRateHz
            : generated?.sampleRateHz,
        windowSize:
          typeof req.body?.windowSize === 'number'
            ? req.body.windowSize
            : generated?.windowSize,
        hopSize:
          typeof req.body?.hopSize === 'number'
            ? req.body.hopSize
            : generated?.hopSize,
        fftBins:
          typeof req.body?.fftBins === 'number'
            ? req.body.fftBins
            : generated?.fftBins,
        windowFn:
          typeof req.body?.windowFn === 'string'
            ? (req.body.windowFn as WindowFunction)
            : generated?.windowFn,
        classes: Array.isArray(req.body?.classes) ? req.body.classes : undefined,
      });
      res.status(201).json({ project: created });
    } catch (error) {
      console.error('Create project error:', error);
      res.status(500).json({ error: 'Failed to create project' });
    }
  });

  app.patch('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }

      const patch: Record<string, unknown> = {};
      if (Array.isArray(req.body?.nodes)) patch['nodes'] = req.body.nodes;
      if (Array.isArray(req.body?.edges)) patch['edges'] = req.body.edges;
      if (typeof req.body?.status === 'string') patch['status'] = req.body.status as ProjectStatus;
      if (typeof req.body?.windowSize === 'number' && Number.isFinite(req.body.windowSize)) {
        patch['windowSize'] = Math.max(16, Math.min(4096, Math.round(req.body.windowSize)));
      }
      if (typeof req.body?.hopSize === 'number' && Number.isFinite(req.body.hopSize)) {
        patch['hopSize'] = Math.max(8, Math.min(4096, Math.round(req.body.hopSize)));
      }
      if (typeof req.body?.fftBins === 'number' && Number.isFinite(req.body.fftBins)) {
        patch['fftBins'] = Math.max(16, Math.min(2048, Math.round(req.body.fftBins)));
      }
      if (
        typeof req.body?.windowFn === 'string' &&
        ['Hanning', 'Hamming', 'Blackman', 'Rectangular'].includes(req.body.windowFn)
      ) {
        patch['windowFn'] = req.body.windowFn as WindowFunction;
      }

      const updated = await updateUserProject(req.authUser!.uid, projectId, patch);
      if (!updated) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      res.json({ project: updated });
    } catch (error) {
      console.error('Update project error:', error);
      res.status(500).json({ error: 'Failed to update project' });
    }
  });

  app.delete('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const deleted = await deleteUserProject(req.authUser!.uid, projectId);
      if (!deleted) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      liveFrameStore.delete(projectId);
      mqttIngestManager.stop(projectId);
      httpSampleRingStore.clear(projectId);
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete project error:', error);
      res.status(500).json({ error: 'Failed to delete project' });
    }
  });

  // Real server-side pipeline calibration & training
  app.post('/api/projects/:id/train', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const customWindows = Array.isArray(req.body?.windows)
        ? (req.body.windows as number[][])
        : undefined;
      const windowLabels = Array.isArray(req.body?.windowLabels)
        ? (req.body.windowLabels as unknown[]).map((v) => String(v ?? '').trim())
        : undefined;

      const t0 = performance.now();
      let result: ReturnType<typeof trainPipelineModel>;
      try {
        result = trainPipelineModel(project, customWindows, windowLabels);
      } catch (calErr) {
        res.status(422).json({
          error:
            calErr instanceof Error
              ? calErr.message
              : 'Calibration requires real training windows.',
          code: 'MISSING_TRAINING_DATA',
        });
        return;
      }
      const trainLatencyMs = Math.max(0.2, Number((performance.now() - t0).toFixed(2)));

      const { trainedModel, accuracyPct, trainedClasses } = result;
      const updated = await updateUserProject(req.authUser!.uid, projectId, {
        trainedModel,
        accuracyPct,
        classes:
          Array.isArray(trainedClasses) && trainedClasses.length >= 2
            ? trainedClasses
            : undefined,
      });

      const activeClasses = updated?.classes ?? project.classes;
      const normalClass =
        activeClasses.find((c) =>
          /normal|nominal|baseline|healthy|smooth|interictal|good/i.test(c)
        ) ??
        activeClasses[0] ??
        'Normal';

      const log = await insertTelemetryLog({
        userId: req.authUser!.uid,
        projectId,
        level: 'INFO',
        source: 'Trainer',
        message: `Calibrated ${project.modelArch} on ${trainedModel.sampleWindowsCount} windows | CV Accuracy: ${accuracyPct}% | Baseline RMS: ${trainedModel.baselineRms} | Time: ${trainLatencyMs} ms`,
        isAnomaly: false,
        anomalyScore: null,
        predictedClass: normalClass,
        confidence: accuracyPct,
        rms: trainedModel.baselineRms,
        kurtosis: trainedModel.baselineKurtosis,
        latencyMs: trainLatencyMs,
      });

      res.json({ project: updated, log });
    } catch (error) {
      console.error('Train project error:', error);
      res.status(500).json({ error: 'Training failed' });
    }
  });

  // Poll latest real ingested frame (from external HTTP /api/v1/predict/:slug, MQTT broker, or hardware push)
  app.get('/api/projects/:id/live-frame', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      res.json({
        frame: liveFrameStore.get(projectId) ?? null,
        mqttStatus: mqttIngestManager.getStatus(projectId),
      });
    } catch (error) {
      console.error('Live frame poll error:', error);
      res.status(500).json({ error: 'Failed to load live frame' });
    }
  });

  // Start real backend MQTT subscriber for mqtt_sub pipelines
  app.post('/api/projects/:id/ingest/mqtt/start', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const mqttNode = project.nodes.find((n) => n.data.blockId === 'mqtt_sub');
      const linkedConnId = Number(req.body?.connectionId ?? mqttNode?.data.params?.connectionId ?? 0);
      const linkedConn =
        Number.isInteger(linkedConnId) && linkedConnId > 0
          ? await getUserConnectionWithSecret(req.authUser!.uid, linkedConnId)
          : null;

      const brokerUrl = String(
        req.body?.brokerUrl ??
          linkedConn?.brokerUrl ??
          mqttNode?.data.params?.brokerUrl ??
          ''
      ).trim();

      if (!brokerUrl) {
        res.status(422).json({
          error:
            'No MQTT broker URL configured. Link an MQTT Broker connection in Node Properties or enter brokerUrl (e.g. mqtts://broker.example.com:8883).',
          code: 'NO_MQTT_BROKER',
        });
        return;
      }

      const mqttLower = brokerUrl.toLowerCase();
      if (!/^(mqtts?|wss?):\/\//.test(mqttLower)) {
        res.status(422).json({
          error: 'MQTT brokerUrl must start with mqtt://, mqtts://, ws://, or wss://',
          code: 'INVALID_MQTT_SCHEME',
        });
        return;
      }
      const mqttHost = brokerUrl
        .replace(/^(mqtts?|wss?):\/\//i, '')
        .split('/')[0]
        .split(':')[0];
      try {
        await assertNonLoopbackHost(mqttHost);
      } catch (ssrfErr) {
        res.status(422).json({
          error: ssrfErr instanceof Error ? ssrfErr.message : 'MQTT broker host blocked by SSRF guard',
          code: 'MQTT_BLOCKED',
        });
        return;
      }

      const topic = String(
        req.body?.topic ??
          linkedConn?.topicOrRegister ??
          mqttNode?.data.params?.topic ??
          project.mqttInputTopic
      ).trim();
      const qosRaw = Number(mqttNode?.data.params?.qos ?? 1);
      const qos: 0 | 1 | 2 = qosRaw === 0 ? 0 : qosRaw === 2 ? 2 : 1;
      const threshold =
        typeof req.body?.threshold === 'number' ? req.body.threshold : undefined;
      let frameSeq = 0;

      const started = mqttIngestManager.start({
        projectId,
        brokerUrl,
        topic,
        qos,
        clientId: String(mqttNode?.data.params?.clientId ?? linkedConn?.clientId ?? '').trim() || undefined,
        username: linkedConn?.username || undefined,
        password: linkedConn?.passwordPlain || undefined,
        payloadParser: linkedConn?.payloadParser,
        windowSize: project.windowSize,
        onWindow: async ({ samples, ch1, ch3, topic: msgTopic }) => {
          try {
            const latestProject = (await getUserProjectById(req.authUser!.uid, projectId)) ?? project;
            const frame = executePipelineGraph({
              project: latestProject,
              rawSignal: samples,
              ch1,
              ch2: samples,
              ch3,
              frameNumber: ++frameSeq,
              prevHistory: liveFrameStore.get(projectId)?.anomalyHistory ?? [],
              thresholdOverride: threshold,
            });
            liveFrameStore.set(projectId, frame);
            await insertTelemetryLog({
              userId: req.authUser!.uid,
              projectId,
              level: frame.isAnomaly ? 'WARN' : 'INFO',
              source: frame.isAnomaly ? 'Anomaly' : 'MQTT Sub',
              message: `MQTT [${msgTopic}] (${samples.length} pts) | Score: ${frame.anomalyScore} | Class: ${frame.predictedClass} (${frame.confidence}%) | Latency: ${frame.latencyMs} ms`,
              isAnomaly: frame.isAnomaly,
              anomalyScore: frame.anomalyScore,
              predictedClass: frame.predictedClass,
              confidence: frame.confidence,
              rms: frame.rms,
              kurtosis: frame.kurtosis,
              latencyMs: frame.latencyMs,
            });
          } catch (err) {
            console.error('MQTT message processing error:', err);
          }
        },
        onError: (errMsg) => {
          void insertTelemetryLog({
            userId: req.authUser!.uid,
            projectId,
            level: 'ERROR',
            source: 'MQTT Sub',
            message: `MQTT broker error: ${errMsg}`,
            isAnomaly: false,
          }).catch(() => {});
        },
      });

      res.json({ ok: true, ...started, status: mqttIngestManager.getStatus(projectId) });
    } catch (error) {
      console.error('Start MQTT ingest error:', error);
      res.status(500).json({ error: 'Failed to start MQTT subscriber' });
    }
  });

  app.post('/api/projects/:id/ingest/mqtt/stop', requireAuth, async (req: AuthRequest, res) => {
    const projectId = parsePositiveId(req.params['id']);
    if (!projectId) {
      res.status(400).json({ error: 'Invalid project ID' });
      return;
    }
    const project = await getUserProjectById(req.authUser!.uid, projectId);
    if (!project) {
      res.status(404).json({ error: 'Project not found' });
      return;
    }
    mqttIngestManager.stop(projectId);
    res.json({ ok: true });
  });

  // Real server-side pipeline frame execution & telemetry persistence (ZERO dummy fallback)
  app.post('/api/projects/:id/run-frame', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['id']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const frameNumber = Number(req.body?.frameNumber ?? 1);
      const prevHistory = Array.isArray(req.body?.prevHistory)
        ? (req.body.prevHistory as number[]).slice(-30)
        : [];
      const thresholdOverride =
        typeof req.body?.threshold === 'number' ? req.body.threshold : undefined;
      const forceAnomaly =
        typeof req.body?.forceAnomaly === 'boolean' ? req.body.forceAnomaly : false;

      let ch1: number[] | undefined;
      let ch2: number[];
      let ch3: number[] | undefined;
      let signalOrigin = 'Sample Array';

      const validNumArray = (arr: unknown): arr is number[] =>
        Array.isArray(arr) &&
        arr.length >= 16 &&
        arr.every((v) => typeof v === 'number' && Number.isFinite(v));

      if (validNumArray(req.body?.samples)) {
        ch2 = req.body.samples.slice(0, 512);
        if (validNumArray(req.body?.ch1)) ch1 = req.body.ch1.slice(0, 512);
        if (validNumArray(req.body?.ch3)) ch3 = req.body.ch3.slice(0, 512);
        signalOrigin = String(req.body?.sourceKind ?? 'Hardware/CSV Stream');
      } else {
        const modbusNode = project.nodes.find((n) => n.data.blockId === 'modbus_tcp');
        const httpNode = project.nodes.find((n) => n.data.blockId === 'http_ingest');
        const opcNode = project.nodes.find((n) => n.data.blockId === 'opc_ua');

        const modbusConnId = Number(modbusNode?.data.params?.connectionId ?? 0);
        const modbusConn =
          modbusNode && Number.isInteger(modbusConnId) && modbusConnId > 0
            ? await getUserConnectionWithSecret(req.authUser!.uid, modbusConnId)
            : null;
        const modbusHostRaw = String(
          req.body?.modbusHost ??
            modbusConn?.brokerUrl ??
            modbusNode?.data.params?.host ??
            ''
        ).trim();
        const [mbHostParsed, mbPortParsed] = modbusHostRaw.replace(/^(modbus|tcp):\/\//i, '').split(':');

        const httpConnId = Number(httpNode?.data.params?.connectionId ?? 0);
        const httpConn =
          httpNode && Number.isInteger(httpConnId) && httpConnId > 0
            ? await getUserConnectionWithSecret(req.authUser!.uid, httpConnId)
            : null;
        const httpPollUrl = String(
          req.body?.pollUrl ?? httpNode?.data.params?.pollUrl ?? httpConn?.brokerUrl ?? ''
        ).trim();

        const opcUrl = String(
          req.body?.endpointUrl ?? opcNode?.data.params?.endpointUrl ?? ''
        ).trim();

        if (modbusNode && mbHostParsed) {
          try {
            const regSpec = modbusConn?.topicOrRegister
              ? parseRegisterSpec(modbusConn.topicOrRegister)
              : null;
            const fcParam = Number(modbusNode.data.params?.functionCode ?? regSpec?.functionCode ?? 3);
            ch2 = await readModbusTcpRegisters({
              host: mbHostParsed,
              port: Number(req.body?.modbusPort ?? mbPortParsed ?? modbusNode.data.params?.port ?? 502),
              unitId: Number(req.body?.slaveId ?? modbusConn?.slaveId ?? modbusNode.data.params?.slaveId ?? 1),
              functionCode: fcParam === 4 ? 4 : 3,
              startRegister: Number(modbusNode.data.params?.startRegister ?? regSpec?.startRegister ?? 0),
              count: Number(modbusNode.data.params?.registerCount ?? regSpec?.registerCount ?? 32),
              scale: Number(modbusNode.data.params?.scale ?? 0.01),
              format: String(modbusNode.data.params?.format ?? modbusConn?.payloadParser ?? 'int16'),
            });
            signalOrigin = `Modbus TCP (${mbHostParsed})`;
          } catch (mbErr) {
            res.status(422).json({
              error:
                mbErr instanceof Error
                  ? mbErr.message
                  : 'Modbus TCP device unreachable',
              code: 'MODBUS_UNREACHABLE',
            });
            return;
          }
        } else if (httpNode && httpPollUrl) {
          const check = await safeValidateWebhookUrl(httpPollUrl);
          if (!check.ok) {
            res.status(422).json({
              error: check.reason ?? 'HTTP poll URL failed SSRF validation',
              code: 'HTTP_POLL_BLOCKED',
            });
            return;
          }
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 3000);
            const headers: Record<string, string> = { Accept: 'application/json, text/plain, text/csv' };
            const authHeader = buildOutboundAuthHeader(httpConn?.username, httpConn?.passwordPlain);
            if (authHeader) headers['Authorization'] = authHeader;
            const resp = await fetch(httpPollUrl, { method: 'GET', headers, signal: ctrl.signal });
            clearTimeout(timer);
            if (!resp.ok) {
              res.status(422).json({ error: `HTTP source returned status ${resp.status}`, code: 'HTTP_POLL_ERROR' });
              return;
            }
            const ct = resp.headers.get('content-type') ?? '';
            const rawText = await resp.text();
            const parsed = parseIngestedPayload(rawText, ct, httpConn?.payloadParser);
            if (parsed.samples.length < 16) {
              res.status(422).json({
                error: `HTTP endpoint returned ${parsed.samples.length} samples (requires >= 16 numeric samples).`,
                code: 'HTTP_INSUFFICIENT_SAMPLES',
              });
              return;
            }
            ch2 = parsed.samples.slice(0, 512);
            ch1 = parsed.ch1?.slice(0, 512);
            ch3 = parsed.ch3?.slice(0, 512);
            signalOrigin = `HTTP Poll (${new URL(httpPollUrl).hostname})`;
          } catch (httpErr) {
            res.status(422).json({
              error: httpErr instanceof Error ? httpErr.message : 'Failed to fetch HTTP signal source',
              code: 'HTTP_POLL_FAILED',
            });
            return;
          }
        } else if (opcNode && opcUrl) {
          if (opcUrl.startsWith('http://') || opcUrl.startsWith('https://')) {
            const check = await safeValidateWebhookUrl(opcUrl);
            if (!check.ok) {
              res.status(422).json({ error: check.reason ?? 'OPC-UA bridge URL blocked', code: 'OPCUA_BLOCKED' });
              return;
            }
            try {
              const nodeId = encodeURIComponent(String(opcNode.data.params?.nodeId ?? 'ns=2;s=Telemetry'));
              const joiner = opcUrl.includes('?') ? '&' : '?';
              const target = opcUrl.includes('nodeId=') ? opcUrl : `${opcUrl}${joiner}nodeId=${nodeId}`;
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 3000);
              const resp = await fetch(target, { signal: ctrl.signal });
              clearTimeout(timer);
              const parsed = parseIngestedPayload(await resp.text(), resp.headers.get('content-type') ?? '');
              if (parsed.samples.length < 16) {
                res.status(422).json({
                  error: 'OPC-UA REST gateway returned fewer than 16 numeric samples.',
                  code: 'OPCUA_INSUFFICIENT_SAMPLES',
                });
                return;
              }
              ch2 = parsed.samples.slice(0, 512);
              ch1 = parsed.ch1?.slice(0, 512);
              ch3 = parsed.ch3?.slice(0, 512);
              signalOrigin = `OPC-UA Bridge (${new URL(opcUrl).hostname})`;
            } catch (err) {
              res.status(422).json({
                error: err instanceof Error ? err.message : 'OPC-UA bridge unreachable',
                code: 'OPCUA_UNREACHABLE',
              });
              return;
            }
          } else {
            res.status(422).json({
              error:
                'Direct binary opc.tcp:// requires an OPC-UA REST/MQTT gateway URL (http(s)://...) in endpointUrl or pushing frames to /api/v1/predict/:slug.',
              code: 'OPCUA_REQUIRES_GATEWAY',
            });
            return;
          }
        } else if (hasCalibratedSignalGenerator(project)) {
          ch2 = generateCalibratedSineFromNode(project, frameNumber, forceAnomaly);
          signalOrigin = 'Calibrated Signal Gen';
        } else {
          res.status(422).json({
            error:
              'No live signal source active. Connect Web Serial/RS485, configure a reachable Modbus TCP/MQTT/HTTP source, upload a CSV waveform, POST samples to the API, or add the Calibrated Signal Gen block.',
            code: 'NO_LIVE_SIGNAL',
          });
          return;
        }
      }

      const frame = executePipelineGraph({
        project,
        rawSignal: ch2,
        ch1,
        ch2,
        ch3,
        frameNumber,
        prevHistory,
        thresholdOverride,
      });

      liveFrameStore.set(projectId, frame);

      const persistLog = Boolean(req.body?.persistLog ?? true);
      const groundTruthLabel =
        typeof req.body?.groundTruthLabel === 'string' && req.body.groundTruthLabel.trim()
          ? req.body.groundTruthLabel.trim()
          : '';
      const truthSuffix = groundTruthLabel ? ` | True: ${groundTruthLabel}` : '';
      let logEntry = null;
      if (persistLog) {
        logEntry = await insertTelemetryLog({
          userId: req.authUser!.uid,
          projectId,
          level: frame.isAnomaly ? 'WARN' : 'INFO',
          source: frame.isAnomaly ? 'Anomaly' : signalOrigin,
          message: frame.isAnomaly
            ? `Anomaly score: ${frame.anomalyScore} [CRITICAL] | Prediction: ${frame.predictedClass} (${frame.confidence}%)${truthSuffix} | RMS: ${frame.rms} | Kurtosis: ${frame.kurtosis} | Latency: ${frame.latencyMs} ms`
            : `Window ${ch2.length} (${signalOrigin}) | RMS: ${frame.rms} | Kurtosis: ${frame.kurtosis} | Score: ${frame.anomalyScore} | Prediction: ${frame.predictedClass} (${frame.confidence}%)${truthSuffix} | Latency: ${frame.latencyMs} ms`,
          isAnomaly: frame.isAnomaly,
          anomalyScore: frame.anomalyScore,
          predictedClass: frame.predictedClass,
          confidence: frame.confidence,
          rms: frame.rms,
          kurtosis: frame.kurtosis,
          latencyMs: frame.latencyMs,
        });
      }

      res.json({ frame, log: logEntry, signalOrigin });
    } catch (error) {
      console.error('Run frame error:', error);
      res.status(500).json({ error: 'Pipeline execution failed' });
    }
  });

  // ---------- Public Deployed HTTP Inference Endpoint (JSON / Multi-Channel / CSV / Incremental) ----------

  const handlePublicPredict = async (req: express.Request, res: express.Response) => {
    try {
      const slug = String(req.params['slug'] ?? '').trim();
      const authHeader = req.headers.authorization;
      const apiKeyHeader = req.headers['x-api-key'];
      const queryTok =
        typeof req.query['token'] === 'string'
          ? req.query['token']
          : typeof req.query['api_key'] === 'string'
          ? req.query['api_key']
          : '';

      let token = '';
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice('Bearer '.length).trim();
      } else if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim()) {
        token = apiKeyHeader.trim();
      } else if (queryTok.trim()) {
        token = queryTok.trim();
      }

      if (!token) {
        res.status(401).json({
          error: 'Missing API token. Provide Authorization: Bearer <token>, X-API-Key header, or ?token=.',
        });
        return;
      }

      const hit = await getProjectBySlugAndToken(slug, token);
      if (!hit) {
        res.status(401).json({ error: 'Invalid API token or project slug' });
        return;
      }
      if (!hit.apiRunning) {
        res.status(503).json({ error: 'Deployed API service is currently paused' });
        return;
      }

      const parserHint =
        typeof req.headers['x-payload-parser'] === 'string'
          ? req.headers['x-payload-parser']
          : typeof req.query['parser'] === 'string'
          ? req.query['parser']
          : undefined;
      const parsed = parseIngestedPayload(req.body, req.headers['content-type'], parserHint);

      let ch2 = parsed.samples;
      let ch1 = parsed.ch1;
      let ch3 = parsed.ch3;
      const maxWin = Math.max(64, Math.min(512, hit.project.windowSize));

      if (parsed.singleTuple) {
        const bufState = httpSampleRingStore.appendTuple(hit.project.id, parsed.singleTuple, maxWin);
        if (bufState.samples.length < 16) {
          res.status(202).json({
            buffered: true,
            buffered_count: bufState.samples.length,
            required: 16,
          });
          return;
        }
        ch2 = bufState.samples;
        ch1 = bufState.ch1;
        ch3 = bufState.ch3;
      } else if (ch2.length > 0 && ch2.length < 16) {
        const bufState = httpSampleRingStore.appendBatch(hit.project.id, parsed, maxWin);
        if (bufState.samples.length < 16) {
          res.status(202).json({
            buffered: true,
            buffered_count: bufState.samples.length,
            required: 16,
          });
          return;
        }
        ch2 = bufState.samples;
        ch1 = bufState.ch1;
        ch3 = bufState.ch3;
      }

      if (ch2.length < 16) {
        res.status(400).json({
          error:
            'No valid numeric waveform found. Send JSON { samples/data/values/ch2: number[] }, { value }, { accel: [x,y,z] }, or CSV/NDJSON text.',
        });
        return;
      }

      const frame = executePipelineGraph({
        project: hit.project,
        rawSignal: ch2.slice(0, 1024),
        ch1: ch1?.slice(0, 1024),
        ch2: ch2.slice(0, 1024),
        ch3: ch3?.slice(0, 1024),
        frameNumber: Math.floor(Date.now() / 1000),
        prevHistory: liveFrameStore.get(hit.project.id)?.anomalyHistory ?? [],
      });

      liveFrameStore.set(hit.project.id, frame);

      await insertTelemetryLog({
        userId: hit.userId,
        projectId: hit.project.id,
        level: frame.isAnomaly ? 'WARN' : 'INFO',
        source: 'HTTP API',
        message: `POST ${req.path} (${ch2.length} samples) -> score=${frame.anomalyScore}, class=${frame.predictedClass} (${frame.confidence}%)`,
        isAnomaly: frame.isAnomaly,
        anomalyScore: frame.anomalyScore,
        predictedClass: frame.predictedClass,
        confidence: frame.confidence,
        rms: frame.rms,
        kurtosis: frame.kurtosis,
        latencyMs: frame.latencyMs,
      });

      res.json({
        timestamp: new Date().toISOString(),
        project: hit.project.name,
        anomaly_score: frame.anomalyScore,
        is_anomaly: frame.isAnomaly,
        class: frame.predictedClass,
        confidence: Number((frame.confidence / 100).toFixed(3)),
        features: frame.features,
        executed_blocks: frame.executedBlocks,
        latency_ms: frame.latencyMs,
      });
    } catch (error) {
      console.error('Public predict error:', error);
      res.status(500).json({ error: 'Inference execution error' });
    }
  };

  app.post('/api/v1/predict/:slug', handlePublicPredict);
  app.post('/api/v1/ingest/:slug', handlePublicPredict);

  // ---------- Data Sources Routes ----------

  app.get('/api/connections', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await getUserConnections(req.authUser!.uid);
      res.json({ connections: list });
    } catch (error) {
      console.error('Get connections error:', error);
      res.status(500).json({ error: 'Failed to load data sources' });
    }
  });

  app.post('/api/connections', requireAuth, async (req: AuthRequest, res) => {
    try {
      const name = String(req.body?.name ?? '').trim().slice(0, 80);
      const protocolType = String(req.body?.protocolType ?? 'Modbus TCP') as ConnectionProtocol;
      const category = String(req.body?.category ?? 'Modbus RTU/TCP') as ConnectionCategory;
      const brokerUrl = String(req.body?.brokerUrl ?? '').trim().slice(0, 240);
      const topicOrRegister = String(req.body?.topicOrRegister ?? '').trim().slice(0, 120);

      if (!name || !brokerUrl) {
        res.status(400).json({ error: 'Connection name and endpoint URL are required' });
        return;
      }

      const defaultParserByProtocol: Record<ConnectionProtocol, string> = {
        'Modbus TCP': 'Int16 BigEndian Scale 0.01',
        'Modbus RTU': 'UInt16 Modbus RTU CRC16',
        'MQTT Subscriber (TLS)': 'JSON Path: $.samples[*]',
        'HTTP Webhook (REST)': 'JSON Path: $.samples[*]',
        'Web Serial (UART)': 'JSON Path: $.accel[0:2]',
        'File / Dataset (CSV)': 'CSV Delimited (Header Row 1)',
      };
      const rawBaud = Number(req.body?.baudRate);
      const baudRate =
        Number.isFinite(rawBaud) && rawBaud > 0
          ? Math.round(rawBaud)
          : protocolType === 'Web Serial (UART)'
          ? 921600
          : protocolType === 'Modbus RTU'
          ? 115200
          : undefined;
      const rawSlave = Number(req.body?.slaveId);
      const slaveId =
        Number.isFinite(rawSlave) && rawSlave >= 0 && rawSlave <= 255
          ? Math.round(rawSlave)
          : protocolType === 'Modbus TCP' || protocolType === 'Modbus RTU'
          ? 1
          : undefined;

      const created = await createUserConnection(req.authUser!.uid, {
        name,
        protocolType,
        category,
        status: 'Offline',
        endpointSummary: `${brokerUrl} | ${topicOrRegister || 'Default'}`,
        chips: [protocolType.split(' ')[0], 'Unverified'],
        brokerUrl,
        clientId: String(req.body?.clientId ?? `as_${Date.now().toString(36)}`),
        username: String(req.body?.username ?? ''),
        password: String(req.body?.passwordInput ?? ''),
        topicOrRegister: topicOrRegister || 'Default',
        payloadParser: String(req.body?.payloadParser ?? '').trim() || defaultParserByProtocol[protocolType] || 'JSON Path: $.samples[*]',
        baudRate,
        slaveId,
        latencyMs: 0,
        msgRate: 0,
        verified: false,
      });
      res.status(201).json({ connection: created });
    } catch (error) {
      console.error('Create connection error:', error);
      res.status(500).json({ error: 'Failed to create connection' });
    }
  });

  app.patch('/api/connections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const connId = parsePositiveId(req.params['id']);
      if (!connId) {
        res.status(400).json({ error: 'Invalid connection ID' });
        return;
      }
      const b = req.body ?? {};
      const safePatch: Record<string, unknown> = {};
      if (typeof b.name === 'string') safePatch['name'] = b.name.trim().slice(0, 80);
      if (typeof b.protocolType === 'string') safePatch['protocolType'] = b.protocolType;
      if (typeof b.category === 'string') safePatch['category'] = b.category;
      if (typeof b.brokerUrl === 'string') safePatch['brokerUrl'] = b.brokerUrl.trim().slice(0, 240);
      if (typeof b.clientId === 'string') safePatch['clientId'] = b.clientId.trim().slice(0, 80);
      if (typeof b.username === 'string') safePatch['username'] = b.username.trim().slice(0, 80);
      if (typeof b.passwordInput === 'string' && b.passwordInput.trim()) {
        safePatch['passwordInput'] = b.passwordInput;
      }
      if (typeof b.topicOrRegister === 'string') safePatch['topicOrRegister'] = b.topicOrRegister.trim().slice(0, 120);
      if (typeof b.payloadParser === 'string') safePatch['payloadParser'] = b.payloadParser.trim().slice(0, 120);
      if (typeof b.endpointSummary === 'string') safePatch['endpointSummary'] = b.endpointSummary.trim().slice(0, 260);
      if (typeof b.baudRate === 'number' && Number.isFinite(b.baudRate)) safePatch['baudRate'] = Math.round(b.baudRate);
      if (typeof b.slaveId === 'number' && Number.isFinite(b.slaveId)) safePatch['slaveId'] = Math.round(b.slaveId);

      const updated = await updateUserConnection(req.authUser!.uid, connId, safePatch);
      if (!updated) {
        res.status(404).json({ error: 'Connection not found' });
        return;
      }
      res.json({ connection: updated });
    } catch (error) {
      console.error('Update connection error:', error);
      res.status(500).json({ error: 'Failed to update connection' });
    }
  });

  app.delete('/api/connections/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const connId = parsePositiveId(req.params['id']);
      if (!connId) {
        res.status(400).json({ error: 'Invalid connection ID' });
        return;
      }
      const deleted = await deleteUserConnection(req.authUser!.uid, connId);
      if (!deleted) {
        res.status(404).json({ error: 'Connection not found' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete connection error:', error);
      res.status(500).json({ error: 'Failed to delete connection' });
    }
  });

  app.post('/api/connections/:id/probe', requireAuth, async (req: AuthRequest, res) => {
    try {
      const connId = parsePositiveId(req.params['id']);
      if (!connId) {
        res.status(400).json({ error: 'Invalid connection ID' });
        return;
      }
      const conn = await getUserConnectionWithSecret(req.authUser!.uid, connId);
      if (!conn) {
        res.status(404).json({ error: 'Connection not found' });
        return;
      }

      const t0 = performance.now();
      let verified = false;
      let probeDetail = '';

      if (conn.protocolType === 'HTTP Webhook (REST)') {
        const check = await safeValidateWebhookUrl(conn.brokerUrl);
        if (!check.ok) {
          probeDetail = check.reason ?? 'Blocked outbound target';
          verified = false;
        } else {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 2500);
            const headers: Record<string, string> = {};
            const authHeader = buildOutboundAuthHeader(conn.username, conn.passwordPlain);
            if (authHeader) headers['Authorization'] = authHeader;

            let resp = await fetch(conn.brokerUrl, { method: 'HEAD', headers, signal: ctrl.signal });
            if (resp.status === 405 || resp.status === 501) {
              resp = await fetch(conn.brokerUrl, { method: 'GET', headers, signal: ctrl.signal });
            }
            clearTimeout(timer);
            verified = resp.ok || resp.status < 500;
            probeDetail = authHeader
              ? `HTTP ${resp.status} reachable (with encrypted credentials)`
              : `HTTP ${resp.status} reachable`;
          } catch {
            verified = false;
            probeDetail = 'Remote HTTP endpoint unreachable';
          }
        }
      } else if (conn.protocolType === 'MQTT Subscriber (TLS)') {
        const rawUrl = conn.brokerUrl.trim();
        const cleanedHost = rawUrl
          .replace(/^(mqtts?|wss?):\/\//i, '')
          .split('/')[0]
          .split(':')[0]
          .toLowerCase();
        if (!/^(mqtts?|wss?):\/\//i.test(rawUrl) || !cleanedHost) {
          verified = false;
          probeDetail = 'MQTT URL must start with mqtt://, mqtts://, ws://, or wss://';
        } else {
          try {
            await assertNonLoopbackHost(cleanedHost);
            const mqttProbe = await probeMqttBroker({
              brokerUrl: rawUrl,
              clientId: conn.clientId,
              username: conn.username,
              password: conn.passwordPlain,
              topic: conn.topicOrRegister,
            });
            verified = mqttProbe.ok;
            probeDetail = mqttProbe.detail;
          } catch (ssrfErr) {
            verified = false;
            probeDetail = ssrfErr instanceof Error ? ssrfErr.message : `Blocked MQTT host (${cleanedHost})`;
          }
        }
      } else if (conn.protocolType === 'Modbus TCP') {
        const cleaned = conn.brokerUrl
          .trim()
          .replace(/^(modbus|tcp):\/\//i, '')
          .split('/')[0];
        const [rawHost, rawPort] = cleaned.split(':');
        const host = (rawHost ?? '').toLowerCase();
        const port = rawPort ? Number(rawPort) : 502;

        if (!host || !Number.isInteger(port) || port <= 0 || port > 65535 || !conn.topicOrRegister.trim()) {
          verified = false;
          probeDetail = 'Invalid host:port or missing register range';
        } else {
          try {
            const regSpec = parseRegisterSpec(conn.topicOrRegister);
            const samples = await readModbusTcpRegisters({
              host,
              port,
              unitId: conn.slaveId ?? 1,
              functionCode: regSpec.functionCode,
              startRegister: regSpec.startRegister,
              count: regSpec.registerCount,
              scale: 0.01,
              format: conn.payloadParser,
            });
            verified = samples.length >= 1;
            probeDetail = `Modbus TCP FC0${regSpec.functionCode} verified (${samples.length} registers read from ${host}:${port})`;
          } catch (err) {
            verified = false;
            probeDetail = err instanceof Error ? err.message : `Modbus TCP failed (${host}:${port})`;
          }
        }
      } else if (conn.protocolType === 'File / Dataset (CSV)') {
        const rawPath = conn.brokerUrl.trim();
        const uploadedCsvSample =
          typeof req.body?.csvText === 'string' ? req.body.csvText.trim() : '';
        if (uploadedCsvSample) {
          const parsedCsv = parseIngestedPayload(uploadedCsvSample, 'text/csv', conn.payloadParser);
          if (parsedCsv.samples.length >= 16) {
            verified = true;
            probeDetail = `Uploaded CSV verified (${parsedCsv.samples.length} numeric samples parsed)`;
          } else {
            verified = false;
            probeDetail = `Uploaded CSV contains ${parsedCsv.samples.length} numeric samples (requires >= 16)`;
          }
        } else if (rawPath.startsWith('/assets/')) {
          const publicDir = path.resolve(process.cwd(), 'public');
          const resolved = path.resolve(publicDir, rawPath.replace(/^\/+/, ''));
          if (resolved.startsWith(publicDir + path.sep) && fs.existsSync(resolved)) {
            verified = true;
            probeDetail = `Dataset file verified at ${rawPath}`;
          } else {
            verified = false;
            probeDetail = `Dataset file not found at ${rawPath}`;
          }
        } else if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
          const check = await safeValidateWebhookUrl(rawPath);
          if (!check.ok) {
            verified = false;
            probeDetail = check.reason ?? 'Blocked remote CSV URL';
          } else {
            try {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 2500);
              const resp = await fetch(rawPath, { method: 'HEAD', signal: ctrl.signal });
              clearTimeout(timer);
              verified = resp.ok;
              probeDetail = resp.ok
                ? `Remote CSV verified (HTTP ${resp.status})`
                : `Remote CSV unreachable (HTTP ${resp.status})`;
            } catch {
              verified = false;
              probeDetail = 'Remote CSV URL unreachable';
            }
          }
        } else {
          verified = false;
          probeDetail = 'No workspace or HTTPS CSV path configured — use Load CSV to upload a local file.';
        }
      } else {
        // Web Serial (UART) / Modbus RTU require browser/local hardware port selection
        const hasConfig = Boolean(conn.brokerUrl.trim() && conn.topicOrRegister.trim());
        verified = hasConfig;
        probeDetail = hasConfig
          ? `${conn.protocolType} interface parameters validated (attach physical port via Web Serial on Canvas)`
          : 'Missing port/device path or register/parser configuration';
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      const nextStatus = !verified
        ? 'Offline'
        : conn.category === 'HTTP Webhook'
        ? 'Listening'
        : conn.category === 'File / Dataset' ||
          conn.category === 'Web Serial' ||
          conn.protocolType === 'Modbus RTU'
        ? 'Ready'
        : 'Connected';

      const updated = await updateUserConnection(req.authUser!.uid, connId, {
        verified,
        latencyMs,
        status: nextStatus,
        msgRate: verified ? conn.msgRate : 0,
      });

      res.json({ connection: updated, probeDetail });
    } catch (error) {
      console.error('Probe connection error:', error);
      res.status(500).json({ error: 'Probe failed' });
    }
  });

  // ---------- Deployment Routes ----------

  app.get('/api/deployments/:projectId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const deployment = await getDeploymentForProject(req.authUser!.uid, projectId);
      if (!deployment) {
        res.status(404).json({ error: 'Deployment configuration not found' });
        return;
      }
      res.json({ deployment });
    } catch (error) {
      console.error('Get deployment error:', error);
      res.status(500).json({ error: 'Failed to load deployment' });
    }
  });

  app.patch('/api/deployments/:projectId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const deployment = await updateDeploymentForProject(
        req.authUser!.uid,
        projectId,
        req.body ?? {}
      );
      if (!deployment) {
        res.status(404).json({ error: 'Deployment configuration not found' });
        return;
      }
      res.json({ deployment });
    } catch (error) {
      console.error('Update deployment error:', error);
      res.status(500).json({ error: 'Failed to update deployment' });
    }
  });

  app.post('/api/deployments/:projectId/test-predict', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      const deployment = await getDeploymentForProject(req.authUser!.uid, projectId);
      if (!project || !deployment) {
        res.status(404).json({ error: 'Project or deployment configuration not found' });
        return;
      }
      if (!deployment.apiRunning) {
        res.status(503).json({
          error: 'Deployed API service is currently paused. Click Start API Service to enable inference.',
        });
        return;
      }
      const rawSamples = req.body?.samples;
      if (
        !Array.isArray(rawSamples) ||
        rawSamples.length < 16 ||
        !rawSamples.every((v: unknown) => typeof v === 'number' && Number.isFinite(v))
      ) {
        res.status(400).json({
          error: 'Body must contain a numeric "samples" array with at least 16 points.',
        });
        return;
      }

      const frame = executePipelineGraph({
        project,
        rawSignal: rawSamples.slice(0, 1024),
        frameNumber: Math.floor(Date.now() / 1000),
        prevHistory: liveFrameStore.get(project.id)?.anomalyHistory ?? [],
      });

      liveFrameStore.set(project.id, frame);
      const sourceTag = deployment.apiMode === 'mqtt' ? 'MQTT Worker' : 'HTTP API';
      await insertTelemetryLog({
        userId: req.authUser!.uid,
        projectId: project.id,
        level: frame.isAnomaly ? 'WARN' : 'INFO',
        source: sourceTag,
        message: `${deployment.apiMode === 'mqtt' ? `PUB ${deployment.outputTopic}` : `POST ${project.endpointUrl}`} (${rawSamples.length} samples) -> score=${frame.anomalyScore}, class=${frame.predictedClass} (${frame.confidence}%)`,
        isAnomaly: frame.isAnomaly,
        anomalyScore: frame.anomalyScore,
        predictedClass: frame.predictedClass,
        confidence: frame.confidence,
        rms: frame.rms,
        kurtosis: frame.kurtosis,
        latencyMs: frame.latencyMs,
      });

      res.json({
        timestamp: new Date().toISOString(),
        project: project.name,
        mode: deployment.apiMode,
        anomaly_score: frame.anomalyScore,
        is_anomaly: frame.isAnomaly,
        class: frame.predictedClass,
        confidence: Number((frame.confidence / 100).toFixed(3)),
        features: frame.features,
        executed_blocks: frame.executedBlocks,
        latency_ms: frame.latencyMs,
      });
    } catch (error) {
      console.error('Deployment test-predict error:', error);
      res.status(500).json({ error: 'Inference execution error' });
    }
  });

  // ---------- Telemetry Routes ----------

  app.get('/api/telemetry/:projectId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const data = await getTelemetryForProject(req.authUser!.uid, projectId);
      res.json(data);
    } catch (error) {
      console.error('Get telemetry error:', error);
      res.status(500).json({ error: 'Failed to load telemetry' });
    }
  });

  app.post('/api/telemetry/:projectId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      const project = await getUserProjectById(req.authUser!.uid, projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const entry = await insertTelemetryLog({
        userId: req.authUser!.uid,
        projectId,
        level: req.body?.level === 'WARN' || req.body?.level === 'ERROR' ? req.body.level : 'INFO',
        source: String(req.body?.source ?? 'Console').slice(0, 40),
        message: String(req.body?.message ?? '').slice(0, 500),
        isAnomaly: Boolean(req.body?.isAnomaly),
      });
      res.status(201).json({ log: entry });
    } catch (error) {
      console.error('Post telemetry error:', error);
      res.status(500).json({ error: 'Failed to append log' });
    }
  });

  app.delete('/api/telemetry/:projectId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const projectId = parsePositiveId(req.params['projectId']);
      if (!projectId) {
        res.status(400).json({ error: 'Invalid project ID' });
        return;
      }
      await clearTelemetryForProject(req.authUser!.uid, projectId);
      res.json({ ok: true });
    } catch (error) {
      console.error('Clear telemetry error:', error);
      res.status(500).json({ error: 'Failed to clear telemetry' });
    }
  });

  // ---------- Vite / Static SPA Serving ----------

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AnomaSense server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
