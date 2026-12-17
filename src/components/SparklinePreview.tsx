import React, { useMemo } from 'react';
import type { ProjectItem } from '../types/signalflow';

interface SparklinePreviewProps {
  project: ProjectItem;
  height?: number;
}

export const SparklinePreview: React.FC<SparklinePreviewProps> = ({
  project,
  height = 56,
}) => {
  const width = 320;
  const mid = height / 2;

  const calibratedProfile = useMemo(() => {
    const vec = project.trainedModel?.featureMeans;
    if (!vec || vec.length < 4) return null;
    const maxV = Math.max(1, ...vec.map((v) => Math.abs(v)));
    return vec
      .map((v, i) => {
        const x = (i / Math.max(1, vec.length - 1)) * width;
        const y = mid - (v / maxV) * (mid * 0.72);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [project.trainedModel, mid]);

  if (!calibratedProfile) {
    return (
      <div
        className="w-full rounded-[6px] bg-[#FAFAFA] border border-[#EAEAEA] px-2 flex items-center justify-between text-[11px] text-[#707070] font-mono"
        style={{ height }}
      >
        <span>fs {project.sampleRateHz} Hz | win {project.windowSize}</span>
        <span>Uncalibrated</span>
      </div>
    );
  }

  return (
    <div className="w-full rounded-[6px] bg-[#FAFAFA] border border-[#EAEAEA] px-2 py-1 overflow-hidden">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full block"
        style={{ height }}
        preserveAspectRatio="none"
      >
        <line
          x1={0}
          y1={mid}
          x2={width}
          y2={mid}
          stroke="#ECECEC"
          strokeWidth={1}
        />
        <polyline
          fill="none"
          stroke="#0078D4"
          strokeWidth={1.5}
          strokeLinejoin="round"
          points={calibratedProfile}
        />
      </svg>
    </div>
  );
};
