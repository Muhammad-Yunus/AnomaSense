import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileCode2,
  KeyRound,
  Play,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import { isWebSerialSupported } from '../lib/webSerialClient';
import {
  generateCalibratedSineFromNode,
  hasCalibratedSignalGenerator,
} from '../shared/dspEngine';
import type {
  DeploymentConfig,
  LiveSignalFrame,
  ProjectItem,
  TelemetrySummary,
  WindowFunction,
} from '../types/signalflow';
import { downloadCppLibraryZip } from '../utils/cppExporter';

interface DeploymentViewProps {
  project: ProjectItem;
  config: DeploymentConfig;
  liveFrame: LiveSignalFrame | null;
  telemetrySummary: TelemetrySummary;
  onChangeConfig: (
    patch: Partial<DeploymentConfig> & { rotateToken?: boolean }
  ) => Promise<DeploymentConfig | null>;
  onTestInference: (
    samples: number[],
    plaintextToken?: string
  ) => Promise<Record<string, unknown>>;
}

export const DeploymentView: React.FC<DeploymentViewProps> = ({
  project,
  config,
  liveFrame,
  telemetrySummary,
  onChangeConfig,
  onTestInference,
}) => {
  const [copiedField, setCopiedField] = useState<'url' | 'token' | null>(null);
  const [apiDocsOpen, setApiDocsOpen] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [testingEndpoint, setTestingEndpoint] = useState(false);
  const [liveTestResponse, setLiveTestResponse] = useState<Record<string, unknown> | null>(
    null
  );
  const [liveTestError, setLiveTestError] = useState<string | null>(null);

  const [buildingBin, setBuildingBin] = useState(false);
  const [binReadyToast, setBinReadyToast] = useState<string | null>(null);
  const [zipDownloading, setZipDownloading] = useState(false);
  const [flashModalOpen, setFlashModalOpen] = useState(false);
  const [flashProgress, setFlashProgress] = useState(0);
  const [flashStatus, setFlashStatus] = useState('');

  const serialSupported = useMemo(() => isWebSerialSupported(), []);
  const [mqttBrokerDraft, setMqttBrokerDraft] = useState(config.mqttBroker);
  const [inputTopicDraft, setInputTopicDraft] = useState(config.inputTopic);
  const [outputTopicDraft, setOutputTopicDraft] = useState(config.outputTopic);
  const [mqttSavedToast, setMqttSavedToast] = useState(false);

  useEffect(() => {
    setMqttBrokerDraft(config.mqttBroker);
    setInputTopicDraft(config.inputTopic);
    setOutputTopicDraft(config.outputTopic);
  }, [config.projectId, config.mqttBroker, config.inputTopic, config.outputTopic]);

  useEffect(() => {
    setLiveTestResponse(null);
    setLiveTestError(null);
    setBinReadyToast(null);
    setFlashModalOpen(false);
    setFlashProgress(0);
    setFlashStatus('');
  }, [project.id]);

  const commitMqttDraft = async () => {
    if (
      mqttBrokerDraft === config.mqttBroker &&
      inputTopicDraft === config.inputTopic &&
      outputTopicDraft === config.outputTopic
    ) {
      return;
    }
    await onChangeConfig({
      mqttBroker: mqttBrokerDraft.trim() || config.mqttBroker,
      inputTopic: inputTopicDraft.trim() || config.inputTopic,
      outputTopic: outputTopicDraft.trim() || config.outputTopic,
    });
    setMqttSavedToast(true);
    setTimeout(() => setMqttSavedToast(false), 1600);
  };

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const endpointPath = config.endpointUrl || project.endpointUrl;
  const fullEndpointUrl = endpointPath.startsWith('http')
    ? endpointPath
    : `${originUrl}${endpointPath}`;

  const handleCopy = (field: 'url' | 'token', value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1600);
  };

  // Dynamic MCU memory & latency calculation from actual graph complexity
  const footprint = useMemo(() => {
    const isS3 = config.mcuTarget === 'ESP32-S3';
    const quantFactor = config.quantization.startsWith('INT8')
      ? 1
      : config.quantization.startsWith('FP16')
      ? 1.55
      : 2.35;
    const nodeFactor = Math.max(0.85, project.nodes.length / 6);
    const fftBonusFlash = config.enableEspDspFft ? 18 : 0;
    const fftSpeedup = config.enableEspDspFft ? 0.82 : 1;

    const flashKb = Math.round(
      (isS3 ? 132 : 158) * quantFactor * Math.min(1.5, nodeFactor) + fftBonusFlash
    );
    const flashMaxMb = 4;
    const flashPct = Number(((flashKb / (flashMaxMb * 1024)) * 100).toFixed(1));

    const sramKb = Math.round(
      ((isS3 ? 28 : 34) + (project.windowSize / 256) * 10) * quantFactor
    );
    const sramMaxKb = isS3 ? 512 : 320;
    const sramPct = Number(((sramKb / sramMaxKb) * 100).toFixed(1));

    const latencyMs = Number(
      ((isS3 ? 2.4 : 6.8) * quantFactor * fftSpeedup * Math.min(1.4, nodeFactor)).toFixed(1)
    );

    return { flashKb, flashMaxMb, flashPct, sramKb, sramMaxKb, sramPct, latencyMs };
  }, [
    config.mcuTarget,
    config.quantization,
    config.enableEspDspFft,
    project.nodes.length,
    project.windowSize,
  ]);

  const jsonPreview = useMemo(() => {
    if (liveTestResponse) return liveTestResponse;
    if (!liveFrame) {
      return {
        status: 'awaiting_real_samples',
        endpoint: fullEndpointUrl,
        required_payload: { samples: ['float32[] (>=16 values)'] },
      };
    }
    return {
      timestamp: new Date().toISOString(),
      project: project.name,
      anomaly_score: Number(liveFrame.anomalyScore.toFixed(3)),
      is_anomaly: liveFrame.isAnomaly,
      class: liveFrame.predictedClass,
      confidence: Number((liveFrame.confidence / 100).toFixed(3)),
      latency_ms: liveFrame.latencyMs,
    };
  }, [liveTestResponse, project.name, liveFrame, fullEndpointUrl]);

  const handleRotateToken = async () => {
    setRotatingToken(true);
    try {
      await onChangeConfig({ rotateToken: true });
    } finally {
      setRotatingToken(false);
    }
  };

  const handleRunEndpointTest = async () => {
    let samplesToTest: number[] | null =
      liveFrame && liveFrame.ch2.length >= 16 ? liveFrame.ch2 : null;
    if (!samplesToTest && hasCalibratedSignalGenerator(project)) {
      samplesToTest = generateCalibratedSineFromNode(project, 1, false);
    }
    if (!samplesToTest || samplesToTest.length < 16) {
      setLiveTestError(
        'No live or CSV sample window loaded. Connect Web Serial, upload a CSV waveform, or run Calibrated Signal Gen first.'
      );
      return;
    }
    setTestingEndpoint(true);
    setLiveTestError(null);
    try {
      const resp = await onTestInference(samplesToTest, config.plaintextToken);
      setLiveTestResponse(resp);
    } catch (err) {
      setLiveTestError(err instanceof Error ? err.message : 'Inference call failed');
    } finally {
      setTestingEndpoint(false);
    }
  };

  const handleDownloadZip = async () => {
    setZipDownloading(true);
    try {
      await downloadCppLibraryZip(project, config);
    } finally {
      setZipDownloading(false);
    }
  };

  const handleBuildBin = () => {
    setBuildingBin(true);
    try {
      const manifest = JSON.stringify(
        {
          format: 'signalflow_esp_manifest_v1',
          project: project.name,
          mcu: config.mcuTarget,
          quantization: config.quantization,
          espDspFft: config.enableEspDspFft,
          windowFn: config.dspWindowing,
          sampleRateHz: project.sampleRateHz,
          windowSize: project.windowSize,
          trainedModel: project.trainedModel,
          blocks: project.nodes.map((n) => ({
            id: n.data.blockId,
            params: n.data.params,
          })),
        },
        null,
        2
      );
      const blob = new Blob([manifest], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name}_${config.mcuTarget.toLowerCase()}_firmware.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBinReadyToast(
        `Exported ${project.name}_${config.mcuTarget.toLowerCase()} firmware manifest (${footprint.flashKb} KB est.)`
      );
    } finally {
      setBuildingBin(false);
    }
  };

  const handleFlashWebSerial = async () => {
    setFlashModalOpen(true);
    setFlashProgress(10);
    setFlashStatus(`Requesting browser Web Serial port for ${config.mcuTarget} (921600 baud)...`);

    const navSerial = navigator as Navigator & {
      serial?: { requestPort: () => Promise<unknown> };
    };
    if (!navSerial.serial) {
      setFlashProgress(100);
      setFlashStatus(
        'Web Serial API is unavailable in this browser/iframe context. Use "Download C++ Library .zip" to compile & flash with Arduino IDE or ESP-IDF.'
      );
      return;
    }

    try {
      await navSerial.serial.requestPort();
      setFlashProgress(100);
      setFlashStatus(
        `Serial port authorized for ${config.mcuTarget}. Download the C++ Library .zip and flash via idf.py / esptool.py.`
      );
    } catch {
      setFlashProgress(100);
      setFlashStatus(
        'Serial port selection was cancelled. Download the C++ Library .zip for offline flashing.'
      );
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-6 py-5">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">
        {/* Left Card: Deploy as Real-Time API Service */}
        <section className="bg-white border border-[#E0E0E0] rounded-[8px] p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col gap-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[#242424]">
              Deploy as Real-Time API Service
            </h2>
            <p className="text-[13px] text-[#616161] mt-0.5">
              Authenticated real-time DSP &amp; anomaly inference microservice
            </p>
          </div>

          {/* Segmented Switcher */}
          <div className="grid grid-cols-2 bg-[#F3F3F3] p-1 rounded-[6px] border border-[#E5E5E5]">
            <button
              type="button"
              onClick={() => onChangeConfig({ apiMode: 'http' })}
              className={`py-1.5 text-[13px] font-medium rounded-[5px] transition-colors cursor-pointer ${
                config.apiMode === 'http'
                  ? 'bg-white text-[#242424] shadow-xs'
                  : 'text-[#616161] hover:text-[#242424]'
              }`}
            >
              HTTP REST Endpoint
            </button>
            <button
              type="button"
              onClick={() => onChangeConfig({ apiMode: 'mqtt' })}
              className={`py-1.5 text-[13px] font-medium rounded-[5px] transition-colors cursor-pointer ${
                config.apiMode === 'mqtt'
                  ? 'bg-white text-[#242424] shadow-xs'
                  : 'text-[#616161] hover:text-[#242424]'
              }`}
            >
              MQTT Worker
            </button>
          </div>

          {config.apiMode === 'http' ? (
            <>
              {/* Endpoint URL */}
              <div>
                <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                  Endpoint URL (POST)
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    readOnly
                    value={fullEndpointUrl}
                    className="w-full pl-3 pr-9 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-[#FAFAFA] font-mono text-[12px] text-[#242424]"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopy('url', fullEndpointUrl)}
                    title="Copy Endpoint URL"
                    className="absolute right-2 p-1 text-[#616161] hover:text-[#0078D4] cursor-pointer"
                  >
                    {copiedField === 'url' ? (
                      <Check className="w-3.5 h-3.5 text-[#107C10]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* API Authentication Token (Hashed on Server, Rotatable Once) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[12px] font-semibold text-[#242424]">
                    API Authentication Token (SHA-256 Hashed)
                  </label>
                  <button
                    type="button"
                    onClick={handleRotateToken}
                    disabled={rotatingToken}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0078D4] hover:underline cursor-pointer"
                  >
                    <RefreshCw className={`w-3 h-3 ${rotatingToken ? 'animate-spin' : ''}`} />
                    {rotatingToken ? 'Rotating...' : 'Rotate API Token'}
                  </button>
                </div>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    readOnly
                    value={
                      config.plaintextToken
                        ? config.plaintextToken
                        : `${config.apiTokenPrefix}••••••••••••••••••••••••`
                    }
                    className="w-full pl-3 pr-10 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-[#FAFAFA] font-mono text-[12px] text-[#242424]"
                  />
                  {config.plaintextToken && (
                    <button
                      type="button"
                      onClick={() => handleCopy('token', config.plaintextToken!)}
                      title="Copy New API Token"
                      className="absolute right-2 p-1 text-[#616161] hover:text-[#0078D4] cursor-pointer"
                    >
                      {copiedField === 'token' ? (
                        <Check className="w-3.5 h-3.5 text-[#107C10]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
                {config.plaintextToken ? (
                  <p className="text-[11px] text-[#107C10] mt-1 font-medium">
                    New token issued — copy it now. Only its SHA-256 hash is stored in the database.
                  </p>
                ) : (
                  <p className="text-[11px] text-[#707070] mt-1 flex items-center gap-1">
                    <KeyRound className="w-3 h-3" />
                    Click &quot;Rotate API Token&quot; to issue a fresh Bearer token for external cURL calls.
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="rounded-[6px] bg-[#F7FAFD] border border-[#D5E4F3] p-3 space-y-1.5 text-[12px]">
              <p className="font-semibold text-[#0078D4]">
                MQTT Worker Pipeline Binding
              </p>
              <p className="text-[#424242] font-mono text-[11.5px]">
                SUB {inputTopicDraft} &rarr; DSP ({project.nodes.length} nodes) &rarr; PUB {outputTopicDraft}
              </p>
              <p className="text-[11px] text-[#616161] leading-relaxed">
                External devices publish JSON sample windows to <code className="font-mono">{mqttBrokerDraft}</code> or relay via HTTP bridge <code className="font-mono">{endpointPath}</code>. Test inference below executes the worker payload directly against the server pipeline.
              </p>
            </div>
          )}

          {/* MQTT Broker Topic Routing */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-[12px] font-semibold text-[#242424]">
                MQTT Broker Topic Routing
              </p>
              {mqttSavedToast ? (
                <span className="text-[11px] text-[#107C10] font-medium">Saved routing</span>
              ) : (
                <button
                  type="button"
                  onClick={() => void commitMqttDraft()}
                  className="text-[11px] font-medium text-[#0078D4] hover:underline cursor-pointer"
                >
                  Save Routing
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <label className="text-[12px] text-[#424242] w-12 shrink-0">
                Broker:
              </label>
              <input
                type="text"
                value={mqttBrokerDraft}
                onChange={(e) => setMqttBrokerDraft(e.target.value)}
                onBlur={() => void commitMqttDraft()}
                className="flex-1 px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="flex items-center gap-2">
                <label className="text-[12px] text-[#424242] whitespace-nowrap">
                  Input Topic:
                </label>
                <input
                  type="text"
                  value={inputTopicDraft}
                  onChange={(e) => setInputTopicDraft(e.target.value)}
                  onBlur={() => void commitMqttDraft()}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[12px] text-[#424242] whitespace-nowrap">
                  Output Topic:
                </label>
                <input
                  type="text"
                  value={outputTopicDraft}
                  onChange={(e) => setOutputTopicDraft(e.target.value)}
                  onBlur={() => void commitMqttDraft()}
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-[5px] border border-[#D1D1D1] font-mono text-[12px] bg-white focus:outline-none focus:border-[#0078D4]"
                />
              </div>
            </div>
          </div>

          {/* Dark Terminal Box: Live Endpoint JSON Response */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <p className="text-[12px] font-semibold text-[#242424]">
                {liveTestResponse
                  ? 'Live Server Inference Response'
                  : 'Real-Time Inference JSON Payload'}
              </p>
              <button
                type="button"
                onClick={handleRunEndpointTest}
                disabled={testingEndpoint}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[#EBF3FC] hover:bg-[#DCEBFA] text-[#0078D4] text-[11px] font-semibold cursor-pointer"
              >
                <Play className="w-3 h-3" />
                {testingEndpoint ? 'Running...' : 'Send Test Inference Request'}
              </button>
            </div>
            {liveTestError && (
              <p className="text-[11px] text-[#C50F1F] mb-1">{liveTestError}</p>
            )}
            <pre className="rounded-[6px] bg-[#212429] text-[#E5E9F0] p-3.5 font-mono text-[11.5px] leading-[1.5] overflow-x-auto max-h-[190px]">
              {JSON.stringify(jsonPreview, null, 2)}
            </pre>
          </div>

          {/* Footer */}
          <div className="mt-auto pt-2 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-medium tabular-nums ${
                  config.apiRunning
                    ? 'bg-[#DFF6DD] text-[#107C10]'
                    : 'bg-[#FFF4CE] text-[#8A5300]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    config.apiRunning ? 'bg-[#107C10]' : 'bg-[#D9822B]'
                  }`}
                />
                {config.apiRunning
                  ? `Active (${telemetrySummary.avgMsgRate} msg/s avg)`
                  : 'Service Paused'}
              </span>
              <span className="text-[#616161] tabular-nums">
                p95 Latency: {telemetrySummary.p95LatencyMs || (liveFrame?.latencyMs ?? 0)} ms &nbsp;|&nbsp; Logged Events: {telemetrySummary.totalRequests}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onChangeConfig({ apiRunning: !config.apiRunning })}
                className={`px-4 py-1.5 rounded-[6px] text-white text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  config.apiRunning
                    ? 'bg-[#C50F1F] hover:bg-[#A4262C]'
                    : 'bg-[#0078D4] hover:bg-[#106EBE]'
                }`}
              >
                {config.apiRunning ? 'Pause API Service' : 'Start API Service'}
              </button>
              <button
                type="button"
                onClick={() => setApiDocsOpen(true)}
                className="px-3.5 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#242424] text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                View API Docs
              </button>
            </div>
          </div>
        </section>

        {/* Right Card: Deploy as Edge Firmware (ESP32 / ESP32-S3) */}
        <section className="bg-white border border-[#E0E0E0] rounded-[8px] p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] flex flex-col gap-4">
          <div>
            <h2 className="text-[17px] font-semibold text-[#242424]">
              Deploy as Edge Firmware (ESP32 / ESP32-S3)
            </h2>
            <p className="text-[13px] text-[#616161] mt-0.5">
              Compile calibrated weights &amp; {project.nodes.length}-block C++ DSP pipeline for microcontroller edge execution
            </p>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-[#242424] mb-2">
              Target MCU Selection
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onChangeConfig({ mcuTarget: 'ESP32' })}
                className={`text-left p-3.5 rounded-[8px] border transition-all cursor-pointer relative ${
                  config.mcuTarget === 'ESP32'
                    ? 'border-[#0078D4] bg-[#EBF3FC]/60 ring-1 ring-[#0078D4]'
                    : 'border-[#D8D8D8] bg-white hover:border-[#BDBDBD]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-semibold text-[#242424]">ESP32</p>
                    <p className="text-[12px] font-medium text-[#424242]">
                      (Xtensa LX6)
                    </p>
                  </div>
                  {config.mcuTarget === 'ESP32' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#0078D4] shrink-0" />
                  ) : (
                    <Cpu className="w-4 h-4 text-[#707070] shrink-0" />
                  )}
                </div>
                <p className="text-[12px] text-[#616161] mt-2">
                  Standard dual-core, 240MHz
                </p>
              </button>

              <button
                type="button"
                onClick={() => onChangeConfig({ mcuTarget: 'ESP32-S3' })}
                className={`text-left p-3.5 rounded-[8px] border transition-all cursor-pointer relative ${
                  config.mcuTarget === 'ESP32-S3'
                    ? 'border-[#0078D4] bg-[#EBF3FC]/60 ring-1 ring-[#0078D4]'
                    : 'border-[#D8D8D8] bg-white hover:border-[#BDBDBD]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-semibold text-[#242424]">
                      ESP32-S3
                    </p>
                    <p className="text-[12px] font-medium text-[#424242]">
                      (Vector ESP-DSP / ESP-NN)
                    </p>
                  </div>
                  {config.mcuTarget === 'ESP32-S3' ? (
                    <CheckCircle2 className="w-5 h-5 text-[#0078D4] shrink-0" />
                  ) : (
                    <Cpu className="w-4 h-4 text-[#707070] shrink-0" />
                  )}
                </div>
                <p className="text-[12px] text-[#616161] mt-2">
                  AI Vector Instructions, 240MHz
                </p>
              </button>
            </div>
          </div>

          <div>
            <p className="text-[12px] font-semibold text-[#242424] mb-2">
              Optimization &amp; DSP Options
            </p>
            <div className="border border-[#E0E0E0] rounded-[8px] p-3.5 space-y-3 bg-[#FAFAFA]/40">
              <div className="flex items-center gap-3">
                <label className="text-[12px] text-[#424242] w-28 shrink-0">
                  Quantization:
                </label>
                <select
                  value={config.quantization}
                  onChange={(e) =>
                    onChangeConfig({
                      quantization: e.target.value as DeploymentConfig['quantization'],
                    })
                  }
                  className="flex-1 px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-white text-[13px] focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="INT8 Quantized (CMSIS / ESP-DSP)">
                    INT8 Quantized (CMSIS / ESP-DSP)
                  </option>
                  <option value="FP16 Half-Precision">FP16 Half-Precision</option>
                  <option value="FP32 Full Precision">FP32 Full Precision</option>
                </select>
              </div>

              <div className="flex items-center gap-3">
                <span className="w-28 shrink-0 hidden sm:block" />
                <label className="inline-flex items-center gap-2 text-[13px] text-[#242424] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={config.enableEspDspFft}
                    onChange={(e) =>
                      onChangeConfig({ enableEspDspFft: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#0078D4] rounded cursor-pointer"
                  />
                  Enable ESP-DSP Fast FFT ({project.fftBins}-pt / {project.windowSize}-pt)
                </label>
              </div>

              <div className="flex items-center gap-3">
                <label className="text-[12px] text-[#424242] w-28 shrink-0">
                  DSP Windowing:
                </label>
                <select
                  value={config.dspWindowing}
                  onChange={(e) =>
                    onChangeConfig({
                      dspWindowing: e.target.value as WindowFunction,
                    })
                  }
                  className="flex-1 px-3 py-1.5 rounded-[5px] border border-[#D1D1D1] bg-white text-[13px] focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="Hanning">Hanning</option>
                  <option value="Hamming">Hamming</option>
                  <option value="Blackman">Blackman</option>
                  <option value="Rectangular">Rectangular</option>
                </select>
              </div>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div>
              <div className="flex items-center justify-between text-[12px] mb-1 tabular-nums">
                <span className="font-semibold text-[#242424]">
                  Estimated Flash Memory Usage
                </span>
                <span className="font-semibold text-[#242424]">
                  {footprint.flashKb} KB / {footprint.flashMaxMb} MB ({footprint.flashPct}%)
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#EAEAEA] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0078D4] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(4, footprint.flashPct * 1.4))}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[12px] mb-1 tabular-nums">
                <span className="font-semibold text-[#242424]">
                  Estimated SRAM Memory Usage
                </span>
                <span className="font-semibold text-[#242424]">
                  {footprint.sramKb} KB / {footprint.sramMaxKb} KB ({footprint.sramPct}%)
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#EAEAEA] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0078D4] transition-all duration-300"
                  style={{ width: `${Math.min(100, Math.max(6, footprint.sramPct * 1.5))}%` }}
                />
              </div>
            </div>

            <p className="text-[12px] text-[#242424] tabular-nums">
              <span className="font-semibold">Estimated MCU Inference Latency:</span>{' '}
              {footprint.latencyMs} ms (
              {config.mcuTarget === 'ESP32-S3'
                ? 'Hardware Vector Accelerated'
                : 'Dual-Core Xtensa FPU'}
              )
            </p>
          </div>

          {binReadyToast && (
            <p className="text-[12px] text-[#107C10] font-medium">{binReadyToast}</p>
          )}

          <div className="mt-auto pt-2 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  disabled={zipDownloading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[13px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#525252]" />
                  {zipDownloading ? 'Packaging...' : 'Download C++ Library .zip'}
                </button>
                <button
                  type="button"
                  onClick={handleBuildBin}
                  disabled={buildingBin}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[13px] font-medium text-[#242424] cursor-pointer whitespace-nowrap"
                >
                  <Settings
                    className={`w-3.5 h-3.5 text-[#525252] ${
                      buildingBin ? 'animate-spin' : ''
                    }`}
                  />
                  {buildingBin ? 'Exporting...' : 'Export Firmware Manifest'}
                </button>
              </div>

              <button
                type="button"
                onClick={handleFlashWebSerial}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <Cpu className="w-3.5 h-3.5" />
                Flash via Web Serial
              </button>
            </div>

            <div className="flex items-center justify-between text-[12px] text-[#616161] tabular-nums">
              <span>
                Web Serial target: {config.mcuTarget} &nbsp;|&nbsp; Baud: 921600
              </span>
              {serialSupported ? (
                <span className="inline-flex items-center gap-1.5 text-[#107C10] font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#107C10]" />
                  Web Serial Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#8A5300] font-medium">
                  <span className="w-2 h-2 rounded-full bg-[#D9822B]" />
                  Web Serial Unsupported (Use .zip)
                </span>
              )}
            </div>
          </div>
        </section>
      </div>

      {/* API Docs Modal */}
      {apiDocsOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-[#0078D4]" />
                <h3 className="text-[15px] font-semibold text-[#242424]">
                  {project.name} — Live REST Inference Reference
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setApiDocsOpen(false)}
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-[13px]">
              <p className="text-[#424242]">
                Send an array of at least 16 numeric float samples (recommended {project.windowSize}) via HTTP POST to execute the full {project.nodes.length}-block DSP &amp; anomaly pipeline on the server.
              </p>
              <pre className="bg-[#212429] text-[#E5E9F0] p-3.5 rounded-[6px] font-mono text-[12px] overflow-x-auto leading-relaxed">
{`curl -X POST "${fullEndpointUrl}" \\
  -H "Authorization: Bearer ${config.plaintextToken ?? `${config.apiTokenPrefix}...`}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "samples": [${
      liveFrame && liveFrame.ch2.length >= 16
        ? liveFrame.ch2.slice(0, 16).map((v) => v.toFixed(3)).join(', ')
        : '0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000, 0.000'
    }]
  }'`}
              </pre>
            </div>
            <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E0E0E0] flex justify-end">
              <button
                type="button"
                onClick={() => setApiDocsOpen(false)}
                className="px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Web Serial Modal */}
      {flashModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#242424]">
                Web Serial Hardware Port ({config.mcuTarget})
              </h3>
              <button
                type="button"
                onClick={() => setFlashModalOpen(false)}
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-[13px]">
              <div className="flex items-center justify-between text-[12px] font-medium tabular-nums">
                <span className="text-[#424242]">Status</span>
                <span className="text-[#0078D4]">{flashProgress}%</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-[#EAEAEA] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#0078D4] transition-all duration-300"
                  style={{ width: `${flashProgress}%` }}
                />
              </div>
              <p className="font-mono text-[12px] text-[#424242] bg-[#F7F8FA] border border-[#E5E5E5] rounded-[5px] p-2.5 leading-relaxed">
                {flashStatus}
              </p>
            </div>
            <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E0E0E0] flex justify-end">
              <button
                type="button"
                onClick={() => setFlashModalOpen(false)}
                className="px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const DeploymentHeaderActions: React.FC<{
  project: ProjectItem;
  apiRunning: boolean;
}> = ({ project, apiRunning }) => (
  <>
    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#E0E0E0] bg-white text-[12px] font-medium text-[#242424] whitespace-nowrap shrink-0 tabular-nums">
      <Cpu className="w-3.5 h-3.5 text-[#525252]" />
      {project.trainedModel
        ? `Model ${project.modelVersion} (Trained | ${project.accuracyPct}% Acc)`
        : `Model ${project.modelVersion} (Uncalibrated)`}
    </span>
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 ${
        apiRunning
          ? 'bg-[#DFF6DD] text-[#107C10]'
          : 'bg-[#FFF4CE] text-[#8A5300]'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full ${
          apiRunning ? 'bg-[#107C10]' : 'bg-[#D9822B]'
        }`}
      />
      {apiRunning ? 'API Running | Firmware Ready' : 'API Paused | Firmware Ready'}
    </span>
  </>
);
