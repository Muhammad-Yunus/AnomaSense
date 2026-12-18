import mqtt, { type MqttClient } from 'mqtt';

export interface ParsedIngestedSignal {
  samples: number[];
  ch1?: number[];
  ch3?: number[];
  singleTuple?: { v2: number; v1?: number; v3?: number };
}

function toFiniteNumbers(arr: unknown): number[] {
  if (!Array.isArray(arr)) return [];
  const out: number[] = [];
  for (const item of arr) {
    const n = Number(item);
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function resolveDotPath(obj: unknown, rawParserHint?: string): unknown {
  if (!obj || typeof obj !== 'object' || !rawParserHint) return undefined;
  const match = rawParserHint.match(/\$\.([a-zA-Z0-9_.]+)/);
  if (!match) return undefined;
  const pathParts = match[1].split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const key of pathParts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * Universal signal payload parser supporting:
 * - JSON arrays: { samples }, { data }, { values }, { signal }, { waveform }, { vibration }, { accel }
 * - Multi-channel JSON: { ch1: [...], ch2: [...], ch3: [...] } or { channels: { ch1, ch2, ch3 } }
 * - JSONPath parser hints from Data Sources (e.g. "JSON Path: $.vibration[*]", "JSON Path: $.accel[0:2]")
 * - Array of sample objects: [{ value }] or [{ ch1, ch2, ch3 }]
 * - Single reading tuples: { value } or { reading } or { ch1, ch2, ch3 }
 * - Raw CSV / TSV / NDJSON strings
 * - Binary Float32LE / Int16BE Buffers
 */
export function parseIngestedPayload(
  rawBody: unknown,
  contentType?: string,
  parserHint?: string
): ParsedIngestedSignal {
  // 1. Binary Buffer support (MQTT binary telemetry or raw binary POST)
  if (Buffer.isBuffer(rawBody)) {
    const text = rawBody.toString('utf8').trim();
    if (
      (text.startsWith('{') || text.startsWith('[') || /^[\d.,;\s+\-eE\r\n]+$/.test(text)) &&
      !parserHint?.toLowerCase().includes('binary') &&
      !parserHint?.toLowerCase().includes('int16')
    ) {
      return parseIngestedPayload(text, 'text/plain', parserHint);
    }
    const samples: number[] = [];
    if (parserHint?.toLowerCase().includes('float32')) {
      for (let i = 0; i + 3 < rawBody.length && samples.length < 1024; i += 4) {
        const v = rawBody.readFloatLE(i);
        if (Number.isFinite(v)) samples.push(v);
      }
    } else {
      for (let i = 0; i + 1 < rawBody.length && samples.length < 1024; i += 2) {
        samples.push(rawBody.readInt16BE(i) * 0.01);
      }
    }
    return { samples };
  }

  // 2. String body: JSON, NDJSON, or CSV/TSV
  if (typeof rawBody === 'string') {
    const trimmed = rawBody.trim();
    if (!trimmed) return { samples: [] };
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return parseIngestedPayload(JSON.parse(trimmed), 'application/json', parserHint);
      } catch {
        // Fall through to NDJSON / CSV parsing
      }
    }

    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const ch1: number[] = [];
    const ch2: number[] = [];
    const ch3: number[] = [];

    const firstCols = lines[0]?.split(/[,\t;]+/).map((c) => c.trim()) ?? [];
    const firstHasHeader =
      firstCols.length > 0 &&
      !lines[0].startsWith('{') &&
      firstCols.some((c) => c.length > 0 && !Number.isFinite(Number(c)));
    const skipColIndices = new Set<number>();
    let explicitCh1Idx = -1;
    let explicitCh2Idx = -1;
    let explicitCh3Idx = -1;

    if (firstHasHeader) {
      firstCols.forEach((hdr, idx) => {
        const lower = hdr.toLowerCase();
        if (/^(t|time|timestamp|ts|time_ms|time_s|idx|index|seq|id|label|class)$/.test(lower)) {
          skipColIndices.add(idx);
        } else if (lower === 'ch1' || lower === 'x') {
          explicitCh1Idx = idx;
        } else if (lower === 'ch2' || lower === 'y' || lower === 'signal' || lower === 'value') {
          explicitCh2Idx = idx;
        } else if (lower === 'ch3' || lower === 'z') {
          explicitCh3Idx = idx;
        }
      });
    }

    const dataLines = firstHasHeader ? lines.slice(1) : lines;
    for (const line of dataLines) {
      if (line.startsWith('{')) {
        try {
          const parsedLine = parseIngestedPayload(JSON.parse(line), 'application/json', parserHint);
          if (parsedLine.singleTuple) {
            ch2.push(parsedLine.singleTuple.v2);
            if (parsedLine.singleTuple.v1 !== undefined) ch1.push(parsedLine.singleTuple.v1);
            if (parsedLine.singleTuple.v3 !== undefined) ch3.push(parsedLine.singleTuple.v3);
          } else if (parsedLine.samples.length > 0) {
            ch2.push(...parsedLine.samples);
          }
          continue;
        } catch {
          // Ignore malformed JSON line
        }
      }
      const rawCells = line.split(/[,\t;\s]+/);
      if (explicitCh2Idx >= 0 && explicitCh2Idx < rawCells.length) {
        const v2 = Number(rawCells[explicitCh2Idx]);
        if (Number.isFinite(v2)) {
          ch2.push(v2);
          if (explicitCh1Idx >= 0 && Number.isFinite(Number(rawCells[explicitCh1Idx]))) {
            ch1.push(Number(rawCells[explicitCh1Idx]));
          }
          if (explicitCh3Idx >= 0 && Number.isFinite(Number(rawCells[explicitCh3Idx]))) {
            ch3.push(Number(rawCells[explicitCh3Idx]));
          }
          continue;
        }
      }
      const nums: number[] = [];
      rawCells.forEach((cell, idx) => {
        if (skipColIndices.has(idx)) return;
        const n = Number(cell);
        if (Number.isFinite(n)) nums.push(n);
      });
      if (nums.length === 1) {
        ch2.push(nums[0]);
      } else if (nums.length === 2) {
        ch1.push(nums[0]);
        ch2.push(nums[1]);
      } else if (nums.length >= 3) {
        ch1.push(nums[0]);
        ch2.push(nums[1]);
        ch3.push(nums[2]);
      }
    }

    if (ch2.length === 1 && dataLines.length === 1) {
      return {
        samples: [],
        singleTuple: {
          v2: ch2[0],
          v1: ch1[0],
          v3: ch3[0],
        },
      };
    }

    return {
      samples: ch2,
      ch1: ch1.length === ch2.length ? ch1 : undefined,
      ch3: ch3.length === ch2.length ? ch3 : undefined,
    };
  }

  // 3. Top-level array
  if (Array.isArray(rawBody)) {
    const flat = toFiniteNumbers(rawBody);
    if (flat.length > 0) {
      return { samples: flat };
    }
    const ch1: number[] = [];
    const ch2: number[] = [];
    const ch3: number[] = [];
    for (const item of rawBody) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const v2 = Number(rec['ch2'] ?? rec['value'] ?? rec['signal'] ?? rec['val'] ?? rec['y']);
      if (!Number.isFinite(v2)) continue;
      ch2.push(v2);
      const v1 = Number(rec['ch1'] ?? rec['x']);
      const v3 = Number(rec['ch3'] ?? rec['z']);
      if (Number.isFinite(v1)) ch1.push(v1);
      if (Number.isFinite(v3)) ch3.push(v3);
    }
    return {
      samples: ch2,
      ch1: ch1.length === ch2.length ? ch1 : undefined,
      ch3: ch3.length === ch2.length ? ch3 : undefined,
    };
  }

  // 4. JSON Object
  if (rawBody && typeof rawBody === 'object') {
    const obj = rawBody as Record<string, unknown>;

    // 4a. Parser hint path (e.g. "JSON Path: $.vibration[*]" or "JSON Path: $.accel[0:2]")
    const hintedVal = resolveDotPath(obj, parserHint);
    if (Array.isArray(hintedVal)) {
      const nums = toFiniteNumbers(hintedVal);
      if (nums.length >= 2) {
        return { samples: nums };
      }
      if (hintedVal.every((x) => Array.isArray(x))) {
        const ch1: number[] = [];
        const ch2: number[] = [];
        const ch3: number[] = [];
        for (const tuple of hintedVal as unknown[][]) {
          const vals = toFiniteNumbers(tuple);
          if (vals.length === 1) ch2.push(vals[0]);
          else if (vals.length === 2) {
            ch1.push(vals[0]);
            ch2.push(vals[1]);
          } else if (vals.length >= 3) {
            ch1.push(vals[0]);
            ch2.push(vals[1]);
            ch3.push(vals[2]);
          }
        }
        if (ch2.length > 0) {
          return {
            samples: ch2,
            ch1: ch1.length === ch2.length ? ch1 : undefined,
            ch3: ch3.length === ch2.length ? ch3 : undefined,
          };
        }
      }
    }

    // 4b. Multi-channel arrays: { ch1, ch2, ch3 } or { channels: { ch1, ch2, ch3 } }
    const channelsObj =
      obj['channels'] && typeof obj['channels'] === 'object'
        ? (obj['channels'] as Record<string, unknown>)
        : obj;

    const ch2Arr = toFiniteNumbers(channelsObj['ch2']);
    if (ch2Arr.length > 0) {
      const ch1Arr = toFiniteNumbers(channelsObj['ch1']);
      const ch3Arr = toFiniteNumbers(channelsObj['ch3']);
      return {
        samples: ch2Arr,
        ch1: ch1Arr.length === ch2Arr.length ? ch1Arr : undefined,
        ch3: ch3Arr.length === ch2Arr.length ? ch3Arr : undefined,
      };
    }

    // 4c. Standard array keys
    for (const key of [
      'samples',
      'data',
      'values',
      'signal',
      'waveform',
      'vibration',
      'ecg',
      'readings',
      'accel',
    ]) {
      const candidate = obj[key];
      if (Array.isArray(candidate)) {
        const parsedArr = parseIngestedPayload(candidate, contentType, parserHint);
        if (parsedArr.samples.length > 0) return parsedArr;
      }
    }

    // 4d. Single reading tuple { ch1, ch2, ch3 } or { value / reading }
    const singleV2 = Number(obj['ch2'] ?? obj['value'] ?? obj['reading'] ?? obj['val'] ?? obj['sample']);
    if (Number.isFinite(singleV2)) {
      const singleV1 = Number(obj['ch1']);
      const singleV3 = Number(obj['ch3']);
      return {
        samples: [],
        singleTuple: {
          v2: singleV2,
          v1: Number.isFinite(singleV1) ? singleV1 : undefined,
          v3: Number.isFinite(singleV3) ? singleV3 : undefined,
        },
      };
    }

    // 4e. Single 3-axis vector { accel: [x, y, z] } handled above? If length === 3 and came from accel tuple:
    const accelArr = toFiniteNumbers(obj['accel']);
    if (accelArr.length === 3) {
      return {
        samples: [],
        singleTuple: { v1: accelArr[0], v2: accelArr[1], v3: accelArr[2] },
      };
    }
  }

  return { samples: [] };
}

