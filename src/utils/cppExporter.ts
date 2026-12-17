import JSZip from 'jszip';
import { hasCalibratedSignalGenerator, trainPipelineModel } from '../shared/dspEngine';
import type { DeploymentConfig, ProjectItem } from '../types/signalflow';

export async function downloadCppLibraryZip(
  project: ProjectItem,
  config: DeploymentConfig
): Promise<void> {
  const zip = new JSZip();
  const safeName = project.name.replace(/[^a-zA-Z0-9_]/g, '_');
  const folder = zip.folder(`${safeName}_esp_inference`) ?? zip;

  const isS3 = config.mcuTarget === 'ESP32-S3';
  const quantMacro = config.quantization.startsWith('INT8')
    ? 'SF_QUANT_INT8'
    : config.quantization.startsWith('FP16')
    ? 'SF_QUANT_FP16'
    : 'SF_QUANT_FP32';

  const windowFnId =
    config.dspWindowing === 'Rectangular'
      ? 0
      : config.dspWindowing === 'Hamming'
      ? 2
      : config.dspWindowing === 'Blackman'
      ? 3
      : 1; // Hanning

  const classesList = project.classes.map((c) => `"${c}"`).join(', ');
  const activeBlocks = project.nodes.map((n) => n.data.blockId);
  const findNode = (id: string) => project.nodes.find((n) => n.data.blockId === id);

  const hasDcRemove = activeBlocks.includes('dc_remove') ? 1 : 0;
  const hasDetrend = activeBlocks.includes('detrend_linear') ? 1 : 0;
  const hasBandpass = activeBlocks.includes('butter_bandpass') ? 1 : 0;
  const hasLowpass = activeBlocks.includes('butter_lowpass') ? 1 : 0;
  const hasHighpass = activeBlocks.includes('butter_highpass') ? 1 : 0;
  const hasNotch = activeBlocks.includes('notch_50_60') ? 1 : 0;
  const hasMovingAvg = activeBlocks.includes('moving_avg') ? 1 : 0;
  const hasSavitzkyGolay = activeBlocks.includes('savitzky_golay') ? 1 : 0;
  const hasMedian = activeBlocks.includes('median_filter') ? 1 : 0;
  const hasPreEmphasis = activeBlocks.includes('pre_emphasis') ? 1 : 0;
  const hasDownsample = activeBlocks.includes('downsample') ? 1 : 0;
  const hasZScore = activeBlocks.includes('zscore_scaler') ? 1 : 0;
  const hasMinMax = activeBlocks.includes('minmax_scaler') ? 1 : 0;
  const hasTeager = activeBlocks.includes('teager_energy') ? 1 : 0;
  const hasDwt = activeBlocks.includes('haar_dwt') ? 1 : 0;
  const hasHysteresis = activeBlocks.includes('hysteresis_gate') ? 1 : 0;

  const lpNode = findNode('butter_lowpass');
  const hpNode = findNode('butter_highpass');
  const bpNode = findNode('butter_bandpass');
  const notchNode = findNode('notch_50_60');
  const maNode = findNode('moving_avg');
  const medNode = findNode('median_filter');
  const peNode = findNode('pre_emphasis');
  const dsNode = findNode('downsample');
  const thdNode = findNode('thd_analyzer');
  const bandNode = findNode('band_energy_ratio');
  const hystNode = findNode('hysteresis_gate');

  const lpCutHz = Number(lpNode?.data.params?.cutoffHz ?? 160);
  const hpCutHz = Number(hpNode?.data.params?.cutoffHz ?? 12);
  const bpLowHz = Math.max(1, Number(bpNode?.data.params?.lowHz ?? 10));
  const bpHighHz = Math.max(bpLowHz + 2, Number(bpNode?.data.params?.highHz ?? 210));
  const notchHz = Number(notchNode?.data.params?.notchHz ?? 50);
  const notchQ = Number(notchNode?.data.params?.qFactor ?? 12);
  const maTaps = Math.max(2, Math.min(15, Math.round(Number(maNode?.data.params?.taps ?? 5))));
  const medKernel = Math.max(3, Math.min(7, Math.round(Number(medNode?.data.params?.kernel ?? 3))));
  const preAlpha = Number(peNode?.data.params?.alpha ?? 0.95);
  const dsFactor = Math.max(2, Math.min(4, Math.round(Number(dsNode?.data.params?.factor ?? 2))));
  const thdFundHz = Number(thdNode?.data.params?.fundamentalHz ?? 0);
  const thdHarmonics = Math.max(2, Math.min(9, Math.round(Number(thdNode?.data.params?.harmonics ?? 5))));
  const splitHz = Number(bandNode?.data.params?.splitHz ?? project.sampleRateHz * 0.25);
  const hystHigh = Number(hystNode?.data.params?.highThresh ?? 0.65);
  const hystLow = Math.min(hystHigh, Number(hystNode?.data.params?.lowThresh ?? Math.max(0.1, hystHigh - 0.2)));

  const isModelCalibrated = Boolean(project.trainedModel) || hasCalibratedSignalGenerator(project);
  const calibrated =
    project.trainedModel ??
    (hasCalibratedSignalGenerator(project)
      ? trainPipelineModel(project).trainedModel
      : {
          featureMeans: [0, 0, 0, 0, 0, 0, 0, 0],
          featureStds: [1, 1, 1, 1, 1, 1, 1, 1],
          baselineRms: 0,
          baselineKurtosis: 0,
          baselineEntropy: 0,
          baselineHfRatio: 0,
          anomalyThreshold: 0.65,
          classCentroids: {},
          trainedAt: '',
          sampleWindowsCount: 0,
        });
  const means = calibrated.featureMeans;
  const stds = calibrated.featureStds;
  const isNormalClass = (lbl: string) =>
    /normal|nominal|baseline|healthy|smooth|interictal|good/i.test(lbl);
  let normalIdx = project.classes.findIndex((c) => isNormalClass(c));
  if (normalIdx === -1) normalIdx = project.classes.length >= 2 ? 1 : 0;

  const classCentroidsMatrix: number[][] = project.classes.map((cls, ci) => {
    const saved = calibrated.classCentroids[cls];
    if (saved && saved.length === 8) return saved;
    if (ci === normalIdx) return means;
    const scale = 1.18 + (ci % 4) * 0.16;
    const kurtShift = ci === 0 ? 1.45 : 0.45 * ((ci % 3) + 1);
    return means.map((m, fi) => (fi === 1 || fi === 2 ? m + kurtShift : m * scale));
  });

  const fmtArr = (arr: number[]) => arr.map((v) => `${v.toFixed(6)}f`).join(', ');

  const centroidScales: number[] = [];
  const centroidsInt8: number[][] = classCentroidsMatrix.map((row) => {
    const maxAbs = Math.max(1e-6, ...row.map((v) => Math.abs(v)));
    const scale = maxAbs / 127.0;
    centroidScales.push(scale);
    return row.map((v) => Math.max(-127, Math.min(127, Math.round(v / scale))));
  });
  const fmtInt8Arr = (arr: number[]) => arr.map((v) => String(v)).join(', ');

  const configH = `#pragma once
/**
 * AnomaSense - Generated Edge DSP & ML Configuration
 * Project: ${project.name} (${project.modelVersion})
 * Domain: ${project.domain}
 * Target MCU: ${config.mcuTarget} (${isS3 ? 'Vector ESP-DSP / ESP-NN' : 'Xtensa LX6'})
 * Pipeline Nodes: ${activeBlocks.join(' -> ')}
 */

#define SF_PROJECT_NAME       "${project.name}"
#define SF_MODEL_CALIBRATED   ${isModelCalibrated ? 1 : 0}
#define SF_SAMPLE_RATE_HZ     ${project.sampleRateHz}
#define SF_WINDOW_SIZE        ${project.windowSize}
#define SF_HOP_SIZE           ${project.hopSize}
#define SF_FFT_BINS           ${project.fftBins}
#define SF_WINDOW_FN          "${config.dspWindowing}"
#define SF_WINDOW_FN_ID       ${windowFnId} // 0=Rect, 1=Hanning, 2=Hamming, 3=Blackman
#define ${quantMacro}         1
#define SF_USE_ESP_DSP_FFT    ${config.enableEspDspFft ? 1 : 0}
#define SF_NUM_CLASSES        ${project.classes.length}
#define SF_NUM_FEATURES       8
#define SF_ANOMALY_THRESHOLD  ${calibrated.anomalyThreshold.toFixed(4)}f

// Active Pipeline Stage Flags
#define SF_STAGE_DC_REMOVE    ${hasDcRemove}
#define SF_STAGE_DETREND      ${hasDetrend}
#define SF_STAGE_LOWPASS      ${hasLowpass}
#define SF_STAGE_HIGHPASS     ${hasHighpass}
#define SF_STAGE_BANDPASS     ${hasBandpass}
#define SF_STAGE_NOTCH        ${hasNotch}
#define SF_STAGE_MOVING_AVG   ${hasMovingAvg}
#define SF_STAGE_SAVGOLAY     ${hasSavitzkyGolay}
#define SF_STAGE_MEDIAN       ${hasMedian}
#define SF_STAGE_PREEMPHASIS  ${hasPreEmphasis}
#define SF_STAGE_DOWNSAMPLE   ${hasDownsample}
#define SF_STAGE_ZSCORE       ${hasZScore}
#define SF_STAGE_MINMAX       ${hasMinMax}
#define SF_STAGE_TEAGER       ${hasTeager}
#define SF_STAGE_HAAR_DWT     ${hasDwt}
#define SF_STAGE_HYSTERESIS   ${hasHysteresis}

// DSP Filter & Feature Parameters
#define SF_LP_CUTOFF_HZ       ${lpCutHz.toFixed(2)}f
#define SF_HP_CUTOFF_HZ       ${hpCutHz.toFixed(2)}f
#define SF_BP_LOW_HZ          ${bpLowHz.toFixed(2)}f
#define SF_BP_HIGH_HZ         ${bpHighHz.toFixed(2)}f
#define SF_NOTCH_HZ           ${notchHz.toFixed(2)}f
#define SF_NOTCH_Q            ${notchQ.toFixed(2)}f
#define SF_MA_TAPS            ${maTaps}
#define SF_MEDIAN_KERNEL      ${medKernel}
#define SF_PREEMPH_ALPHA      ${preAlpha.toFixed(4)}f
#define SF_DOWNSAMPLE_FACTOR  ${dsFactor}
#define SF_THD_FUND_HZ        ${thdFundHz.toFixed(2)}f
#define SF_THD_HARMONICS      ${thdHarmonics}
#define SF_BAND_SPLIT_HZ      ${splitHz.toFixed(2)}f
#define SF_HYST_HIGH          ${hystHigh.toFixed(4)}f
#define SF_HYST_LOW           ${hystLow.toFixed(4)}f

static const char* SF_CLASS_LABELS[SF_NUM_CLASSES] = { ${classesList} };
`;

  const dspH = `#pragma once
#include <math.h>
#include <stdint.h>
#include "signalflow_config.h"

#if SF_USE_ESP_DSP_FFT && defined(CONFIG_IDF_TARGET_ESP32S3)
  #include "esp_dsp.h"
#endif

namespace signalflow {

inline void remove_dc(float* buf, int len) {
  if (len <= 0) return;
  float mean = 0.0f;
  for (int i = 0; i < len; ++i) mean += buf[i];
  mean /= (float)len;
  for (int i = 0; i < len; ++i) buf[i] -= mean;
}

inline void linear_detrend(float* buf, int len) {
  if (len < 2) return;
  float sum_x = 0.0f, sum_y = 0.0f, sum_xy = 0.0f, sum_xx = 0.0f;
  for (int i = 0; i < len; ++i) {
    float x = (float)i;
    sum_x += x;
    sum_y += buf[i];
    sum_xy += x * buf[i];
    sum_xx += x * x;
  }
  float denom = (float)len * sum_xx - sum_x * sum_x;
  if (fabsf(denom) < 1e-9f) {
    remove_dc(buf, len);
    return;
  }
  float slope = ((float)len * sum_xy - sum_x * sum_y) / denom;
  float intercept = (sum_y - slope * sum_x) / (float)len;
  for (int i = 0; i < len; ++i) {
    buf[i] -= (slope * (float)i + intercept);
  }
}

inline void biquad_butterworth(float* buf, int len, float fc_hz, float sample_rate_hz, bool highpass) {
  if (len < 3) return;
  float fc = fc_hz;
  if (fc < 1.0f) fc = 1.0f;
  if (fc > sample_rate_hz * 0.45f) fc = sample_rate_hz * 0.45f;
  float k = tanf((3.14159265f * fc) / sample_rate_hz);
  float k2 = k * k;
  float norm = 1.0f / (1.0f + 1.41421356f * k + k2);
  float b0 = highpass ? norm : k2 * norm;
  float b1 = highpass ? -2.0f * b0 : 2.0f * b0;
  float b2 = b0;
  float a1 = 2.0f * (k2 - 1.0f) * norm;
  float a2 = (1.0f - 1.41421356f * k + k2) * norm;

  float z1 = 0.0f, z2 = 0.0f;
  for (int i = 0; i < len; ++i) {
    float x = buf[i];
    float y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

inline void iir_notch_filter(float* buf, int len, float notch_hz, float q_factor, float sample_rate_hz) {
  if (len < 3) return;
  float fc = notch_hz > sample_rate_hz * 0.45f ? sample_rate_hz * 0.45f : notch_hz;
  float w0 = (2.0f * 3.14159265f * fc) / sample_rate_hz;
  float q = q_factor > 1.0f ? q_factor : 1.0f;
  float alpha = sinf(w0) / (2.0f * q);
  float cos_w0 = cosf(w0);
  float a0 = 1.0f + alpha;
  float b0 = 1.0f / a0;
  float b1 = (-2.0f * cos_w0) / a0;
  float b2 = 1.0f / a0;
  float a1 = (-2.0f * cos_w0) / a0;
  float a2 = (1.0f - alpha) / a0;

  float z1 = 0.0f, z2 = 0.0f;
  for (int i = 0; i < len; ++i) {
    float x = buf[i];
    float y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

inline void moving_average_filter(float* buf, int len, int taps) {
  if (len < 2 || taps < 2) return;
  static float tmp[SF_WINDOW_SIZE];
  for (int i = 0; i < len; ++i) {
    float sum = 0.0f;
    int cnt = 0;
    int start = i - taps + 1;
    if (start < 0) start = 0;
    for (int k = start; k <= i; ++k) {
      sum += buf[k];
      ++cnt;
    }
    tmp[i] = sum / (float)(cnt > 0 ? cnt : 1);
  }
  for (int i = 0; i < len; ++i) buf[i] = tmp[i];
}

inline void savitzky_golay_5(float* buf, int len) {
  if (len < 5) return;
  static float tmp[SF_WINDOW_SIZE];
  tmp[0] = buf[0];
  tmp[1] = buf[1];
  for (int i = 2; i < len - 2; ++i) {
    tmp[i] = (-3.0f * buf[i - 2] + 12.0f * buf[i - 1] + 17.0f * buf[i] + 12.0f * buf[i + 1] - 3.0f * buf[i + 2]) / 35.0f;
  }
  tmp[len - 2] = buf[len - 2];
  tmp[len - 1] = buf[len - 1];
  for (int i = 0; i < len; ++i) buf[i] = tmp[i];
}

inline void median_filter_1d(float* buf, int len, int kernel) {
  if (len < 3) return;
  static float tmp[SF_WINDOW_SIZE];
  float win[9];
  int r = kernel / 2;
  if (r < 1) r = 1;
  if (r > 3) r = 3;
  for (int i = 0; i < len; ++i) {
    int count = 0;
    for (int k = -r; k <= r; ++k) {
      int idx = i + k;
      if (idx < 0) idx = 0;
      if (idx >= len) idx = len - 1;
      win[count++] = buf[idx];
    }
    for (int a = 0; a < count - 1; ++a) {
      for (int b = a + 1; b < count; ++b) {
        if (win[b] < win[a]) {
          float sw = win[a];
          win[a] = win[b];
          win[b] = sw;
        }
      }
    }
    tmp[i] = win[count / 2];
  }
  for (int i = 0; i < len; ++i) buf[i] = tmp[i];
}

inline void pre_emphasis_filter(float* buf, int len, float alpha) {
  for (int i = len - 1; i >= 1; --i) {
    buf[i] = buf[i] - alpha * buf[i - 1];
  }
}

inline void zscore_scale(float* buf, int len) {
  if (len <= 1) return;
  float mean = 0.0f;
  for (int i = 0; i < len; ++i) mean += buf[i];
  mean /= (float)len;
  float var = 0.0f;
  for (int i = 0; i < len; ++i) {
    float d = buf[i] - mean;
    var += d * d;
  }
  float std_val = sqrtf(var / (float)len);
  if (std_val < 1e-6f) std_val = 1.0f;
  for (int i = 0; i < len; ++i) buf[i] = (buf[i] - mean) / std_val;
}

inline void minmax_scale(float* buf, int len) {
  if (len <= 0) return;
  float min_v = buf[0], max_v = buf[0];
  for (int i = 1; i < len; ++i) {
    if (buf[i] < min_v) min_v = buf[i];
    if (buf[i] > max_v) max_v = buf[i];
  }
  float span = max_v - min_v;
  if (span < 1e-6f) span = 1.0f;
  for (int i = 0; i < len; ++i) buf[i] = (buf[i] - min_v) / span;
}

inline float window_coherent_gain() {
#if SF_WINDOW_FN_ID == 0
  return 1.0f;
#elif SF_WINDOW_FN_ID == 2
  return 0.54f;
#elif SF_WINDOW_FN_ID == 3
  return 0.42f;
#else
  return 0.5f;
#endif
}

inline void apply_window(float* buf, int len) {
  if (len <= 1) return;
#if SF_WINDOW_FN_ID == 0
  return; // Rectangular
#else
  for (int n = 0; n < len; ++n) {
    float phase = (2.0f * 3.14159265f * (float)n) / (float)(len - 1);
  #if SF_WINDOW_FN_ID == 2
    float w = 0.54f - 0.46f * cosf(phase); // Hamming
  #elif SF_WINDOW_FN_ID == 3
    float w = 0.42f - 0.5f * cosf(phase) + 0.08f * cosf(2.0f * phase); // Blackman
  #else
    float w = 0.5f * (1.0f - cosf(phase)); // Hanning
  #endif
    buf[n] *= w;
  }
#endif
}

inline float compute_rms(const float* buf, int len) {
  if (len <= 0) return 0.0f;
  float sum_sq = 0.0f;
  for (int i = 0; i < len; ++i) sum_sq += buf[i] * buf[i];
  return sqrtf(sum_sq / (float)len);
}

inline float compute_kurtosis(const float* buf, int len) {
  if (len <= 1) return 3.0f;
  float mean = 0.0f;
  for (int i = 0; i < len; ++i) mean += buf[i];
  mean /= (float)len;
  float m2 = 0.0f, m4 = 0.0f;
  for (int i = 0; i < len; ++i) {
    float d = buf[i] - mean;
    float d2 = d * d;
    m2 += d2;
    m4 += d2 * d2;
  }
  m2 /= (float)len;
  m4 /= (float)len;
  return (m2 > 1e-7f) ? (m4 / (m2 * m2)) : 3.0f;
}

inline float compute_teager(const float* buf, int len) {
  if (len < 3) return 0.0f;
  float sum = 0.0f;
  for (int i = 1; i < len - 1; ++i) {
    sum += fabsf(buf[i] * buf[i] - buf[i - 1] * buf[i + 1]);
  }
  return sum / (float)(len - 2);
}

inline float compute_haar_d1_energy(const float* buf, int len) {
  int even_len = len - (len % 2);
  if (even_len < 2) return 0.0f;
  const float inv_sqrt2 = 0.70710678f;
  float sum_sq = 0.0f;
  int count = even_len / 2;
  for (int i = 0; i < even_len; i += 2) {
    float d1 = (buf[i] - buf[i + 1]) * inv_sqrt2;
    sum_sq += d1 * d1;
  }
  return sum_sq / (float)count;
}

void extract_spectral_features(const float* window_in, int len, float* fft_mag_out, int out_bins);

} // namespace signalflow
`;

  const modelH = `#pragma once
#include <stdint.h>
#include "signalflow_config.h"

namespace signalflow {

struct InferenceResult {
  float anomaly_score;
  bool is_anomaly;
  int predicted_class_idx;
  const char* predicted_label;
  float confidence;
  float rms;
  float kurtosis;
  uint32_t latency_us;
};

// Calibrated Baseline Statistics from AnomaSense Trainer (${config.quantization})
// Feature vector order: [RMS, Kurtosis, CrestFactor, SpectralEntropy, HighFreqRatio, TeagerEnergy, THD_Ratio, HaarD1Energy]
static const float SF_FEAT_MEANS[SF_NUM_FEATURES] = { ${fmtArr(means)} };
static const float SF_FEAT_STDS[SF_NUM_FEATURES]  = { ${fmtArr(stds)} };

static const float SF_CENTROIDS[SF_NUM_CLASSES][SF_NUM_FEATURES] = {
${classCentroidsMatrix.map((row, idx) => `  { ${fmtArr(row)} }${idx < classCentroidsMatrix.length - 1 ? ',' : ''}`).join('\n')}
};

#ifdef SF_QUANT_INT8
static const float SF_CENTROID_SCALES[SF_NUM_CLASSES] = { ${fmtArr(centroidScales)} };
static const int8_t SF_CENTROIDS_Q[SF_NUM_CLASSES][SF_NUM_FEATURES] = {
${centroidsInt8.map((row, idx) => `  { ${fmtInt8Arr(row)} }${idx < centroidsInt8.length - 1 ? ',' : ''}`).join('\n')}
};
#endif

InferenceResult run_inference(const float* raw_samples, int len);

} // namespace signalflow
`;

  const inferenceCpp = `#include "signalflow_dsp.h"
#include "signalflow_model.h"
#include <string.h>

#ifdef ARDUINO
  #include <Arduino.h>
#else
  #include <chrono>
#endif

namespace signalflow {

void extract_spectral_features(const float* window_in, int len, float* fft_mag_out, int out_bins) {
  static float work[SF_WINDOW_SIZE];
  int n_work = len < SF_WINDOW_SIZE ? len : SF_WINDOW_SIZE;
  memcpy(work, window_in, sizeof(float) * n_work);
  apply_window(work, n_work);

  float cg = window_coherent_gain();
#if SF_USE_ESP_DSP_FFT && defined(CONFIG_IDF_TARGET_ESP32S3)
  int fft_n = 1;
  while (fft_n < n_work && fft_n < 1024) fft_n <<= 1;
  static float dsp_cplx[2048];
  memset(dsp_cplx, 0, sizeof(float) * (fft_n * 2));
  for (int i = 0; i < n_work && i < fft_n; ++i) {
    dsp_cplx[2 * i] = work[i];
  }
  dsps_fft2r_init_fc32(NULL, fft_n);
  dsps_fft2r_fc32(dsp_cplx, fft_n);
  dsps_bit_rev_fc32(dsp_cplx, fft_n);
  dsps_cplx2reC_fc32(dsp_cplx, fft_n);
  int max_k = out_bins < (fft_n / 2) ? out_bins : (fft_n / 2);
  for (int k = 0; k < out_bins; ++k) {
    if (k < max_k) {
      float re = dsp_cplx[2 * k];
      float im = dsp_cplx[2 * k + 1];
      float scale = (k == 0) ? 1.0f : 2.0f;
      fft_mag_out[k] = (scale * sqrtf(re * re + im * im)) / ((float)n_work * cg);
    } else {
      fft_mag_out[k] = 0.0f;
    }
  }
#else
  int fft_n = n_work;
  for (int k = 0; k < out_bins; ++k) {
    float re = 0.0f, im = 0.0f;
    float omega = (2.0f * 3.14159265f * (float)k) / (float)fft_n;
    for (int n = 0; n < fft_n; ++n) {
      re += work[n] * cosf(omega * (float)n);
      im -= work[n] * sinf(omega * (float)n);
    }
    float scale = (k == 0 || (fft_n % 2 == 0 && k == fft_n / 2)) ? 1.0f : 2.0f;
    fft_mag_out[k] = (scale * sqrtf(re * re + im * im)) / ((float)fft_n * cg);
  }
#endif
}

static float centroid_distance(const float* feat, const float* cent) {
  float d2 = 0.0f;
  for (int i = 0; i < SF_NUM_FEATURES; ++i) {
    float s = SF_FEAT_STDS[i] > 0.08f ? SF_FEAT_STDS[i] : 0.08f;
    float z = (feat[i] - cent[i]) / s;
    d2 += z * z;
  }
  return sqrtf(d2 / (float)SF_NUM_FEATURES);
}

#ifdef SF_QUANT_INT8
static float centroid_distance_q(const float* feat, const int8_t* cent_q, float scale) {
  float d2 = 0.0f;
  for (int i = 0; i < SF_NUM_FEATURES; ++i) {
    float s = SF_FEAT_STDS[i] > 0.08f ? SF_FEAT_STDS[i] : 0.08f;
    float dequant = (float)cent_q[i] * scale;
    float z = (feat[i] - dequant) / s;
    d2 += z * z;
  }
  return sqrtf(d2 / (float)SF_NUM_FEATURES);
}
#endif

InferenceResult run_inference(const float* raw_samples, int len) {
  InferenceResult res{};
#ifdef ARDUINO
  uint32_t t0 = micros();
#else
  auto t0 = std::chrono::steady_clock::now();
#endif

  static float work[SF_WINDOW_SIZE];
  int n = len < SF_WINDOW_SIZE ? len : SF_WINDOW_SIZE;
  memcpy(work, raw_samples, sizeof(float) * n);
  float eff_sr = (float)SF_SAMPLE_RATE_HZ;

#if SF_STAGE_DC_REMOVE
  remove_dc(work, n);
#endif
#if SF_STAGE_DETREND
  linear_detrend(work, n);
#endif
#if SF_STAGE_LOWPASS
  biquad_butterworth(work, n, SF_LP_CUTOFF_HZ, eff_sr, false);
#endif
#if SF_STAGE_HIGHPASS
  biquad_butterworth(work, n, SF_HP_CUTOFF_HZ, eff_sr, true);
#endif
#if SF_STAGE_BANDPASS
  biquad_butterworth(work, n, SF_BP_LOW_HZ, eff_sr, true);
  biquad_butterworth(work, n, SF_BP_HIGH_HZ, eff_sr, false);
#endif
#if SF_STAGE_NOTCH
  iir_notch_filter(work, n, SF_NOTCH_HZ, SF_NOTCH_Q, eff_sr);
#endif
#if SF_STAGE_MOVING_AVG
  moving_average_filter(work, n, SF_MA_TAPS);
#endif
#if SF_STAGE_SAVGOLAY
  savitzky_golay_5(work, n);
#endif
#if SF_STAGE_MEDIAN
  median_filter_1d(work, n, SF_MEDIAN_KERNEL);
#endif
#if SF_STAGE_PREEMPHASIS
  pre_emphasis_filter(work, n, SF_PREEMPH_ALPHA);
#endif
#if SF_STAGE_DOWNSAMPLE
  {
    int factor = SF_DOWNSAMPLE_FACTOR;
    int out_n = 0;
    for (int i = 0; i < n; i += factor) {
      float sum = 0.0f;
      int cnt = 0;
      for (int k = 0; k < factor && (i + k) < n; ++k) {
        sum += work[i + k];
        ++cnt;
      }
      work[out_n++] = sum / (float)(cnt > 0 ? cnt : 1);
    }
    if (out_n >= 16) {
      n = out_n;
      eff_sr /= (float)factor;
    }
  }
#endif
#if SF_STAGE_ZSCORE
  zscore_scale(work, n);
#endif
#if SF_STAGE_MINMAX
  minmax_scale(work, n);
#endif

  int active_bins = (n / 2) + 1;
  if (active_bins > SF_FFT_BINS) active_bins = SF_FFT_BINS;
  static float fft_bins[SF_FFT_BINS];
  extract_spectral_features(work, n, fft_bins, active_bins);

  res.rms = compute_rms(work, n);
  res.kurtosis = compute_kurtosis(work, n);
  float teager = compute_teager(work, n);
  float d1_energy = compute_haar_d1_energy(work, n);

  float max_abs = 0.0f;
  for (int i = 0; i < n; ++i) {
    float a = fabsf(work[i]);
    if (a > max_abs) max_abs = a;
  }
  float crest = res.rms > 1e-6f ? (max_abs / res.rms) : 0.0f;

  // Real Spectral Power, High-Frequency Ratio, Shannon Spectral Entropy & Peak Frequency
  float total_p = 1e-12f, hf_p = 0.0f;
#if SF_USE_ESP_DSP_FFT && defined(CONFIG_IDF_TARGET_ESP32S3)
  int fft_n = 1;
  while (fft_n < n && fft_n < 1024) fft_n <<= 1;
  float freq_res = eff_sr / (float)fft_n;
#else
  float freq_res = eff_sr / (float)n;
#endif
  float peak_hz = 0.0f, peak_amp = 0.0f;

  for (int k = 1; k < active_bins; ++k) {
    float mag = fft_bins[k];
    float p = mag * mag + 1e-12f;
    float hz = (float)k * freq_res;
    total_p += p;
    if (hz >= SF_BAND_SPLIT_HZ) hf_p += p;
    if (mag > peak_amp && hz >= 3.0f) {
      peak_amp = mag;
      peak_hz = hz;
    }
  }
  float hf_ratio = hf_p / total_p;

  float entropy = 0.0f;
  for (int k = 1; k < active_bins; ++k) {
    float p = (fft_bins[k] * fft_bins[k] + 1e-9f) / total_p;
    if (p > 1e-12f) entropy -= p * log2f(p);
  }
  int num_bins_nz = active_bins > 2 ? (active_bins - 1) : 2;
  float norm_entropy = entropy / log2f((float)num_bins_nz);

  // Real Total Harmonic Distortion (H2..SF_THD_HARMONICS relative to fundamental)
  float base_hz = SF_THD_FUND_HZ > 0.0f ? SF_THD_FUND_HZ : peak_hz;
  int f_bin = base_hz > 2.0f ? (int)roundf(base_hz / freq_res) : -1;
  float fund_amp = (SF_THD_FUND_HZ > 0.0f && f_bin >= 1 && f_bin < active_bins)
    ? fft_bins[f_bin]
    : peak_amp;
  float harm_sq = 0.0f;
  if (base_hz > 3.0f) {
    for (int h = 2; h <= SF_THD_HARMONICS; ++h) {
      float target_hz = base_hz * (float)h;
      if (target_hz >= eff_sr * 0.5f) break;
      int h_bin = (int)roundf(target_hz / freq_res);
      if (h_bin >= 1 && h_bin < active_bins && h_bin != f_bin) {
        harm_sq += fft_bins[h_bin] * fft_bins[h_bin];
      }
    }
  }
  float thd_ratio = fund_amp > 1e-6f ? (sqrtf(harm_sq) / fund_amp) : 0.0f;

  float feat[SF_NUM_FEATURES] = {
    res.rms, res.kurtosis, crest, norm_entropy, hf_ratio, teager, thd_ratio, d1_energy
  };

  float mahal = centroid_distance(feat, SF_FEAT_MEANS);
  float score = 1.0f / (1.0f + expf(-(mahal - 1.55f) * 1.65f));
  res.anomaly_score = score;
#if SF_STAGE_HYSTERESIS
  static bool hyst_latched = false;
  hyst_latched = hyst_latched ? (score >= SF_HYST_LOW) : (score >= SF_HYST_HIGH);
  res.is_anomaly = hyst_latched;
#else
  res.is_anomaly = (score >= SF_ANOMALY_THRESHOLD);
#endif

  float dists[SF_NUM_CLASSES];
  res.predicted_class_idx = 0;
  float min_d = 1e9f;
  for (int c = 0; c < SF_NUM_CLASSES; ++c) {
#ifdef SF_QUANT_INT8
    dists[c] = centroid_distance_q(feat, SF_CENTROIDS_Q[c], SF_CENTROID_SCALES[c]);
#else
    dists[c] = centroid_distance(feat, SF_CENTROIDS[c]);
#endif
    if (dists[c] < min_d) {
      min_d = dists[c];
      res.predicted_class_idx = c;
    }
  }

  res.predicted_label = SF_CLASS_LABELS[res.predicted_class_idx];
  float exps[SF_NUM_CLASSES];
  float esum = 1e-9f;
  for (int c = 0; c < SF_NUM_CLASSES; ++c) {
    exps[c] = expf(-(dists[c] - min_d) * 2.1f);
    esum += exps[c];
  }
  res.confidence = exps[res.predicted_class_idx] / esum;

#ifdef ARDUINO
  res.latency_us = micros() - t0;
#else
  auto t1 = std::chrono::steady_clock::now();
  res.latency_us = (uint32_t)std::chrono::duration_cast<std::chrono::microseconds>(t1 - t0).count();
#endif
  return res;
}

} // namespace signalflow
`;

  const mainIno = `#include <Arduino.h>
#include "signalflow_config.h"
#include "signalflow_model.h"

#define SF_ADC_PIN 34
static float sample_buffer[SF_WINDOW_SIZE];

void setup() {
  Serial.begin(921600);
  analogReadResolution(12);
  delay(200);
  Serial.println("[AnomaSense] Booting edge inference for " SF_PROJECT_NAME);
}

void loop() {
  const uint32_t safe_sr = SF_SAMPLE_RATE_HZ > 0 ? SF_SAMPLE_RATE_HZ : 500;
  const uint32_t sample_period_us = 1000000UL / safe_sr;
  for (int i = 0; i < SF_WINDOW_SIZE; ++i) {
    uint32_t ts = micros();
    int raw_adc = analogRead(SF_ADC_PIN);
    // Convert 12-bit ADC [0..4095] centered around 1.65V mid-rail to signed [-3.3..+3.3] range
    sample_buffer[i] = (((float)raw_adc / 4095.0f) - 0.5f) * 6.6f;
    while ((micros() - ts) < sample_period_us) {
      // Wait for precise deterministic sampling interval
    }
  }

  auto out = signalflow::run_inference(sample_buffer, SF_WINDOW_SIZE);
  Serial.printf("{\\"rms\\":%.3f,\\"kurtosis\\":%.3f,\\"anomaly_score\\":%.3f,\\"is_anomaly\\":%s,\\"class\\":\\"%s\\",\\"confidence\\":%.3f,\\"latency_us\\":%lu}\\n",
    out.rms, out.kurtosis, out.anomaly_score,
    out.is_anomaly ? "true" : "false",
    out.predicted_label, out.confidence, (unsigned long)out.latency_us
  );
  delay(50);
}
`;

  const readme = `# ${project.name} - AnomaSense Edge Library

- **Target MCU**: ${config.mcuTarget}
- **Quantization**: ${config.quantization}
- **ESP-DSP Fast FFT**: ${config.enableEspDspFft ? 'Enabled' : 'Standard Radix-2'}
- **Pipeline Nodes**: ${activeBlocks.join(' -> ')}
- **Window**: ${project.windowSize} samples (${config.dspWindowing}), Hop ${project.hopSize}
- **Classes**: ${project.classes.join(', ')}

## Build Instructions (PlatformIO / Arduino IDE)
1. Copy all \`.h\` and \`.cpp\` files into your \`src/\` folder.
2. Select board **${isS3 ? 'ESP32S3 Dev Module' : 'ESP32 Dev Module'}**.
3. Wire your analog accelerometer/sensor front-end to \`GPIO ${34}\` (12-bit ADC, mid-rail biased).
4. Upload \`main_esp32.ino\` at 921600 baud.
`;

  folder.file('signalflow_config.h', configH);
  folder.file('signalflow_dsp.h', dspH);
  folder.file('signalflow_model.h', modelH);
  folder.file('signalflow_inference.cpp', inferenceCpp);
  folder.file('main_esp32.ino', mainIno);
  folder.file('README.md', readme);

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}_${config.mcuTarget.toLowerCase()}_library.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
