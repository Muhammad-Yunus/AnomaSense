export interface ParsedCsvDataset {
  mode: 'windows' | 'column';
  flatSamples: number[];
  ch1Samples?: number[];
  ch2Samples?: number[];
  ch3Samples?: number[];
  windows: number[][];
  windowLabels: string[];
  windowLength: number;
  uniqueLabels: string[];
}

const LABEL_HEADER_REGEX = /^(label|label_id|label_name|class|class_name|target|category|id|timestamp|time|index)$/i;
const SIGNAL_HEADER_HINT_REGEX = /^(val|value|signal|ch2|ecg|accel|vibration|current|voltage|amp|amplitude|sensor|reading)$/i;

function detectDelimiter(headerLine: string): ',' | '\t' | ';' {
  const commas = (headerLine.match(/,/g) ?? []).length;
  const tabs = (headerLine.match(/\t/g) ?? []).length;
  const semis = (headerLine.match(/;/g) ?? []).length;
  if (tabs >= commas && tabs >= semis && tabs > 0) return '\t';
  if (semis > commas && semis > 0) return ';';
  return ',';
}

function splitCsvRow(line: string, delimiter: ',' | '\t' | ';'): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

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

  const delimiter = detectDelimiter(lines[0]);
  const firstParts = splitCsvRow(lines[0], delimiter);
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
  const sampleRowParts = splitCsvRow(dataLines[0], delimiter);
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
      const parts = splitCsvRow(line, delimiter);
      const win: number[] = [];
      let valid = true;
      for (const colIdx of signalColIndices) {
        const rawCell = parts[colIdx] ?? '';
        if (rawCell === '') {
          valid = false;
          break;
        }
        const v = Number(rawCell);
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

  // Fallback: Tall column time-series format (prefer explicit signal header column & preserve up to 3 channels)
  const hintedColIdx = firstIsHeader
    ? headerCols.findIndex((col) => SIGNAL_HEADER_HINT_REGEX.test(col))
    : -1;
  const flatSamples: number[] = [];
  const ch1Samples: number[] = [];
  const ch2Samples: number[] = [];
  const ch3Samples: number[] = [];
  const nonLabelColIndices = firstIsHeader
    ? headerCols
        .map((c, idx) => (!LABEL_HEADER_REGEX.test(c) ? idx : -1))
        .filter((idx) => idx >= 0)
    : [];

  for (const line of dataLines) {
    const parts = splitCsvRow(line, delimiter);
    const channelCols =
      nonLabelColIndices.length > 0
        ? nonLabelColIndices
            .map((idx) => Number(parts[idx]))
            .filter((v) => Number.isFinite(v))
        : parts
            .filter((p) => p !== '')
            .map((p) => Number(p))
            .filter((v) => Number.isFinite(v));

    if (channelCols.length >= 3) {
      ch1Samples.push(channelCols[0]);
      const primary =
        hintedColIdx >= 0 && Number.isFinite(Number(parts[hintedColIdx]))
          ? Number(parts[hintedColIdx])
          : channelCols[1];
      ch2Samples.push(primary);
      ch3Samples.push(channelCols[2]);
      flatSamples.push(primary);
      continue;
    }

    if (hintedColIdx >= 0 && parts[hintedColIdx] !== undefined && parts[hintedColIdx] !== '') {
      const v = Number(parts[hintedColIdx]);
      if (Number.isFinite(v)) {
        flatSamples.push(v);
        if (channelCols.length === 2) {
          ch1Samples.push(channelCols[0]);
          ch2Samples.push(v);
        }
        continue;
      }
    }

    if (channelCols.length === 1) {
      flatSamples.push(channelCols[0]);
    } else if (channelCols.length === 2) {
      ch1Samples.push(channelCols[0]);
      ch2Samples.push(channelCols[1]);
      flatSamples.push(channelCols[1]);
    }
  }

  return {
    mode: 'column',
    flatSamples,
    ch1Samples: ch1Samples.length === flatSamples.length ? ch1Samples : undefined,
    ch2Samples: ch2Samples.length === flatSamples.length ? ch2Samples : undefined,
    ch3Samples: ch3Samples.length === flatSamples.length ? ch3Samples : undefined,
    windows: [],
    windowLabels: [],
    windowLength: 0,
    uniqueLabels: [],
  };
}

export function parseCsvNumericColumn(text: string): number[] {
  return parseCsvDataset(text).flatSamples;
}