/**
 * Parses Modbus register strings like "0x4001-0x4012 (Holding)" or "0x3000-0x3008 (Input)"
 */
export function parseRegisterSpec(rawSpec: string): {
  startRegister: number;
  registerCount: number;
  functionCode: 3 | 4;
} {
  const lower = rawSpec.toLowerCase();
  const functionCode: 3 | 4 = lower.includes('input') ? 4 : 3;
  const nums = rawSpec.match(/0x[0-9a-f]+|\d+/gi) ?? [];
  const parsed = nums
    .map((tok) => (tok.toLowerCase().startsWith('0x') ? parseInt(tok, 16) : parseInt(tok, 10)))
    .filter((n) => Number.isFinite(n) && n >= 0 && n <= 65535);

  if (parsed.length >= 2 && parsed[1] >= parsed[0]) {
    return {
      startRegister: parsed[0],
      registerCount: Math.max(16, Math.min(125, parsed[1] - parsed[0] + 1)),
      functionCode,
    };
  }
  if (parsed.length === 1) {
    return {
      startRegister: parsed[0],
      registerCount: 32,
      functionCode,
    };
  }
  return {
    startRegister: 0,
    registerCount: 32,
    functionCode,
  };
}

export function decodeModbusRegisterPayload(
  buf: Buffer,
  byteCount: number,
  opts: { scale: number; format?: string }
): number[] {
  const fmt = (opts.format ?? 'int16').toLowerCase();
  const samples: number[] = [];
  if (fmt.includes('float32_le')) {
    for (let i = 0; i + 3 < byteCount && i + 12 < buf.length; i += 4) {
      const val = buf.readFloatLE(9 + i);
      samples.push(Number.isFinite(val) ? val * opts.scale : 0);
    }
    return samples;
  }
  if (fmt.includes('float32')) {
    for (let i = 0; i + 3 < byteCount && i + 12 < buf.length; i += 4) {
      const val = buf.readFloatBE(9 + i);
      samples.push(Number.isFinite(val) ? val * opts.scale : 0);
    }
    return samples;
  }
  if (fmt.includes('uint16')) {
    for (let i = 0; i + 1 < byteCount && i + 10 < buf.length; i += 2) {
      samples.push(buf.readUInt16BE(9 + i) * opts.scale);
    }
    return samples;
  }
  for (let i = 0; i + 1 < byteCount && i + 10 < buf.length; i += 2) {
    samples.push(buf.readInt16BE(9 + i) * opts.scale);
  }
  return samples;
}

