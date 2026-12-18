export interface WebSerialStreamSession {
  portName: string;
  baudRate: number;
  disconnect: () => Promise<void>;
}

interface SerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}

export function isWebSerialSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean((navigator as Navigator & { serial?: { requestPort?: unknown } }).serial?.requestPort)
  );
}

/**
 * Connects to a real physical USB/UART Serial device via browser Web Serial API
 * and invokes `onWindow` whenever `windowSize` numeric samples have been received.
 */
export async function connectWebSerialStream(opts: {
  baudRate: number;
  windowSize: number;
  hopSize: number;
  onWindow: (samples: number[], ch1?: number[], ch3?: number[]) => void;
  onError: (msg: string) => void;
  onClose?: () => void;
}): Promise<WebSerialStreamSession> {
  const nav = navigator as Navigator & {
    serial?: {
      requestPort: () => Promise<SerialPortLike>;
    };
  };

  if (!nav.serial?.requestPort) {
    throw new Error('Web Serial API is not supported in this browser/context.');
  }

  const port = await nav.serial.requestPort();
  await port.open({ baudRate: opts.baudRate });

  let cancelled = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  const ch1Buf: number[] = [];
  const ch2Buf: number[] = [];
  const ch3Buf: number[] = [];
  const winLen = Math.max(32, Math.min(512, opts.windowSize));
  const hop = Math.max(8, Math.min(winLen, opts.hopSize));
  let samplesSinceEmit = 0;
  let lineBuffer = '';

  const pushSampleTuple = (v2: number, v1?: number, v3?: number) => {
    ch2Buf.push(v2);
    if (v1 !== undefined) ch1Buf.push(v1);
    if (v3 !== undefined) ch3Buf.push(v3);

    if (ch2Buf.length > winLen) ch2Buf.shift();
    if (ch1Buf.length > winLen) ch1Buf.shift();
    if (ch3Buf.length > winLen) ch3Buf.shift();

    samplesSinceEmit++;
    if (ch2Buf.length >= Math.min(64, winLen) && samplesSinceEmit >= hop) {
      samplesSinceEmit = 0;
      opts.onWindow(
        [...ch2Buf],
        ch1Buf.length === ch2Buf.length ? [...ch1Buf] : undefined,
        ch3Buf.length === ch2Buf.length ? [...ch3Buf] : undefined
      );
    }
  };

  const pump = async () => {
    const decoder = new TextDecoder();
    try {
      while (!cancelled && port.readable) {
        reader = port.readable.getReader();
        try {
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value) continue;
            lineBuffer += decoder.decode(value, { stream: true });
            if (lineBuffer.length > 65536) {
              lineBuffer = lineBuffer.slice(-8192);
            }
            const lines = lineBuffer.split(/\r?\n/);
            lineBuffer = lines.pop() ?? '';

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line) continue;
              if (line.startsWith('{')) {
                try {
                  const obj = JSON.parse(line) as Record<string, unknown>;
                  const chanObj =
                    obj['channels'] && typeof obj['channels'] === 'object'
                      ? (obj['channels'] as Record<string, unknown>)
                      : obj;
                  const arrCandidate =
                    obj['samples'] ?? obj['data'] ?? obj['values'] ?? obj['vibration'] ?? obj['signal'];

                  if (Array.isArray(arrCandidate)) {
                    const nums = arrCandidate.map(Number).filter((n) => Number.isFinite(n));
                    if (nums.length >= 16) {
                      opts.onWindow(nums.slice(0, winLen));
                    }
                  } else if (Array.isArray(chanObj['ch2'])) {
                    const c2 = (chanObj['ch2'] as unknown[]).map(Number).filter((n) => Number.isFinite(n));
                    const c1 = Array.isArray(chanObj['ch1'])
                      ? (chanObj['ch1'] as unknown[]).map(Number).filter((n) => Number.isFinite(n))
                      : undefined;
                    const c3 = Array.isArray(chanObj['ch3'])
                      ? (chanObj['ch3'] as unknown[]).map(Number).filter((n) => Number.isFinite(n))
                      : undefined;
                    if (c2.length >= 16) {
                      opts.onWindow(
                        c2.slice(0, winLen),
                        c1 && c1.length === c2.length ? c1.slice(0, winLen) : undefined,
                        c3 && c3.length === c2.length ? c3.slice(0, winLen) : undefined
                      );
                    }
                  } else if (Array.isArray(obj['accel']) && obj['accel'].length === 3) {
                    const [x, y, z] = obj['accel'].map(Number);
                    if (Number.isFinite(y)) {
                      pushSampleTuple(
                        y,
                        Number.isFinite(x) ? x : undefined,
                        Number.isFinite(z) ? z : undefined
                      );
                    }
                  } else if (typeof chanObj['ch2'] === 'number' && Number.isFinite(chanObj['ch2'])) {
                    pushSampleTuple(
                      chanObj['ch2'],
                      typeof chanObj['ch1'] === 'number' && Number.isFinite(chanObj['ch1']) ? chanObj['ch1'] : undefined,
                      typeof chanObj['ch3'] === 'number' && Number.isFinite(chanObj['ch3']) ? chanObj['ch3'] : undefined
                    );
                  } else if (typeof obj['value'] === 'number' && Number.isFinite(obj['value'])) {
                    pushSampleTuple(obj['value']);
                  }
                } catch {
                  // Ignore partial JSON frames
                }
                continue;
              }

              const parts = line
                .split(/[,\t;\s]+/)
                .map((p) => Number(p))
                .filter((n) => Number.isFinite(n));
              if (parts.length === 1) {
                pushSampleTuple(parts[0]);
              } else if (parts.length === 2) {
                pushSampleTuple(parts[1], parts[0]);
              } else if (parts.length >= 3) {
                pushSampleTuple(parts[1], parts[0], parts[2]);
              }
            }
          }
        } finally {
          reader.releaseLock();
          reader = null;
        }
      }
    } catch (err) {
      if (!cancelled) {
        opts.onError(err instanceof Error ? err.message : 'Web Serial stream error');
      }
    } finally {
      if (!cancelled) opts.onClose?.();
    }
  };

  void pump();

  return {
    portName: `UART @ ${opts.baudRate} baud`,
    baudRate: opts.baudRate,
    disconnect: async () => {
      cancelled = true;
      try {
        await reader?.cancel();
      } catch {
        // ignore cancel error
      }
      try {
        await port.close();
      } catch {
        // ignore close error
      }
      opts.onClose?.();
    },
  };
}

