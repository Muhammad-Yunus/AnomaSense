import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
  Background,
  BackgroundVariant,
  type Connection,
  ConnectionLineType,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Grid,
  Maximize2,
  Minus,
  Play,
  Plus,
  Radio,
  Save,
  Search,
  Settings,
  Sliders,
  Square,
  Trash2,
  Upload,
  Usb,
  X,
  Zap,
} from 'lucide-react';
import {
  BLOCK_CATEGORIES,
  BLOCK_SPEC_MAP,
  PROCESSING_BLOCKS,
  type ProcessingBlockSpec,
} from '../shared/blockCatalog';
import { hasCalibratedSignalGenerator } from '../shared/dspEngine';
import type {
  DataSourceConnection,
  LiveSignalFrame,
  LogEntry,
  ProjectItem,
  SignalFlowEdge,
  SignalFlowNode,
} from '../types/signalflow';
import {
  CustomFlowNode,
  getCategoryIcon,
  LiveFrameContext,
} from './CustomFlowNode';
import { type ParsedCsvDataset, parseCsvDataset } from '../utils/csvParser';

export interface ExperimentLiveStatus {
  active: boolean;
  mode: 'serial' | 'csv' | 'modbus' | 'http' | 'synth' | 'idle';
  label: string;
}

interface ExperimentViewProps {
  project: ProjectItem;
  connections: DataSourceConnection[];
  liveFrame: LiveSignalFrame | null;
  isRunning: boolean;
  serialSupported: boolean;
  serialConnected: boolean;
  onToggleSerial: (mode?: 'web_serial' | 'modbus_rtu') => void;
  logs: LogEntry[];
  csvDatasetName: string | null;
  csvSampleCount: number;
  csvBeatCount?: number;
  onLoadCsvDataset: (dataset: ParsedCsvDataset, filename: string) => void;
  onClearCsvSamples: () => void;
  onAppendLog: (entry: Omit<LogEntry, 'id'>) => void;
  onClearLogs: () => void;
  onUpdateProjectGraph: (
    projectId: number,
    nodes: SignalFlowNode[],
    edges: SignalFlowEdge[]
  ) => void;
  inspectorOpen: boolean;
  onToggleInspector: (open: boolean) => void;
  onTriggerAnomalyPulse: () => void;
}

const nodeTypes = {
  signalNode: CustomFlowNode,
};

const CanvasControlsOverlay: React.FC<{
  showGrid: boolean;
  onToggleGrid: () => void;
  onUploadCsvClick: () => void;
  serialSupported: boolean;
  serialConnected: boolean;
  showWebSerial: boolean;
  showModbusRtu: boolean;
  onToggleSerial: (mode?: 'web_serial' | 'modbus_rtu') => void;
  showSynthImpulse: boolean;
  onTriggerPulse: () => void;
  csvDatasetName: string | null;
  csvSampleCount: number;
  csvBeatCount?: number;
  onClearCsv: () => void;
}> = ({
  showGrid,
  onToggleGrid,
  onUploadCsvClick,
  serialSupported,
  serialConnected,
  showWebSerial,
  showModbusRtu,
  onToggleSerial,
  showSynthImpulse,
  onTriggerPulse,
  csvDatasetName,
  csvSampleCount,
  csvBeatCount,
  onClearCsv,
}) => {
  const { zoomIn, zoomOut, fitView } = useReactFlow();

  return (
    <div className="absolute bottom-3 left-3 right-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
      <div className="inline-flex items-center bg-white border border-[#D8D8D8] rounded-[6px] shadow-sm overflow-hidden divide-x divide-[#E5E5E5] pointer-events-auto">
        <button
          type="button"
          title="Zoom In"
          onClick={() => zoomIn({ duration: 150 })}
          className="w-8 h-8 flex items-center justify-center text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Zoom Out"
          onClick={() => zoomOut({ duration: 150 })}
          className="w-8 h-8 flex items-center justify-center text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          title="Fit Canvas View"
          onClick={() => fitView({ padding: 0.16, duration: 200 })}
          className="w-8 h-8 flex items-center justify-center text-[#424242] hover:bg-[#F5F5F5] cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          title="Toggle Dot Grid"
          onClick={onToggleGrid}
          className={`w-8 h-8 flex items-center justify-center cursor-pointer ${
            showGrid
              ? 'bg-[#EBF3FC] text-[#0078D4]'
              : 'text-[#424242] hover:bg-[#F5F5F5]'
          }`}
        >
          <Grid className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex items-center gap-2 pointer-events-auto">
        {csvDatasetName ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#EBF3FC] border border-[#B8D7F4] text-[12px] text-[#0078D4] font-medium shadow-xs">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span className="truncate max-w-[150px]">{csvDatasetName}</span>
            <span className="text-[11px] opacity-80">
              ({csvBeatCount && csvBeatCount > 0 ? `${csvBeatCount} beats` : `${csvSampleCount} pts`})
            </span>
            <button
              type="button"
              onClick={onClearCsv}
              title="Unload CSV stream"
              className="ml-1 hover:text-[#C50F1F] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onUploadCsvClick}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-white border border-[#D8D8D8] shadow-sm text-[12px] font-medium text-[#242424] hover:bg-[#F5F5F5] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#0078D4]" />
            Load CSV Waveform
          </button>
        )}

        {showWebSerial && (
          <button
            type="button"
            onClick={() => onToggleSerial('web_serial')}
            disabled={!serialSupported}
            title={
              serialSupported
                ? serialConnected
                  ? 'Disconnect live Web Serial UART port'
                  : 'Connect real hardware via Web Serial (UART)'
                : 'Web Serial API requires Chromium (Chrome/Edge) over HTTPS/localhost'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border shadow-sm text-[12px] font-medium transition-colors ${
              !serialSupported
                ? 'bg-[#F5F5F5] border-[#E0E0E0] text-[#9E9E9E] cursor-not-allowed'
                : serialConnected
                ? 'bg-[#DFF6DD] border-[#A7D9A4] text-[#107C10] hover:bg-[#CDEFD0] cursor-pointer'
                : 'bg-white border-[#D8D8D8] text-[#242424] hover:bg-[#EBF3FC] hover:border-[#B8D7F4] hover:text-[#0078D4] cursor-pointer'
            }`}
          >
            <Usb className="w-3.5 h-3.5" />
            {serialConnected ? 'Disconnect Serial' : 'Connect Serial'}
          </button>
        )}

        {showModbusRtu && (
          <button
            type="button"
            onClick={() => onToggleSerial('modbus_rtu')}
            disabled={!serialSupported}
            title={
              serialSupported
                ? serialConnected
                  ? 'Disconnect live USB-RS485 Modbus RTU port'
                  : 'Connect USB-RS485 adapter via Web Serial (Modbus RTU CRC16)'
                : 'Web Serial API requires Chromium (Chrome/Edge) over HTTPS/localhost'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border shadow-sm text-[12px] font-medium transition-colors ${
              !serialSupported
                ? 'bg-[#F5F5F5] border-[#E0E0E0] text-[#9E9E9E] cursor-not-allowed'
                : serialConnected
                ? 'bg-[#DFF6DD] border-[#A7D9A4] text-[#107C10] hover:bg-[#CDEFD0] cursor-pointer'
                : 'bg-white border-[#D8D8D8] text-[#242424] hover:bg-[#EBF3FC] hover:border-[#B8D7F4] hover:text-[#0078D4] cursor-pointer'
            }`}
          >
            <Usb className="w-3.5 h-3.5" />
            {serialConnected ? 'Disconnect RS485' : 'Connect RS485'}
          </button>
        )}

        {showSynthImpulse && (
          <button
            type="button"
            onClick={onTriggerPulse}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] bg-white border border-[#D8D8D8] shadow-sm text-[12px] font-medium text-[#242424] hover:bg-[#FDE7E9] hover:border-[#E8B3B8] hover:text-[#C50F1F] cursor-pointer transition-colors"
          >
            <Zap className="w-3.5 h-3.5 text-[#C50F1F]" />
            Step Impulse
          </button>
        )}
      </div>
    </div>
  );
};