/**
 * Per-project ring buffer for incremental streaming payloads (single readings or short batches)
 */
export class SampleRingBufferStore {
  private buffers = new Map<number, { ch1: number[]; ch2: number[]; ch3: number[] }>();

  appendTuple(
    projectId: number,
    tuple: { v2: number; v1?: number; v3?: number },
    maxLen = 256
  ): { samples: number[]; ch1?: number[]; ch3?: number[] } {
    const entry = this.buffers.get(projectId) ?? { ch1: [], ch2: [], ch3: [] };
    entry.ch2.push(tuple.v2);
    if (tuple.v1 !== undefined) entry.ch1.push(tuple.v1);
    if (tuple.v3 !== undefined) entry.ch3.push(tuple.v3);

    if (entry.ch2.length > maxLen) entry.ch2.shift();
    if (entry.ch1.length > maxLen) entry.ch1.shift();
    if (entry.ch3.length > maxLen) entry.ch3.shift();
    this.buffers.set(projectId, entry);

    return {
      samples: [...entry.ch2],
      ch1: entry.ch1.length === entry.ch2.length ? [...entry.ch1] : undefined,
      ch3: entry.ch3.length === entry.ch2.length ? [...entry.ch3] : undefined,
    };
  }

  appendBatch(
    projectId: number,
    batch: { samples: number[]; ch1?: number[]; ch3?: number[] },
    maxLen = 256
  ): { samples: number[]; ch1?: number[]; ch3?: number[] } {
    const entry = this.buffers.get(projectId) ?? { ch1: [], ch2: [], ch3: [] };
    entry.ch2.push(...batch.samples);
    if (batch.ch1) entry.ch1.push(...batch.ch1);
    if (batch.ch3) entry.ch3.push(...batch.ch3);

    if (entry.ch2.length > maxLen) entry.ch2 = entry.ch2.slice(-maxLen);
    if (entry.ch1.length > maxLen) entry.ch1 = entry.ch1.slice(-maxLen);
    if (entry.ch3.length > maxLen) entry.ch3 = entry.ch3.slice(-maxLen);
    this.buffers.set(projectId, entry);

    return {
      samples: [...entry.ch2],
      ch1: entry.ch1.length === entry.ch2.length ? [...entry.ch1] : undefined,
      ch3: entry.ch3.length === entry.ch2.length ? [...entry.ch3] : undefined,
    };
  }

