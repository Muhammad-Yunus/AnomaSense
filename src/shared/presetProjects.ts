import { BLOCK_SPEC_MAP } from './blockCatalog';
import type {
  BlockTypeId,
  DataSourceConnection,
  ProjectStatus,
  SignalDomain,
  SignalFlowEdge,
  SignalFlowNode,
  WindowFunction,
} from '../types/signalflow';

export interface PresetProjectSeed {
  slug: string;
  name: string;
  status: ProjectStatus;
  domain: SignalDomain;
  sourceLabel: string;
  modelArch: string;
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
  mqttInputTopic: string;
  mqttOutputTopic: string;
  nodes: SignalFlowNode[];
  edges: SignalFlowEdge[];
}

function makeNode(
  id: string,
  blockId: BlockTypeId,
  x: number,
  y: number,
  customLabel?: string,
  customSubtitle?: string,
  extraParams?: Record<string, string | number>
): SignalFlowNode {
  const spec = BLOCK_SPEC_MAP[blockId];
  return {
    id,
    type: 'signalNode',
    position: { x, y },
    data: {
      label: customLabel ?? spec.label,
      subtitle: customSubtitle ?? spec.defaultSubtitle,
      blockId,
      category: spec.category,
      isLive: false,
      params: { ...spec.defaultParams, ...extraParams },
    },
  };
}

function makeStandardGraph(opts: {
  sourceBlock: BlockTypeId;
  sourceTitle: string;
  sourceSub: string;
  sourceParams?: Record<string, string | number>;
  prepBlock: BlockTypeId;
  prepSubtitle?: string;
  prepParams?: Record<string, string | number>;
  dspBlock: BlockTypeId;
  dspParams?: Record<string, string | number>;
  anomalyBlock: BlockTypeId;
  classifierBlock: BlockTypeId;
  sinkBlock?: BlockTypeId;
  windowSize: number;
  hopSize: number;
  fftBins: number;
  windowFn: WindowFunction;
}): { nodes: SignalFlowNode[]; edges: SignalFlowEdge[] } {
  const sinkId = opts.sinkBlock ?? 'live_scope';
  const isSpectralWindowDsp =
    opts.dspBlock === 'fft_radix2' || opts.dspBlock === 'window_hanning';
  const dspSubtitle = isSpectralWindowDsp
    ? `Window: ${opts.windowFn} | Bins: ${opts.fftBins}`
    : undefined;
  const dspExtraParams = isSpectralWindowDsp
    ? { windowFn: opts.windowFn, fftBins: opts.fftBins, ...opts.dspParams }
    : opts.dspParams;

  const nodes: SignalFlowNode[] = [
    makeNode('n-src', opts.sourceBlock, 30, 155, opts.sourceTitle, opts.sourceSub, opts.sourceParams),
    makeNode(
      'n-win',
      'sliding_window',
      245,
      35,
      `Sliding Window (${opts.windowSize})`,
      `Size: ${opts.windowSize} | Hop: ${opts.hopSize}`,
      { windowSize: opts.windowSize, hopSize: opts.hopSize }
    ),
    makeNode('n-prep', opts.prepBlock, 250, 155, undefined, opts.prepSubtitle, opts.prepParams),
    makeNode(
      'n-dsp',
      opts.dspBlock,
      260,
      275,
      undefined,
      dspSubtitle,
      dspExtraParams
    ),
    makeNode('n-anom', opts.anomalyBlock, 525, 50),
    makeNode('n-cls', opts.classifierBlock, 530, 245),
    makeNode('n-sink', sinkId, 775, 145),
  ];

  const edges: SignalFlowEdge[] = [
    { id: 'e-1', source: 'n-src', target: 'n-win', type: 'default' },
    { id: 'e-2', source: 'n-win', target: 'n-prep', type: 'default' },
    { id: 'e-3', source: 'n-prep', target: 'n-dsp', type: 'default' },
    { id: 'e-4', source: 'n-dsp', target: 'n-anom', type: 'default' },
    { id: 'e-5', source: 'n-dsp', target: 'n-cls', type: 'default' },
    { id: 'e-6', source: 'n-anom', target: 'n-sink', type: 'default' },
    { id: 'e-7', source: 'n-cls', target: 'n-sink', type: 'default' },
  ];

  return { nodes, edges };
}

