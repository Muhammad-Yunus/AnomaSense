import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  LogEntry,
  ProjectItem,
  TelemetrySummary,
} from '../types/signalflow';

interface TelemetryViewProps {
  projects: ProjectItem[];
  activeProject: ProjectItem;
  onSelectProject: (projectId: number) => void;
  summary: TelemetrySummary;
  logs: LogEntry[];
  streamPaused: boolean;
  onToggleStreamPaused: () => void;
  onRunSingleFrame: () => void;
  onClearLogs: () => void;
}

export const TelemetryView: React.FC<TelemetryViewProps> = ({
  summary,
  logs,
  streamPaused,
  onToggleStreamPaused,
  onRunSingleFrame,
  onClearLogs,
}) => {
  const [logFilterTab, setLogFilterTab] = useState<'all' | 'anomalies' | 'errors'>(
    'all'
  );
  const [logSearch, setLogSearch] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (autoScroll && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs, autoScroll, logFilterTab]);

  const series = summary.recentSeries;
  const maxMsgRate = useMemo(
    () => Math.max(100, ...series.map((s) => s.msgRate)),
    [series]
  );
  const maxLat = useMemo(
    () => Math.max(10, Math.ceil(Math.max(...series.map((s) => s.latencyMs), 5))),
    [series]
  );

  const filteredLogs = useMemo(() => {
    return logs.filter((entry) => {
      if (logFilterTab === 'anomalies' && !entry.isAnomaly) return false;
      if (logFilterTab === 'errors' && entry.level !== 'ERROR') return false;
      const q = logSearch.trim().toLowerCase();
      if (
        q &&
        !entry.message.toLowerCase().includes(q) &&
        !entry.source.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, logFilterTab, logSearch]);

  const c1W = 520;
  const c1H = 170;
  const msgLine =
    series.length > 1
      ? series
          .map((s, i) => {
            const x = (i / (series.length - 1)) * c1W;
            const y = c1H - 12 - (s.msgRate / maxMsgRate) * (c1H - 22);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${c1H - 12} ${c1W},${c1H - 12}`;
  const msgArea = `0,${c1H - 12} ${msgLine} ${c1W},${c1H - 12}`;

  const latLine =
    series.length > 1
      ? series
          .map((s, i) => {
            const x = (i / (series.length - 1)) * c1W;
            const y = c1H - 12 - (Math.min(maxLat, s.latencyMs) / maxLat) * (c1H - 22);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : `0,${c1H - 12} ${c1W},${c1H - 12}`;

  const c2W = 520;
  const c2H = 170;

  const healthPct =
    summary.totalRequests === 0
      ? 100
      : Number(
          Math.max(
            0,
            100 - (summary.errorCount / Math.max(1, summary.totalRequests)) * 100
          ).toFixed(2)
        );

  const classBreakdownLabel =
    summary.classBreakdown.length > 0
      ? summary.classBreakdown
          .slice(0, 3)
          .map((c) => `${c.pct}% ${c.label}`)
          .join(' | ')
      : 'No inference classes logged yet';

  const kpiSparkPoints =
    series.length >= 2
      ? series
          .slice(-8)
          .map((s, i, arr) => {
            const x = (i / (arr.length - 1)) * 88;
            const y = 32 - Math.min(28, (s.msgRate / maxMsgRate) * 26);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '0,26 88,26';

  const kpiLatPoints =
    series.length >= 2
      ? series
          .slice(-8)
          .map((s, i, arr) => {
            const x = (i / (arr.length - 1)) * 88;
            const y = 32 - Math.min(28, (s.latencyMs / maxLat) * 26);
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '0,26 88,26';

  return (
    <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
      {/* Top 4 KPI Cards (100% Real DB Aggregations) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-[#424242]">
              Throughput / Capacity
            </p>
            <p className="text-[26px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
              {summary.avgMsgRate} <span className="text-[18px] font-semibold">msg/s</span>
            </p>
            <p className="text-[12px] text-[#707070] mt-1 tabular-nums">
              {summary.totalRequests} events stored in DB
            </p>
          </div>
          <svg viewBox="0 0 88 34" className="w-22 h-9 shrink-0">
            <polyline
              fill="none"
              stroke="#107C10"
              strokeWidth="1.6"
              points={kpiSparkPoints}
            />
          </svg>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex items-end justify-between gap-3">
          <div>
            <p className="text-[13px] font-medium text-[#424242]">
              Inference Latency (p95)
            </p>
            <p className="text-[26px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
              {summary.p95LatencyMs} ms
            </p>
            <p className="text-[12px] text-[#707070] mt-1 tabular-nums">
              p50: {summary.p50LatencyMs} ms | p99: {summary.p99LatencyMs} ms
            </p>
          </div>
          <svg viewBox="0 0 88 34" className="w-22 h-9 shrink-0">
            <polyline
              fill="none"
              stroke="#0078D4"
              strokeWidth="1.6"
              points={kpiLatPoints}
            />
          </svg>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-[#424242]">
              Anomaly Detection Rate
            </p>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap shrink-0 ${
                summary.anomalyCount > 0
                  ? 'bg-[#FDE7E9] text-[#C50F1F]'
                  : 'bg-[#DFF6DD] text-[#107C10]'
              }`}
            >
              <AlertCircle className="w-3 h-3" />
              {summary.anomalyCount > 0 ? 'Alert' : 'Nominal'}
            </span>
          </div>
          <p className="text-[26px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {summary.anomalyRatePct}%
          </p>
          <p className="text-[12px] text-[#707070] mt-1 tabular-nums">
            {summary.anomalyCount} anomalies flagged
          </p>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-medium text-[#424242]">
              Service Health &amp; Errors
            </p>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#DFF6DD] text-[#107C10] text-[11px] font-medium whitespace-nowrap shrink-0">
              <CheckCircle2 className="w-3 h-3" />
              Healthy
            </span>
          </div>
          <p className="text-[26px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {healthPct}%
          </p>
          <p className="text-[12px] text-[#707070] mt-1 tabular-nums">
            Errors: {summary.errorCount} | Persisted in DB
          </p>
        </div>
      </div>

      {/* Middle 2-Column Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-[14px] font-semibold text-[#242424]">
              Throughput &amp; Latency (Real-Time)
            </h2>
            <div className="flex items-center gap-4 text-[12px] text-[#424242]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#0078D4]" />
                Rate (msg/s)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#7A8499]" />
                Latency (ms)
              </span>
            </div>
          </div>

          {series.length < 2 ? (
            <div className="h-[195px] flex flex-col items-center justify-center text-center border border-dashed border-[#E0E0E0] rounded-[6px] bg-[#FAFAFA] px-4">
              <p className="text-[13px] text-[#616161]">
                Waiting for at least 2 inference samples to plot time-series latency.
              </p>
              <button
                type="button"
                onClick={onRunSingleFrame}
                className="mt-2.5 px-3 py-1.5 rounded-[5px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[12px] font-medium cursor-pointer"
              >
                Execute Inference Frame
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-stretch gap-2">
                <div className="flex flex-col justify-between text-[11px] text-[#707070] py-1 tabular-nums text-right w-8">
                  <span>{maxMsgRate}</span>
                  <span>{Math.round(maxMsgRate * 0.5)}</span>
                  <span>0</span>
                </div>

                <div className="flex-1 relative">
                  <svg
                    viewBox={`0 0 ${c1W} ${c1H}`}
                    className="w-full h-[170px] block"
                    onMouseLeave={() => setHoveredIdx(null)}
                    onMouseMove={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const rel = (e.clientX - rect.left) / rect.width;
                      const idx = Math.min(
                        series.length - 1,
                        Math.max(0, Math.round(rel * (series.length - 1)))
                      );
                      setHoveredIdx(idx);
                    }}
                  >
                    <defs>
                      <linearGradient id="msgAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0078D4" stopOpacity="0.18" />
                        <stop offset="100%" stopColor="#0078D4" stopOpacity="0.02" />
                      </linearGradient>
                    </defs>
                    {[0.1, 0.32, 0.54, 0.76, 0.93].map((f) => (
                      <line
                        key={f}
                        x1={0}
                        y1={c1H * f}
                        x2={c1W}
                        y2={c1H * f}
                        stroke="#EFEFEF"
                        strokeWidth={1}
                      />
                    ))}
                    <polygon fill="url(#msgAreaGrad)" points={msgArea} />
                    <polyline
                      fill="none"
                      stroke="#0078D4"
                      strokeWidth={1.8}
                      points={msgLine}
                    />
                    <polyline
                      fill="none"
                      stroke="#7A8499"
                      strokeWidth={1.5}
                      points={latLine}
                    />
                    {hoveredIdx !== null && (
                      <line
                        x1={(hoveredIdx / Math.max(1, series.length - 1)) * c1W}
                        y1={6}
                        x2={(hoveredIdx / Math.max(1, series.length - 1)) * c1W}
                        y2={c1H - 12}
                        stroke="#0078D4"
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                    )}
                  </svg>

                  {hoveredIdx !== null && series[hoveredIdx] && (
                    <div className="absolute top-2 right-2 bg-[#242424]/90 text-white px-2.5 py-1 rounded-[5px] text-[11px] font-mono tabular-nums pointer-events-none">
                      {series[hoveredIdx].timestamp} · {series[hoveredIdx].msgRate} msg/s ·{' '}
                      {series[hoveredIdx].latencyMs} ms
                    </div>
                  )}
                </div>

                <div className="flex flex-col justify-between text-[11px] text-[#707070] py-1 tabular-nums w-6">
                  <span>{maxLat}</span>
                  <span>{Math.round(maxLat / 2)}</span>
                  <span>0</span>
                </div>
              </div>

              <div className="flex justify-between text-[11px] text-[#707070] pl-10 pr-8 pt-1 tabular-nums">
                <span>{series[0]?.timestamp}</span>
                <span>{series[Math.floor(series.length / 2)]?.timestamp}</span>
                <span>{series[series.length - 1]?.timestamp}</span>
              </div>
            </>
          )}
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-[14px] font-semibold text-[#242424]">
              Anomaly Events &amp; Class Distribution
            </h2>
            <span className="px-2.5 py-0.5 rounded-[5px] bg-[#FDF1E8] border border-[#F5D9C4] text-[11px] font-medium text-[#A13B1E] tabular-nums truncate max-w-[300px]">
              {classBreakdownLabel}
            </span>
          </div>

          {series.length === 0 ? (
            <div className="h-[195px] flex items-center justify-center border border-dashed border-[#E0E0E0] rounded-[6px] bg-[#FAFAFA] text-[13px] text-[#616161]">
              No anomaly distribution events recorded yet.
            </div>
          ) : (
            <>
              <div className="flex items-stretch gap-2">
                <div className="flex flex-col justify-between text-[11px] text-[#707070] py-1 tabular-nums text-right w-6">
                  <span>1</span>
                  <span>0</span>
                </div>

                <div className="flex-1">
                  <svg viewBox={`0 0 ${c2W} ${c2H}`} className="w-full h-[170px] block">
                    {[0.1, 0.5, 0.93].map((f) => (
                      <line
                        key={f}
                        x1={0}
                        y1={c2H * f}
                        x2={c2W}
                        y2={c2H * f}
                        stroke="#EFEFEF"
                        strokeWidth={1}
                      />
                    ))}
                    {series.map((item, idx) => {
                      const slotW = c2W / Math.max(1, series.length);
                      const barW = Math.max(4, Math.min(14, slotW * 0.65));
                      const x = idx * slotW + (slotW - barW) / 2;
                      const isAnom = item.anomalyCount > 0;
                      const score = Math.max(0.05, Math.min(1, item.anomalyScore || (isAnom ? 0.75 : 0.15)));
                      const barH = Math.max(8, Math.round(score * (c2H - 26)));
                      return (
                        <rect
                          key={idx}
                          x={x}
                          y={c2H - 12 - barH}
                          width={barW}
                          height={barH}
                          rx={1.5}
                          fill={isAnom ? '#E04B3A' : '#94A3B8'}
                        />
                      );
                    })}
                  </svg>
                </div>
              </div>

              <div className="flex justify-between text-[11px] text-[#707070] pl-8 pt-1 tabular-nums">
                <span>{series[0]?.timestamp}</span>
                <span>Red = Anomaly Triggered · Slate = Nominal Window</span>
                <span>{series[series.length - 1]?.timestamp}</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Bottom Panel: Real-Time Inference & System Logs */}
      <section className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col">
        <div className="px-5 pt-3.5 pb-2 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-[#242424]">
            Real-Time Inference &amp; System Logs
          </h2>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#707070] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Filter log output..."
                className="w-52 pl-8 pr-3 py-1 text-[12px] rounded-[5px] border border-[#D8D8D8] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>

            <label className="inline-flex items-center gap-1.5 text-[12px] text-[#242424] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
                className="accent-[#0078D4] rounded cursor-pointer"
              />
              Auto-scroll
            </label>

            <button
              type="button"
              onClick={onClearLogs}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 text-[#525252]" />
              Clear
            </button>

            <button
              type="button"
              onClick={onToggleStreamPaused}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
            >
              {streamPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-[#0078D4]" />
                  Resume Stream
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-[#525252]" />
                  Pause Stream
                </>
              )}
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="px-5 flex items-center gap-5 border-b border-[#EAEAEA] text-[13px]">
          <button
            type="button"
            onClick={() => setLogFilterTab('all')}
            className={`py-2 border-b-2 font-medium cursor-pointer transition-colors ${
              logFilterTab === 'all'
                ? 'border-[#0078D4] text-[#242424]'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            All Logs ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setLogFilterTab('anomalies')}
            className={`py-2 border-b-2 font-medium cursor-pointer transition-colors tabular-nums ${
              logFilterTab === 'anomalies'
                ? 'border-[#0078D4] text-[#242424]'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            Anomaly Events Only ({summary.anomalyCount})
          </button>
          <button
            type="button"
            onClick={() => setLogFilterTab('errors')}
            className={`py-2 border-b-2 font-medium cursor-pointer transition-colors tabular-nums ${
              logFilterTab === 'errors'
                ? 'border-[#0078D4] text-[#242424]'
                : 'border-transparent text-[#616161] hover:text-[#242424]'
            }`}
          >
            System Errors ({summary.errorCount})
          </button>
        </div>

        {/* Monospace Log Lines */}
        <div
          ref={logContainerRef}
          className="max-h-[240px] overflow-y-auto px-5 py-3 font-mono text-[12px] leading-[1.7] space-y-1"
        >
          {filteredLogs.length === 0 ? (
            <p className="text-[#707070] py-3">
              No matching log entries stored for this project.
            </p>
          ) : (
            filteredLogs.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start gap-2.5 tabular-nums hover:bg-[#FAFAFA] px-1 rounded"
              >
                <span className="text-[#616161] shrink-0">[{entry.timestamp}]</span>
                <span
                  className={`px-1.5 py-0 rounded-[3px] text-[10px] font-semibold leading-[1.6] shrink-0 mt-0.5 ${
                    entry.level === 'WARN'
                      ? 'bg-[#FFF4CE] text-[#8A5300]'
                      : entry.level === 'ERROR'
                      ? 'bg-[#FDE7E9] text-[#C50F1F]'
                      : 'bg-[#EBF3FC] text-[#0078D4]'
                  }`}
                >
                  {entry.level}
                </span>
                <span className="text-[#525252] w-24 shrink-0 truncate">
                  {entry.source}
                </span>
                <span className="text-[#242424] break-all">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};

export const TelemetryHeaderActions: React.FC<{
  projects: ProjectItem[];
  activeProject: ProjectItem;
  onSelectProject: (id: number) => void;
  avgMsgRate: number;
  onRefresh: () => void;
  streamPaused: boolean;
}> = ({
  projects,
  activeProject,
  onSelectProject,
  avgMsgRate,
  onRefresh,
  streamPaused,
}) => (
  <>
    <div className="relative">
      <select
        aria-label="Select Deployed API"
        value={activeProject.id}
        onChange={(e) => onSelectProject(Number(e.target.value))}
        className="appearance-none pl-7 pr-8 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white text-[13px] font-medium text-[#242424] focus:outline-none focus:border-[#0078D4] cursor-pointer max-w-[260px]"
      >
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            API: {p.name} ({p.modelVersion})
          </option>
        ))}
      </select>
      <CheckCircle2 className="w-3.5 h-3.5 text-[#107C10] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <ChevronDown className="w-3.5 h-3.5 text-[#616161] absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
    </div>

    <button
      type="button"
      onClick={onRefresh}
      title="Refresh Telemetry from Database"
      className="p-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#424242] cursor-pointer"
    >
      <RefreshCw className="w-4 h-4" />
    </button>

    <span
      className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 tabular-nums ${
        streamPaused
          ? 'bg-[#FFF4CE] text-[#8A5300]'
          : 'bg-[#DFF6DD] text-[#107C10]'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full ${
          streamPaused ? 'bg-[#D9822B]' : 'bg-[#107C10]'
        }`}
      />
      {streamPaused ? 'Stream Paused' : `Live DB Sync | ${avgMsgRate} msg/s`}
    </span>
  </>
);