  clear(projectId: number): void {
    this.buffers.delete(projectId);
  }
}

export async function probeMqttBroker(opts: {
  brokerUrl: string;
  clientId?: string;
  username?: string;
  password?: string;
  topic: string;
}): Promise<{ ok: boolean; detail: string; latencyMs: number }> {
  const t0 = performance.now();
  const normalizedUrl = /^[a-z]+:\/\//i.test(opts.brokerUrl.trim())
    ? opts.brokerUrl.trim()
    : `mqtt://${opts.brokerUrl.trim()}`;

  return new Promise((resolve) => {
    let settled = false;
    let client: MqttClient | null = null;
    const finish = (ok: boolean, detail: string) => {
      if (settled) return;
      settled = true;
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      try {
        client?.end(true);
      } catch {
        // ignore close error
      }
      resolve({ ok, detail, latencyMs });
    };

    const timer = setTimeout(() => {
      finish(false, `MQTT broker handshake timed out at ${normalizedUrl}`);
    }, 3200);

    try {
      client = mqtt.connect(normalizedUrl, {
        clientId: opts.clientId || `anomasense_probe_${Date.now().toString(36)}`,
        username: opts.username || undefined,
        password: opts.password || undefined,
        connectTimeout: 2800,
        reconnectPeriod: 0,
        rejectUnauthorized: true,
      });

      client.once('connect', () => {
        const subTopic = opts.topic.trim() || 'sensors/#';
        client!.subscribe(subTopic, { qos: 0 }, (err) => {
          clearTimeout(timer);
          if (err) {
            finish(false, `MQTT connected, but subscribe to '${subTopic}' failed: ${err.message}`);
          } else {
            finish(true, `MQTT CONNACK + SUBACK verified on '${subTopic}'`);
          }
        });
      });

      client.once('error', (err) => {
        clearTimeout(timer);
        finish(false, `MQTT error (${normalizedUrl}): ${err.message}`);
      });
    } catch (err) {
      clearTimeout(timer);
      finish(false, err instanceof Error ? err.message : 'Invalid MQTT broker URI');
    }
  });
}

