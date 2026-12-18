import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderOpen,
  Globe,
  Network,
  Pencil,
  Plus,
  Radio,
  Search,
  Trash2,
  Usb,
  X,
} from 'lucide-react';
import type {
  ConnectionCategory,
  ConnectionProtocol,
  DataSourceConnection,
} from '../types/signalflow';
import { type ParsedCsvDataset, parseCsvDataset } from '../utils/csvParser';

interface DataSourcesViewProps {
  connections: DataSourceConnection[];
  searchQuery: string;
  onUpdateConnection: (
    connId: number,
    patch: Partial<DataSourceConnection> & { passwordInput?: string }
  ) => Promise<DataSourceConnection | null>;
  onCreateConnection: (payload: {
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
  }) => Promise<DataSourceConnection | null>;
  onDeleteConnection: (connId: number) => Promise<void>;
  onProbeConnection: (
    connId: number
  ) => Promise<{ connection: DataSourceConnection | null; probeDetail: string }>;
  onStreamCsvToCanvas: (dataset: ParsedCsvDataset, filename: string) => void;
  newModalOpen: boolean;
  onCloseNewModal: () => void;
}

type SourceFilter = 'All' | ConnectionCategory;

export const DataSourcesView: React.FC<DataSourcesViewProps> = ({
  connections,
  searchQuery,
  onUpdateConnection,
  onCreateConnection,
  onDeleteConnection,
  onProbeConnection,
  onStreamCsvToCanvas,
  newModalOpen,
  onCloseNewModal,
}) => {
  const [filter, setFilter] = useState<SourceFilter>('All');
  const [selectedId, setSelectedId] = useState<number>(
    connections[1]?.id ?? connections[0]?.id ?? 0
  );
  const [showPassword, setShowPassword] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvPreview, setCsvPreview] = useState<{
    filename: string;
    dataset: ParsedCsvDataset;
    rms: number;
  } | null>(null);

  const selectedConn = useMemo(
    () => connections.find((c) => c.id === selectedId) ?? connections[0],
    [connections, selectedId]
  );

  const [draft, setDraft] = useState<DataSourceConnection | null>(selectedConn ?? null);
  const [passwordInput, setPasswordInput] = useState('');

  const prevSelectedIdRef = useRef<number>(selectedConn?.id ?? 0);
  useEffect(() => {
    const nextId = selectedConn?.id ?? 0;
    if (prevSelectedIdRef.current !== nextId) {
      prevSelectedIdRef.current = nextId;
      setProbeMsg(null);
      setCsvPreview(null);
    }
    if (selectedConn) {
      setDraft({ ...selectedConn });
      setPasswordInput('');
    }
  }, [selectedConn]);

  // New connection modal state
  const [newName, setNewName] = useState('Line_A_Vibration_Sensor');
  const [newProtocol, setNewProtocol] = useState<ConnectionProtocol>('Modbus TCP');
  const [newUrl, setNewUrl] = useState('192.168.10.45:502');
  const [newTopic, setNewTopic] = useState('0x4001-0x4008 (Holding)');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newParser, setNewParser] = useState('Int16 BigEndian Scale 0.01');
  const [newBaud, setNewBaud] = useState(115200);
  const [newSlaveId, setNewSlaveId] = useState(1);

  const counts = useMemo(() => {
    return {
      All: connections.length,
      'Modbus RTU/TCP': connections.filter((c) => c.category === 'Modbus RTU/TCP').length,
      'MQTT Broker': connections.filter((c) => c.category === 'MQTT Broker').length,
      'HTTP Webhook': connections.filter((c) => c.category === 'HTTP Webhook').length,
      'Web Serial': connections.filter((c) => c.category === 'Web Serial').length,
      'File / Dataset': connections.filter((c) => c.category === 'File / Dataset').length,
    };
  }, [connections]);

  const filteredConnections = useMemo(() => {
    return connections.filter((c) => {
      const q = searchQuery.trim().toLowerCase();
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.endpointSummary.toLowerCase().includes(q) &&
        !c.protocolType.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (filter === 'All') return true;
      return c.category === filter;
    });
  }, [connections, searchQuery, filter]);

  const renderIconBadge = (category: ConnectionCategory) => {
    if (category === 'Modbus RTU/TCP') {
      return (
        <div className="w-8 h-8 rounded-[6px] bg-[#0E86A8] text-white flex items-center justify-center shrink-0">
          <Network className="w-4 h-4" strokeWidth={1.9} />
        </div>
      );
    }
    if (category === 'MQTT Broker') {
      return (
        <div className="w-8 h-8 rounded-[6px] bg-[#6B4EFF] text-white flex items-center justify-center shrink-0">
          <Radio className="w-4 h-4" strokeWidth={1.9} />
        </div>
      );
    }
    if (category === 'Web Serial') {
      return (
        <div className="w-8 h-8 rounded-[6px] bg-[#D9822B] text-white flex items-center justify-center shrink-0">
          <Usb className="w-4 h-4" strokeWidth={1.9} />
        </div>
      );
    }
    if (category === 'HTTP Webhook') {
      return (
        <div className="w-8 h-8 rounded-[6px] bg-[#0078D4] text-white flex items-center justify-center shrink-0">
          <Globe className="w-4 h-4" strokeWidth={1.9} />
        </div>
      );
    }
    return (
      <div className="w-8 h-8 rounded-[6px] bg-[#6B8E78] text-white flex items-center justify-center shrink-0">
        <FileSpreadsheet className="w-4 h-4" strokeWidth={1.9} />
      </div>
    );
  };

  const renderStatusPill = (status: DataSourceConnection['status']) => {
    if (status === 'Connected') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#DFF6DD] text-[#107C10] whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#107C10]" />
          Connected
        </span>
      );
    }
    if (status === 'Listening') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#EBF3FC] text-[#0078D4] whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#0078D4]" />
          Listening
        </span>
      );
    }
    if (status === 'Ready') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F0F0F0] text-[#424242] whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#707070]" />
          Ready
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F0F0F0] text-[#616161] whitespace-nowrap shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-[#9E9E9E]" />
        Offline
      </span>
    );
  };

  const handleTestConnection = async (target: DataSourceConnection) => {
    setTestingId(target.id);
    setProbeMsg(null);
    try {
      const res = await onProbeConnection(target.id);
      if (res.connection && draft?.id === res.connection.id) {
        setDraft(res.connection);
      }
      setProbeMsg(res.probeDetail);
    } finally {
      setTestingId(null);
    }
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const updated = await onUpdateConnection(draft.id, {
      name: draft.name,
      protocolType: draft.protocolType,
      category: draft.category,
      brokerUrl: draft.brokerUrl,
      clientId: draft.clientId,
      username: draft.username,
      passwordInput: passwordInput || undefined,
      topicOrRegister: draft.topicOrRegister,
      payloadParser: draft.payloadParser,
      baudRate: draft.baudRate ?? undefined,
      slaveId: draft.slaveId ?? undefined,
      endpointSummary: `${draft.brokerUrl} | ${draft.topicOrRegister}`,
    });
    if (updated) {
      setDraft(updated);
      setPasswordInput('');
      setSavedToast(`Encrypted & saved ${updated.name} to database`);
      setTimeout(() => setSavedToast(null), 2400);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!draft) return;
    const removedId = draft.id;
    await onDeleteConnection(removedId);
    const remaining = connections.filter((c) => c.id !== removedId);
    setSelectedId(remaining[0]?.id ?? 0);
    if (remaining.length === 0) setDraft(null);
  };

  const protocolToCategory = (p: ConnectionProtocol): ConnectionCategory => {
    if (p === 'Modbus TCP' || p === 'Modbus RTU') return 'Modbus RTU/TCP';
    if (p === 'MQTT Subscriber (TLS)') return 'MQTT Broker';
    if (p === 'HTTP Webhook (REST)') return 'HTTP Webhook';
    if (p === 'Web Serial (UART)') return 'Web Serial';
    return 'File / Dataset';
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cat = protocolToCategory(newProtocol);
    const created = await onCreateConnection({
      name: newName.trim().replace(/\s+/g, '_') || 'New_Signal_Source',
      protocolType: newProtocol,
      category: cat,
      brokerUrl: newUrl,
      topicOrRegister: newTopic,
      username: newUsername.trim() || undefined,
      passwordInput: newPassword || undefined,
      payloadParser: newParser,
      baudRate:
        newProtocol === 'Web Serial (UART)' || newProtocol === 'Modbus RTU'
          ? newBaud
          : undefined,
      slaveId:
        newProtocol === 'Modbus TCP' || newProtocol === 'Modbus RTU'
          ? newSlaveId
          : undefined,
    });
    if (created) {
      setSelectedId(created.id);
      setNewUsername('');
      setNewPassword('');
    }
    onCloseNewModal();
  };

  const handleLoadWorkspaceCsv = async (targetUrl: string) => {
    const clean = targetUrl.trim();
    if (!clean.startsWith('/assets/')) {
      setProbeMsg('Workspace preview only fetches /assets/*.csv files; use Load CSV for local files.');
      return;
    }
    try {
      const resp = await fetch(clean);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      const dataset = parseCsvDataset(text);
      if (dataset.flatSamples.length < 16) {
        setProbeMsg(`CSV '${clean}' requires at least 16 numeric samples.`);
        return;
      }
      const rms = Number(
        Math.sqrt(
          dataset.flatSamples.reduce((a, v) => a + v * v, 0) /
            dataset.flatSamples.length
        ).toFixed(3)
      );
      const fname = clean.split('/').pop() || 'workspace.csv';
      setCsvPreview({ filename: fname, dataset, rms });
      setProbeMsg(`Loaded workspace CSV '${fname}' (${dataset.flatSamples.length} samples)`);
    } catch (err) {
      setProbeMsg(err instanceof Error ? err.message : 'Failed to load workspace CSV');
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const dataset = parseCsvDataset(text);
    e.target.value = '';
    if (dataset.flatSamples.length < 16) {
      setProbeMsg(`CSV '${file.name}' requires at least 16 numeric samples.`);
      return;
    }
    const rms = Number(
      Math.sqrt(
        dataset.flatSamples.reduce((a, v) => a + v * v, 0) /
          dataset.flatSamples.length
      ).toFixed(3)
    );
    setCsvPreview({ filename: file.name, dataset, rms });
  };

  const filterTabs: { key: SourceFilter; label: string }[] = [
    { key: 'All', label: `All (${counts.All})` },
    { key: 'Modbus RTU/TCP', label: `Modbus RTU/TCP (${counts['Modbus RTU/TCP']})` },
    { key: 'MQTT Broker', label: `MQTT Broker (${counts['MQTT Broker']})` },
    { key: 'HTTP Webhook', label: `HTTP Webhook (${counts['HTTP Webhook']})` },
    { key: 'Web Serial', label: `Web Serial (${counts['Web Serial']})` },
    { key: 'File / Dataset', label: `File / Dataset (${counts['File / Dataset']})` },
  ];

  const getUrlLabel = (protocol?: ConnectionProtocol) => {
    if (protocol === 'Modbus TCP') return 'Modbus Host IP & Port';
    if (protocol === 'Modbus RTU') return 'RS485 COM Port & Baud';
    if (protocol === 'Web Serial (UART)') return 'Serial Port & Baud Rate';
    if (protocol === 'HTTP Webhook (REST)') return 'Webhook Ingest URL';
    if (protocol === 'File / Dataset (CSV)') return 'Workspace Dataset Path';
    return 'Broker URL & Port';
  };

  const getTopicLabel = (protocol?: ConnectionProtocol) => {
    if (protocol === 'Modbus TCP' || protocol === 'Modbus RTU') return 'Holding / Input Registers';
    if (protocol === 'Web Serial (UART)') return 'Binary Frame Header';
    if (protocol === 'HTTP Webhook (REST)') return 'Endpoint Route';
    if (protocol === 'File / Dataset (CSV)') return 'Channel Columns';
    return 'Topic Subscription';
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.txt"
        className="hidden"
        onChange={handleCsvFileSelect}
      />

      {/* Left 65% Connection Grid Workspace */}
      <div className="flex-1 min-w-0 overflow-y-auto px-6 py-5 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {filterTabs.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className={`px-3 py-1 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-[#0078D4] text-white border border-[#0078D4]'
                    : 'bg-white text-[#424242] border border-[#E0E0E0] hover:bg-[#F5F5F5]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pb-4">
          {filteredConnections.map((conn) => {
            const isSelected = selectedConn?.id === conn.id;
            const isFile = conn.category === 'File / Dataset';
            return (
              <div
                key={conn.id}
                onClick={() => setSelectedId(conn.id)}
                className={`bg-white rounded-[8px] p-4 transition-all cursor-pointer flex flex-col gap-3 ${
                  isSelected
                    ? 'border border-[#0078D4] ring-1 ring-[#0078D4]/30 shadow-[0_2px_6px_rgba(0,120,212,0.08)]'
                    : 'border border-[#E0E0E0] hover:border-[#BDBDBD] shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {renderIconBadge(conn.category)}
                    <h3 className="text-[14px] font-semibold text-[#242424] truncate">
                      {conn.name}
                    </h3>
                  </div>
                  {renderStatusPill(conn.status)}
                </div>

                <p className="text-[12px] text-[#424242] font-mono truncate tabular-nums">
                  {conn.endpointSummary}
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  {conn.chips.map((chip) => (
                    <span
                      key={chip}
                      className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#F3F3F3] text-[#424242] whitespace-nowrap"
                    >
                      {chip}
                    </span>
                  ))}
                </div>

                <div className="pt-2 border-t border-[#F0F0F0] flex items-center justify-end gap-2 mt-auto">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(conn.id);
                      if (isFile) {
                        fileInputRef.current?.click();
                      } else {
                        handleTestConnection(conn);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                  >
                    {isFile ? (
                      <>
                        <FolderOpen className="w-3.5 h-3.5 text-[#525252]" />
                        Load CSV
                      </>
                    ) : (
                      <>
                        <ArrowLeftRight className="w-3.5 h-3.5 text-[#525252]" />
                        {testingId === conn.id ? 'Probing...' : 'Test Link'}
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedId(conn.id);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3 text-[#525252]" />
                    Edit
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Right 35% Connection Inspector & Credentials */}
      {draft && (
        <aside className="w-[380px] xl:w-[410px] shrink-0 bg-white border-l border-[#E0E0E0] flex flex-col min-h-0">
          <div className="px-5 py-3.5 border-b border-[#EAEAEA] flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[#242424]">
                Connection Inspector &amp; Credentials
              </h2>
              <div className="flex items-center gap-2 mt-1">
                <span className="text-[12px] text-[#616161] truncate">
                  {draft.name} ({draft.protocolType.split(' ')[0]})
                </span>
                {renderStatusPill(draft.status)}
              </div>
            </div>
          </div>

          <form
            onSubmit={handleSaveDraft}
            className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 text-[13px]"
          >
            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                Connection Name
              </label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                Protocol Type
              </label>
              <select
                value={draft.protocolType}
                onChange={(e) => {
                  const p = e.target.value as ConnectionProtocol;
                  setDraft({
                    ...draft,
                    protocolType: p,
                    category: protocolToCategory(p),
                  });
                }}
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
              >
                <option value="Modbus TCP">Modbus TCP</option>
                <option value="Modbus RTU">Modbus RTU</option>
                <option value="MQTT Subscriber (TLS)">MQTT Subscriber (TLS)</option>
                <option value="HTTP Webhook (REST)">HTTP Webhook (REST)</option>
                <option value="Web Serial (UART)">Web Serial (UART)</option>
                <option value="File / Dataset (CSV)">File / Dataset (CSV)</option>
              </select>
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                {getUrlLabel(draft.protocolType)}
              </label>
              <input
                type="text"
                value={draft.brokerUrl}
                onChange={(e) => setDraft({ ...draft, brokerUrl: e.target.value })}
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                Client ID
              </label>
              <input
                type="text"
                value={draft.clientId}
                onChange={(e) => setDraft({ ...draft, clientId: e.target.value })}
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>

            <div>
              <p className="text-[12px] font-semibold text-[#242424] mb-1">
                Encrypted Credentials
              </p>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#707070] mb-0.5">
                    Username
                  </label>
                  <input
                    type="text"
                    value={draft.username}
                    onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#D1D1D1] text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#707070] mb-0.5">
                    Password / Secret
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder={
                        draft.hasPassword ? '•••••••• (AES-256 stored)' : 'Set secret...'
                      }
                      className="w-full pl-2.5 pr-8 py-1.5 rounded-[5px] border border-[#D1D1D1] text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#616161] hover:text-[#242424] cursor-pointer"
                    >
                      {showPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                {getTopicLabel(draft.protocolType)}
              </label>
              <input
                type="text"
                value={draft.topicOrRegister}
                onChange={(e) =>
                  setDraft({ ...draft, topicOrRegister: e.target.value })
                }
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                Payload Parser
              </label>
              <select
                value={draft.payloadParser}
                onChange={(e) =>
                  setDraft({ ...draft, payloadParser: e.target.value })
                }
                className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
              >
                <option value="JSON Path: $.accel[0:2]">JSON Path: $.accel[0:2]</option>
                <option value="JSON Path: $.samples[*]">JSON Path: $.samples[*]</option>
                <option value="JSON Path: $.vibration[*]">JSON Path: $.vibration[*]</option>
                <option value="Int16 BigEndian Scale 0.01">Int16 BigEndian Scale 0.01</option>
                <option value="Binary Float32 LittleEndian">Binary Float32 LittleEndian</option>
                <option value="UInt16 Modbus RTU CRC16">UInt16 Modbus RTU CRC16</option>
                <option value="CSV Delimited (Header Row 1)">CSV Delimited (Header Row 1)</option>
                <option value="CSV Delimited (360 Hz)">CSV Delimited (360 Hz)</option>
              </select>
            </div>

            {(draft.protocolType === 'Web Serial (UART)' ||
              draft.protocolType === 'Modbus RTU' ||
              draft.protocolType === 'Modbus TCP') && (
              <div className="grid grid-cols-2 gap-2.5">
                {(draft.protocolType === 'Web Serial (UART)' ||
                  draft.protocolType === 'Modbus RTU') && (
                  <div>
                    <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                      Baud Rate
                    </label>
                    <input
                      type="number"
                      value={draft.baudRate ?? 115200}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          baudRate: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                    />
                  </div>
                )}
                {(draft.protocolType === 'Modbus TCP' ||
                  draft.protocolType === 'Modbus RTU') && (
                  <div>
                    <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                      Slave / Unit ID
                    </label>
                    <input
                      type="number"
                      value={draft.slaveId ?? 1}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          slaveId: e.target.value ? Number(e.target.value) : null,
                        })
                      }
                      className="w-full px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                    />
                  </div>
                )}
              </div>
            )}

            {draft.category === 'File / Dataset' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-1.5 px-2.5 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] cursor-pointer"
                >
                  Upload Local CSV
                </button>
                {draft.brokerUrl.trim().startsWith('/assets/') && (
                  <button
                    type="button"
                    onClick={() => void handleLoadWorkspaceCsv(draft.brokerUrl)}
                    className="flex-1 py-1.5 px-2.5 rounded-[5px] border border-[#B8D7F4] bg-[#EBF3FC] hover:bg-[#DCEBFA] text-[12px] font-medium text-[#0078D4] cursor-pointer"
                  >
                    Load Workspace CSV
                  </button>
                )}
              </div>
            )}

            {csvPreview && draft.category === 'File / Dataset' && (
              <div className="rounded-[6px] bg-[#EBF3FC] border border-[#B8D7F4] p-3 space-y-2">
                <p className="text-[12px] font-semibold text-[#0078D4]">
                  Parsed Dataset: {csvPreview.filename}
                </p>
                <p className="text-[11px] font-mono text-[#242424]">
                  {csvPreview.dataset.mode === 'windows'
                    ? `${csvPreview.dataset.windows.length} beat windows (${csvPreview.dataset.windowLength} pts) · ${csvPreview.dataset.uniqueLabels.length} classes`
                    : `${csvPreview.dataset.flatSamples.length} float samples`}{' '}
                  · Global RMS: {csvPreview.rms}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onStreamCsvToCanvas(csvPreview.dataset, csvPreview.filename)
                  }
                  className="w-full py-1.5 rounded-[5px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium cursor-pointer"
                >
                  Stream Dataset in Experiment Canvas
                </button>
              </div>
            )}

            {/* Verification Banner */}
            {draft.verified ? (
              <div className="rounded-[6px] bg-[#DFF6DD] border border-[#BCE3B8] px-3 py-2 flex items-center gap-2 text-[12px] text-[#107C10] font-medium tabular-nums">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {probeMsg ??
                    `Verified | Latency: ${draft.latencyMs} ms | ${draft.msgRate} msg/s`}
                </span>
              </div>
            ) : (
              <div className="rounded-[6px] bg-[#FFF4CE] border border-[#F0DC9A] px-3 py-2 text-[12px] text-[#8A5300] font-medium">
                {probeMsg ??
                  'Endpoint Unverified — click Test Connection to run server validation.'}
              </div>
            )}

            {savedToast && (
              <p className="text-[12px] text-[#0078D4] font-medium">{savedToast}</p>
            )}

            <div className="pt-2 flex items-center justify-between gap-2">
              {connections.length > 1 ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteCurrent()}
                  title="Delete connection"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[6px] border border-[#F1B8BE] bg-[#FDE7E9] hover:bg-[#FAD2D6] text-[12px] font-medium text-[#C50F1F] cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleTestConnection(draft)}
                  disabled={testingId === draft.id}
                  className="px-3.5 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[13px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                >
                  {testingId === draft.id ? 'Testing...' : 'Test Connection'}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[13px] font-medium cursor-pointer whitespace-nowrap"
                >
                  Save Credentials
                </button>
              </div>
            </div>
          </form>
        </aside>
      )}

      {/* New Connection Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#242424]">
                Add Data Source Connection
              </h2>
              <button
                type="button"
                onClick={onCloseNewModal}
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-[13px]">
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  Connection Name
                </label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] focus:outline-none focus:border-[#0078D4]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  Protocol Type
                </label>
                <select
                  value={newProtocol}
                  onChange={(e) => {
                    const nextProto = e.target.value as ConnectionProtocol;
                    setNewProtocol(nextProto);
                    if (nextProto === 'Modbus TCP') {
                      setNewUrl('192.168.10.45:502');
                      setNewTopic('0x4001-0x4008 (Holding)');
                      setNewParser('Int16 BigEndian Scale 0.01');
                      setNewSlaveId(1);
                    } else if (nextProto === 'Modbus RTU') {
                      setNewUrl('COM4 @ 115200');
                      setNewTopic('0x3000-0x3008 (Input)');
                      setNewParser('UInt16 Modbus RTU CRC16');
                      setNewBaud(115200);
                      setNewSlaveId(1);
                    } else if (nextProto === 'MQTT Subscriber (TLS)') {
                      setNewUrl('mqtts://broker.plant.local:8883');
                      setNewTopic('sensors/line_a/#');
                      setNewParser('JSON Path: $.samples[*]');
                    } else if (nextProto === 'HTTP Webhook (REST)') {
                      setNewUrl('https://telemetry.plant.local/ingest');
                      setNewTopic('/api/v1/predict/stream');
                      setNewParser('JSON Path: $.samples[*]');
                    } else if (nextProto === 'Web Serial (UART)') {
                      setNewUrl('USB-UART @ 921600 bps');
                      setNewTopic('CSV / JSON Frame Stream');
                      setNewParser('JSON Path: $.accel[0:2]');
                      setNewBaud(921600);
                    } else {
                      setNewUrl('/assets/ecg_arrhythmia_timeseries_dataset.csv');
                      setNewTopic('Cols: signal_ch0..chN');
                      setNewParser('CSV Delimited (Header Row 1)');
                    }
                  }}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="Modbus TCP">Modbus TCP</option>
                  <option value="Modbus RTU">Modbus RTU</option>
                  <option value="MQTT Subscriber (TLS)">MQTT Subscriber (TLS)</option>
                  <option value="HTTP Webhook (REST)">HTTP Webhook (REST)</option>
                  <option value="Web Serial (UART)">Web Serial (UART)</option>
                  <option value="File / Dataset (CSV)">File / Dataset (CSV)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  {getUrlLabel(newProtocol)}
                </label>
                <input
                  type="text"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] font-mono text-[12px] focus:outline-none focus:border-[#0078D4]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  {getTopicLabel(newProtocol)}
                </label>
                <input
                  type="text"
                  required
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] font-mono text-[12px] focus:outline-none focus:border-[#0078D4]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  Payload Parser
                </label>
                <select
                  value={newParser}
                  onChange={(e) => setNewParser(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white text-[12px] focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="JSON Path: $.samples[*]">JSON Path: $.samples[*]</option>
                  <option value="JSON Path: $.accel[0:2]">JSON Path: $.accel[0:2]</option>
                  <option value="JSON Path: $.vibration[*]">JSON Path: $.vibration[*]</option>
                  <option value="Int16 BigEndian Scale 0.01">Int16 BigEndian Scale 0.01</option>
                  <option value="Binary Float32 LittleEndian">Binary Float32 LittleEndian</option>
                  <option value="UInt16 Modbus RTU CRC16">UInt16 Modbus RTU CRC16</option>
                  <option value="CSV Delimited (Header Row 1)">CSV Delimited (Header Row 1)</option>
                </select>
              </div>
              {(newProtocol === 'MQTT Subscriber (TLS)' || newProtocol === 'HTTP Webhook (REST)') && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#525252] mb-1">
                      Username (optional)
                    </label>
                    <input
                      type="text"
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="sensor-client"
                      className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#D1D1D1] text-[12px] focus:outline-none focus:border-[#0078D4]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#525252] mb-1">
                      Password / Token
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Encrypted AES-256"
                      className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#D1D1D1] text-[12px] focus:outline-none focus:border-[#0078D4]"
                    />
                  </div>
                </div>
              )}
              {(newProtocol === 'Web Serial (UART)' ||
                newProtocol === 'Modbus RTU' ||
                newProtocol === 'Modbus TCP') && (
                <div className="grid grid-cols-2 gap-2.5">
                  {(newProtocol === 'Web Serial (UART)' || newProtocol === 'Modbus RTU') && (
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#525252] mb-1">
                        Baud Rate
                      </label>
                      <input
                        type="number"
                        value={newBaud}
                        onChange={(e) => setNewBaud(Number(e.target.value) || 115200)}
                        className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#D1D1D1] font-mono text-[12px] focus:outline-none focus:border-[#0078D4]"
                      />
                    </div>
                  )}
                  {(newProtocol === 'Modbus TCP' || newProtocol === 'Modbus RTU') && (
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#525252] mb-1">
                        Slave / Unit ID
                      </label>
                      <input
                        type="number"
                        value={newSlaveId}
                        onChange={(e) => setNewSlaveId(Number(e.target.value) || 1)}
                        className="w-full px-2.5 py-1.5 rounded-[6px] border border-[#D1D1D1] font-mono text-[12px] focus:outline-none focus:border-[#0078D4]"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E0E0E0] flex justify-end gap-2">
              <button
                type="button"
                onClick={onCloseNewModal}
                className="px-3.5 py-1.5 text-[13px] font-medium rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white cursor-pointer"
              >
                Connect Source
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const DataSourcesHeaderActions: React.FC<{
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNewConnection: () => void;
  connections: DataSourceConnection[];
}> = ({ searchQuery, onSearchChange, onNewConnection, connections }) => {
  const activeCount = connections.filter((c) => c.status !== 'Offline').length;
  const offlineCount = connections.length - activeCount;

  return (
    <>
      <div className="relative hidden sm:block">
        <Search className="w-3.5 h-3.5 text-[#707070] absolute left-2.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search connections..."
          className="w-52 pl-8 pr-3 py-1.5 text-[13px] rounded-[6px] border border-[#E0E0E0] bg-[#FAFAFA] focus:bg-white focus:outline-none focus:border-[#0078D4]"
        />
      </div>
      <button
        type="button"
        onClick={onNewConnection}
        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Plus className="w-4 h-4" />
        New Connection
      </button>
      <span className="hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#E0E0E0] bg-white text-[12px] font-medium text-[#242424] whitespace-nowrap shrink-0 tabular-nums">
        <span
          className={`w-2 h-2 rounded-full ${
            activeCount > 0 ? 'bg-[#107C10]' : 'bg-[#9E9E9E]'
          }`}
        />
        {activeCount} Active | {offlineCount} Offline
      </span>
    </>
  );
};