export const TWENTY_PRESET_PROJECTS: PresetProjectSeed[] = [
  {
    slug: 'motor-bearing-fault-v2',
    name: 'Motor_Bearing_Fault_v2',
    status: 'Deployed API',
    domain: 'Vibration',
    sourceLabel: 'Modbus TCP / Serial',
    modelArch: 'Isolation Forest + 1D-CNN',
    sparklineKind: 'vibration',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Bearing Fault', 'Normal', 'Unbalance'],
    faultDescription: 'Mechanical Bearing Defect',
    modelVersion: 'v2.4',
    accuracyPct: 98.4,
    mqttInputTopic: 'sensors/vibration/#',
    mqttOutputTopic: 'alerts/bearing/anomaly',
    ...makeStandardGraph({
      sourceBlock: 'modbus_tcp',
      sourceTitle: 'Modbus / Serial In',
      sourceSub: 'TCP 502 | Reg 0x4001–0x4012',
      prepBlock: 'butter_bandpass',
      dspBlock: 'fft_radix2',
      anomalyBlock: 'isolation_forest',
      classifierBlock: 'cnn_1d',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: '3phase-substation-harmonics',
    name: '3Phase_Substation_Harmonics',
    status: 'Deployed API',
    domain: 'Power & Current',
    sourceLabel: 'Modbus RTU',
    modelArch: 'AutoEncoder + THD + Classifier',
    sparklineKind: 'harmonics',
    sampleRateHz: 1000,
    windowSize: 512,
    hopSize: 256,
    fftBins: 256,
    windowFn: 'Blackman',
    classes: ['5th Harmonic Surge', 'Normal Grid', 'Phase Imbalance'],
    faultDescription: 'Non-Linear Harmonic Distortion',
    modelVersion: 'v1.9',
    accuracyPct: 97.6,
    mqttInputTopic: 'substation/pm5560/#',
    mqttOutputTopic: 'alerts/power/harmonics',
    ...makeStandardGraph({
      sourceBlock: 'modbus_rtu',
      sourceTitle: 'Modbus RTU Poller',
      sourceSub: 'RS485 (120 Hz)',
      prepBlock: 'dc_remove',
      dspBlock: 'thd_analyzer',
      anomalyBlock: 'autoencoder_mse',
      classifierBlock: 'random_forest',
      windowSize: 512,
      hopSize: 256,
      fftBins: 256,
      windowFn: 'Blackman',
    }),
  },
  {
    slug: 'ecg-arrhythmia-monitor',
    name: 'ECG_Arrhythmia_Monitor',
    status: 'ESP32-S3 Ready',
    domain: 'Biomedical / ECG',
    sourceLabel: 'CSV Dataset',
    modelArch: 'Savitzky-Golay + Wavelet + 1D-CNN',
    sparklineKind: 'ecg',
    sampleRateHz: 125,
    windowSize: 187,
    hopSize: 187,
    fftBins: 128,
    windowFn: 'Hamming',
    classes: [
      'Normal (N)',
      'Supraventricular (S)',
      'Ventricular (V)',
      'Fusion (F)',
      'Unknown/Paced (Q)',
    ],
    faultDescription: 'MIT-BIH ECG Arrhythmia Beats (N/S/V/F/Q)',
    modelVersion: 'v3.1',
    accuracyPct: 99.1,
    mqttInputTopic: 'biomed/ecg/lead2',
    mqttOutputTopic: 'alerts/ecg/arrhythmia',
    ...makeStandardGraph({
      sourceBlock: 'csv_replay',
      sourceTitle: 'ECG Arrhythmia CSV',
      sourceSub: 'ecg_arrhythmia_timeseries_dataset.csv',
      sourceParams: {
        datasetUrl: '/assets/aistudio/ecg_arrhythmia_timeseries_dataset_83524e50.csv',
        datasetFile: 'ecg_arrhythmia_timeseries_dataset_83524e50.csv',
        sampleRateHz: 125,
        columns: 189,
      },
      prepBlock: 'savitzky_golay',
      dspBlock: 'haar_dwt',
      anomalyBlock: 'mahalanobis_dist',
      classifierBlock: 'cnn_1d',
      windowSize: 187,
      hopSize: 187,
      fftBins: 128,
      windowFn: 'Hamming',
    }),
  },
  {
    slug: 'cnc-spindle-chatter',
    name: 'CNC_Spindle_Chatter',
    status: 'Experiment',
    domain: 'Vibration',
    sourceLabel: 'MQTT Sub',
    modelArch: 'LOF + Random Forest',
    sparklineKind: 'chatter',
    sampleRateHz: 1000,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Spindle Chatter', 'Smooth Cut', 'Tool Wear'],
    faultDescription: 'Regenerative Chatter Resonance',
    modelVersion: 'v0.8',
    accuracyPct: 95.8,
    mqttInputTopic: 'cnc/spindle01/accel',
    mqttOutputTopic: 'alerts/cnc/chatter',
    ...makeStandardGraph({
      sourceBlock: 'mqtt_sub',
      sourceTitle: 'MQTT Spindle Sub',
      sourceSub: 'cnc/spindle01/#',
      prepBlock: 'butter_highpass',
      dspBlock: 'spectral_entropy',
      anomalyBlock: 'lof_detector',
      classifierBlock: 'random_forest',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'hv-transformer-partial-discharge',
    name: 'HV_Transformer_PartialDischarge',
    status: 'Draft',
    domain: 'Power & Current',
    sourceLabel: 'HTTP In',
    modelArch: 'Teager Energy + Isolation Forest',
    sparklineKind: 'discharge',
    sampleRateHz: 2000,
    windowSize: 512,
    hopSize: 128,
    fftBins: 256,
    windowFn: 'Hanning',
    classes: ['Corona Discharge', 'Normal Insulation', 'Arcing Pulse'],
    faultDescription: 'High-Voltage Corona Pulse',
    modelVersion: 'v0.4',
    accuracyPct: 94.5,
    mqttInputTopic: 'substation/hv/pd',
    mqttOutputTopic: 'alerts/hv/discharge',
    ...makeStandardGraph({
      sourceBlock: 'http_ingest',
      sourceTitle: 'HTTP Webhook In',
      sourceSub: 'POST /ingest/hv',
      prepBlock: 'butter_highpass',
      dspBlock: 'teager_energy',
      anomalyBlock: 'isolation_forest',
      classifierBlock: 'svm_linear',
      windowSize: 512,
      hopSize: 128,
      fftBins: 256,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'motor-current-anomaly',
    name: 'Motor_Current_Anomaly',
    status: 'Deployed API',
    domain: 'Power & Current',
    sourceLabel: 'Modbus TCP',
    modelArch: 'Hilbert Envelope + Isolation Forest',
    sparklineKind: 'current',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Rotor Bar Fault', 'Normal Current', 'Phase Sag'],
    faultDescription: 'Broken Rotor Bar Sidebands',
    modelVersion: 'v2.0',
    accuracyPct: 96.9,
    mqttInputTopic: 'motors/stator/current',
    mqttOutputTopic: 'alerts/motor/current',
    ...makeStandardGraph({
      sourceBlock: 'modbus_tcp',
      sourceTitle: 'Modbus TCP In',
      sourceSub: 'Stator Current (120 Hz)',
      prepBlock: 'notch_50_60',
      dspBlock: 'hilbert_envelope',
      anomalyBlock: 'isolation_forest',
      classifierBlock: 'knn_classifier',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'wind-turbine-gearbox-vibration',
    name: 'Wind_Turbine_Gearbox_Vibration',
    status: 'Deployed API',
    domain: 'Vibration',
    sourceLabel: 'OPC-UA Node',
    modelArch: 'Cepstrum + Mahalanobis + 1D-CNN',
    sparklineKind: 'vibration',
    sampleRateHz: 1000,
    windowSize: 512,
    hopSize: 256,
    fftBins: 256,
    windowFn: 'Blackman',
    classes: ['Tooth Spalling', 'Nominal Mesh', 'Shaft Misalign'],
    faultDescription: 'Planetary Gear Mesh Sideband Fault',
    modelVersion: 'v2.2',
    accuracyPct: 97.9,
    mqttInputTopic: 'wind/nacelle/gearbox',
    mqttOutputTopic: 'alerts/wind/gearbox',
    ...makeStandardGraph({
      sourceBlock: 'opc_ua',
      sourceTitle: 'OPC-UA Nacelle',
      sourceSub: 'Gearbox Accel',
      prepBlock: 'dc_remove',
      dspBlock: 'cepstrum_real',
      anomalyBlock: 'mahalanobis_dist',
      classifierBlock: 'cnn_1d',
      windowSize: 512,
      hopSize: 256,
      fftBins: 256,
      windowFn: 'Blackman',
    }),
  },
  {
    slug: 'centrifugal-pump-cavitation',
    name: 'Centrifugal_Pump_Cavitation',
    status: 'ESP32-S3 Ready',
    domain: 'Acoustic & Ultrasonic',
    sourceLabel: 'Web Serial',
    modelArch: 'Spectral Flatness + One-Class SVM',
    sparklineKind: 'chatter',
    sampleRateHz: 1000,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Cavitation Burst', 'Laminar Flow', 'Impeller Rub'],
    faultDescription: 'Broadband Ultrasonic Cavitation',
    modelVersion: 'v1.4',
    accuracyPct: 96.4,
    mqttInputTopic: 'plant/pump04/acoustic',
    mqttOutputTopic: 'alerts/pump/cavitation',
    ...makeStandardGraph({
      sourceBlock: 'web_serial',
      sourceTitle: 'Hydrophone UART',
      sourceSub: 'COM4 (1000 Hz)',
      prepBlock: 'butter_highpass',
      dspBlock: 'spectral_flatness',
      anomalyBlock: 'ocsvm_rbf',
      classifierBlock: 'random_forest',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'ppg-spo2-motion-artifact',
    name: 'PPG_SpO2_Motion_Artifact',
    status: 'ESP32-S3 Ready',
    domain: 'Biomedical / ECG',
    sourceLabel: 'Web Serial',
    modelArch: 'Bandpass + MAD Z-Score + LDA',
    sparklineKind: 'ecg',
    sampleRateHz: 250,
    windowSize: 256,
    hopSize: 64,
    fftBins: 128,
    windowFn: 'Hamming',
    classes: ['Motion Artifact', 'Clean Pulse', 'Bradycardia'],
    faultDescription: 'Optical Sensor Motion Corruption',
    modelVersion: 'v1.6',
    accuracyPct: 97.2,
    mqttInputTopic: 'wearable/ppg/ir',
    mqttOutputTopic: 'alerts/ppg/artifact',
    ...makeStandardGraph({
      sourceBlock: 'web_serial',
      sourceTitle: 'PPG Optical Serial',
      sourceSub: 'MAX30102 (250 Hz)',
      prepBlock: 'butter_bandpass',
      prepSubtitle: 'Passband: 1–15 Hz',
      prepParams: { lowHz: 1, highHz: 15, order: 2 },
      dspBlock: 'autocorr_lag',
      dspParams: { maxLag: 128 },
      anomalyBlock: 'zscore_anomaly',
      classifierBlock: 'lda_classifier',
      windowSize: 256,
      hopSize: 64,
      fftBins: 128,
      windowFn: 'Hamming',
    }),
  },
  {
    slug: 'eeg-seizure-spike-detector',
    name: 'EEG_Seizure_Spike_Detector',
    status: 'Experiment',
    domain: 'Biomedical / ECG',
    sourceLabel: 'CSV Dataset',
    modelArch: 'Hjorth + Haar DWT + AutoEncoder',
    sparklineKind: 'ecg',
    sampleRateHz: 256,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Ictal Gamma Burst', 'Interictal Normal', 'EMG Artifact'],
    faultDescription: 'High-Frequency Epileptiform Discharge',
    modelVersion: 'v1.1',
    accuracyPct: 95.9,
    mqttInputTopic: 'neuro/eeg/ch1',
    mqttOutputTopic: 'alerts/eeg/ictal',
    ...makeStandardGraph({
      sourceBlock: 'csv_replay',
      sourceTitle: 'EEG CHB-MIT Replay',
      sourceSub: '256 Hz Multi-Lead',
      prepBlock: 'notch_50_60',
      dspBlock: 'hjorth_params',
      anomalyBlock: 'autoencoder_mse',
      classifierBlock: 'svm_linear',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'compressor-valve-leak-acoustic',
    name: 'Compressor_Valve_Leak_Acoustic',
    status: 'Deployed API',
    domain: 'Acoustic & Ultrasonic',
    sourceLabel: 'MQTT Sub',
    modelArch: 'Envelope Spectrum + Isolation Forest',
    sparklineKind: 'discharge',
    sampleRateHz: 1000,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Reed Valve Leak', 'Normal Compression', 'Ring Knock'],
    faultDescription: 'High-Pressure Discharge Valve Blow-By',
    modelVersion: 'v1.8',
    accuracyPct: 97.4,
    mqttInputTopic: 'comp/stage2/ae',
    mqttOutputTopic: 'alerts/comp/valve',
    ...makeStandardGraph({
      sourceBlock: 'mqtt_sub',
      sourceTitle: 'MQTT Ultrasonic',
      sourceSub: 'comp/stage2/ae',
      prepBlock: 'pre_emphasis',
      dspBlock: 'envelope_spectrum',
      anomalyBlock: 'isolation_forest',
      classifierBlock: 'random_forest',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'ev-battery-thermal-runaway',
    name: 'EV_Battery_Thermal_Runaway',
    status: 'ESP32-S3 Ready',
    domain: 'Thermal & Process',
    sourceLabel: 'Modbus TCP',
    modelArch: 'Moving Avg + CUSUM + Hysteresis Gate',
    sparklineKind: 'current',
    sampleRateHz: 100,
    windowSize: 128,
    hopSize: 32,
    fftBins: 64,
    windowFn: 'Rectangular',
    classes: ['Thermal Runaway', 'Nominal Pack', 'Coolant Drift'],
    faultDescription: 'Exothermic Cell Venting Gradient',
    modelVersion: 'v2.7',
    accuracyPct: 99.3,
    mqttInputTopic: 'bms/pack01/thermistors',
    mqttOutputTopic: 'alerts/bms/thermal',
    ...makeStandardGraph({
      sourceBlock: 'modbus_tcp',
      sourceTitle: 'BMS CAN/Modbus',
      sourceSub: 'Cell Temp (100 Hz)',
      prepBlock: 'moving_avg',
      dspBlock: 'rms_energy',
      anomalyBlock: 'cusum_drift',
      classifierBlock: 'lda_classifier',
      sinkBlock: 'hysteresis_gate',
      windowSize: 128,
      hopSize: 32,
      fftBins: 64,
      windowFn: 'Rectangular',
    }),
  },
  {
    slug: 'bridge-structural-modal-shm',
    name: 'Bridge_Structural_Modal_SHM',
    status: 'Experiment',
    domain: 'Structural & Seismic',
    sourceLabel: 'MQTT Sub',
    modelArch: 'Welch PSD + Spectral Centroid + LOF',
    sparklineKind: 'vibration',
    sampleRateHz: 200,
    windowSize: 512,
    hopSize: 256,
    fftBins: 256,
    windowFn: 'Hanning',
    classes: ['Stiffness Loss Shift', 'Ambient Traffic', 'Deck Impact'],
    faultDescription: 'Natural Modal Frequency Downshift',
    modelVersion: 'v1.2',
    accuracyPct: 94.8,
    mqttInputTopic: 'shm/span3/mems',
    mqttOutputTopic: 'alerts/shm/modal',
    ...makeStandardGraph({
      sourceBlock: 'mqtt_sub',
      sourceTitle: 'MEMS Span Sensor',
      sourceSub: 'shm/span3/mems',
      prepBlock: 'dc_remove',
      dspBlock: 'psd_welch',
      anomalyBlock: 'lof_detector',
      classifierBlock: 'knn_classifier',
      windowSize: 512,
      hopSize: 256,
      fftBins: 256,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'drone-imu-propeller-imbalance',
    name: 'Drone_IMU_Propeller_Imbalance',
    status: 'ESP32-S3 Ready',
    domain: 'Aerospace & IMU',
    sourceLabel: 'Web Serial',
    modelArch: 'Median + FFT + Crest Factor + k-NN',
    sparklineKind: 'chatter',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 64,
    fftBins: 128,
    windowFn: 'Hamming',
    classes: ['Blade Chip Unbalance', 'Hover Nominal', 'ESC Desync'],
    faultDescription: '1X Rotor Harmonic Vibration Surge',
    modelVersion: 'v1.5',
    accuracyPct: 97.7,
    mqttInputTopic: 'uav/imu/gyro_z',
    mqttOutputTopic: 'alerts/uav/prop',
    ...makeStandardGraph({
      sourceBlock: 'web_serial',
      sourceTitle: 'Flight Ctrl IMU',
      sourceSub: 'ICM42688 (500 Hz)',
      prepBlock: 'median_filter',
      dspBlock: 'crest_factor',
      anomalyBlock: 'zscore_anomaly',
      classifierBlock: 'knn_classifier',
      windowSize: 256,
      hopSize: 64,
      fftBins: 128,
      windowFn: 'Hamming',
    }),
  },
  {
    slug: 'hvac-chiller-surge-detector',
    name: 'HVAC_Chiller_Surge_Detector',
    status: 'Deployed API',
    domain: 'Thermal & Process',
    sourceLabel: 'Modbus RTU',
    modelArch: 'EWMA + Band Energy + Random Forest',
    sparklineKind: 'harmonics',
    sampleRateHz: 250,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Compressor Surge', 'Steady Cooling', 'Fouled Condenser'],
    faultDescription: 'Aerodynamic Flow Reversal Surge',
    modelVersion: 'v2.1',
    accuracyPct: 96.8,
    mqttInputTopic: 'hvac/chiller2/dp',
    mqttOutputTopic: 'alerts/hvac/surge',
    ...makeStandardGraph({
      sourceBlock: 'modbus_rtu',
      sourceTitle: 'BACnet/Modbus RTU',
      sourceSub: 'Diff Pressure (250 Hz)',
      prepBlock: 'moving_avg',
      dspBlock: 'band_energy_ratio',
      dspParams: { splitHz: 60 },
      anomalyBlock: 'ewma_control',
      classifierBlock: 'random_forest',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'smart-grid-voltage-sag-swell',
    name: 'Smart_Grid_Voltage_Sag_Swell',
    status: 'Deployed API',
    domain: 'Power & Current',
    sourceLabel: 'HTTP In',
    modelArch: 'RMS + Kurtosis + 1D-CNN',
    sparklineKind: 'current',
    sampleRateHz: 1000,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Rectangular',
    classes: ['Voltage Sag/Transient', 'Nominal 230V', 'Capacitor Swell'],
    faultDescription: 'IEEE-1159 Sub-Cycle Voltage Disturbance',
    modelVersion: 'v2.0',
    accuracyPct: 98.2,
    mqttInputTopic: 'grid/feeder7/vrms',
    mqttOutputTopic: 'alerts/grid/pq',
    ...makeStandardGraph({
      sourceBlock: 'http_ingest',
      sourceTitle: 'PQ Meter Webhook',
      sourceSub: 'POST /ingest/pq',
      prepBlock: 'dc_remove',
      dspBlock: 'rms_energy',
      anomalyBlock: 'zscore_anomaly',
      classifierBlock: 'cnn_1d',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Rectangular',
    }),
  },
  {
    slug: 'pipeline-water-hammer-transient',
    name: 'Pipeline_Water_Hammer_Transient',
    status: 'Experiment',
    domain: 'Hydraulic & Telemetry',
    sourceLabel: 'Modbus TCP',
    modelArch: 'Teager-Kaiser + Impulse + SVM',
    sparklineKind: 'discharge',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 64,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Water Hammer Shock', 'Steady Flow', 'Valve Chatter'],
    faultDescription: 'Hydraulic Pressure Shock Wave',
    modelVersion: 'v1.1',
    accuracyPct: 96.1,
    mqttInputTopic: 'pipe/station9/psi',
    mqttOutputTopic: 'alerts/pipe/hammer',
    ...makeStandardGraph({
      sourceBlock: 'modbus_tcp',
      sourceTitle: 'SCADA Pressure',
      sourceSub: '500 Hz Piezo',
      prepBlock: 'butter_lowpass',
      dspBlock: 'impulse_factor',
      anomalyBlock: 'mahalanobis_dist',
      classifierBlock: 'svm_linear',
      windowSize: 256,
      hopSize: 64,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'cnc-tool-wear-ae-monitor',
    name: 'CNC_Tool_Wear_AE_Monitor',
    status: 'ESP32-S3 Ready',
    domain: 'Acoustic & Ultrasonic',
    sourceLabel: 'Web Serial',
    modelArch: 'Haar DWT + Spectral Rolloff + RF',
    sparklineKind: 'chatter',
    sampleRateHz: 1000,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Flank Wear Critical', 'Sharp Insert', 'Chipping'],
    faultDescription: 'Carbide Insert Acoustic Emission Spike',
    modelVersion: 'v1.3',
    accuracyPct: 95.6,
    mqttInputTopic: 'cnc/mill03/ae',
    mqttOutputTopic: 'alerts/cnc/toolwear',
    ...makeStandardGraph({
      sourceBlock: 'web_serial',
      sourceTitle: 'AE Piezo UART',
      sourceSub: 'COM5 (1000 Hz)',
      prepBlock: 'butter_bandpass',
      dspBlock: 'spectral_rolloff',
      anomalyBlock: 'ocsvm_rbf',
      classifierBlock: 'random_forest',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'rail-axle-box-hot-bearing',
    name: 'Rail_Axle_Box_Hot_Bearing',
    status: 'Deployed API',
    domain: 'Structural & Seismic',
    sourceLabel: 'MQTT Sub',
    modelArch: 'Hilbert Envelope + Kurtosis + CNN',
    sparklineKind: 'vibration',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['Axle Race Spall', 'Normal Bogie', 'Flat Wheel'],
    faultDescription: 'Bogie Axle Bearing Impact Defect',
    modelVersion: 'v2.3',
    accuracyPct: 98.0,
    mqttInputTopic: 'rail/bogie12/axle',
    mqttOutputTopic: 'alerts/rail/axle',
    ...makeStandardGraph({
      sourceBlock: 'mqtt_sub',
      sourceTitle: 'Wayside MQTT',
      sourceSub: 'rail/bogie12/#',
      prepBlock: 'butter_bandpass',
      dspBlock: 'kurtosis_feat',
      anomalyBlock: 'isolation_forest',
      classifierBlock: 'cnn_1d',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
  {
    slug: 'datacenter-rack-power-spike',
    name: 'Datacenter_Rack_Power_Spike',
    status: 'Draft',
    domain: 'Hydraulic & Telemetry',
    sourceLabel: 'HTTP In',
    modelArch: 'STFT Flux + EWMA + Linear Discriminant',
    sparklineKind: 'current',
    sampleRateHz: 500,
    windowSize: 256,
    hopSize: 128,
    fftBins: 128,
    windowFn: 'Hanning',
    classes: ['PSU Inrush Fault', 'Normal Rack Load', 'Harmonic Overload'],
    faultDescription: 'PDU Phase Current Transient Spike',
    modelVersion: 'v0.9',
    accuracyPct: 95.4,
    mqttInputTopic: 'dc/pdu08/current',
    mqttOutputTopic: 'alerts/dc/power',
    ...makeStandardGraph({
      sourceBlock: 'http_ingest',
      sourceTitle: 'PDU Telemetry In',
      sourceSub: 'POST /ingest/pdu',
      prepBlock: 'dc_remove',
      dspBlock: 'stft_spectrogram',
      anomalyBlock: 'ewma_control',
      classifierBlock: 'lda_classifier',
      windowSize: 256,
      hopSize: 128,
      fftBins: 128,
      windowFn: 'Hanning',
    }),
  },
];

export const INITIAL_CONNECTIONS_SEED: Omit<
  DataSourceConnection,
  'id' | 'hasPassword'
>[] = [
  {
    name: 'Substation_PM5560_ModbusTCP',
    protocolType: 'Modbus TCP',
    category: 'Modbus RTU/TCP',
    status: 'Offline',
    endpointSummary: '192.168.10.24:502 | Unit ID: 1 | 0x4001–0x4012',
    chips: ['Modbus TCP', 'Power Meter', 'Unverified'],
    brokerUrl: '192.168.10.24:502',
    clientId: 'pm5560_unit_01',
    username: 'scada_reader',
    topicOrRegister: '0x4001-0x4012 (Holding)',
    payloadParser: 'Int16 BigEndian Scale 0.01',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
    slaveId: 1,
  },
  {
    name: 'Factory_Broker_MQTT',
    protocolType: 'MQTT Subscriber (TLS)',
    category: 'MQTT Broker',
    status: 'Offline',
    endpointSummary: 'mqtts://broker.plant.local:8883 | sensors/vibration/#',
    chips: ['MQTT Sub', 'TLS + Auth', 'Unverified'],
    brokerUrl: 'mqtts://broker.plant.local:8883',
    clientId: 'signalflow_edge_01',
    username: 'factory_edge_ingress',
    topicOrRegister: 'sensors/vibration/+',
    payloadParser: 'JSON Path: $.accel[0:2]',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
  },
  {
    name: 'STM32_Vibration_UART',
    protocolType: 'Web Serial (UART)',
    category: 'Web Serial',
    status: 'Offline',
    endpointSummary: 'COM3 @ 921600 baud | Binary Float32',
    chips: ['Web Serial', 'DMA ADC', '921600 baud'],
    brokerUrl: 'COM3 @ 921600',
    clientId: 'stm32h7_daq_03',
    username: 'local_serial',
    topicOrRegister: 'Frame Header 0xAA55 (12B)',
    payloadParser: 'Binary Float32 LittleEndian',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
    baudRate: 921600,
  },
  {
    name: 'Cloud_Telemetry_Webhook',
    protocolType: 'HTTP Webhook (REST)',
    category: 'HTTP Webhook',
    status: 'Offline',
    endpointSummary: 'POST /api/v1/predict/<slug> | Bearer Auth',
    chips: ['HTTP In', 'REST API', 'Standby'],
    brokerUrl: '/api/v1/predict/motor-bearing-fault-v2',
    clientId: 'webhook_gateway',
    username: 'bearer_ingest',
    topicOrRegister: '/api/v1/predict/motor-bearing-fault-v2',
    payloadParser: 'JSON Path: $.samples[*]',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
  },
  {
    name: 'Bearing_RunToFailure_CSV',
    protocolType: 'File / Dataset (CSV)',
    category: 'File / Dataset',
    status: 'Offline',
    endpointSummary: 'Select local .csv file to load real waveform',
    chips: ['File Dataset', '3 Channels', 'CSV Upload'],
    brokerUrl: 'local-upload://select-csv',
    clientId: 'local_file_replay',
    username: 'local_workspace',
    topicOrRegister: 'Cols: ch1_x, ch2_y, ch3_z',
    payloadParser: 'CSV Delimited (Header Row 1)',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
  },
  {
    name: 'Plant_B_Inverter_ModbusRTU',
    protocolType: 'Modbus RTU',
    category: 'Modbus RTU/TCP',
    status: 'Offline',
    endpointSummary: 'COM4 @ 115200 baud | Slave ID: 2 | RS485',
    chips: ['Modbus RTU', 'Solar Inverter', 'Unverified'],
    brokerUrl: 'COM4 @ 115200',
    clientId: 'inverter_slave_02',
    username: 'rs485_bus',
    topicOrRegister: '0x3000-0x3008 (Input)',
    payloadParser: 'UInt16 Modbus RTU CRC16',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
    baudRate: 115200,
    slaveId: 2,
  },
  {
    name: 'CNC_Spindle_MQTT_Cluster',
    protocolType: 'MQTT Subscriber (TLS)',
    category: 'MQTT Broker',
    status: 'Offline',
    endpointSummary: 'mqtts://cnc-gw.plant.local:8883 | cnc/spindle01/#',
    chips: ['MQTT Sub', 'TLS + Auth', 'Unverified'],
    brokerUrl: 'mqtts://cnc-gw.plant.local:8883',
    clientId: 'cnc_spindle_sub_04',
    username: 'cnc_telemetry',
    topicOrRegister: 'cnc/spindle01/accel',
    payloadParser: 'JSON Path: $.vibration[*]',
    latencyMs: 0,
    msgRate: 0,
    verified: false,
  },
  {
    name: 'MIT_BIH_ECG_Arrhythmia_CSV',
    protocolType: 'File / Dataset (CSV)',
    category: 'File / Dataset',
    status: 'Ready',
    endpointSummary: 'ecg_arrhythmia_timeseries_dataset_83524e50.csv | 1,000 Beats (187 pts)',
    chips: ['File Dataset', '5 ECG Classes', '187-pt Beats'],
    brokerUrl: '/assets/aistudio/ecg_arrhythmia_timeseries_dataset_83524e50.csv',
    clientId: 'ecg_replay_archive',
    username: 'local_workspace',
    topicOrRegister: 'Cols: t_0..t_186, label_id, label_name',
    payloadParser: 'CSV Delimited (Header Row 1)',
    latencyMs: 1,
    msgRate: 125,
    verified: true,
  },
];

export function buildPipelineGraphForConfig(opts: {
  domain: SignalDomain;
  sourceLabel: string;
  modelArch: string;
  sampleRateHz?: number;
  windowSize?: number;
  hopSize?: number;
  fftBins?: number;
  windowFn?: WindowFunction;
}): {
  nodes: SignalFlowNode[];
  edges: SignalFlowEdge[];
  sampleRateHz: number;
  windowSize: number;
  hopSize: number;
  fftBins: number;
  windowFn: WindowFunction;
} {
  const srcLower = opts.sourceLabel.toLowerCase();
  const sourceBlock: BlockTypeId = srcLower.includes('serial')
    ? 'web_serial'
    : srcLower.includes('rtu')
    ? 'modbus_rtu'
    : srcLower.includes('mqtt')
    ? 'mqtt_sub'
    : srcLower.includes('http')
    ? 'http_ingest'
    : srcLower.includes('csv')
    ? 'csv_replay'
    : srcLower.includes('synth') || srcLower.includes('calibrated') || srcLower.includes('gen')
    ? 'sine_synth'
    : 'modbus_tcp';

  const sampleRateHz =
    opts.sampleRateHz ??
    (opts.domain === 'Biomedical / ECG'
      ? 250
      : opts.domain === 'Acoustic & Ultrasonic'
      ? 2000
      : opts.domain === 'Thermal & Process'
      ? 100
      : 500);
  const windowSize = opts.windowSize ?? 256;
  const hopSize = opts.hopSize ?? Math.max(16, Math.round(windowSize / 2));
  const fftBins = opts.fftBins ?? Math.max(32, Math.round(windowSize / 2));
  const windowFn: WindowFunction = opts.windowFn ?? 'Hanning';

  const prepBlock: BlockTypeId =
    opts.domain === 'Biomedical / ECG'
      ? 'notch_50_60'
      : opts.domain === 'Power & Current'
      ? 'dc_remove'
      : opts.domain === 'Thermal & Process'
      ? 'moving_avg'
      : opts.domain === 'Acoustic & Ultrasonic'
      ? 'butter_highpass'
      : 'butter_bandpass';

  const archLower = opts.modelArch.toLowerCase();
  const dspBlock: BlockTypeId = archLower.includes('wavelet')
    ? 'haar_dwt'
    : opts.domain === 'Biomedical / ECG'
    ? 'hjorth_params'
    : opts.domain === 'Power & Current'
    ? 'thd_analyzer'
    : 'fft_radix2';

  const anomalyBlock: BlockTypeId = archLower.includes('autoencoder')
    ? 'autoencoder_mse'
    : archLower.includes('lof')
    ? 'lof_detector'
    : archLower.includes('mahalanobis')
    ? 'mahalanobis_dist'
    : archLower.includes('ewma')
    ? 'ewma_control'
    : 'isolation_forest';

  const classifierBlock: BlockTypeId = archLower.includes('random forest')
    ? 'random_forest'
    : archLower.includes('svm')
    ? 'svm_linear'
    : archLower.includes('knn')
    ? 'knn_classifier'
    : archLower.includes('lda')
    ? 'lda_classifier'
    : 'cnn_1d';

  const prepParams: Record<string, string | number> | undefined =
    prepBlock === 'butter_bandpass'
      ? { lowHz: 10, highHz: Math.max(25, Math.min(210, Math.round(sampleRateHz * 0.42))), order: 2 }
      : prepBlock === 'butter_highpass'
      ? { cutoffHz: Math.max(5, Math.min(40, Math.round(sampleRateHz * 0.04))), order: 2 }
      : undefined;

  const prepSubtitle =
    prepBlock === 'butter_bandpass' && prepParams
      ? `Passband: ${prepParams.lowHz}–${prepParams.highHz} Hz`
      : undefined;

  const { nodes, edges } = makeStandardGraph({
    sourceBlock,
    sourceTitle: BLOCK_SPEC_MAP[sourceBlock].label,
    sourceSub: BLOCK_SPEC_MAP[sourceBlock].defaultSubtitle,
    sourceParams:
      sourceBlock === 'sine_synth'
        ? { fundamentalHz: 50, amplitude: 2.0, noiseStd: 0.15, sampleRateHz }
        : undefined,
    prepBlock,
    prepSubtitle,
    prepParams,
    dspBlock,
    anomalyBlock,
    classifierBlock,
    windowSize,
    hopSize,
    fftBins,
    windowFn,
  });

  return { nodes, edges, sampleRateHz, windowSize, hopSize, fftBins, windowFn };
}