interface ActiveMqttSession {
  client: MqttClient;
  brokerUrl: string;
  topic: string;
  messagesReceived: number;
  lastError: string | null;
  connected: boolean;
}

export class MqttIngestManager {
  private sessions = new Map<number, ActiveMqttSession>();
  private ringStore = new SampleRingBufferStore();

  start(opts: {
    projectId: number;
    brokerUrl: string;
    topic: string;
    qos?: 0 | 1 | 2;
    clientId?: string;
    username?: string;
    password?: string;
    payloadParser?: string;
    windowSize?: number;
    onWindow: (payload: {
      samples: number[];
      ch1?: number[];
      ch3?: number[];
      topic: string;
    }) => void;
    onError?: (errMsg: string) => void;
  }): { brokerUrl: string; topic: string } {
    this.stop(opts.projectId);

    const normalizedUrl = /^[a-z]+:\/\//i.test(opts.brokerUrl.trim())
      ? opts.brokerUrl.trim()
      : `mqtt://${opts.brokerUrl.trim()}`;
    const topic = opts.topic.trim() || 'sensors/#';
    const qos = opts.qos === 0 || opts.qos === 2 ? opts.qos : 1;

    const client = mqtt.connect(normalizedUrl, {
      clientId: opts.clientId || `anomasense_sub_${opts.projectId}_${Date.now().toString(36)}`,
      username: opts.username || undefined,
      password: opts.password || undefined,
      connectTimeout: 4000,
      reconnectPeriod: 3000,
      rejectUnauthorized: true,
    });

    const session: ActiveMqttSession = {
      client,
      brokerUrl: normalizedUrl,
      topic,
      messagesReceived: 0,
      lastError: null,
      connected: false,
    };
    this.sessions.set(opts.projectId, session);

    client.on('connect', () => {
      session.connected = true;
      session.lastError = null;
      client.subscribe(topic, { qos }, (err) => {
        if (err) {
          session.lastError = `Subscribe failed (${topic}): ${err.message}`;
          opts.onError?.(session.lastError);
        }
      });
    });

    client.on('message', (msgTopic, payloadBuf) => {
      session.messagesReceived += 1;
      const parsed = parseIngestedPayload(payloadBuf, undefined, opts.payloadParser);
      const maxWin = Math.max(64, Math.min(512, opts.windowSize ?? 256));

      if (parsed.samples.length >= 16) {
        opts.onWindow({
          samples: parsed.samples.slice(0, maxWin),
          ch1: parsed.ch1?.slice(0, maxWin),
          ch3: parsed.ch3?.slice(0, maxWin),
          topic: msgTopic,
        });
      } else if (parsed.singleTuple) {
        const bufState = this.ringStore.appendTuple(opts.projectId, parsed.singleTuple, maxWin);
        if (bufState.samples.length >= Math.min(64, maxWin)) {
          opts.onWindow({ ...bufState, topic: msgTopic });
        }
      } else if (parsed.samples.length > 0) {
        const bufState = this.ringStore.appendBatch(opts.projectId, parsed, maxWin);
        if (bufState.samples.length >= 16) {
          opts.onWindow({ ...bufState, topic: msgTopic });
        }
      }
    });

    client.on('error', (err) => {
      session.lastError = err.message;
      session.connected = false;
      opts.onError?.(err.message);
    });

    client.on('close', () => {
      session.connected = false;
    });

    return { brokerUrl: normalizedUrl, topic };
  }

  stop(projectId: number): void {
    const existing = this.sessions.get(projectId);
    if (existing) {
      try {
        existing.client.end(true);
      } catch {
        // ignore close error
      }
      this.sessions.delete(projectId);
    }
    this.ringStore.clear(projectId);
  }

  getStatus(projectId: number): {
    active: boolean;
    connected: boolean;
    brokerUrl?: string;
    topic?: string;
    messagesReceived: number;
    lastError: string | null;
  } {
    const s = this.sessions.get(projectId);
    if (!s) {
      return { active: false, connected: false, messagesReceived: 0, lastError: null };
    }
    return {
      active: true,
      connected: s.connected,
      brokerUrl: s.brokerUrl,
      topic: s.topic,
      messagesReceived: s.messagesReceived,
      lastError: s.lastError,
    };
  }
}
