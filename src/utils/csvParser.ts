export interface ParsedCsvDataset {
  mode: 'windows' | 'column';
  flatSamples: number[];
  windows: number[][];
  windowLabels: string[];
  windowLength: number;
  uniqueLabels: string[];
}

const LABEL_HEADER_REGEX = /^(label|label_id|label_name|class|class_name|target|category|id|timestamp|time|index)$/i;

/**
 * Parses either:
 * 1. Wide-row time-series window datasets (e.g. t_0..t_186, label_id, label_name)
 *    where each row represents one full signal window + optional ground-truth label.
 * 2. Tall column time-series CSVs (e.g. timestamp, value or single value column).
 */
export function parseCsvDataset(text: string): ParsedCsvDataset {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      mode: 'column',
      flatSamples: [],
      windows: [],
      windowLabels: [],
      windowLength: 0,
      uniqueLabels: [],
    };
  }

  const firstParts = lines[0].split(/[,\t;]+/).map((p) => p.trim());
  const firstIsHeader = firstParts.some((p) => p !== '' && !Number.isFinite(Number(p)));
  const headerCols = firstIsHeader ? firstParts : [];
  const dataLines = firstIsHeader ? lines.slice(1) : lines;

  if (dataLines.length === 0) {
    return {
      mode: 'column',
      flatSamples: [],
      windows: [],
      windowLabels: [],
      windowLength: 0,
      uniqueLabels: [],
    };
  }

  // Detect wide-row window schema: >= 16 signal columns per row
  const sampleRowParts = dataLines[0].split(/[,\t;]+/).map((p) => p.trim());
  const signalColIndices: number[] = [];
  let labelNameColIdx = -1;

  if (firstIsHeader) {
    headerCols.forEach((col, idx) => {
      if (/^(label_name|class_name|label|class|target)$/i.test(col)) {
        // Prefer string label column over numeric label_id
        if (labelNameColIdx === -1 || /_name$/i.test(col)) {
          labelNameColIdx = idx;
        }
      }
      if (!LABEL_HEADER_REGEX.test(col)) {
        const probeNum = Number(sampleRowParts[idx]);
        if (sampleRowParts[idx] !== '' && Number.isFinite(probeNum)) {
          signalColIndices.push(idx);
        }
      }
    });
  } else {
    sampleRowParts.forEach((val, idx) => {
      if (val !== '' && Number.isFinite(Number(val))) {
        signalColIndices.push(idx);
      }
    });
    const lastIdx = sampleRowParts.length - 1;
    if (lastIdx >= 0 && sampleRowParts[lastIdx] !== '' && !Number.isFinite(Number(sampleRowParts[lastIdx]))) {
      labelNameColIdx = lastIdx;
    }
  }

  if (signalColIndices.length >= 16) {
    const windows: number[][] = [];
    const windowLabels: string[] = [];
    const flatSamples: number[] = [];
    const labelSet = new Set<string>();

    for (const line of dataLines) {
      const parts = line.split(/[,\t;]+/).map((p) => p.trim());
      const win: number[] = [];
      let valid = true;
      for (const colIdx of signalColIndices) {
        const v = Number(parts[colIdx]);
        if (!Number.isFinite(v)) {
          valid = false;
          break;
        }
        win.push(v);
      }
      if (!valid || win.length < 16) continue;
      windows.push(win);
      for (const v of win) flatSamples.push(v);

      const rawLabel =
        labelNameColIdx >= 0 && parts[labelNameColIdx]
          ? parts[labelNameColIdx]
          : 'Unlabeled';
      windowLabels.push(rawLabel);
      if (rawLabel !== 'Unlabeled') labelSet.add(rawLabel);
    }

    return {
      mode: 'windows',
      flatSamples,
      windows,
      windowLabels,
      windowLength: windows[0]?.length ?? 0,
      uniqueLabels: Array.from(labelSet),
    };
  }

  // Fallback: Tall column time-series format
  const flatSamples: number[] = [];
  for (const line of dataLines) {
    const parts = line.split(/[,\t;]+/).map((p) => p.trim());
    const numericVals = parts
      .map((p) => Number(p))
      .filter((v) => Number.isFinite(v));
    if (numericVals.length === 1) {
      flatSamples.push(numericVals[0]);
    } else if (numericVals.length > 1) {
      flatSamples.push(numericVals[1]);
    }
  }

  return {
    mode: 'column',
    flatSamples,
    windows: [],
    windowLabels: [],
    windowLength: 0,
    uniqueLabels: [],
  };
}

export function parseCsvNumericColumn(text: string): number[] {
  return parseCsvDataset(text).flatSamples;
}
