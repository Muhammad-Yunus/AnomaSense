export interface WebSerialStreamSession {
  portName: string;
  baudRate: number;
  disconnect: () => Promise<void>;
}

interface SerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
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
                  const obj = JSON.parse(line) as {
                    samples?: unknown;
                    value?: unknown;
                    ch1?: unknown;
                    ch2?: unknown;
                    ch3?: unknown;
                  };
                  if (Array.isArray(obj.samples)) {
                    const nums = obj.samples
                      .map(Number)
                      .filter((n) => Number.isFinite(n));
                    if (nums.length >= 16) {
                      opts.onWindow(nums.slice(0, winLen));
                    }
                  } else if (typeof obj.ch2 === 'number' && Number.isFinite(obj.ch2)) {
                    pushSampleTuple(
                      obj.ch2,
                      typeof obj.ch1 === 'number' && Number.isFinite(obj.ch1) ? obj.ch1 : undefined,
                      typeof obj.ch3 === 'number' && Number.isFinite(obj.ch3) ? obj.ch3 : undefined
                    );
                  } else if (typeof obj.value === 'number' && Number.isFinite(obj.value)) {
                    pushSampleTuple(obj.value);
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
