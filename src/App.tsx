import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppShell } from './components/AppShell';
import { AuthGate } from './components/AuthGate';
import {
  DataSourcesHeaderActions,
  DataSourcesView,
} from './components/DataSourcesView';
import {
  DeploymentHeaderActions,
  DeploymentView,
} from './components/DeploymentView';
import {
  ExperimentHeaderActions,
  ExperimentView,
} from './components/ExperimentView';
import {
  ProjectsHeaderActions,
  ProjectsView,
} from './components/ProjectsView';
import {
  TelemetryHeaderActions,
  TelemetryView,
} from './components/TelemetryView';
import { apiFetch, setAuthToken } from './lib/apiClient';
import {
  connectModbusRtuSerialStream,
  connectWebSerialStream,
  isWebSerialSupported,
  type WebSerialStreamSession,
} from './lib/webSerialClient';
import {
  executePipelineGraph,
  hasCalibratedSignalGenerator,
} from './shared/dspEngine';
import { type ParsedCsvDataset, parseCsvDataset } from './utils/csvParser';
import type {
  AuthUser,
  ConnectionCategory,
  ConnectionProtocol,
  DataSourceConnection,
  DeploymentConfig,
  LiveSignalFrame,
  LogEntry,
  NavView,
  ProjectItem,
  SignalDomain,
  SignalFlowEdge,
  SignalFlowNode,
  TelemetrySummary,
} from './types/signalflow';