function modbusCrc16(buf: Uint8Array, len: number): number {
  let crc = 0xffff;
  for (let pos = 0; pos < len; pos++) {
    crc ^= buf[pos];
    for (let i = 8; i !== 0; i--) {
      if ((crc & 0x0001) !== 0) {
        crc >>= 1;
        crc ^= 0xa001;
      } else {
        crc >>= 1;
      }
    }
  }
  return crc;
}

/**
 * Polls real binary Modbus RTU frames (FC 0x03/0x04 + CRC-16) over a USB-RS485 Web Serial port.
 */
export async function connectModbusRtuSerialStream(opts: {
  baudRate: number;
  slaveId: number;
  functionCode?: 3 | 4;
  startRegister: number;
  registerCount: number;
  scale: number;
  format?: string;
  pollIntervalMs?: number;
  onWindow: (samples: number[]) => void;
  onError: (msg: string) => void;
  onClose?: () => void;
}): Promise<WebSerialStreamSession> {
  const nav = navigator as Navigator & {
    serial?: {
      requestPort: () => Promise<SerialPortLike>;
    };
  };
  if (!nav.serial?.requestPort) {
    throw new Error('Web Serial API is not supported in this browser/context.');
  }

  const port = await nav.serial.requestPort();
  await port.open({ baudRate: opts.baudRate });

  let cancelled = false;
  const slaveId = Math.max(1, Math.min(247, Math.round(opts.slaveId)));
  const fc = opts.functionCode === 4 ? 4 : 3;
  const startReg = Math.max(0, Math.min(65535, Math.round(opts.startRegister)));
  const regCount = Math.max(16, Math.min(125, Math.round(opts.registerCount)));
  const pollMs = Math.max(200, opts.pollIntervalMs ?? 600);

  const reqFrame = new Uint8Array(8);
  reqFrame[0] = slaveId;
  reqFrame[1] = fc;
  reqFrame[2] = (startReg >> 8) & 0xff;
  reqFrame[3] = startReg & 0xff;
  reqFrame[4] = (regCount >> 8) & 0xff;
  reqFrame[5] = regCount & 0xff;
  const crc = modbusCrc16(reqFrame, 6);
  reqFrame[6] = crc & 0xff;
  reqFrame[7] = (crc >> 8) & 0xff;

  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const rxBuf: number[] = [];

  const readLoop = async () => {
    try {
      while (!cancelled && port.readable) {
        reader = port.readable.getReader();
        try {
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value) continue;
            for (const b of value) rxBuf.push(b);
            if (rxBuf.length > 4096) rxBuf.splice(0, rxBuf.length - 1024);

            while (rxBuf.length >= 5) {
              if (rxBuf[0] !== slaveId || (rxBuf[1] !== fc && rxBuf[1] !== (fc | 0x80))) {
                rxBuf.shift();
                continue;
              }
              if ((rxBuf[1] & 0x80) !== 0) {
                const exCode = rxBuf[2];
                rxBuf.splice(0, 5);
                opts.onError(`Modbus RTU slave ${slaveId} returned exception 0x${exCode.toString(16)}`);
                continue;
              }
              const byteCount = rxBuf[2];
              const totalLen = 3 + byteCount + 2;
              if (rxBuf.length < totalLen) break;

              const frame = new Uint8Array(rxBuf.slice(0, totalLen));
              const expectedCrc = modbusCrc16(frame, totalLen - 2);
              const actualCrc = frame[totalLen - 2] | (frame[totalLen - 1] << 8);
              rxBuf.splice(0, totalLen);
              if (expectedCrc !== actualCrc) continue;

              const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
              const samples: number[] = [];
              const fmt = (opts.format ?? 'int16').toLowerCase();
              if (fmt.includes('float32')) {
                for (let i = 0; i + 3 < byteCount; i += 4) {
                  const v = view.getFloat32(3 + i, fmt.includes('le'));
                  samples.push(Number.isFinite(v) ? v * opts.scale : 0);
                }
              } else if (fmt.includes('uint16')) {
                for (let i = 0; i + 1 < byteCount; i += 2) {
                  samples.push(view.getUint16(3 + i, false) * opts.scale);
                }
              } else {
                for (let i = 0; i + 1 < byteCount; i += 2) {
                  samples.push(view.getInt16(3 + i, false) * opts.scale);
                }
              }
              if (samples.length >= 16) {
                opts.onWindow(samples);
              }
            }
          }
        } finally {
          reader.releaseLock();
          reader = null;
        }
      }
    } catch (err) {
      if (!cancelled) {
        opts.onError(err instanceof Error ? err.message : 'Modbus RTU stream error');
      }
    } finally {
      if (!cancelled) opts.onClose?.();
    }
  };

  const pollOnce = async () => {
    if (cancelled || !port.writable) return;
    const writer = port.writable.getWriter();
    try {
      await writer.write(reqFrame);
    } finally {
      writer.releaseLock();
    }
  };

  void readLoop();
  void pollOnce();
  const pollTimer = window.setInterval(() => {
    void pollOnce();
  }, pollMs);

  return {
    portName: `RS485 Slave ${slaveId} @ ${opts.baudRate} baud`,
    baudRate: opts.baudRate,
    disconnect: async () => {
      cancelled = true;
      window.clearInterval(pollTimer);
      try {
        await reader?.cancel();
      } catch {
        // ignore cancel error
      }
      try {
        await port.close();
      } catch {
        // ignore close error
      }
      opts.onClose?.();
    },
  };
}
