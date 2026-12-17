import React, { createContext, useContext } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Cable,
  CheckCircle2,
  Cpu,
  Filter,
  TrendingUp,
  Waves,
} from 'lucide-react';
import type {
  LiveSignalFrame,
  NodeCategory,
  SignalFlowNode,
} from '../types/signalflow';

export function getCategoryIcon(category: NodeCategory) {
  switch (category) {
    case 'SOURCES':
      return Cable;
    case 'PREPROCESSING & FILTERING':
      return Filter;
    case 'TIME-DOMAIN FEATURES':
      return TrendingUp;
    case 'FREQUENCY & SPECTRAL':
      return BarChart3;
    case 'TIME-FREQUENCY & WAVELET':
      return Waves;
    case 'ANOMALY DETECTORS':
      return Activity;
    case 'ML CLASSIFIERS':
      return Cpu;
    case 'DECISION & SINKS':
      return AlertTriangle;
  }
}

export const LiveFrameContext = createContext<LiveSignalFrame | null>(null);

function buildSparklinePoints(
  samples: number[],
  w: number,
  h: number,
  padY: number,
  stride = 2
): { points: string; midY: number } {
  const decimated = samples.filter(
    (_, idx) => idx % stride === 0 || samples.length <= 64
  );
  if (decimated.length === 0) return { points: '', midY: h / 2 };

  let minV = Infinity;
  let maxV = -Infinity;
  for (const v of decimated) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }

  let yMin: number;
  let yMax: number;
  if (minV < 0 && maxV > 0) {
    const absMax = Math.max(1e-4, Math.abs(minV), Math.abs(maxV)) * 1.08;
    yMin = -absMax;
    yMax = absMax;
  } else {
    const span = Math.max(1e-4, maxV - minV);
    yMin = minV - span * 0.08;
    yMax = maxV + span * 0.08;
  }

  const range = Math.max(1e-5, yMax - yMin);
  const drawH = Math.max(4, h - padY * 2);
  const points = decimated
    .map((v, idx, arr) => {
      const x = (idx / Math.max(1, arr.length - 1)) * w;
      const y = padY + ((yMax - v) / range) * drawH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const zeroFrac = (yMax - 0) / range;
  const midY = zeroFrac >= 0 && zeroFrac <= 1 ? padY + zeroFrac * drawH : h / 2;
  return { points, midY };
}

export const CustomFlowNode: React.FC<NodeProps<SignalFlowNode>> = ({
  id,
  data,
  selected,
}) => {
  const frame = useContext(LiveFrameContext);
  const blockOut = frame?.blockOutputs?.[id];
  const CatIcon = getCategoryIcon(data.category);

  const renderEmbeddedChart = () => {
    const cat = data.category;
    const blockId = data.blockId;

    if (!frame) {
      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-2 text-[10px] font-mono text-[#707070] text-center">
          {cat === 'SOURCES' ? 'No live input connected' : 'Awaiting live signal'}
        </div>
      );
    }

    if (cat !== 'SOURCES' && !blockOut) {
      return (
        <div className="rounded-[5px] bg-[#FFF9EB] border border-[#F0DC9A] px-2 py-2 text-[10px] font-mono text-[#8A5300] text-center">
          Not wired to signal path
        </div>
      );
    }

    if (cat === 'SOURCES') {
      const samples = frame.ch2;
      const w = 148;
      const h = 38;
      const { points: pts } = buildSparklinePoints(samples, w, h, 3, 2);

      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-1.5 py-1">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[38px] block">
            <polyline
              fill="none"
              stroke="#526B84"
              strokeWidth={1.3}
              strokeLinejoin="round"
              points={pts}
            />
          </svg>
        </div>
      );
    }

    if (blockId === 'sliding_window') {
      const proc = frame.processedSignal;
      const w = 160;
      const h = 36;
      const { points: pts } = buildSparklinePoints(proc, w, h, 5, 2);
      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[36px] block">
            <rect
              x="24"
              y="3"
              width="112"
              height="30"
              rx="2"
              fill="#DCE8F5"
              fillOpacity="0.45"
              stroke="#6C86A3"
              strokeWidth="1"
            />
            <polyline
              fill="none"
              stroke="#0078D4"
              strokeWidth="1.2"
              points={pts}
            />
          </svg>
        </div>
      );
    }

    if (cat === 'PREPROCESSING & FILTERING') {
      const processed = frame.processedSignal;
      const w = 152;
      const h = 36;
      const { points: pts, midY } = buildSparklinePoints(processed, w, h, 3, 2);

      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1 space-y-0.5">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[32px] block">
            <line x1="0" y1={midY} x2={w} y2={midY} stroke="#E4EAF1" strokeWidth="1" />
            <polyline
              fill="none"
              stroke="#0078D4"
              strokeWidth="1.35"
              strokeLinejoin="round"
              points={pts}
            />
          </svg>
          {blockOut && (
            <div className="flex justify-between text-[9.5px] font-mono text-[#525252] tabular-nums">
              <span>RMS {blockOut.outRms}</span>
              <span>fs {blockOut.fs}Hz</span>
            </div>
          )}
        </div>
      );
    }

    if (cat === 'TIME-DOMAIN FEATURES') {
      const f = frame.features;
      let items: { label: string; val: number; max: number }[];
      if (blockId === 'hjorth_params') {
        items = [
          { label: 'Act', val: f.hjorthActivity, max: 12 },
          { label: 'Mob', val: f.hjorthMobility, max: 3 },
          { label: 'Cmp', val: f.hjorthComplexity, max: 4 },
        ];
      } else if (blockId === 'autocorr_lag') {
        items = [
          { label: 'Peak', val: f.autocorrPeak, max: 1 },
          { label: 'Lag', val: f.autocorrLag, max: 48 },
        ];
      } else if (blockOut && typeof blockOut.primary === 'number') {
        items = [
          { label: String(blockOut.label ?? 'Val').slice(0, 5), val: Math.abs(blockOut.primary), max: 10 },
          { label: 'RMS', val: f.rms, max: 6 },
          { label: 'Kurt', val: f.kurtosis, max: 8 },
        ];
      } else {
        items = [
          { label: 'RMS', val: f.rms, max: 6 },
          { label: 'Kurt', val: f.kurtosis, max: 8 },
          { label: 'Crest', val: f.crestFactor, max: 7 },
        ];
      }

      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1.5 space-y-1 text-[10px] font-mono tabular-nums">
          {items.map((it) => (
            <div key={it.label} className="flex items-center gap-1.5">
              <span className="w-9 text-[#525252] truncate">{it.label}</span>
              <div className="flex-1 h-1.5 bg-[#E5E9EE] rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#3E658C] rounded-full"
                  style={{ width: `${Math.min(100, Math.max(4, (Math.abs(it.val) / it.max) * 100))}%` }}
                />
              </div>
              <span className="w-9 text-right text-[#242424]">{it.val.toFixed(2)}</span>
            </div>
          ))}
        </div>
      );
    }

    if (cat === 'FREQUENCY & SPECTRAL') {
      const bins = frame.fftBins.slice(0, 28);
      const maxMag = Math.max(0.01, ...bins.map((b) => b.magnitude));
      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1.5 space-y-1">
          <svg viewBox="0 0 168 34" className="w-full h-[34px] block">
            <line x1="0" y1="32" x2="168" y2="32" stroke="#D5DEE8" strokeWidth="1" />
            {bins.map((b, i) => {
              const barH = Math.max(2, Math.min(28, (b.magnitude / maxMag) * 28));
              const x = i * 6 + 2;
              return (
                <rect
                  key={i}
                  x={x}
                  y={32 - barH}
                  width={3.5}
                  height={barH}
                  rx={0.5}
                  fill={barH > 16 ? '#0078D4' : '#6F88A3'}
                />
              );
            })}
          </svg>
          {blockOut && typeof blockOut.primary === 'number' && (
            <div className="flex justify-between text-[9.5px] font-mono text-[#242424] tabular-nums">
              <span>{blockOut.label}</span>
              <span className="font-semibold text-[#0078D4]">{blockOut.primary}</span>
            </div>
          )}
        </div>
      );
    }

    if (cat === 'TIME-FREQUENCY & WAVELET') {
      if (blockId === 'haar_dwt') {
        const d1 = frame.features.waveletD1Energy;
        const d2 = frame.features.waveletD2Energy;
        const a2 = frame.features.waveletA2Energy;
        const maxE = Math.max(0.01, d1, d2, a2);
        return (
          <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1.5 space-y-1 text-[10px] font-mono tabular-nums">
            {[
              { label: 'D1', val: d1 },
              { label: 'D2', val: d2 },
              { label: 'A2', val: a2 },
            ].map((b) => (
              <div key={b.label} className="flex items-center gap-1.5">
                <span className="w-5 text-[#525252]">{b.label}</span>
                <div className="flex-1 h-1.5 bg-[#E5E9EE] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#0E86A8] rounded-full"
                    style={{ width: `${Math.min(100, (b.val / maxE) * 100)}%` }}
                  />
                </div>
                <span className="w-9 text-right text-[#242424]">{b.val.toFixed(2)}</span>
              </div>
            ))}
          </div>
        );
      }

      const series =
        blockId === 'envelope_spectrum' && frame.envelopeSpectrumBins?.length
          ? frame.envelopeSpectrumBins.slice(0, 64).map((b) => b.magnitude)
          : frame.envelopeSignal;
      const w = 152;
      const h = 34;
      const maxVal = Math.max(0.01, ...series);
      const pts = series
        .filter((_, i) => i % 2 === 0 || series.length <= 64)
        .map((v, i, arr) => {
          const x = (i / Math.max(1, arr.length - 1)) * w;
          const y = Math.max(3, h - 3 - (v / maxVal) * (h - 6));
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');

      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1 space-y-0.5">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[32px] block">
            <polyline
              fill="none"
              stroke="#0E86A8"
              strokeWidth="1.4"
              strokeLinejoin="round"
              points={pts}
            />
          </svg>
          {blockOut && typeof blockOut.primary === 'number' && (
            <div className="flex justify-between text-[9.5px] font-mono text-[#242424] tabular-nums">
              <span>{blockOut.label}</span>
              <span className="font-semibold text-[#0E86A8]">{blockOut.primary}</span>
            </div>
          )}
        </div>
      );
    }

    if (cat === 'ANOMALY DETECTORS') {
      const hist = frame.anomalyHistory;
      const w = 160;
      const h = 34;
      const pts = hist
        .map((val, idx) => {
          const x = (idx / Math.max(1, hist.length - 1)) * (w - 8) + 4;
          const y = h - 4 - Math.min(1, Math.max(0, val)) * (h - 10);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');
      const areaPts = `4,${h - 4} ${pts} ${w - 4},${h - 4}`;
      const detScore = typeof blockOut?.score === 'number' ? blockOut.score : frame.anomalyScore;

      return (
        <div className="rounded-[5px] bg-[#FDF8F8] border border-[#F0DCDF] px-2 py-1 space-y-0.5">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[32px] block">
            <line x1="4" y1={h - 4} x2={w - 4} y2={h - 4} stroke="#E8D0D3" strokeWidth="1" />
            <polygon fill="rgba(197, 15, 31, 0.12)" points={areaPts} />
            <polyline
              fill="none"
              stroke="#C50F1F"
              strokeWidth="1.5"
              strokeLinejoin="round"
              points={pts}
            />
          </svg>
          <div className="flex justify-between text-[9.5px] font-mono text-[#7F1D1D] tabular-nums">
            <span>Score</span>
            <span className="font-semibold">{detScore}</span>
          </div>
        </div>
      );
    }

    if (cat === 'ML CLASSIFIERS') {
      const topScores = [...frame.classScores].sort((a, b) => b.pct - a.pct).slice(0, 3);
      return (
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-2 py-1.5 space-y-1">
          {topScores.map((s) => (
            <div key={s.label} title={`${s.label}: ${s.pct}%`} className="space-y-0.5">
              <div className="flex items-center justify-between text-[8.5px] leading-tight text-[#425466]">
                <span className="truncate max-w-[116px] font-medium">{s.label}</span>
                <span className="font-mono tabular-nums">{Math.round(s.pct)}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#E5E9EE] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-200"
                  style={{
                    width: `${Math.max(4, s.pct)}%`,
                    backgroundColor: s.isFault && frame.isAnomaly ? '#C50F1F' : '#6281A3',
                  }}
                />
              </div>
            </div>
          ))}
        </div>
      );
    }

    // DECISION & SINKS
    const scopeSamples = frame.ch2;
    const w = 152;
    const h = 34;
    const isAnomaly = frame.isAnomaly;
    const { points: wavePts, midY } = buildSparklinePoints(scopeSamples, w, h, 3, 2);

    return (
      <div className="space-y-1.5">
        <div className="rounded-[5px] bg-[#F7FAFD] border border-[#E5ECF4] px-1.5 py-1">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[32px] block">
            <line x1="0" y1={midY} x2={w} y2={midY} stroke="#E4EAF1" strokeWidth="1" />
            <polyline
              fill="none"
              stroke="#557294"
              strokeWidth="1.4"
              strokeLinejoin="round"
              points={wavePts}
            />
          </svg>
        </div>
        {blockId === 'modbus_alarm_sink' && blockOut ? (
          <div className="text-[10px] font-mono text-[#424242] tabular-nums">
            Reg {blockOut.register}: 0x000{blockOut.coilVal}
          </div>
        ) : blockId === 'hysteresis_gate' && blockOut ? (
          <div className="text-[10px] font-mono text-[#424242] tabular-nums">
            Gate: {blockOut.state} ({blockOut.low}/{blockOut.high})
          </div>
        ) : null}
        {isAnomaly ? (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FDE7E9] text-[#C50F1F] text-[11px] font-medium">
            <AlertTriangle className="w-3 h-3 shrink-0" />
            Anomaly Detected
          </div>
        ) : (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#DFF6DD] text-[#107C10] text-[11px] font-medium">
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            Normal Stream
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`min-w-[176px] max-w-[215px] bg-white rounded-[8px] px-3 py-2.5 shadow-[0_2px_6px_rgba(0,0,0,0.06)] transition-all ${
        selected
          ? 'border-[1.5px] border-[#0078D4] ring-2 ring-[#0078D4]/20'
          : 'border border-[#D5DCE4] hover:border-[#9EB3C8]'
      }`}
    >
      {data.category !== 'SOURCES' && <Handle type="target" position={Position.Left} />}

      <div className="mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <CatIcon
            className={`w-3.5 h-3.5 shrink-0 ${
              selected ? 'text-[#0078D4]' : 'text-[#525252]'
            }`}
            strokeWidth={1.7}
          />
          <p className="text-[13px] font-semibold text-[#242424] leading-snug truncate">
            {data.label}
          </p>
        </div>
        <p className="text-[11px] text-[#616161] leading-tight mt-0.5 flex items-center gap-1.5 truncate tabular-nums">
          {data.category === 'SOURCES' && (
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                frame ? 'bg-[#107C10]' : 'bg-[#9E9E9E]'
              }`}
            />
          )}
          <span className="truncate">{data.subtitle}</span>
        </p>
      </div>

      {renderEmbeddedChart()}

      {data.category !== 'DECISION & SINKS' && (
        <Handle type="source" position={Position.Right} />
      )}
    </div>
  );
};
