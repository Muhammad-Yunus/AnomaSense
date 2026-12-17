import type { Edge, Node } from '@xyflow/react';

export type NavView = 'projects' | 'experiment' | 'sources' | 'deployment' | 'telemetry';

export type SignalDomain =
  | 'Vibration'
  | 'Power & Current'
  | 'Biomedical / ECG'
  | 'Acoustic & Ultrasonic'
  | 'Thermal & Process'
  | 'Aerospace & IMU'
  | 'Structural & Seismic'
  | 'Hydraulic & Telemetry';

export type ProjectStatus = 'Deployed API' | 'ESP32-S3 Ready' | 'Experiment' | 'Draft';

export type WindowFunction = 'Hanning' | 'Hamming' | 'Blackman' | 'Rectangular';

export type NodeCategory =
  | 'SOURCES'
  | 'PREPROCESSING & FILTERING'
  | 'TIME-DOMAIN FEATURES'
  | 'FREQUENCY & SPECTRAL'
  | 'TIME-FREQUENCY & WAVELET'
  | 'ANOMALY DETECTORS'
  | 'ML CLASSIFIERS'
  | 'DECISION & SINKS';

export type BlockTypeId =
  // Sources (8)
  | 'web_serial'
  | 'modbus_tcp'
  | 'modbus_rtu'
  | 'mqtt_sub'
  | 'http_ingest'
  | 'csv_replay'
  | 'sine_synth'
  | 'opc_ua'
  // Preprocessing & Filtering (14)
  | 'sliding_window'
  | 'dc_remove'
  | 'detrend_linear'
  | 'butter_lowpass'
  | 'butter_highpass'
  | 'butter_bandpass'
  | 'notch_50_60'
  | 'moving_avg'
  | 'savitzky_golay'
  | 'median_filter'
  | 'pre_emphasis'
  | 'downsample'
  | 'zscore_scaler'
  | 'minmax_scaler'
  // Time-Domain Features (10)
  | 'rms_energy'
  | 'peak_to_peak'
  | 'kurtosis_feat'
  | 'skewness_feat'
  | 'crest_factor'
  | 'impulse_factor'
  | 'shape_factor'
  | 'zero_crossing'
  | 'hjorth_params'
  | 'autocorr_lag'
  // Frequency & Spectral (10)
  | 'window_hanning'
  | 'fft_radix2'
  | 'psd_welch'
  | 'spectral_centroid'
  | 'spectral_bandwidth'
  | 'spectral_entropy'
  | 'spectral_rolloff'
  | 'spectral_flatness'
  | 'band_energy_ratio'
  | 'thd_analyzer'
  // Time-Frequency & Wavelet (6)
  | 'hilbert_envelope'
  | 'envelope_spectrum'
  | 'haar_dwt'
  | 'cepstrum_real'
  | 'teager_energy'
  | 'stft_spectrogram'
  // Anomaly Detectors (8)
  | 'isolation_forest'
  | 'zscore_anomaly'
  | 'mahalanobis_dist'
  | 'ewma_control'
  | 'cusum_drift'
  | 'lof_detector'
  | 'ocsvm_rbf'
  | 'autoencoder_mse'
  // ML Classifiers (5)
  | 'cnn_1d'
  | 'random_forest'
  | 'knn_classifier'
  | 'lda_classifier'
  | 'svm_linear'
  // Decision & Sinks (5)
  | 'hysteresis_gate'
  | 'live_scope'
  | 'modbus_alarm_sink'
  | 'mqtt_alert_sink'
  | 'webhook_sink';

export interface PipelineNodeData extends Record<string, unknown> {
  label: string;
  subtitle: string;
  blockId: BlockTypeId;
  category: NodeCategory;
  statusText?: string;
  isLive?: boolean;
  isAnomaly?: boolean;
  params: Record<string, string | number>;
}

export type SignalFlowNode = Node<PipelineNodeData, 'signalNode'>;
export type SignalFlowEdge = Edge;

export interface TrainedModelWeights {
  featureMeans: number[];
  featureStds: number[];
  baselineRms: number;
  baselineKurtosis: number;
  baselineEntropy: number;
  baselineHfRatio: number;
  anomalyThreshold: number;
  classCentroids: Record<string, number[]>;
  trainedAt: string;
  sampleWindowsCount: number;
}