const ExperimentCanvasInner: React.FC<ExperimentViewProps> = ({
  project,
  connections,
  liveFrame,
  isRunning,
  serialSupported,
  serialConnected,
  onToggleSerial,
  logs,
  csvDatasetName,
  csvSampleCount,
  csvBeatCount,
  onLoadCsvDataset,
  onClearCsvSamples,
  onAppendLog,
  onClearLogs,
  onUpdateProjectGraph,
  inspectorOpen,
  onToggleInspector,
  onTriggerAnomalyPulse,
}) => {
  const showSynthImpulse = useMemo(() => hasCalibratedSignalGenerator(project), [project]);
  const reactFlowWrapper = useRef<HTMLDivElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const { screenToFlowPosition, fitView } = useReactFlow();

  const toCurvedEdges = useCallback(
    (list: SignalFlowEdge[]): SignalFlowEdge[] =>
      list.map((edge) =>
        !edge.type || edge.type === 'smoothstep' || edge.type === 'step'
          ? { ...edge, type: 'default' }
          : edge
      ),
    []
  );

  const [nodes, setNodes, onNodesChange] = useNodesState<SignalFlowNode>(project.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<SignalFlowEdge>(
    toCurvedEdges(project.edges)
  );

  // Sync nodes/edges when switching active project
  useEffect(() => {
    setNodes(project.nodes);
    setEdges(toCurvedEdges(project.edges));
    setSelectedNodeId(null);
    setRightTab('preview');
    setTimeout(() => {
      fitView({ padding: 0.14, duration: 200 });
    }, 40);
  }, [project.id, setNodes, setEdges, toCurvedEdges, fitView]);

  // Persist graph edits back to parent project state
  const syncTimeoutRef = useRef<number | null>(null);
  useEffect(() => {
    if (syncTimeoutRef.current) window.clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = window.setTimeout(() => {
      onUpdateProjectGraph(project.id, nodes, edges);
    }, 80);
    return () => {
      if (syncTimeoutRef.current) window.clearTimeout(syncTimeoutRef.current);
    };
  }, [nodes, edges, project.id, onUpdateProjectGraph]);

  const [librarySearch, setLibrarySearch] = useState('');
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [showGrid, setShowGrid] = useState(true);
  const [logDockOpen, setLogDockOpen] = useState(true);
  const [logTab, setLogTab] = useState<'system' | 'stream' | 'anomalies'>('system');
  const [autoScroll, setAutoScroll] = useState(true);
  const [serialCmd, setSerialCmd] = useState('');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<'preview' | 'properties'>('preview');
  const [chartTab, setChartTab] = useState<'fft' | 'envelope'>('fft');
  const logBodyRef = useRef<HTMLDivElement | null>(null);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  const selectedNodeSpec = useMemo(
    () =>
      selectedNode
        ? BLOCK_SPEC_MAP[selectedNode.data.blockId as keyof typeof BLOCK_SPEC_MAP] ?? null
        : null,
    [selectedNode]
  );

  const mergedSelectedParams = useMemo(() => {
    if (!selectedNode) return {} as Record<string, string | number>;
    return {
      ...(selectedNodeSpec?.defaultParams ?? {}),
      ...(selectedNode.data.params ?? {}),
    };
  }, [selectedNode, selectedNodeSpec]);

  useEffect(() => {
    if (autoScroll && logBodyRef.current) {
      logBodyRef.current.scrollTop = logBodyRef.current.scrollHeight;
    }
  }, [logs, autoScroll, logTab]);

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      if (connection.source === connection.target) return;
      setEdges((eds) => {
        const exists = eds.some(
          (e) =>
            e.source === connection.source &&
            e.target === connection.target &&
            (e.sourceHandle ?? null) === (connection.sourceHandle ?? null) &&
            (e.targetHandle ?? null) === (connection.targetHandle ?? null)
        );
        if (exists) return eds;
        return addEdge({ ...connection, type: 'default' }, eds);
      });
    },
    [setEdges]
  );

  const addBlockNode = useCallback(
    (spec: ProcessingBlockSpec, pos?: { x: number; y: number }) => {
      const id = `node-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
      const newNode: SignalFlowNode = {
        id,
        type: 'signalNode',
        position: pos ?? {
          x: 240 + (nodes.length % 4) * 58,
          y: 70 + (nodes.length % 3) * 85,
        },
        data: {
          label: spec.label,
          subtitle: spec.defaultSubtitle,
          blockId: spec.blockId,
          category: spec.category,
          isLive: false,
          params: { ...spec.defaultParams },
        },
      };
      setNodes((nds) => [...nds, newNode]);
      setSelectedNodeId(id);
      onAppendLog({
        timestamp: new Date().toTimeString().slice(0, 8),
        level: 'INFO',
        source: 'Canvas',
        message: `Added block '${spec.label}' [${spec.blockId}] (${spec.category})`,
        isAnomaly: false,
      });
    },
    [nodes.length, setNodes, onAppendLog]
  );

  const handleDragStart = (e: React.DragEvent, spec: ProcessingBlockSpec) => {
    e.dataTransfer.setData('application/signalflow-blockid', spec.blockId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const blockId = e.dataTransfer.getData('application/signalflow-blockid');
      if (!blockId) return;
      const spec = BLOCK_SPEC_MAP[blockId as keyof typeof BLOCK_SPEC_MAP];
      if (!spec) return;
      const position = screenToFlowPosition({
        x: e.clientX,
        y: e.clientY,
      });
      addBlockNode(spec, position);
    },
    [screenToFlowPosition, addBlockNode]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const handleUpdateSelectedParam = (key: string, rawVal: string) => {
    if (!selectedNode) return;
    const baseVal =
      selectedNode.data.params?.[key] ?? selectedNodeSpec?.defaultParams?.[key];
    const isNumericParam = typeof baseVal === 'number';
    if (isNumericParam && rawVal.trim() === '') {
      return;
    }
    const parsedNum = Number(rawVal);
    if (isNumericParam && !Number.isFinite(parsedNum)) {
      return;
    }
    const parsedVal = isNumericParam ? parsedNum : rawVal;
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id !== selectedNode.id) return n;
        const nextParams = {
          ...(selectedNodeSpec?.defaultParams ?? {}),
          ...(n.data.params ?? {}),
          [key]: parsedVal,
        };
        const summary = Object.entries(nextParams)
          .slice(0, 2)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' | ');
        return {
          ...n,
          data: {
            ...n.data,
            params: nextParams,
            subtitle: summary || n.data.subtitle,
          },
        };
      })
    );
  };

  const handleLinkDataSource = (connIdStr: string) => {
    if (!selectedNode) return;
    const connId = Number(connIdStr);
    const conn = Number.isInteger(connId) && connId > 0
      ? connections.find((c) => c.id === connId)
      : undefined;

    setNodes((nds) =>
      nds.map((n) => {
        if (n.id !== selectedNode.id) return n;
        const nextParams: Record<string, string | number> = {
          ...(selectedNodeSpec?.defaultParams ?? {}),
          ...(n.data.params ?? {}),
          connectionId: conn ? conn.id : 0,
        };
        if (conn) {
          if (n.data.blockId === 'modbus_tcp') {
            const clean = conn.brokerUrl.trim().replace(/^(modbus|tcp):\/\//i, '').split('/')[0];
            const [h, p] = clean.split(':');
            if (h) nextParams['host'] = h;
            if (p && Number(p) > 0) nextParams['port'] = Number(p);
            if (conn.slaveId) nextParams['slaveId'] = conn.slaveId;
            if (conn.topicOrRegister.toLowerCase().includes('input')) nextParams['functionCode'] = 4;
          } else if (n.data.blockId === 'modbus_rtu') {
            if (conn.baudRate) nextParams['baudRate'] = conn.baudRate;
            if (conn.slaveId) nextParams['slaveId'] = conn.slaveId;
          } else if (n.data.blockId === 'web_serial') {
            if (conn.baudRate) nextParams['baudRate'] = conn.baudRate;
          } else if (n.data.blockId === 'mqtt_sub') {
            if (conn.brokerUrl) nextParams['brokerUrl'] = conn.brokerUrl;
            if (conn.topicOrRegister) nextParams['topic'] = conn.topicOrRegister;
            if (conn.clientId) nextParams['clientId'] = conn.clientId;
          } else if (n.data.blockId === 'http_ingest') {
            if (conn.brokerUrl.startsWith('http')) nextParams['pollUrl'] = conn.brokerUrl;
            if (conn.topicOrRegister.startsWith('/')) nextParams['route'] = conn.topicOrRegister;
          } else if (n.data.blockId === 'csv_replay') {
            if (conn.brokerUrl) {
              nextParams['datasetUrl'] = conn.brokerUrl;
              nextParams['datasetFile'] = conn.brokerUrl.split('/').pop() || 'dataset.csv';
            }
          }
        }
        return {
          ...n,
          data: {
            ...n.data,
            params: nextParams,
            subtitle: conn ? `${conn.name}` : n.data.subtitle,
          },
        };
      })
    );

    if (conn && conn.protocolType === 'File / Dataset (CSV)' && conn.brokerUrl.startsWith('/assets/')) {
      const fname = conn.brokerUrl.split('/').pop() || 'dataset.csv';
      fetch(conn.brokerUrl)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((text) => {
          const parsed = parseCsvDataset(text);
          if (parsed.flatSamples.length >= 16) {
            onLoadCsvDataset(parsed, fname);
          }
        })
        .catch(() => {});
    }
  };

  const handleUpdateSelectedLabel = (newLabel: string) => {
    if (!selectedNode) return;
    setNodes((nds) =>
      nds.map((n) =>
        n.id === selectedNode.id
          ? { ...n, data: { ...n.data, label: newLabel } }
          : n
      )
    );
  };

  const handleDeleteSelectedNode = () => {
    if (!selectedNode) return;
    const targetId = selectedNode.id;
    setNodes((nds) => nds.filter((n) => n.id !== targetId));
    setEdges((eds) => eds.filter((e) => e.source !== targetId && e.target !== targetId));
    setSelectedNodeId(null);
    setRightTab('preview');
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseCsvDataset(text);
    e.target.value = '';
    if (parsed.flatSamples.length < 16) {
      onAppendLog({
        timestamp: new Date().toTimeString().slice(0, 8),
        level: 'ERROR',
        source: 'CSV Loader',
        message: `File '${file.name}' must contain at least 16 numeric samples (found ${parsed.flatSamples.length}).`,
        isAnomaly: false,
      });
      return;
    }
    onLoadCsvDataset(parsed, file.name);
  };

  const anomalyLogs = useMemo(() => logs.filter((l) => l.isAnomaly), [logs]);

  const visibleLogs = useMemo(() => {
    if (logTab === 'anomalies') return anomalyLogs;
    if (logTab === 'stream') {
      return logs.filter(
        (l) =>
          l.source.includes('Inference') ||
          l.source.includes('Window') ||
          l.source.includes('HTTP') ||
          l.source.includes('CSV')
      );
    }
    return logs;
  }, [logs, anomalyLogs, logTab]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = serialCmd.trim();
    if (!cmd) return;
    const ts = new Date().toTimeString().slice(0, 8);
    onAppendLog({
      timestamp: ts,
      level: 'INFO',
      source: 'Console TX',
      message: `> ${cmd}`,
      isAnomaly: false,
    });
    const upper = cmd.toUpperCase();
    if (showSynthImpulse && (upper.includes('SPIKE') || upper.includes('STEP'))) {
      onTriggerAnomalyPulse();
    } else if (upper === 'CLEAR') {
      onClearLogs();
    } else if (upper === 'STATUS') {
      onAppendLog({
        timestamp: ts,
        level: 'INFO',
        source: 'DSP Engine',
        message: liveFrame
          ? `ExecutedBlocks=[${liveFrame.executedBlocks.join(', ')}] | fs=${project.sampleRateHz}Hz | Window=${project.windowSize}`
          : `Pipeline idle (no live signal) | Nodes=${nodes.length} | fs=${project.sampleRateHz}Hz | Window=${project.windowSize}`,
        isAnomaly: false,
      });
    } else {
      onAppendLog({
        timestamp: ts,
        level: 'WARN',
        source: 'Console',
        message: `Unknown command '${cmd}'. Supported: STATUS, CLEAR${showSynthImpulse ? ', STEP' : ''}.`,
        isAnomaly: false,
      });
    }
    setSerialCmd('');
  };

  const handleExportLog = () => {
    const content = logs
      .map((l) => `[${l.timestamp}] [${l.level}] [${l.source}] ${l.message}`)
      .join('\n');
    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name}_telemetry.log`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Auto-scale oscilloscope domain cleanly around signal range when a live frame exists
  const oscWidth = 300;
  const oscHeight = 148;
  const { waveMin, waveMax } = useMemo(() => {
    if (!liveFrame) return { waveMin: -1, waveMax: 1 };
    const all = [...liveFrame.ch1, ...liveFrame.ch2, ...liveFrame.ch3];
    if (all.length === 0) return { waveMin: -1, waveMax: 1 };
    let minV = Infinity;
    let maxV = -Infinity;
    for (const v of all) {
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (minV < 0 && maxV > 0) {
      const absMax = Math.max(1e-3, Math.abs(minV), Math.abs(maxV)) * 1.1;
      return { waveMin: -absMax, waveMax: absMax };
    }
    const span = Math.max(1e-3, maxV - minV);
    return {
      waveMin: minV - span * 0.08,
      waveMax: maxV + span * 0.08,
    };
  }, [liveFrame]);

  const formatOscTick = (v: number) => {
    const span = waveMax - waveMin;
    if (Math.abs(v) < 1e-6) return '0';
    if (span <= 3) return v.toFixed(2);
    if (span <= 25) return v.toFixed(1);
    return Math.round(v).toString();
  };

  const mapOscY = (v: number) => {
    const clamped = Math.max(waveMin, Math.min(waveMax, v));
    const range = Math.max(1e-5, waveMax - waveMin);
    return ((waveMax - clamped) / range) * (oscHeight - 16) + 8;
  };
  const buildWavePath = (samples: number[]) =>
    samples
      .map((v, i) => {
        const x = (i / Math.max(1, samples.length - 1)) * oscWidth;
        const y = mapOscY(v);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  // FFT & Envelope chart mapping (auto-scaled around actual amplitude so low-voltage signals like ECG never appear flat)
  const fftWidth = 300;
  const fftHeight = 142;
  const nyquist = useMemo(() => {
    if (liveFrame && liveFrame.fftBins.length > 0) {
      return Math.max(10, liveFrame.fftBins[liveFrame.fftBins.length - 1].freqHz);
    }
    return Math.max(25, project.sampleRateHz / 2);
  }, [liveFrame, project.sampleRateHz]);

  const maxFftMag = useMemo(() => {
    if (!liveFrame || liveFrame.fftBins.length === 0) return 1;
    const peak = Math.max(...liveFrame.fftBins.map((b) => b.magnitude), 0);
    if (peak <= 0) return 1;
    const padded = peak * 1.18;
    if (padded < 0.1) return Number(padded.toFixed(3));
    if (padded < 1) return Number(padded.toFixed(2));
    if (padded < 10) return Number(padded.toFixed(1));
    return Math.ceil(padded);
  }, [liveFrame]);

  const formatMagTick = (v: number) => {
    if (v <= 1e-6) return '0';
    if (v < 0.1) return v.toFixed(3);
    if (v < 1) return v.toFixed(2);
    if (v < 10) return v.toFixed(1);
    return Math.round(v).toString();
  };

  const fftPoints = (liveFrame?.fftBins ?? []).map((b) => {
    const x = (b.freqHz / nyquist) * fftWidth;
    const y = fftHeight - 10 - (Math.min(maxFftMag, b.magnitude) / maxFftMag) * (fftHeight - 18);
    return { x, y };
  });
  const fftLine = fftPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const fftArea =
    fftPoints.length > 0 ? `0,${fftHeight - 10} ${fftLine} ${fftWidth},${fftHeight - 10}` : '';

  const envMax = useMemo(() => {
    if (!liveFrame || liveFrame.envelopeSignal.length === 0) return 1;
    const peak = Math.max(...liveFrame.envelopeSignal, 0);
    if (peak <= 0) return 1;
    const padded = peak * 1.15;
    if (padded < 0.1) return Number(padded.toFixed(3));
    if (padded < 1) return Number(padded.toFixed(2));
    if (padded < 10) return Number(padded.toFixed(1));
    return Math.ceil(padded);
  }, [liveFrame]);

  const envLine = (liveFrame?.envelopeSignal ?? [])
    .map((v, i, arr) => {
      const x = (i / Math.max(1, arr.length - 1)) * fftWidth;
      const y = fftHeight - 10 - (Math.min(envMax, v) / envMax) * (fftHeight - 18);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const envArea =
    liveFrame && liveFrame.envelopeSignal.length > 0
      ? `0,${fftHeight - 10} ${envLine} ${fftWidth},${fftHeight - 10}`
      : '';

  return (
    <LiveFrameContext.Provider value={liveFrame}>
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={handleCsvUpload}
        />

        {/* Left Sidebar: NODE LIBRARY (66 Processing Blocks across 8 Categories) */}
        <aside className="w-[248px] shrink-0 bg-[#FAFAFA] border-r border-[#E0E0E0] flex flex-col min-h-0">
          <div className="px-3.5 pt-3 pb-2.5 border-b border-[#EAEAEA]">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-semibold tracking-wider text-[#616161] uppercase">
                NODE LIBRARY
              </p>
              <span className="px-1.5 py-0.5 rounded bg-[#EBF3FC] text-[#0078D4] text-[10px] font-semibold tabular-nums">
                {PROCESSING_BLOCKS.length} Blocks
              </span>
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#707070] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Search 66 DSP & ML blocks..."
                className="w-full pl-8 pr-2.5 py-1.5 text-[12px] rounded-[5px] border border-[#D8D8D8] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1.5">
            {BLOCK_CATEGORIES.map((category) => {
              const q = librarySearch.trim().toLowerCase();
              const filteredItems = PROCESSING_BLOCKS.filter(
                (b) =>
                  b.category === category &&
                  (!q ||
                    b.label.toLowerCase().includes(q) ||
                    b.description.toLowerCase().includes(q) ||
                    b.blockId.toLowerCase().includes(q))
              );
              if (filteredItems.length === 0) return null;
              const isCollapsed = q ? false : Boolean(collapsedCats[category]);
              const CatIcon = getCategoryIcon(category);

              return (
                <div key={category}>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedCats((prev) => ({
                        ...prev,
                        [category]: !prev[category],
                      }))
                    }
                    className="w-full px-1.5 py-1 flex items-center justify-between gap-1 text-[10.5px] font-semibold tracking-wide text-[#525252] hover:text-[#242424] cursor-pointer"
                  >
                    <span className="flex items-center gap-1 truncate">
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 text-[#707070] shrink-0" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-[#707070] shrink-0" />
                      )}
                      <span className="truncate">{category}</span>
                    </span>
                    <span className="text-[10px] text-[#707070] font-mono">
                      {filteredItems.length}
                    </span>
                  </button>

                  {!isCollapsed && (
                    <div className="mt-0.5 space-y-0.5 pl-1">
                      {filteredItems.map((spec) => (
                        <div
                          key={spec.blockId}
                          draggable
                          onDragStart={(e) => handleDragStart(e, spec)}
                          onClick={() => addBlockNode(spec)}
                          title={`${spec.description}${spec.esp32Supported ? ' (ESP32 Supported)' : ' (Cloud/Gateway)'}`}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] text-[12.5px] text-[#242424] hover:bg-[#EBF3FC] hover:text-[#0078D4] cursor-grab active:cursor-grabbing transition-colors select-none"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <CatIcon className="w-3.5 h-3.5 text-[#525252] shrink-0" strokeWidth={1.7} />
                            <span className="truncate">{spec.label}</span>
                          </span>
                          {spec.esp32Supported && (
                            <span className="text-[9px] font-mono px-1 rounded bg-[#F0F0F0] text-[#616161] shrink-0">
                              MCU
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center Main Column: Flow Canvas + Bottom Telemetry & Event Log Dock */}
        <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden">
          <div
            ref={reactFlowWrapper}
            className="flex-1 min-h-0 relative bg-white"
            onDrop={handleDrop}
            onDragOver={handleDragOver}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onNodeDoubleClick={(_, node) => {
                setSelectedNodeId(node.id);
                setRightTab('properties');
                onToggleInspector(true);
              }}
              onPaneClick={() => setSelectedNodeId(null)}
              deleteKeyCode={['Backspace', 'Delete']}
              nodeTypes={nodeTypes}
              defaultEdgeOptions={{ type: 'default' }}
              connectionLineType={ConnectionLineType.Bezier}
              className="light bg-white"
              fitView
              fitViewOptions={{ padding: 0.14 }}
              proOptions={{ hideAttribution: true }}
            >
              {showGrid && (
                <Background
                  variant={BackgroundVariant.Dots}
                  gap={16}
                  size={1.2}
                  color="#D0D7E2"
                  bgColor="#FFFFFF"
                />
              )}
              <CanvasControlsOverlay
                showGrid={showGrid}
                onToggleGrid={() => setShowGrid((g) => !g)}
                onUploadCsvClick={() => csvInputRef.current?.click()}
                serialSupported={serialSupported}
                serialConnected={serialConnected}
                showModbusRtu={nodes.some((n) => n.data.blockId === 'modbus_rtu')}
                showWebSerial={
                  nodes.some((n) => n.data.blockId === 'web_serial') ||
                  !nodes.some((n) => n.data.blockId === 'modbus_rtu')
                }
                onToggleSerial={onToggleSerial}
                showSynthImpulse={showSynthImpulse}
                onTriggerPulse={onTriggerAnomalyPulse}
                csvDatasetName={csvDatasetName}
                csvSampleCount={csvSampleCount}
                csvBeatCount={csvBeatCount}
                onClearCsv={onClearCsvSamples}
              />
            </ReactFlow>

            {!logDockOpen && (
              <button
                type="button"
                onClick={() => setLogDockOpen(true)}
                className="absolute bottom-14 right-3 z-10 px-3 py-1.5 rounded-[6px] bg-white border border-[#D8D8D8] shadow-sm text-[12px] font-medium text-[#242424] hover:bg-[#F5F5F5] cursor-pointer"
              >
                Show Telemetry Log
              </button>
            )}
            {!inspectorOpen && (
              <button
                type="button"
                onClick={() => onToggleInspector(true)}
                className="absolute top-3 right-3 z-10 px-3 py-1.5 rounded-[6px] bg-white border border-[#D8D8D8] shadow-sm text-[12px] font-medium text-[#0078D4] hover:bg-[#EBF3FC] cursor-pointer"
              >
                Open Signal Inspector
              </button>
            )}
          </div>

          {/* Bottom Center Dock: Telemetry & Event Log (220px) */}
          {logDockOpen && (
            <section className="h-[220px] shrink-0 bg-white border-t border-[#E0E0E0] flex flex-col">
              <div className="px-4 pt-2 border-b border-[#EAEAEA] flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[#242424] pb-2">
                  Telemetry &amp; Event Log
                </span>
                <button
                  type="button"
                  onClick={() => setLogDockOpen(false)}
                  aria-label="Collapse Telemetry Log"
                  className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer mb-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="px-4 flex items-center gap-5 border-b border-[#EAEAEA] text-[12px]">
                <button
                  type="button"
                  onClick={() => setLogTab('system')}
                  className={`py-1.5 border-b-2 font-medium cursor-pointer transition-colors ${
                    logTab === 'system'
                      ? 'border-[#0078D4] text-[#242424]'
                      : 'border-transparent text-[#616161] hover:text-[#242424]'
                  }`}
                >
                  System Log
                </button>
                <button
                  type="button"
                  onClick={() => setLogTab('stream')}
                  className={`py-1.5 border-b-2 font-medium cursor-pointer transition-colors ${
                    logTab === 'stream'
                      ? 'border-[#0078D4] text-[#242424]'
                      : 'border-transparent text-[#616161] hover:text-[#242424]'
                  }`}
                >
                  Stream Monitor
                </button>
                <button
                  type="button"
                  onClick={() => setLogTab('anomalies')}
                  className={`py-1.5 border-b-2 font-medium cursor-pointer transition-colors ${
                    logTab === 'anomalies'
                      ? 'border-[#0078D4] text-[#242424]'
                      : 'border-transparent text-[#616161] hover:text-[#242424]'
                  }`}
                >
                  Anomalies [{anomalyLogs.length}]
                </button>
              </div>

              <div
                ref={logBodyRef}
                className="flex-1 overflow-y-auto px-4 py-2 font-mono text-[12px] leading-[1.55] text-[#242424] space-y-0.5 bg-[#FFFFFF]"
              >
                {visibleLogs.length === 0 ? (
                  <p className="text-[#707070] py-2">
                    No database log entries yet. Click Run or Train to execute pipeline inference.
                  </p>
                ) : (
                  visibleLogs.map((entry) => (
                    <div
                      key={entry.id}
                      className={`tabular-nums ${
                        entry.isAnomaly
                          ? 'text-[#A4262C]'
                          : entry.level === 'ERROR'
                          ? 'text-[#C50F1F]'
                          : 'text-[#242424]'
                      }`}
                    >
                      <span className="text-[#616161]">[{entry.timestamp}]</span>{' '}
                      <span className="text-[#525252]">[{entry.source}]</span>{' '}
                      <span>{entry.message}</span>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={handleCommandSubmit}
                className="px-4 py-1.5 border-t border-[#EAEAEA] bg-[#FAFAFA] flex items-center gap-2"
              >
                <input
                  type="text"
                  value={serialCmd}
                  onChange={(e) => setSerialCmd(e.target.value)}
                  placeholder={`Send pipeline command... (STATUS, CLEAR${showSynthImpulse ? ', STEP' : ''})`}
                  className="flex-1 px-2.5 py-1 text-[12px] font-mono rounded-[5px] border border-[#D8D8D8] bg-white focus:outline-none focus:border-[#0078D4]"
                />
                <button
                  type="button"
                  onClick={onClearLogs}
                  className="px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[12px] font-medium text-[#242424] cursor-pointer"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={handleExportLog}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[12px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#525252]" />
                  Export Log
                </button>
                <label className="inline-flex items-center gap-1.5 text-[12px] text-[#424242] cursor-pointer select-none whitespace-nowrap pl-1">
                  <input
                    type="checkbox"
                    checked={autoScroll}
                    onChange={(e) => setAutoScroll(e.target.checked)}
                    className="accent-[#0078D4] rounded cursor-pointer"
                  />
                  auto-scroll
                </label>
              </form>
            </section>
          )}
        </div>

        {/* Right Inspector Panel: Live Signal Preview & Node Properties (340px) */}
        {inspectorOpen && (
          <aside className="w-[340px] shrink-0 bg-[#FAFAFA] border-l border-[#E0E0E0] flex flex-col min-h-0">
            <div className="px-4 pt-2.5 pb-2 bg-white border-b border-[#EAEAEA] flex items-center justify-between">
              <h2 className="text-[13.5px] font-semibold text-[#242424] truncate">
                {rightTab === 'preview'
                  ? 'Live Signal Preview & Anomaly Inspector'
                  : 'Node Block Properties'}
              </h2>
              <button
                type="button"
                onClick={() => onToggleInspector(false)}
                aria-label="Close Inspector"
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 bg-white flex items-center gap-5 border-b border-[#EAEAEA] text-[12px] shrink-0">
              <button
                type="button"
                onClick={() => setRightTab('preview')}
                className={`py-2 border-b-2 font-medium cursor-pointer transition-colors whitespace-nowrap ${
                  rightTab === 'preview'
                    ? 'border-[#0078D4] text-[#242424]'
                    : 'border-transparent text-[#616161] hover:text-[#242424]'
                }`}
              >
                Live Signal Preview
              </button>
              <button
                type="button"
                onClick={() => setRightTab('properties')}
                className={`py-2 border-b-2 font-medium cursor-pointer transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                  rightTab === 'properties'
                    ? 'border-[#0078D4] text-[#242424]'
                    : 'border-transparent text-[#616161] hover:text-[#242424]'
                }`}
              >
                <span>Node Properties</span>
                {selectedNode && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0078D4]" />
                )}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              {rightTab === 'properties' ? (
                !selectedNode ? (
                  <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-4 space-y-2 text-[12px] text-[#424242]">
                    <div className="flex items-center gap-2 text-[#242424] font-semibold">
                      <Sliders className="w-4 h-4 text-[#0078D4]" />
                      <span>No Node Block Selected</span>
                    </div>
                    <p className="text-[#616161] leading-relaxed">
                      Double-click any block on the flow canvas to inspect and configure its parameters here.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[13px] font-semibold text-[#242424] truncate">
                            {selectedNode.data.label}
                          </p>
                          <p className="text-[11px] font-mono text-[#707070] truncate">
                            {selectedNode.data.blockId} · {selectedNode.data.category}
                          </p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-[4px] text-[10px] font-mono shrink-0 ${
                            selectedNodeSpec?.esp32Supported
                              ? 'bg-[#EBF3FC] text-[#0078D4]'
                              : 'bg-[#F0F0F0] text-[#616161]'
                          }`}
                        >
                          {selectedNodeSpec?.esp32Supported ? 'MCU + API' : 'Cloud API'}
                        </span>
                      </div>
                      {selectedNodeSpec?.description && (
                        <p className="text-[11.5px] text-[#525252] leading-relaxed">
                          {selectedNodeSpec.description}
                        </p>
                      )}
                      <div className="pt-1 border-t border-[#F0F0F0]">
                        <label className="block text-[11px] font-medium text-[#525252] mb-1">
                          Block Label
                        </label>
                        <input
                          type="text"
                          value={selectedNode.data.label}
                          onChange={(e) => handleUpdateSelectedLabel(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#D1D1D1] text-[12px] text-[#242424] bg-white focus:outline-none focus:border-[#0078D4]"
                        />
                      </div>
                    </div>

                    <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3.5 space-y-2.5">
                      <h3 className="text-[12px] font-semibold text-[#242424]">
                        DSP &amp; Model Parameters
                      </h3>
                      {selectedNode.data.category === 'SOURCES' &&
                        selectedNode.data.blockId !== 'sine_synth' && (
                          <div className="pb-2 mb-1 border-b border-[#F0F0F0]">
                            <label className="block text-[11px] font-medium text-[#525252] mb-1">
                              Linked Data Source (Credentials &amp; Config)
                            </label>
                            <select
                              value={String(mergedSelectedParams['connectionId'] ?? 0)}
                              onChange={(e) => handleLinkDataSource(e.target.value)}
                              className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#D1D1D1] text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                            >
                              <option value="0">— Manual Block Parameters —</option>
                              {connections.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name} ({c.protocolType})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      {Object.entries(mergedSelectedParams).filter(([k]) => k !== 'connectionId').length === 0 ? (
                        <p className="text-[#707070] text-[11.5px]">
                          No configurable scalar parameters for this block.
                        </p>
                      ) : (
                        <div className="space-y-2">
                          {Object.entries(mergedSelectedParams)
                            .filter(([k]) => k !== 'connectionId')
                            .map(([key, val]) => (
                            <div
                              key={key}
                              className="flex items-center justify-between gap-3"
                            >
                              <label className="text-[11.5px] font-mono text-[#525252] truncate">
                                {key}
                              </label>
                              {key === 'windowFn' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="Hanning">Hanning</option>
                                  <option value="Hamming">Hamming</option>
                                  <option value="Blackman">Blackman</option>
                                  <option value="Rectangular">Rectangular</option>
                                </select>
                              ) : key === 'speed' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="0.5x">0.5x</option>
                                  <option value="1.0x">1.0x</option>
                                  <option value="2.0x">2.0x</option>
                                </select>
                              ) : key === 'format' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="auto">auto</option>
                                  <option value="int16">int16</option>
                                  <option value="uint16">uint16</option>
                                  <option value="float32_be">float32_be</option>
                                  <option value="float32_le">float32_le</option>
                                </select>
                              ) : key === 'functionCode' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="3">3 (Holding)</option>
                                  <option value="4">4 (Input)</option>
                                </select>
                              ) : key === 'method' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="POST">POST (Webhook Push)</option>
                                  <option value="GET">GET (Poll Endpoint)</option>
                                </select>
                              ) : key === 'qos' ? (
                                <select
                                  value={String(val)}
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] bg-white focus:outline-none focus:border-[#0078D4]"
                                >
                                  <option value="0">0 (At most once)</option>
                                  <option value="1">1 (At least once)</option>
                                  <option value="2">2 (Exactly once)</option>
                                </select>
                              ) : (
                                <input
                                  type={typeof val === 'number' ? 'number' : 'text'}
                                  step="any"
                                  value={val}
                                  placeholder={
                                    typeof val === 'string' && val === '' ? 'Not set' : undefined
                                  }
                                  onChange={(e) =>
                                    handleUpdateSelectedParam(key, e.target.value)
                                  }
                                  className="w-36 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] font-mono text-[11.5px] text-right bg-white focus:outline-none focus:border-[#0078D4]"
                                />
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => setRightTab('preview')}
                        className="px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-[12px] font-medium text-[#242424] cursor-pointer"
                      >
                        Back to Signal Preview
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteSelectedNode}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#F1B8BE] bg-[#FDE7E9] hover:bg-[#FAD2D6] text-[12px] font-medium text-[#C50F1F] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete Block
                      </button>
                    </div>
                  </div>
                )
              ) : !liveFrame ? (
                <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-4 space-y-2.5 text-[12px] text-[#424242]">
                  <div className="flex items-center gap-2 text-[#242424] font-semibold">
                    <Radio className="w-4 h-4 text-[#707070]" />
                    <span>Awaiting Real Signal Input</span>
                  </div>
                  <p className="text-[#616161] leading-relaxed">
                    No dummy stream is active. Feed real time-series samples into this pipeline using one of the supported ingestion paths:
                  </p>
                  <ul className="space-y-1.5 text-[11.5px] text-[#424242] list-disc pl-4">
                    <li>Click <strong>Connect Serial</strong> to stream UART frames via Web Serial.</li>
                    <li>Click <strong>Load CSV Waveform</strong> to replay real recorded samples.</li>
                    <li>Select the <strong>Modbus TCP Poller</strong> block and set a reachable host IP.</li>
                    <li>POST JSON <code className="font-mono bg-[#F3F3F3] px-1 rounded">samples</code> to the deployed REST endpoint.</li>
                    <li>Add a <strong>Calibrated Signal Gen</strong> node for controlled sine test signals.</li>
                  </ul>
                </div>
              ) : (
                <>
                  {/* Chart 1: Real-Time Current & Vibration Signal */}
                  <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <h3 className="text-[12px] font-semibold text-[#242424]">
                        Real-Time Signal {liveFrame.ch1.length > 0 && liveFrame.ch3.length > 0 ? '(Ch1/Ch2/Ch3)' : '(Primary Ch)'}
                      </h3>
                      {isRunning && (
                        <span className="text-[10px] font-mono text-[#0078D4] font-semibold">
                          LIVE · #{liveFrame.frameNumber}
                        </span>
                      )}
                    </div>

                    <div className="relative">
                      <div className="flex items-stretch gap-1">
                        <div className="flex flex-col justify-between text-[10px] text-[#707070] py-1 pr-1 tabular-nums text-right w-8">
                          <span>{formatOscTick(waveMax)}</span>
                          <span>{formatOscTick((waveMax * 3 + waveMin) / 4)}</span>
                          <span>{formatOscTick((waveMax + waveMin) / 2)}</span>
                          <span>{formatOscTick((waveMax + waveMin * 3) / 4)}</span>
                          <span>{formatOscTick(waveMin)}</span>
                        </div>
                        <div className="flex-1 border border-[#EAEAEA] rounded-[4px] bg-white overflow-hidden relative">
                          <svg
                            viewBox={`0 0 ${oscWidth} ${oscHeight}`}
                            className="w-full h-[148px] block"
                          >
                            {[0.1, 0.3, 0.5, 0.7, 0.9].map((frac) => (
                              <line
                                key={frac}
                                x1={0}
                                y1={oscHeight * frac}
                                x2={oscWidth}
                                y2={oscHeight * frac}
                                stroke="#F0F0F0"
                                strokeWidth={1}
                              />
                            ))}
                            {[0.2, 0.4, 0.6, 0.8].map((frac) => (
                              <line
                                key={frac}
                                x1={oscWidth * frac}
                                y1={0}
                                x2={oscWidth * frac}
                                y2={oscHeight}
                                stroke="#F4F4F4"
                                strokeWidth={1}
                              />
                            ))}

                            {liveFrame.isAnomaly &&
                              liveFrame.anomalyBandStart !== null &&
                              liveFrame.anomalyBandEnd !== null && (() => {
                                const bandCenterX = Math.max(
                                  46,
                                  Math.min(
                                    oscWidth - 46,
                                    ((liveFrame.anomalyBandStart + liveFrame.anomalyBandEnd) / 2) *
                                      oscWidth
                                  )
                                );
                                return (
                                  <g>
                                    <rect
                                      x={liveFrame.anomalyBandStart * oscWidth}
                                      y={0}
                                      width={
                                        (liveFrame.anomalyBandEnd -
                                          liveFrame.anomalyBandStart) *
                                        oscWidth
                                      }
                                      height={oscHeight}
                                      fill="rgba(197, 15, 31, 0.12)"
                                    />
                                    <text
                                      x={bandCenterX}
                                      y={14}
                                      textAnchor="middle"
                                      fill="#C50F1F"
                                      fontSize="8.5"
                                      fontWeight="700"
                                    >
                                      ANOMALY SPIKE
                                    </text>
                                    <text
                                      x={bandCenterX}
                                      y={24}
                                      textAnchor="middle"
                                      fill="#C50F1F"
                                      fontSize="8.5"
                                      fontWeight="700"
                                    >
                                      DETECTED
                                    </text>
                                  </g>
                                );
                              })()}

                            {liveFrame.ch1.length > 0 && (
                              <polyline
                                fill="none"
                                stroke="#2B72B8"
                                strokeWidth={1.15}
                                points={buildWavePath(liveFrame.ch1)}
                              />
                            )}
                            {liveFrame.ch3.length > 0 && (
                              <polyline
                                fill="none"
                                stroke="#6C8299"
                                strokeWidth={1.15}
                                points={buildWavePath(liveFrame.ch3)}
                              />
                            )}
                            <polyline
                              fill="none"
                              stroke="#C50F1F"
                              strokeWidth={1.25}
                              points={buildWavePath(liveFrame.ch2)}
                            />
                          </svg>
                        </div>
                      </div>
                      <div className="flex justify-between text-[10px] text-[#707070] pl-7 pt-1 tabular-nums">
                        <span>0</span>
                        <span>{(project.windowSize / project.sampleRateHz * 0.25).toFixed(2)}</span>
                        <span>{(project.windowSize / project.sampleRateHz * 0.5).toFixed(2)}</span>
                        <span>{(project.windowSize / project.sampleRateHz * 0.75).toFixed(2)}</span>
                        <span>{(project.windowSize / project.sampleRateHz).toFixed(2)}s</span>
                      </div>
                    </div>
                  </div>

                  {/* Chart 2: FFT Spectral Energy Density / Hilbert Envelope */}
                  <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <h3 className="text-[12px] font-semibold text-[#242424]">
                        {chartTab === 'fft'
                          ? 'FFT Spectral Energy Density'
                          : 'Hilbert Analytic Envelope'}
                      </h3>
                      <div className="flex items-center gap-1 bg-[#F3F3F3] p-0.5 rounded text-[10px]">
                        <button
                          type="button"
                          onClick={() => setChartTab('fft')}
                          className={`px-1.5 py-0.5 rounded cursor-pointer ${
                            chartTab === 'fft'
                              ? 'bg-white text-[#0078D4] font-semibold shadow-2xs'
                              : 'text-[#616161]'
                          }`}
                        >
                          FFT
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartTab('envelope')}
                          className={`px-1.5 py-0.5 rounded cursor-pointer ${
                            chartTab === 'envelope'
                              ? 'bg-white text-[#0078D4] font-semibold shadow-2xs'
                              : 'text-[#616161]'
                          }`}
                        >
                          Hilbert
                        </button>
                      </div>
                    </div>

                    <div className="flex items-stretch gap-1">
                      <div className="flex flex-col justify-between text-[10px] text-[#707070] py-1 pr-1 tabular-nums text-right w-8">
                        <span>{formatMagTick(chartTab === 'fft' ? maxFftMag : envMax)}</span>
                        <span>{formatMagTick((chartTab === 'fft' ? maxFftMag : envMax) / 2)}</span>
                        <span>0</span>
                      </div>
                      <div className="flex-1 border border-[#EAEAEA] rounded-[4px] bg-white overflow-hidden">
                        <svg
                          viewBox={`0 0 ${fftWidth} ${fftHeight}`}
                          className="w-full h-[142px] block"
                        >
                          {[0.2, 0.4, 0.6, 0.8].map((frac) => (
                            <line
                              key={frac}
                              x1={0}
                              y1={fftHeight * frac}
                              x2={fftWidth}
                              y2={fftHeight * frac}
                              stroke="#F0F0F0"
                              strokeWidth={1}
                            />
                          ))}
                          <polygon
                            fill={
                              chartTab === 'fft'
                                ? 'rgba(74, 108, 145, 0.16)'
                                : 'rgba(14, 134, 168, 0.16)'
                            }
                            points={chartTab === 'fft' ? fftArea : envArea}
                          />
                          <polyline
                            fill="none"
                            stroke={chartTab === 'fft' ? '#46688D' : '#0E86A8'}
                            strokeWidth={1.4}
                            strokeLinejoin="round"
                            points={chartTab === 'fft' ? fftLine : envLine}
                          />
                        </svg>
                      </div>
                    </div>
                    <div className="flex justify-between text-[10px] text-[#707070] pl-7 pt-1 tabular-nums">
                      {chartTab === 'fft' ? (
                        <>
                          <span>0 Hz</span>
                          <span>{Math.round(nyquist * 0.25)}</span>
                          <span>{Math.round(nyquist * 0.5)}</span>
                          <span>{Math.round(nyquist * 0.75)}</span>
                          <span>{Math.round(nyquist)} Hz</span>
                        </>
                      ) : (
                        <>
                          <span>0</span>
                          <span>25%</span>
                          <span>50%</span>
                          <span>75%</span>
                          <span>100%</span>
                        </>
                      )}
                    </div>
                    <p className="text-center text-[10px] text-[#616161] mt-0.5 tabular-nums">
                      Peak {liveFrame.fundamentalHz} Hz ({liveFrame.peakAmp}) · Centroid{' '}
                      {liveFrame.features.spectralCentroidHz} Hz
                    </p>
                  </div>

                  {/* Card 3: Classification Confidence Bars & Mathematical Feature Readout */}
                  <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-3 space-y-2.5">
                    {liveFrame.classScores.map((item) => {
                      const highlightFault = item.isFault && liveFrame.isAnomaly;
                      return (
                        <div key={item.label}>
                          <div className="flex items-center justify-between text-[12px] mb-1 tabular-nums">
                            <span className="font-medium text-[#242424]">{item.label}</span>
                            <span
                              className={`font-semibold ${
                                highlightFault ? 'text-[#C50F1F]' : 'text-[#424242]'
                              }`}
                            >
                              {item.pct}%
                            </span>
                          </div>
                          <div className="w-full h-2 rounded-full bg-[#ECECEC] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-200"
                              style={{
                                width: `${item.pct}%`,
                                backgroundColor: highlightFault ? '#D13438' : '#5C7085',
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}

                    <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-[#EFEFEF] text-[10.5px] font-mono tabular-nums text-[#424242]">
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">RMS</span>
                        {liveFrame.features.rms}
                      </div>
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">Kurtosis</span>
                        {liveFrame.features.kurtosis}
                      </div>
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">Crest</span>
                        {liveFrame.features.crestFactor}
                      </div>
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">Entropy</span>
                        {liveFrame.features.spectralEntropy}
                      </div>
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">THD %</span>
                        {liveFrame.features.thdPct}%
                      </div>
                      <div className="bg-[#FAFAFA] rounded px-1.5 py-1">
                        <span className="text-[#707070] block text-[9px]">Score</span>
                        {liveFrame.anomalyScore}
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-[#EFEFEF] text-[11px] text-[#424242] leading-relaxed tabular-nums">
                      <span>
                        Status:{' '}
                        <strong
                          className={
                            liveFrame.isAnomaly ? 'text-[#C50F1F]' : 'text-[#107C10]'
                          }
                        >
                          {liveFrame.isAnomaly ? 'Anomaly Detected' : 'Nominal'}
                        </strong>
                      </span>{' '}
                      | <span>Latency: {liveFrame.latencyMs} ms</span>
                      {!project.trainedModel && (
                        <p className="text-[10.5px] text-[#8A5300] bg-[#FFF4CE]/70 border border-[#F0DC9A] rounded px-2 py-1 mt-1.5">
                          Uncalibrated baseline — click <strong>Train</strong> to fit weights from signal windows.
                        </p>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </LiveFrameContext.Provider>
  );
};

export const ExperimentView: React.FC<ExperimentViewProps> = (props) => (
  <ReactFlowProvider>
    <ExperimentCanvasInner {...props} />
  </ReactFlowProvider>
);

export const ExperimentHeaderActions: React.FC<{
  liveStatus: ExperimentLiveStatus;
  isRunning: boolean;
  isTraining: boolean;
  savedNotice: boolean;
  onSave: () => void;
  onTrain: () => void;
  onToggleRun: () => void;
}> = ({
  liveStatus,
  isRunning,
  isTraining,
  savedNotice,
  onSave,
  onTrain,
  onToggleRun,
}) => (
  <>
    <button
      type="button"
      onClick={onSave}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#242424] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Save className="w-3.5 h-3.5 text-[#525252]" />
      {savedNotice ? 'Saved to DB' : 'Save'}
    </button>
    <button
      type="button"
      onClick={onTrain}
      disabled={isTraining}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#242424] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
    >
      <Settings className={`w-3.5 h-3.5 text-[#525252] ${isTraining ? 'animate-spin' : ''}`} />
      {isTraining ? 'Training...' : 'Train'}
    </button>
    <button
      type="button"
      onClick={onToggleRun}
      className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[6px] text-white text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        isRunning
          ? 'bg-[#C50F1F] hover:bg-[#A4262C]'
          : 'bg-[#0078D4] hover:bg-[#106EBE]'
      }`}
    >
      {isRunning ? (
        <>
          <Square className="w-3.5 h-3.5 fill-current" />
          Stop
        </>
      ) : (
        <>
          <Play className="w-3.5 h-3.5" />
          Run
        </>
      )}
    </button>
    <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#E0E0E0] bg-white text-[12px] font-medium text-[#242424] whitespace-nowrap shrink-0">
      <span
        className={`w-2 h-2 rounded-full ${
          liveStatus.active
            ? liveStatus.mode === 'synth'
              ? 'bg-[#0078D4]'
              : 'bg-[#107C10]'
            : 'bg-[#9E9E9E]'
        }`}
      />
      {liveStatus.label}
    </span>
  </>
);