const EMPTY_SUMMARY: TelemetrySummary = {
  totalRequests: 0,
  anomalyCount: 0,
  errorCount: 0,
  anomalyRatePct: 0,
  p50LatencyMs: 0,
  p95LatencyMs: 0,
  p99LatencyMs: 0,
  avgMsgRate: 0,
  classBreakdown: [],
  recentSeries: [],
};

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeView, setActiveView] = useState<NavView>('experiment');
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [connections, setConnections] = useState<DataSourceConnection[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<number>(0);

  const [deploymentConfig, setDeploymentConfig] =
    useState<DeploymentConfig | null>(null);
  const [telemetrySummary, setTelemetrySummary] =
    useState<TelemetrySummary>(EMPTY_SUMMARY);
  const [telemetryLogs, setTelemetryLogs] = useState<LogEntry[]>([]);

  const [projectSearch, setProjectSearch] = useState('');
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);

  const [sourceSearch, setSourceSearch] = useState('');
  const [newConnModalOpen, setNewConnModalOpen] = useState(false);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [isTraining, setIsTraining] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [telemetryPaused, setTelemetryPaused] = useState(false);

  // Optional real uploaded or preset CSV waveform stream
  const [csvDataset, setCsvDataset] = useState<ParsedCsvDataset | null>(null);
  const [csvFilename, setCsvFilename] = useState<string | null>(null);
  const csvCursorRef = useRef<number>(0);

  // Live hardware Web Serial / Modbus RTU RS485 state
  const serialSupported = useMemo(() => isWebSerialSupported(), []);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialMode, setSerialMode] = useState<'web_serial' | 'modbus_rtu'>('web_serial');
  const serialSessionRef = useRef<WebSerialStreamSession | null>(null);

  const frameCounterRef = useRef<number>(0);
  const historyRef = useRef<number[]>([]);
  const capturedWindowsRef = useRef<number[][]>([]);
  const [liveFrame, setLiveFrame] = useState<LiveSignalFrame | null>(null);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null,
    [projects, activeProjectId]
  );
  const projectsRef = useRef<ProjectItem[]>(projects);
  projectsRef.current = projects;
  const activeProjectIdRef = useRef<number>(activeProject?.id ?? 0);
  activeProjectIdRef.current = activeProject?.id ?? 0;
  const runFrameInFlightRef = useRef<boolean>(false);

  // Check existing HttpOnly cookie session on boot (zero localStorage)
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ user: AuthUser | null }>('/api/auth/me')
      .then((res) => {
        if (!cancelled) setUser(res.user);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load workspace projects & connections once authenticated
  const loadWorkspaceData = useCallback(async () => {
    const [projRes, connRes] = await Promise.all([
      apiFetch<{ projects: ProjectItem[] }>('/api/projects'),
      apiFetch<{ connections: DataSourceConnection[] }>('/api/connections'),
    ]);
    setProjects(projRes.projects);
    setConnections(connRes.connections);
    if (projRes.projects.length > 0) {
      setActiveProjectId((prev) =>
        projRes.projects.some((p) => p.id === prev) ? prev : projRes.projects[0].id
      );
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    loadWorkspaceData().catch((err) => {
      console.error('Workspace load error:', err);
    });
  }, [user, loadWorkspaceData]);

  // Load deployment config, telemetry & any genuine server-captured live frame whenever activeProject changes
  const refreshActiveProjectTelemetry = useCallback(async (projectId: number) => {
    if (!projectId) return;
    const res = await apiFetch<{ logs: LogEntry[]; summary: TelemetrySummary }>(
      `/api/telemetry/${projectId}`
    );
    setTelemetryLogs(res.logs);
    setTelemetrySummary(res.summary);
  }, []);

  const handleAppendLog = useCallback(
    (entry: Omit<LogEntry, 'id'>) => {
      if (!activeProject) return;
      const temp: LogEntry = { ...entry, id: `tmp-${Date.now()}` };
      setTelemetryLogs((prev) => [...prev.slice(-119), temp]);
      apiFetch<{ log: LogEntry }>(`/api/telemetry/${activeProject.id}`, {
        method: 'POST',
        body: JSON.stringify(entry),
      })
        .then(() => refreshActiveProjectTelemetry(activeProject.id))
        .catch(() => {});
    },
    [activeProject, refreshActiveProjectTelemetry]
  );

  const handleLoadCsvDataset = useCallback(
    (
      dataset: ParsedCsvDataset,
      filename: string,
      opts?: { targetProject?: ProjectItem; quiet?: boolean }
    ) => {
      const proj = opts?.targetProject ?? activeProject;
      setCsvDataset(dataset);
      setCsvFilename(filename);
      csvCursorRef.current = 0;

      if (!opts?.quiet && proj) {
        const summaryMsg =
          dataset.mode === 'windows'
            ? `Loaded ${dataset.windows.length} signal windows (${dataset.windowLength} pts/window, ${dataset.uniqueLabels.length} classes) from '${filename}'. Click Run or Train.`
            : `Loaded ${dataset.flatSamples.length} numeric samples from '${filename}'. Click Run or Train to process real dataset windows.`;
        handleAppendLog({
          timestamp: new Date().toTimeString().slice(0, 8),
          level: 'INFO',
          source: 'CSV Stream',
          message: summaryMsg,
          isAnomaly: false,
        });
      }

      if (proj) {
        const win =
          dataset.mode === 'windows' && dataset.windows.length > 0
            ? dataset.windows[0]
            : dataset.flatSamples.slice(0, Math.min(dataset.flatSamples.length, proj.windowSize));
        if (win.length >= 16) {
          const frame = executePipelineGraph({
            project: proj,
            rawSignal: win,
            frameNumber: ++frameCounterRef.current,
            prevHistory: historyRef.current,
            thresholdOverride: user?.anomalyThreshold,
          });
          historyRef.current = frame.anomalyHistory;
          setLiveFrame(frame);
          capturedWindowsRef.current = [...capturedWindowsRef.current.slice(-23), win];
        }
      }
    },
    [activeProject, handleAppendLog, user?.anomalyThreshold]
  );

  useEffect(() => {
    if (!user || !activeProject) return;
    let cancelled = false;
    let csvTookPrecedence = false;

    setIsRunning(false);
    setLiveFrame(null);
    setCsvDataset(null);
    setCsvFilename(null);
    csvCursorRef.current = 0;
    historyRef.current = [];
    capturedWindowsRef.current = [];

    apiFetch<{ frame: LiveSignalFrame | null }>(
      `/api/projects/${activeProject.id}/live-frame`
    )
      .then((res) => {
        if (!cancelled && !csvTookPrecedence && res.frame) {
          historyRef.current = res.frame.anomalyHistory;
          setLiveFrame(res.frame);
        }
      })
      .catch(() => {});

    apiFetch<{ deployment: DeploymentConfig }>(`/api/deployments/${activeProject.id}`)
      .then((res) => {
        if (!cancelled) setDeploymentConfig(res.deployment);
      })
      .catch(() => {});

    refreshActiveProjectTelemetry(activeProject.id).catch(() => {});

    const csvNode = activeProject.nodes.find((n) => n.data.blockId === 'csv_replay');
    const csvConnId = Number(csvNode?.data.params?.connectionId ?? 0);
    const csvLinkedConn =
      csvConnId > 0 ? connections.find((c) => c.id === csvConnId) : undefined;
    const rawDatasetUrl =
      typeof csvNode?.data.params?.datasetUrl === 'string' &&
      csvNode.data.params.datasetUrl.trim()
        ? csvNode.data.params.datasetUrl.trim()
        : csvLinkedConn?.brokerUrl?.trim() ?? '';
    const datasetUrl = rawDatasetUrl;
    const datasetFile =
      typeof csvNode?.data.params?.datasetFile === 'string' &&
      csvNode.data.params.datasetFile.trim()
        ? csvNode.data.params.datasetFile.trim()
        : datasetUrl.split('/').pop() || 'dataset.csv';

    if (datasetUrl.startsWith('/assets/')) {
      fetch(datasetUrl)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((text) => {
          if (cancelled) return;
          const parsed = parseCsvDataset(text);
          if (parsed.flatSamples.length >= 16) {
            csvTookPrecedence = true;
            handleLoadCsvDataset(parsed, datasetFile, {
              targetProject: activeProject,
              quiet: true,
            });
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, activeProject?.id, refreshActiveProjectTelemetry]);

  // Helper to get next window slice from uploaded/preset CSV dataset (including multi-channel ch1/ch3 if available)
  const getNextSampleWindow = useCallback(
    (
      project: ProjectItem
    ): {
      samples: number[];
      groundTruthLabel?: string;
      ch1?: number[];
      ch3?: number[];
    } | undefined => {
      if (!csvDataset || csvDataset.flatSamples.length < 16) return undefined;
      if (csvDataset.mode === 'windows' && csvDataset.windows.length > 0) {
        const idx = csvCursorRef.current % csvDataset.windows.length;
        csvCursorRef.current = (idx + 1) % csvDataset.windows.length;
        return {
          samples: csvDataset.windows[idx],
          groundTruthLabel: csvDataset.windowLabels[idx],
        };
      }
      const samples = csvDataset.flatSamples;
      const winSize = Math.min(512, Math.max(64, project.windowSize));
      const hop = Math.max(16, Math.min(winSize, project.hopSize));
      const start = csvCursorRef.current;
      const slice: number[] = [];
      const ch1Slice: number[] = [];
      const ch3Slice: number[] = [];
      const hasCh1 = Boolean(csvDataset.ch1Samples && csvDataset.ch1Samples.length >= 16);
      const hasCh3 = Boolean(csvDataset.ch3Samples && csvDataset.ch3Samples.length >= 16);

      for (let i = 0; i < winSize; i++) {
        const pos = (start + i) % samples.length;
        slice.push(samples[pos]);
        if (hasCh1 && csvDataset.ch1Samples) {
          ch1Slice.push(csvDataset.ch1Samples[pos % csvDataset.ch1Samples.length]);
        }
        if (hasCh3 && csvDataset.ch3Samples) {
          ch3Slice.push(csvDataset.ch3Samples[pos % csvDataset.ch3Samples.length]);
        }
      }
      csvCursorRef.current = (start + hop) % samples.length;
      return {
        samples: slice,
        ch1: ch1Slice.length >= 16 ? ch1Slice : undefined,
        ch3: ch3Slice.length >= 16 ? ch3Slice : undefined,
      };
    },
    [csvDataset]
  );

  const extractProjectMetadataPatch = useCallback(
    (nodes: SignalFlowNode[], prevProj: ProjectItem) => {
      let windowSize = prevProj.windowSize;
      let hopSize = prevProj.hopSize;
      let fftBins = prevProj.fftBins;
      let windowFn = prevProj.windowFn;

      const winNode = nodes.find((n) => n.data.blockId === 'sliding_window');
      if (winNode) {
        const ws = Number(winNode.data.params?.windowSize);
        const hs = Number(winNode.data.params?.hopSize);
        if (Number.isFinite(ws) && ws >= 16) {
          windowSize = Math.max(16, Math.min(4096, Math.round(ws)));
        }
        if (Number.isFinite(hs) && hs >= 8) {
          hopSize = Math.max(8, Math.min(4096, Math.round(hs)));
        }
      }

      const fftNode = nodes.find((n) => n.data.blockId === 'fft_radix2');
      const winFnNode = fftNode ?? nodes.find((n) => n.data.blockId === 'window_hanning');
      if (fftNode) {
        const bins = Number(fftNode.data.params?.fftBins);
        if (Number.isFinite(bins) && bins >= 16) {
          fftBins = Math.max(16, Math.min(2048, Math.round(bins)));
        }
      }
      const rawFn = String(winFnNode?.data.params?.windowFn ?? '');
      if (
        rawFn === 'Hanning' ||
        rawFn === 'Hamming' ||
        rawFn === 'Blackman' ||
        rawFn === 'Rectangular'
      ) {
        windowFn = rawFn;
      }

      return { windowSize, hopSize, fftBins, windowFn };
    },
    []
  );

  const pendingGraphSaveRef = useRef<{
    projectId: number;
    nodes: SignalFlowNode[];
    edges: SignalFlowEdge[];
    windowSize: number;
    hopSize: number;
    fftBins: number;
    windowFn: ProjectItem['windowFn'];
  } | null>(null);
  const graphSaveTimerRef = useRef<number | null>(null);
  const graphSaveInFlightRef = useRef<Promise<void> | null>(null);

  const flushPendingGraphSave = useCallback(async (projectId: number) => {
    if (graphSaveTimerRef.current) {
      window.clearTimeout(graphSaveTimerRef.current);
      graphSaveTimerRef.current = null;
    }
    const pending = pendingGraphSaveRef.current;
    if (pending && pending.projectId === projectId) {
      pendingGraphSaveRef.current = null;
      const savePromise = apiFetch<{ project: ProjectItem }>(
        `/api/projects/${projectId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            nodes: pending.nodes,
            edges: pending.edges,
            windowSize: pending.windowSize,
            hopSize: pending.hopSize,
            fftBins: pending.fftBins,
            windowFn: pending.windowFn,
          }),
        }
      )
        .then(() => {})
        .catch(() => {});
      graphSaveInFlightRef.current = savePromise;
      await savePromise;
      if (graphSaveInFlightRef.current === savePromise) {
        graphSaveInFlightRef.current = null;
      }
    } else if (graphSaveInFlightRef.current) {
      await graphSaveInFlightRef.current;
    }
  }, []);

  // Execute one real server-side DSP + anomaly frame and persist telemetry to DB
  const runServerFrame = useCallback(
    async (opts?: {
      forceAnomaly?: boolean;
      samples?: number[];
      ch1?: number[];
      ch3?: number[];
    }): Promise<boolean> => {
      if (!activeProject || !user) return false;
      if (runFrameInFlightRef.current && !opts?.forceAnomaly) {
        return false;
      }
      const targetProjectId = activeProject.id;
      runFrameInFlightRef.current = true;
      try {
        await flushPendingGraphSave(targetProjectId);
        frameCounterRef.current += 1;
        const csvNext = opts?.samples ? undefined : getNextSampleWindow(activeProject);
        const samples = opts?.samples ?? csvNext?.samples;
        const groundTruthLabel = csvNext?.groundTruthLabel;

        const res = await apiFetch<{ frame: LiveSignalFrame; log: LogEntry | null }>(
          `/api/projects/${targetProjectId}/run-frame`,
          {
            method: 'POST',
            body: JSON.stringify({
              frameNumber: frameCounterRef.current,
              prevHistory: historyRef.current,
              threshold: user.anomalyThreshold,
              forceAnomaly: opts?.forceAnomaly,
              samples,
              groundTruthLabel,
              ch1: opts?.ch1 ?? csvNext?.ch1,
              ch3: opts?.ch3 ?? csvNext?.ch3,
              persistLog: true,
            }),
          }
        );
        if (activeProjectIdRef.current !== targetProjectId) {
          return false;
        }
        historyRef.current = res.frame.anomalyHistory;
        setLiveFrame(res.frame);
        if (res.frame.ch2.length >= 16) {
          capturedWindowsRef.current = [
            ...capturedWindowsRef.current.slice(-23),
            res.frame.ch2,
          ];
        }
        await refreshActiveProjectTelemetry(targetProjectId);
        return true;
      } catch (err) {
        if (activeProjectIdRef.current !== targetProjectId) {
          return false;
        }
        const message =
          err instanceof Error ? err.message : 'No live signal input available.';
        setIsRunning(false);
        handleAppendLog({
          timestamp: new Date().toTimeString().slice(0, 8),
          level: 'WARN',
          source: 'Input Check',
          message,
          isAnomaly: false,
        });
        return false;
      } finally {
        runFrameInFlightRef.current = false;
      }
    },
    [
      activeProject,
      user,
      flushPendingGraphSave,
      getNextSampleWindow,
      refreshActiveProjectTelemetry,
      handleAppendLog,
    ]
  );

  const handleToggleWebSerial = useCallback(
    async (requestedMode?: 'web_serial' | 'modbus_rtu') => {
      if (serialSessionRef.current) {
        await serialSessionRef.current.disconnect();
        serialSessionRef.current = null;
        setSerialConnected(false);
        setIsRunning(false);
        handleAppendLog({
          timestamp: new Date().toTimeString().slice(0, 8),
          level: 'INFO',
          source: serialMode === 'modbus_rtu' ? 'Modbus RTU' : 'Web Serial',
          message:
            serialMode === 'modbus_rtu'
              ? 'Disconnected Modbus RTU (RS485) bus.'
              : 'Disconnected UART hardware stream.',
          isAnomaly: false,
        });
        return;
      }
      if (!activeProject) return;

      const rtuNode = activeProject.nodes.find((n) => n.data.blockId === 'modbus_rtu');
      const serialNode = activeProject.nodes.find((n) => n.data.blockId === 'web_serial');
      const mode: 'web_serial' | 'modbus_rtu' =
        requestedMode ?? (rtuNode && !serialNode ? 'modbus_rtu' : 'web_serial');

      if (mode === 'modbus_rtu') {
        const linkedId = Number(rtuNode?.data.params?.connectionId ?? 0);
        const linkedConn =
          linkedId > 0 ? connections.find((c) => c.id === linkedId) : undefined;
        const baudRaw = Number(rtuNode?.data.params?.baudRate ?? linkedConn?.baudRate ?? 115200);
        const baudRate = Number.isFinite(baudRaw) && baudRaw > 0 ? baudRaw : 115200;
        const slaveId = Number(rtuNode?.data.params?.slaveId ?? linkedConn?.slaveId ?? 1);
        const startRegister = Number(rtuNode?.data.params?.startRegister ?? 0);
        const registerCount = Number(rtuNode?.data.params?.registerCount ?? 32);
        const fcRaw = Number(rtuNode?.data.params?.functionCode ?? 3);
        const functionCode: 3 | 4 = fcRaw === 4 ? 4 : 3;
        const scale = Number(rtuNode?.data.params?.scale ?? 0.01);
        const formatStr = String(
          rtuNode?.data.params?.format ?? linkedConn?.payloadParser ?? 'int16'
        );
        const format =
          formatStr.toLowerCase().includes('float32_le') ||
          formatStr.toLowerCase().includes('float32 little')
            ? 'float32_le'
            : formatStr.toLowerCase().includes('float32')
            ? 'float32_be'
            : formatStr.toLowerCase().includes('uint16')
            ? 'uint16'
            : 'int16';

        try {
          const session = await connectModbusRtuSerialStream({
            baudRate,
            slaveId: Number.isFinite(slaveId) ? slaveId : 1,
            functionCode,
            startRegister: Number.isFinite(startRegister) ? startRegister : 0,
            registerCount: Number.isFinite(registerCount) ? registerCount : 32,
            scale: Number.isFinite(scale) && scale !== 0 ? scale : 0.01,
            format,
            pollIntervalMs: 500,
            onWindow: (samples) => {
              void runServerFrame({ samples });
            },
            onError: (msg) => {
              setSerialConnected(false);
              setIsRunning(false);
              serialSessionRef.current = null;
              handleAppendLog({
                timestamp: new Date().toTimeString().slice(0, 8),
                level: 'ERROR',
                source: 'Modbus RTU',
                message: msg,
                isAnomaly: false,
              });
            },
            onClose: () => {
              setSerialConnected(false);
              setIsRunning(false);
              serialSessionRef.current = null;
            },
          });
          serialSessionRef.current = session;
          setSerialMode('modbus_rtu');
          setSerialConnected(true);
          setIsRunning(true);
          handleAppendLog({
            timestamp: new Date().toTimeString().slice(0, 8),
            level: 'INFO',
            source: 'Modbus RTU',
            message: `Connected ${session.portName} (Slave #${slaveId}, FC0${functionCode}, ${baudRate} bps). Polling RS485 registers...`,
            isAnomaly: false,
          });
        } catch (err) {
          handleAppendLog({
            timestamp: new Date().toTimeString().slice(0, 8),
            level: 'WARN',
            source: 'Modbus RTU',
            message:
              err instanceof Error ? err.message : 'Modbus RTU RS485 connection cancelled.',
            isAnomaly: false,
          });
        }
        return;
      }

      const linkedSerialId = Number(serialNode?.data.params?.connectionId ?? 0);
      const linkedSerialConn =
        linkedSerialId > 0 ? connections.find((c) => c.id === linkedSerialId) : undefined;
      const baudRaw = Number(
        serialNode?.data.params?.baudRate ?? linkedSerialConn?.baudRate ?? 921600
      );
      const baudRate = Number.isFinite(baudRaw) && baudRaw > 0 ? baudRaw : 921600;

      try {
        const session = await connectWebSerialStream({
          baudRate,
          windowSize: activeProject.windowSize,
          hopSize: activeProject.hopSize,
          onWindow: (samples, ch1, ch3) => {
            void runServerFrame({ samples, ch1, ch3 });
          },
          onError: (msg) => {
            setSerialConnected(false);
            setIsRunning(false);
            serialSessionRef.current = null;
            handleAppendLog({
              timestamp: new Date().toTimeString().slice(0, 8),
              level: 'ERROR',
              source: 'Web Serial',
              message: msg,
              isAnomaly: false,
            });
          },
          onClose: () => {
            setSerialConnected(false);
            setIsRunning(false);
            serialSessionRef.current = null;
          },
        });
        serialSessionRef.current = session;
        setSerialMode('web_serial');
        setSerialConnected(true);
        setIsRunning(true);
        handleAppendLog({
          timestamp: new Date().toTimeString().slice(0, 8),
          level: 'INFO',
          source: 'Web Serial',
          message: `Connected ${session.portName} (${baudRate} bps). Listening for numeric/JSON UART frames...`,
          isAnomaly: false,
        });
      } catch (err) {
        handleAppendLog({
          timestamp: new Date().toTimeString().slice(0, 8),
          level: 'WARN',
          source: 'Web Serial',
          message:
            err instanceof Error ? err.message : 'Web Serial connection cancelled.',
          isAnomaly: false,
        });
      }
    },
    [activeProject, connections, handleAppendLog, runServerFrame, serialMode]
  );

  // Real-time streaming / listening loop when Canvas "Run" is active OR Telemetry DB sync is active
  useEffect(() => {
    if (!user || !activeProject) return;

    if (isRunning) {
      if (serialConnected) {
        // Live UART / Modbus RTU frames drive runServerFrame directly from Web Serial reader
        return;
      }

      const hasCsv = Boolean(csvDataset && csvDataset.flatSamples.length >= 16);
      const csvNode = activeProject.nodes.find((n) => n.data.blockId === 'csv_replay');
      const csvSpeed = String(csvNode?.data.params?.speed ?? '1.0x');
      const csvIntervalMs =
        csvSpeed === '2.0x' ? 425 : csvSpeed === '0.5x' ? 1500 : 850;

      const hasSynth = hasCalibratedSignalGenerator(activeProject);

      const modbusNode = activeProject.nodes.find((n) => n.data.blockId === 'modbus_tcp');
      const modbusConnId = Number(modbusNode?.data.params?.connectionId ?? 0);
      const modbusLinkedConn =
        modbusConnId > 0 ? connections.find((c) => c.id === modbusConnId) : undefined;
      const hasModbusHost = Boolean(
        modbusNode &&
          ((typeof modbusNode.data.params?.host === 'string' &&
            modbusNode.data.params.host.trim().length > 0) ||
            (modbusLinkedConn && modbusLinkedConn.brokerUrl.trim().length > 0))
      );

      const httpNode = activeProject.nodes.find((n) => n.data.blockId === 'http_ingest');
      const httpConnId = Number(httpNode?.data.params?.connectionId ?? 0);
      const httpLinkedConn =
        httpConnId > 0 ? connections.find((c) => c.id === httpConnId) : undefined;
      const httpMethod = String(httpNode?.data.params?.method ?? 'POST').toUpperCase();
      const httpPollUrl = String(
        httpNode?.data.params?.pollUrl ?? httpLinkedConn?.brokerUrl ?? ''
      ).trim();
      const hasHttpActivePoll = Boolean(
        httpNode && httpPollUrl.startsWith('http') && httpMethod !== 'POST'
      );

      const opcNode = activeProject.nodes.find((n) => n.data.blockId === 'opc_ua');
      const opcEndpoint = String(opcNode?.data.params?.endpointUrl ?? '').trim();
      const hasOpcBridge = Boolean(
        opcNode && (opcEndpoint.startsWith('http://') || opcEndpoint.startsWith('https://'))
      );

      const mqttNode = activeProject.nodes.find((n) => n.data.blockId === 'mqtt_sub');

      if (hasCsv) {
        void runServerFrame();
        const timer = window.setInterval(() => {
          void runServerFrame();
        }, csvIntervalMs);
        return () => window.clearInterval(timer);
      }

      if (mqttNode) {
        const targetProjectId = activeProject.id;
        let stopped = false;
        const mqttConnId = Number(mqttNode.data.params?.connectionId ?? 0);
        const mqttLinkedConn =
          mqttConnId > 0 ? connections.find((c) => c.id === mqttConnId) : undefined;
        const brokerUrl = String(
          mqttNode.data.params?.brokerUrl ?? mqttLinkedConn?.brokerUrl ?? ''
        ).trim();
        const topic = String(
          mqttNode.data.params?.topic ??
            mqttLinkedConn?.topicOrRegister ??
            activeProject.mqttInputTopic
        ).trim();

        const startMqtt = async () => {
          await flushPendingGraphSave(targetProjectId);
          await apiFetch<{ ok: boolean; status: { connected: boolean; detail: string } }>(
            `/api/projects/${targetProjectId}/ingest/mqtt/start`,
            {
              method: 'POST',
              body: JSON.stringify({
                connectionId: mqttConnId > 0 ? mqttConnId : undefined,
                brokerUrl: brokerUrl || undefined,
                topic: topic || undefined,
                threshold: user.anomalyThreshold,
              }),
            }
          );
          if (stopped) return;
          handleAppendLog({
            timestamp: new Date().toTimeString().slice(0, 8),
            level: 'INFO',
            source: 'MQTT Sub',
            message: `Subscribed to broker (${brokerUrl}) topic '${topic}'. Waiting for live MQTT payloads...`,
            isAnomaly: false,
          });
        };

        startMqtt().catch((err) => {
          if (stopped) return;
          setIsRunning(false);
          handleAppendLog({
            timestamp: new Date().toTimeString().slice(0, 8),
            level: 'WARN',
            source: 'MQTT Sub',
            message:
              err instanceof Error
                ? err.message
                : 'Failed to start MQTT subscriber.',
            isAnomaly: false,
          });
        });

        const pollLive = () => {
          apiFetch<{ frame: LiveSignalFrame | null }>(
            `/api/projects/${targetProjectId}/live-frame`
          )
            .then((res) => {
              if (!stopped && res.frame) {
                historyRef.current = res.frame.anomalyHistory;
                setLiveFrame(res.frame);
              }
            })
            .catch(() => {});
          void refreshActiveProjectTelemetry(targetProjectId);
        };
        const timer = window.setInterval(pollLive, 1000);
        return () => {
          stopped = true;
          window.clearInterval(timer);
          void apiFetch(`/api/projects/${targetProjectId}/ingest/mqtt/stop`, {
            method: 'POST',
          }).catch(() => {});
        };
      }

      if (hasSynth || hasModbusHost || hasHttpActivePoll || hasOpcBridge) {
        void runServerFrame();
        const timer = window.setInterval(() => {
          void runServerFrame();
        }, 850);
        return () => window.clearInterval(timer);
      }

      if (httpNode || opcNode) {
        const pollLive = () => {
          apiFetch<{ frame: LiveSignalFrame | null }>(
            `/api/projects/${activeProject.id}/live-frame`
          )
            .then((res) => {
              if (res.frame) {
                historyRef.current = res.frame.anomalyHistory;
                setLiveFrame(res.frame);
              }
            })
            .catch(() => {});
          void refreshActiveProjectTelemetry(activeProject.id);
        };
        pollLive();
        const timer = window.setInterval(pollLive, 1200);
        return () => window.clearInterval(timer);
      }

      // Refuse to run dummy data when no real input source is configured
      setIsRunning(false);
      handleAppendLog({
        timestamp: new Date().toTimeString().slice(0, 8),
        level: 'WARN',
        source: 'Input Check',
        message:
          'No live signal source active. Connect Web Serial/RS485, load a CSV waveform, configure a Modbus TCP/MQTT/HTTP/OPC-UA endpoint, POST samples to /api/v1/predict/:slug, or add a Calibrated Signal Gen block.',
        isAnomaly: false,
      });
      return;
    }

    // Telemetry view refreshes real DB logs without fabricating frames
    if (activeView === 'telemetry' && !telemetryPaused) {
      const timer = window.setInterval(() => {
        void refreshActiveProjectTelemetry(activeProject.id);
      }, 2500);
      return () => window.clearInterval(timer);
    }
  }, [
    user,
    activeProject,
    isRunning,
    serialConnected,
    csvDataset,
    connections,
    activeView,
    telemetryPaused,
    flushPendingGraphSave,
    runServerFrame,
    refreshActiveProjectTelemetry,
    handleAppendLog,
  ]);

  const handleClearLogs = useCallback(() => {
    if (!activeProject) return;
    setTelemetryLogs([]);
    setTelemetrySummary(EMPTY_SUMMARY);
    apiFetch(`/api/telemetry/${activeProject.id}`, { method: 'DELETE' }).catch(
      () => {}
    );
  }, [activeProject]);

  const handleUpdateProjectGraph = useCallback(
    (projectId: number, nodes: SignalFlowNode[], edges: SignalFlowEdge[]) => {
      const prevProj = projectsRef.current.find((p) => p.id === projectId);
      if (
        !prevProj ||
        (JSON.stringify(prevProj.nodes) === JSON.stringify(nodes) &&
          JSON.stringify(prevProj.edges) === JSON.stringify(edges))
      ) {
        return;
      }

      const metaPatch = extractProjectMetadataPatch(nodes, prevProj);
      const updatedProj: ProjectItem = { ...prevProj, nodes, edges, ...metaPatch };
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? updatedProj : p))
      );

      pendingGraphSaveRef.current = {
        projectId,
        nodes,
        edges,
        ...metaPatch,
      };
      if (graphSaveTimerRef.current) window.clearTimeout(graphSaveTimerRef.current);
      graphSaveTimerRef.current = window.setTimeout(() => {
        void flushPendingGraphSave(projectId);
      }, 600);

      if (!isRunning) {
        setLiveFrame((prevFrame) => {
          if (!prevFrame || prevFrame.ch2.length < 16) return prevFrame;
          return executePipelineGraph({
            project: updatedProj,
            rawSignal: prevFrame.ch2,
            ch1: prevFrame.ch1,
            ch2: prevFrame.ch2,
            ch3: prevFrame.ch3,
            frameNumber: prevFrame.frameNumber,
            prevHistory: prevFrame.anomalyHistory.slice(0, -1),
            thresholdOverride: user?.anomalyThreshold,
          });
        });
      }
    },
    [extractProjectMetadataPatch, flushPendingGraphSave, isRunning, user?.anomalyThreshold]
  );

  const handleSaveCanvas = async () => {
    if (!activeProject) return;
    if (graphSaveTimerRef.current) {
      window.clearTimeout(graphSaveTimerRef.current);
      graphSaveTimerRef.current = null;
    }
    const pending =
      pendingGraphSaveRef.current?.projectId === activeProject.id
        ? pendingGraphSaveRef.current
        : null;
    const latestProj =
      projectsRef.current.find((p) => p.id === activeProject.id) ?? activeProject;
    const nodesToSave = pending?.nodes ?? latestProj.nodes;
    const edgesToSave = pending?.edges ?? latestProj.edges;
    const metaPatch = extractProjectMetadataPatch(nodesToSave, latestProj);
    pendingGraphSaveRef.current = null;

    const res = await apiFetch<{ project: ProjectItem }>(
      `/api/projects/${activeProject.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          nodes: nodesToSave,
          edges: edgesToSave,
          windowSize: metaPatch.windowSize,
          hopSize: metaPatch.hopSize,
          fftBins: metaPatch.fftBins,
          windowFn: metaPatch.windowFn,
        }),
      }
    );
    setProjects((prev) =>
      prev.map((p) => (p.id === res.project.id ? res.project : p))
    );
    setSavedNotice(true);
    handleAppendLog({
      timestamp: new Date().toTimeString().slice(0, 8),
      level: 'INFO',
      source: 'Database',
      message: `Saved '${res.project.name}' (${res.project.nodes.length} nodes) to persistent database.`,
      isAnomaly: false,
    });
    setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleTrainModel = async () => {
    if (!activeProject) return;
    setIsTraining(true);
    try {
      await flushPendingGraphSave(activeProject.id);
      let customWindows: number[][] | undefined;
      let windowLabels: string[] | undefined;

      if (csvDataset?.mode === 'windows' && csvDataset.windows.length >= 3) {
        // Stratified selection across all classes up to 120 windows so payload fits under 2MB
        const byClass = new Map<string, number[]>();
        csvDataset.windowLabels.forEach((lbl, idx) => {
          const arr = byClass.get(lbl) ?? [];
          arr.push(idx);
          byClass.set(lbl, arr);
        });
        const pickedIndices: number[] = [];
        const perClassCap = Math.max(4, Math.floor(120 / Math.max(1, byClass.size)));
        for (const indices of byClass.values()) {
          const step = Math.max(1, Math.floor(indices.length / perClassCap));
          for (let i = 0; i < indices.length && pickedIndices.length < 120; i += step) {
            pickedIndices.push(indices[i]);
            if (pickedIndices.length >= 120) break;
          }
        }
        customWindows = pickedIndices.map((idx) => csvDataset.windows[idx]);
        windowLabels = pickedIndices.map((idx) => csvDataset.windowLabels[idx]);
      } else if (csvDataset && csvDataset.flatSamples.length >= 64) {
        const samples = csvDataset.flatSamples;
        const winSize = Math.min(256, Math.max(64, activeProject.windowSize));
        customWindows = [];
        for (
          let i = 0;
          i + winSize <= samples.length && customWindows.length < 24;
          i += Math.max(32, Math.floor(winSize / 2))
        ) {
          customWindows.push(samples.slice(i, i + winSize));
        }
        if (customWindows.length < 3) customWindows = undefined;
      } else if (capturedWindowsRef.current.length >= 3) {
        customWindows = capturedWindowsRef.current.slice(-18);
      }

      const res = await apiFetch<{ project: ProjectItem; log: LogEntry }>(
        `/api/projects/${activeProject.id}/train`,
        {
          method: 'POST',
          body: JSON.stringify({ windows: customWindows, windowLabels }),
        }
      );
      setProjects((prev) =>
        prev.map((p) => (p.id === res.project.id ? res.project : p))
      );
      setLiveFrame((prevFrame) => {
        if (!prevFrame || prevFrame.ch2.length < 16) return prevFrame;
        const reEvaluated = executePipelineGraph({
          project: res.project,
          rawSignal: prevFrame.ch2,
          ch1: prevFrame.ch1,
          ch2: prevFrame.ch2,
          ch3: prevFrame.ch3,
          frameNumber: prevFrame.frameNumber,
          prevHistory: prevFrame.anomalyHistory.slice(0, -1),
          thresholdOverride: user?.anomalyThreshold,
        });
        historyRef.current = reEvaluated.anomalyHistory;
        return reEvaluated;
      });
      await refreshActiveProjectTelemetry(activeProject.id);
    } catch (err) {
      handleAppendLog({
        timestamp: new Date().toTimeString().slice(0, 8),
        level: 'ERROR',
        source: 'Trainer',
        message:
          err instanceof Error
            ? err.message
            : 'Model calibration requires >= 3 real signal windows.',
        isAnomaly: false,
      });
    } finally {
      setIsTraining(false);
    }
  };

  const handleCreateProject = async (input: {
    name: string;
    domain: SignalDomain;
    sourceLabel: string;
    modelArch: string;
    sampleRateHz?: number;
    windowSize?: number;
    hopSize?: number;
    fftBins?: number;
    windowFn?: ProjectItem['windowFn'];
    classes?: string[];
    nodes?: SignalFlowNode[];
    edges?: SignalFlowEdge[];
  }) => {
    const res = await apiFetch<{ project: ProjectItem }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    setProjects((prev) => [res.project, ...prev]);
    setActiveProjectId(res.project.id);
    setActiveView('experiment');
  };

  const handleDuplicateProject = async (projectId: number) => {
    const src = projects.find((p) => p.id === projectId);
    if (!src) return;
    const res = await apiFetch<{ project: ProjectItem }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name: `${src.name}_copy`,
        domain: src.domain,
        sourceLabel: src.sourceLabel,
        modelArch: src.modelArch,
        sampleRateHz: src.sampleRateHz,
        windowSize: src.windowSize,
        hopSize: src.hopSize,
        fftBins: src.fftBins,
        windowFn: src.windowFn,
        classes: src.classes,
        nodes: src.nodes,
        edges: src.edges,
      }),
    });
    setProjects((prev) => [res.project, ...prev]);
  };

  const handleDeleteProject = async (projectId: number) => {
    await apiFetch(`/api/projects/${projectId}`, { method: 'DELETE' });
    setProjects((prev) => {
      const next = prev.filter((p) => p.id !== projectId);
      if (activeProjectId === projectId && next[0]) {
        setActiveProjectId(next[0].id);
      }
      return next;
    });
  };

  const handleUpdateConnection = async (
    connId: number,
    patch: Partial<DataSourceConnection> & { passwordInput?: string }
  ): Promise<DataSourceConnection | null> => {
    const res = await apiFetch<{ connection: DataSourceConnection }>(
      `/api/connections/${connId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    setConnections((prev) =>
      prev.map((c) => (c.id === res.connection.id ? res.connection : c))
    );
    return res.connection;
  };

  const handleCreateConnection = async (payload: {
    name: string;
    protocolType: ConnectionProtocol;
    category: ConnectionCategory;
    brokerUrl: string;
    topicOrRegister: string;
    username?: string;
    passwordInput?: string;
    payloadParser?: string;
    baudRate?: number;
    slaveId?: number;
  }): Promise<DataSourceConnection | null> => {
    const res = await apiFetch<{ connection: DataSourceConnection }>(
      '/api/connections',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    setConnections((prev) => [res.connection, ...prev]);
    return res.connection;
  };

  const handleProbeConnection = async (connId: number) => {
    const res = await apiFetch<{
      connection: DataSourceConnection;
      probeDetail: string;
    }>(`/api/connections/${connId}/probe`, { method: 'POST' });
    setConnections((prev) =>
      prev.map((c) => (c.id === res.connection.id ? res.connection : c))
    );
    return res;
  };

  const handleDeleteConnection = async (connId: number) => {
    await apiFetch(`/api/connections/${connId}`, { method: 'DELETE' });
    setConnections((prev) => prev.filter((c) => c.id !== connId));
  };

  const handleChangeDeployment = async (
    patch: Partial<DeploymentConfig> & { rotateToken?: boolean }
  ): Promise<DeploymentConfig | null> => {
    if (!activeProject) return null;
    const res = await apiFetch<{ deployment: DeploymentConfig }>(
      `/api/deployments/${activeProject.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    );
    setDeploymentConfig((prev) => ({
      ...res.deployment,
      plaintextToken: res.deployment.plaintextToken ?? prev?.plaintextToken,
    }));
    return res.deployment;
  };

  const handleTestEndpointInference = async (
    samples: number[],
    plaintextToken?: string
  ): Promise<Record<string, unknown>> => {
    if (!activeProject) throw new Error('No active project');
    if (plaintextToken) {
      const resp = await fetch(`/api/v1/predict/${activeProject.slug}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${plaintextToken}`,
        },
        body: JSON.stringify({ samples }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.error || `HTTP ${resp.status}`);
      }
      await refreshActiveProjectTelemetry(activeProject.id);
      return json;
    }

    const json = await apiFetch<Record<string, unknown>>(
      `/api/deployments/${activeProject.id}/test-predict`,
      {
        method: 'POST',
        body: JSON.stringify({ samples }),
      }
    );
    await refreshActiveProjectTelemetry(activeProject.id);
    return json;
  };

  const handleChangeThreshold = async (val: number) => {
    if (!user) return;
    setUser({ ...user, anomalyThreshold: val });
    if (activeProject) {
      setLiveFrame((prevFrame) => {
        if (!prevFrame || prevFrame.ch2.length < 16) return prevFrame;
        const reEvaluated = executePipelineGraph({
          project: activeProject,
          rawSignal: prevFrame.ch2,
          ch1: prevFrame.ch1,
          ch2: prevFrame.ch2,
          ch3: prevFrame.ch3,
          frameNumber: prevFrame.frameNumber,
          prevHistory: prevFrame.anomalyHistory.slice(0, -1),
          thresholdOverride: val,
        });
        historyRef.current = reEvaluated.anomalyHistory;
        return reEvaluated;
      });
    }
    apiFetch<{ user: AuthUser }>('/api/auth/settings', {
      method: 'PATCH',
      body: JSON.stringify({ anomalyThreshold: val }),
    }).catch(() => {});
  };

  const handleSignOut = async () => {
    if (serialSessionRef.current) {
      await serialSessionRef.current.disconnect().catch(() => {});
      serialSessionRef.current = null;
      setSerialConnected(false);
    }
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setIsRunning(false);
    setUser(null);
    setProjects([]);
    setConnections([]);
    setDeploymentConfig(null);
    setTelemetryLogs([]);
    setTelemetrySummary(EMPTY_SUMMARY);
    setLiveFrame(null);
  };

  const handleResetWorkspace = async () => {
    if (!user) return;
    if (serialSessionRef.current) {
      await serialSessionRef.current.disconnect().catch(() => {});
      serialSessionRef.current = null;
      setSerialConnected(false);
    }
    setIsRunning(false);
    setLiveFrame(null);
    setCsvDataset(null);
    setCsvFilename(null);
    csvCursorRef.current = 0;
    const res = await apiFetch<{ ok: boolean; user: AuthUser }>('/api/auth/reset-workspace', {
      method: 'POST',
    });
    const [projRes, connRes] = await Promise.all([
      apiFetch<{ projects: ProjectItem[] }>('/api/projects'),
      apiFetch<{ connections: DataSourceConnection[] }>('/api/connections'),
    ]);
    setUser(res.user);
    setProjects(projRes.projects);
    setConnections(connRes.connections);
    setActiveProjectId(projRes.projects[0]?.id ?? null);
    setTelemetryLogs([]);
    setTelemetrySummary(EMPTY_SUMMARY);
  };

  const handleDeleteAccount = async () => {
    if (!user) return;
    if (serialSessionRef.current) {
      await serialSessionRef.current.disconnect().catch(() => {});
      serialSessionRef.current = null;
      setSerialConnected(false);
    }
    await apiFetch('/api/auth/account', { method: 'DELETE' });
    setAuthToken(null);
    setIsRunning(false);
    setUser(null);
    setProjects([]);
    setConnections([]);
    setDeploymentConfig(null);
    setTelemetryLogs([]);
    setTelemetrySummary(EMPTY_SUMMARY);
    setLiveFrame(null);
  };

  const experimentLiveStatus = useMemo(() => {
    if (serialConnected) {
      return {
        active: true as const,
        mode: 'serial' as const,
        label: serialMode === 'modbus_rtu' ? 'Modbus RTU Live' : 'Web Serial Live',
      };
    }
    if (csvDataset && csvDataset.flatSamples.length >= 16) {
      return {
        active: isRunning,
        mode: 'csv' as const,
        label: isRunning
          ? `CSV Streaming | ${csvFilename}`
          : `CSV Ready | ${csvFilename}`,
      };
    }
    if (activeProject && isRunning) {
      const mqttNode = activeProject.nodes.find((n) => n.data.blockId === 'mqtt_sub');
      if (mqttNode) {
        const topic = String(
          mqttNode.data.params?.topic ?? activeProject.mqttInputTopic
        ).trim();
        return {
          active: true as const,
          mode: 'http' as const,
          label: `MQTT Sub | ${topic || 'Subscribed'}`,
        };
      }
      const modbusNode = activeProject.nodes.find((n) => n.data.blockId === 'modbus_tcp');
      const mbConnId = Number(modbusNode?.data.params?.connectionId ?? 0);
      const mbConn = mbConnId > 0 ? connections.find((c) => c.id === mbConnId) : undefined;
      const host = String(modbusNode?.data.params?.host ?? mbConn?.brokerUrl ?? '').trim();
      if (host) {
        return {
          active: true as const,
          mode: 'modbus' as const,
          label: `Modbus TCP | ${host}`,
        };
      }
      const httpNode = activeProject.nodes.find((n) => n.data.blockId === 'http_ingest');
      const opcNode = activeProject.nodes.find((n) => n.data.blockId === 'opc_ua');
      const opcEndpoint = String(opcNode?.data.params?.endpointUrl ?? '').trim();
      if (opcNode && opcEndpoint.startsWith('http')) {
        return {
          active: true as const,
          mode: 'http' as const,
          label: 'OPC-UA REST Bridge',
        };
      }
      if (hasCalibratedSignalGenerator(activeProject)) {
        return {
          active: true as const,
          mode: 'synth' as const,
          label: 'Calibrated Signal Gen',
        };
      }
      if (httpNode || opcNode) {
        const httpConnId = Number(httpNode?.data.params?.connectionId ?? 0);
        const httpConn =
          httpConnId > 0 ? connections.find((c) => c.id === httpConnId) : undefined;
        const pollUrl = String(
          httpNode?.data.params?.pollUrl ?? httpConn?.brokerUrl ?? ''
        ).trim();
        const method = String(httpNode?.data.params?.method ?? 'POST').toUpperCase();
        return {
          active: true as const,
          mode: 'http' as const,
          label:
            pollUrl.startsWith('http') && method !== 'POST'
              ? 'Polling | HTTP GET'
              : 'Listening | HTTP Push',
        };
      }
    }
    if (liveFrame) {
      return {
        active: false as const,
        mode: 'idle' as const,
        label: `Idle | Frame #${liveFrame.frameNumber}`,
      };
    }
    return {
      active: false as const,
      mode: 'idle' as const,
      label: 'Idle | No Live Input',
    };
  }, [
    serialConnected,
    serialMode,
    csvDataset,
    csvFilename,
    isRunning,
    activeProject,
    connections,
    liveFrame,
  ]);

  if (authChecking) {
    return (
      <div className="min-h-screen w-screen bg-[#F5F5F5] flex items-center justify-center text-[13px] text-[#616161]">
        Verifying session...
      </div>
    );
  }

  if (!user) {
    return <AuthGate onAuthenticated={(u) => setUser(u)} />;
  }

  if (!activeProject) {
    return (
      <div className="min-h-screen w-screen bg-[#F5F5F5] flex items-center justify-center text-[13px] text-[#616161]">
        Loading AnomaSense workspace from database...
      </div>
    );
  }

  const renderHeaderRight = () => {
    if (activeView === 'projects') {
      const activeSources = connections.filter((c) => c.status !== 'Offline').length;
      return (
        <ProjectsHeaderActions
          searchQuery={projectSearch}
          onSearchChange={setProjectSearch}
          onNewProject={() => setNewProjectModalOpen(true)}
          onImportProject={() => setImportModalOpen(true)}
          activeSourcesCount={activeSources}
        />
      );
    }
    if (activeView === 'experiment') {
      return (
        <ExperimentHeaderActions
          liveStatus={experimentLiveStatus}
          isRunning={isRunning}
          isTraining={isTraining}
          savedNotice={savedNotice}
          onSave={handleSaveCanvas}
          onTrain={handleTrainModel}
          onToggleRun={() => setIsRunning((r) => !r)}
        />
      );
    }
    if (activeView === 'sources') {
      return (
        <DataSourcesHeaderActions
          searchQuery={sourceSearch}
          onSearchChange={setSourceSearch}
          onNewConnection={() => setNewConnModalOpen(true)}
          connections={connections}
        />
      );
    }
    if (activeView === 'deployment') {
      return (
        <DeploymentHeaderActions
          project={activeProject}
          apiRunning={deploymentConfig?.apiRunning ?? true}
        />
      );
    }
    return (
      <TelemetryHeaderActions
        projects={projects}
        activeProject={activeProject}
        onSelectProject={(id) => setActiveProjectId(id)}
        avgMsgRate={telemetrySummary.avgMsgRate}
        onRefresh={() => void refreshActiveProjectTelemetry(activeProject.id)}
        streamPaused={telemetryPaused}
      />
    );
  };

  return (
    <AppShell
      user={user}
      activeView={activeView}
      onNavigate={setActiveView}
      activeProject={activeProject}
      headerRight={renderHeaderRight()}
      anomalyThreshold={user.anomalyThreshold}
      onChangeThreshold={handleChangeThreshold}
      onSignOut={handleSignOut}
      onResetWorkspace={handleResetWorkspace}
      onDeleteAccount={handleDeleteAccount}
    >
      {activeView === 'projects' && (
        <ProjectsView
          projects={projects}
          connections={connections}
          searchQuery={projectSearch}
          onOpenCanvas={(id) => {
            setActiveProjectId(id);
            setActiveView('experiment');
          }}
          onDeployProject={(id) => {
            setActiveProjectId(id);
            setActiveView('deployment');
          }}
          onCreateProject={handleCreateProject}
          onDeleteProject={handleDeleteProject}
          onDuplicateProject={handleDuplicateProject}
          newModalOpen={newProjectModalOpen}
          onCloseNewModal={() => setNewProjectModalOpen(false)}
          importModalOpen={importModalOpen}
          onCloseImportModal={() => setImportModalOpen(false)}
        />
      )}

      {activeView === 'experiment' && (
        <ExperimentView
          project={activeProject}
          connections={connections}
          liveFrame={liveFrame}
          isRunning={isRunning}
          serialSupported={serialSupported}
          serialConnected={serialConnected}
          onToggleSerial={(mode) => void handleToggleWebSerial(mode)}
          logs={telemetryLogs}
          csvDatasetName={csvFilename}
          csvSampleCount={csvDataset?.flatSamples.length ?? 0}
          csvBeatCount={csvDataset?.mode === 'windows' ? csvDataset.windows.length : 0}
          onLoadCsvDataset={(dataset, filename) => handleLoadCsvDataset(dataset, filename)}
          onClearCsvSamples={() => {
            setCsvDataset(null);
            setCsvFilename(null);
            csvCursorRef.current = 0;
          }}
          onAppendLog={handleAppendLog}
          onClearLogs={handleClearLogs}
          onUpdateProjectGraph={handleUpdateProjectGraph}
          inspectorOpen={inspectorOpen}
          onToggleInspector={setInspectorOpen}
          onTriggerAnomalyPulse={() => void runServerFrame({ forceAnomaly: true })}
        />
      )}

      {activeView === 'sources' && (
        <DataSourcesView
          connections={connections}
          searchQuery={sourceSearch}
          onUpdateConnection={handleUpdateConnection}
          onCreateConnection={handleCreateConnection}
          onDeleteConnection={handleDeleteConnection}
          onProbeConnection={handleProbeConnection}
          onStreamCsvToCanvas={(dataset, filename) => {
            handleLoadCsvDataset(dataset, filename);
            setActiveView('experiment');
          }}
          newModalOpen={newConnModalOpen}
          onCloseNewModal={() => setNewConnModalOpen(false)}
        />
      )}

      {activeView === 'deployment' && deploymentConfig && (
        <DeploymentView
          project={activeProject}
          config={deploymentConfig}
          liveFrame={liveFrame}
          telemetrySummary={telemetrySummary}
          onChangeConfig={handleChangeDeployment}
          onTestInference={handleTestEndpointInference}
        />
      )}

      {activeView === 'telemetry' && (
        <TelemetryView
          projects={projects}
          activeProject={activeProject}
          onSelectProject={setActiveProjectId}
          summary={telemetrySummary}
          logs={telemetryLogs}
          streamPaused={telemetryPaused}
          onToggleStreamPaused={() => setTelemetryPaused((p) => !p)}
          onRunSingleFrame={() => void runServerFrame()}
          onClearLogs={handleClearLogs}
        />
      )}
    </AppShell>
  );
}