export interface ProjectItem {
  id: number;
  slug: string;
  name: string;
  status: ProjectStatus;
  domain: SignalDomain;
  sourceLabel: string;
  modelArch: string;
  updatedAt: string;
  sparklineKind: string;
  sampleRateHz: number;
  windowSize: number;
  hopSize: number;
  fftBins: number;
  windowFn: WindowFunction;
  classes: string[];
  faultDescription: string;
  modelVersion: string;
  accuracyPct: number;
  endpointUrl: string;
  mqttInputTopic: string;
  mqttOutputTopic: string;
  nodes: SignalFlowNode[];
  edges: SignalFlowEdge[];
  trainedModel: TrainedModelWeights | null;
}

export type ConnectionProtocol =
  | 'Modbus TCP'
  | 'Modbus RTU'
  | 'MQTT Subscriber (TLS)'
  | 'HTTP Webhook (REST)'
  | 'Web Serial (UART)'
  | 'File / Dataset (CSV)';

export type ConnectionCategory =
  | 'Modbus RTU/TCP'
  | 'MQTT Broker'
  | 'HTTP Webhook'
  | 'Web Serial'
  | 'File / Dataset';

export type ConnectionStatus = 'Connected' | 'Listening' | 'Ready' | 'Offline';

export interface DataSourceConnection {
  id: number;
  name: string;
  protocolType: ConnectionProtocol;
  category: ConnectionCategory;
  status: ConnectionStatus;
  endpointSummary: string;
  chips: string[];
  brokerUrl: string;
  clientId: string;
  username: string;
  hasPassword: boolean;
  passwordInput?: string;
  topicOrRegister: string;
  payloadParser: string;
  latencyMs: number;
  msgRate: number;
  verified: boolean;
  baudRate?: number | null;
  slaveId?: number | null;
}

export interface ExtractedFeatures {
  rms: number;
  peakToPeak: number;
  kurtosis: number;
  skewness: number;
  crestFactor: number;
  impulseFactor: number;
  shapeFactor: number;
  zeroCrossingRate: number;
  hjorthActivity: number;
  hjorthMobility: number;
  hjorthComplexity: number;
  spectralCentroidHz: number;
  spectralBandwidthHz: number;
  spectralEntropy: number;
  spectralRolloffHz: number;
  spectralFlatness: number;
  highFreqEnergyRatio: number;
  thdPct: number;
  teagerMeanEnergy: number;
  waveletD1Energy: number;
  waveletD2Energy: number;
  waveletA2Energy: number;
  cepstralPeak: number;
  fundamentalHz: number;
  peakAmp: number;
  autocorrPeak: number;
  autocorrLag: number;
  envelopePeakHz: number;
  stftSpectralFlux: number;
}

export interface LiveSignalFrame {
  frameNumber: number;
  timestamp: string;
  ch1: number[];
  ch2: number[];
  ch3: number[];
  processedSignal: number[];
  envelopeSignal: number[];
  envelopeSpectrumBins?: { freqHz: number; magnitude: number }[];
  fftBins: { freqHz: number; magnitude: number }[];
  features: ExtractedFeatures;
  rms: number;
  kurtosis: number;
  fundamentalHz: number;
  peakAmp: number;
  anomalyScore: number;
  anomalyHistory: number[];
  isAnomaly: boolean;
  anomalyBandStart: number | null;
  anomalyBandEnd: number | null;
  predictedClass: string;
  confidence: number;
  classScores: { label: string; pct: number; isFault: boolean }[];
  latencyMs: number;
  executedBlocks: string[];
  blockOutputs?: Record<string, Record<string, string | number>>;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  source: string;
  message: string;
  isAnomaly: boolean;
  anomalyScore?: number | null;
  predictedClass?: string | null;
  confidence?: number | null;
  latencyMs?: number | null;
  rms?: number | null;
  kurtosis?: number | null;
}

export interface TelemetrySummary {
  totalRequests: number;
  anomalyCount: number;
  errorCount: number;
  anomalyRatePct: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  avgMsgRate: number;
  classBreakdown: { label: string; count: number; pct: number }[];
  recentSeries: {
    timestamp: string;
    msgRate: number;
    latencyMs: number;
    anomalyCount: number;
    anomalyScore: number;
  }[];
}

export interface DeploymentConfig {
  projectId: number;
  apiMode: 'http' | 'mqtt';
  endpointUrl: string;
  apiTokenPrefix: string;
  plaintextToken?: string;
  mqttBroker: string;
  inputTopic: string;
  outputTopic: string;
  apiRunning: boolean;
  mcuTarget: 'ESP32' | 'ESP32-S3';
  quantization: 'INT8 Quantized (CMSIS / ESP-DSP)' | 'FP16 Half-Precision' | 'FP32 Full Precision';
  enableEspDspFft: boolean;
  dspWindowing: WindowFunction;
}

export interface AuthUser {
  id: number;
  email: string;
  name: string;
  role: string;
  anomalyThreshold: number;
}
