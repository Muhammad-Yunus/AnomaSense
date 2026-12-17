import React, { useEffect, useMemo, useState } from 'react';
import {
  Cpu,
  Copy,
  MoreHorizontal,
  Plus,
  Rocket,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  DataSourceConnection,
  ProjectItem,
  SignalDomain,
} from '../types/signalflow';
import { SparklinePreview } from './SparklinePreview';

interface ProjectsViewProps {
  projects: ProjectItem[];
  connections: DataSourceConnection[];
  searchQuery: string;
  onOpenCanvas: (projectId: number) => void;
  onDeployProject: (projectId: number) => void;
  onCreateProject: (input: {
    name: string;
    domain: SignalDomain;
    sourceLabel: string;
    modelArch: string;
    sampleRateHz?: number;
    windowSize?: number;
    hopSize?: number;
    fftBins?: number;
    windowFn?: ProjectItem['windowFn'];
    classes?: string[];
    nodes?: ProjectItem['nodes'];
    edges?: ProjectItem['edges'];
  }) => Promise<void>;
  onDeleteProject: (projectId: number) => Promise<void>;
  onDuplicateProject: (projectId: number) => Promise<void>;
  newModalOpen: boolean;
  onCloseNewModal: () => void;
  importModalOpen: boolean;
  onCloseImportModal: () => void;
}

type FilterKey =
  | 'all'
  | 'Vibration'
  | 'Power & Current'
  | 'Biomedical / ECG'
  | 'Acoustic & Ultrasonic'
  | 'Thermal & Process'
  | 'Aerospace & IMU'
  | 'Structural & Seismic'
  | 'Hydraulic & Telemetry'
  | 'Deployed'
  | 'Draft / Experiment';

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  connections,
  searchQuery,
  onOpenCanvas,
  onDeployProject,
  onCreateProject,
  onDeleteProject,
  onDuplicateProject,
  newModalOpen,
  onCloseNewModal,
  importModalOpen,
  onCloseImportModal,
}) => {
  const [activeFilter, setActiveFilter] = useState<FilterKey>('all');
  const [menuOpenId, setMenuOpenId] = useState<number | null>(null);

  useEffect(() => {
    if (menuOpenId === null) return;
    const handleOutside = () => setMenuOpenId(null);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpenId(null);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpenId]);

  const [newName, setNewName] = useState('Pump_Cavitation_Monitor');
  const [newDomain, setNewDomain] = useState<SignalDomain>('Vibration');
  const [newSource, setNewSource] = useState('Modbus TCP');
  const [newArch, setNewArch] = useState('Isolation Forest + 1D-CNN');

  const [importJson, setImportJson] = useState('');
  const [importError, setImportError] = useState('');

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      const q = searchQuery.trim().toLowerCase();
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.domain.toLowerCase().includes(q) &&
        !p.sourceLabel.toLowerCase().includes(q) &&
        !p.modelArch.toLowerCase().includes(q)
      ) {
        return false;
      }

      if (activeFilter === 'all') return true;
      if (activeFilter === 'Deployed') {
        return p.status === 'Deployed API' || p.status === 'ESP32-S3 Ready';
      }
      if (activeFilter === 'Draft / Experiment') {
        return p.status === 'Draft' || p.status === 'Experiment';
      }
      return p.domain === activeFilter;
    });
  }, [projects, searchQuery, activeFilter]);

  const activeCount = projects.filter((p) => p.status !== 'Draft').length;
  const draftCount = projects.length - activeCount;
  const apiDeployedCount = projects.filter((p) => p.status === 'Deployed API').length;
  const espTargetsCount = projects.filter((p) => p.status === 'ESP32-S3 Ready').length;

  const renderStatusPill = (status: ProjectItem['status']) => {
    if (status === 'Deployed API') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#DFF6DD] text-[#107C10] whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#107C10]" />
          Deployed API
        </span>
      );
    }
    if (status === 'ESP32-S3 Ready') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#EBF3FC] text-[#0078D4] whitespace-nowrap shrink-0">
          <Cpu className="w-3 h-3" strokeWidth={1.75} />
          ESP32-S3 Ready
        </span>
      );
    }
    if (status === 'Experiment') {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#FFF4CE] text-[#8A5300] whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-[#D9822B]" />
          Experiment
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-[#F0F0F0] text-[#616161] whitespace-nowrap shrink-0">
        Draft
      </span>
    );
  };

  const renderCategoryChip = (domain: SignalDomain) => {
    if (domain === 'Vibration' || domain === 'Aerospace & IMU') {
      return (
        <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#EBF3FC] text-[#0078D4] whitespace-nowrap">
          {domain}
        </span>
      );
    }
    if (domain === 'Power & Current' || domain === 'Thermal & Process') {
      return (
        <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#FFF4CE] text-[#8A5300] whitespace-nowrap">
          {domain}
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#F3E8FF] text-[#7E22CE] whitespace-nowrap">
        {domain}
      </span>
    );
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    await onCreateProject({
      name: newName.trim().replace(/\s+/g, '_'),
      domain: newDomain,
      sourceLabel: newSource,
      modelArch: newArch,
    });
    onCloseNewModal();
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsed = JSON.parse(importJson);
      await onCreateProject({
        name: String(parsed.name || 'Imported_Signal_Pipeline').replace(/\s+/g, '_'),
        domain: parsed.domain || 'Vibration',
        sourceLabel: parsed.sourceLabel || 'MQTT Sub',
        modelArch: parsed.modelArch || 'Isolation Forest + 1D-CNN',
        sampleRateHz: typeof parsed.sampleRateHz === 'number' ? parsed.sampleRateHz : undefined,
        windowSize: typeof parsed.windowSize === 'number' ? parsed.windowSize : undefined,
        hopSize: typeof parsed.hopSize === 'number' ? parsed.hopSize : undefined,
        fftBins: typeof parsed.fftBins === 'number' ? parsed.fftBins : undefined,
        windowFn: parsed.windowFn,
        classes: Array.isArray(parsed.classes) ? parsed.classes : undefined,
        nodes: Array.isArray(parsed.nodes) ? parsed.nodes : undefined,
        edges: Array.isArray(parsed.edges) ? parsed.edges : undefined,
      });
      setImportError('');
      setImportJson('');
      onCloseImportModal();
    } catch {
      setImportError('Enter valid JSON containing a "name" field.');
    }
  };

  const handleExportProjectJson = (project: ProjectItem) => {
    const payload = JSON.stringify(
      {
        name: project.name,
        domain: project.domain,
        sourceLabel: project.sourceLabel,
        modelArch: project.modelArch,
        sampleRateHz: project.sampleRateHz,
        windowSize: project.windowSize,
        hopSize: project.hopSize,
        fftBins: project.fftBins,
        windowFn: project.windowFn,
        classes: project.classes,
        nodes: project.nodes,
        edges: project.edges,
      },
      null,
      2
    );
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name}.anomasense.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const filterButtons: { key: FilterKey; label: string }[] = [
    { key: 'all', label: `All (${projects.length})` },
    { key: 'Vibration', label: 'Vibration' },
    { key: 'Power & Current', label: 'Power & Current' },
    { key: 'Biomedical / ECG', label: 'Biomedical / ECG' },
    { key: 'Acoustic & Ultrasonic', label: 'Acoustic' },
    { key: 'Thermal & Process', label: 'Thermal & Process' },
    { key: 'Aerospace & IMU', label: 'Aerospace & IMU' },
    { key: 'Structural & Seismic', label: 'Structural & Seismic' },
    { key: 'Hydraulic & Telemetry', label: 'Hydraulic' },
    { key: 'Deployed', label: 'Deployed' },
    { key: 'Draft / Experiment', label: 'Draft / Experiment' },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <p className="text-[13px] font-medium text-[#424242]">Total Projects</p>
          <p className="text-[28px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {projects.length}
          </p>
          <p className="text-[12px] text-[#707070] mt-1 tabular-nums">
            {activeCount} Active, {draftCount} Draft
          </p>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <p className="text-[13px] font-medium text-[#424242]">Active API Deployments</p>
          <p className="text-[28px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {apiDeployedCount}
          </p>
          <p className="text-[12px] text-[#707070] mt-1">Authenticated HTTP &amp; MQTT</p>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <p className="text-[13px] font-medium text-[#424242]">ESP32 Firmware Targets</p>
          <p className="text-[28px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {espTargetsCount}
          </p>
          <p className="text-[12px] text-[#707070] mt-1">ESP32-S3 Vector &amp; Xtensa LX6</p>
        </div>

        <div className="bg-white border border-[#E0E0E0] rounded-[8px] px-5 py-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <p className="text-[13px] font-medium text-[#424242]">Configured Data Sources</p>
          <p className="text-[28px] font-semibold text-[#242424] leading-tight mt-1 tabular-nums">
            {connections.length}
          </p>
          <p className="text-[12px] text-[#707070] mt-1">Modbus, Serial, MQTT, HTTP, CSV</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filterButtons.map((btn) => {
          const isActive = activeFilter === btn.key;
          return (
            <button
              key={btn.key}
              type="button"
              onClick={() => setActiveFilter(btn.key)}
              className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'bg-[#0078D4] text-white border border-[#0078D4]'
                  : 'bg-white text-[#424242] border border-[#E0E0E0] hover:bg-[#F5F5F5]'
              }`}
            >
              {btn.label}
            </button>
          );
        })}
      </div>

      {filteredProjects.length === 0 ? (
        <div className="bg-white border border-[#E0E0E0] rounded-[8px] p-10 text-center">
          <p className="text-[14px] font-medium text-[#242424]">
            No projects match your current filter.
          </p>
          <button
            type="button"
            onClick={() => setActiveFilter('all')}
            className="mt-3 px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] text-white hover:bg-[#106EBE] cursor-pointer"
          >
            Show All Projects
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 pb-4">
          {filteredProjects.map((project) => (
            <div
              key={project.id}
              className="bg-white border border-[#E0E0E0] rounded-[8px] p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-[#BDBDBD] transition-colors flex flex-col gap-3 relative"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenCanvas(project.id)}
                  className="text-[15px] font-semibold text-[#242424] hover:text-[#0078D4] text-left truncate cursor-pointer"
                >
                  {project.name}
                </button>
                {renderStatusPill(project.status)}
              </div>

              <SparklinePreview project={project} height={58} />

              <div className="flex flex-wrap items-center gap-1.5">
                {renderCategoryChip(project.domain)}
                <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#F3F3F3] text-[#424242] whitespace-nowrap">
                  {project.sourceLabel}
                </span>
                <span className="px-2 py-0.5 rounded-[4px] text-[11px] font-medium bg-[#F3F3F3] text-[#424242] whitespace-nowrap">
                  {project.modelArch}
                </span>
              </div>

              <div className="pt-2 border-t border-[#F0F0F0] flex items-center justify-between gap-2 mt-auto">
                <span className="text-[12px] text-[#707070] whitespace-nowrap">
                  {project.updatedAt}
                </span>

                <div className="flex items-center gap-1.5 relative">
                  <button
                    type="button"
                    onClick={() => onOpenCanvas(project.id)}
                    className="px-3 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#EBF3FC] text-[12px] font-medium text-[#0078D4] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Open Canvas
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeployProject(project.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[12px] font-medium text-[#242424] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Rocket className="w-3.5 h-3.5 text-[#525252]" strokeWidth={1.75} />
                    Deploy
                  </button>
                  <button
                    type="button"
                    aria-label="Project options"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpenId(menuOpenId === project.id ? null : project.id);
                    }}
                    className="p-1 rounded-[5px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#525252] cursor-pointer"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </button>

                  {menuOpenId === project.id && (
                    <div className="absolute right-0 bottom-8 z-30 w-44 bg-white border border-[#E0E0E0] rounded-[6px] shadow-lg py-1 text-[12px]">
                      <button
                        type="button"
                        onClick={() => {
                          handleExportProjectJson(project);
                          setMenuOpenId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#F5F5F5] flex items-center gap-2 text-[#242424] cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#616161] rotate-180" />
                        Export Pipeline JSON
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onDuplicateProject(project.id);
                          setMenuOpenId(null);
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#F5F5F5] flex items-center gap-2 text-[#242424] cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#616161]" />
                        Duplicate Project
                      </button>
                      {projects.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(project.id);
                            setMenuOpenId(null);
                          }}
                          className="w-full px-3 py-1.5 text-left hover:bg-[#FDE7E9] flex items-center gap-2 text-[#C50F1F] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete Project
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {newModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#242424]">
                Create New Signal Project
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
                  Project Name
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
                  Signal Domain
                </label>
                <select
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value as SignalDomain)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="Vibration">Vibration</option>
                  <option value="Power & Current">Power &amp; Current</option>
                  <option value="Biomedical / ECG">Biomedical / ECG</option>
                  <option value="Acoustic & Ultrasonic">Acoustic &amp; Ultrasonic</option>
                  <option value="Thermal & Process">Thermal &amp; Process</option>
                  <option value="Aerospace & IMU">Aerospace &amp; IMU</option>
                  <option value="Structural & Seismic">Structural &amp; Seismic</option>
                  <option value="Hydraulic & Telemetry">Hydraulic &amp; Telemetry</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  Ingestion Source
                </label>
                <select
                  value={newSource}
                  onChange={(e) => setNewSource(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="Modbus TCP">Modbus TCP</option>
                  <option value="Modbus RTU">Modbus RTU</option>
                  <option value="MQTT Sub">MQTT Sub</option>
                  <option value="Web Serial">Web Serial</option>
                  <option value="HTTP In">HTTP In</option>
                  <option value="CSV Dataset">CSV Dataset</option>
                  <option value="Calibrated Signal Gen">Calibrated Signal Gen</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-[#242424] mb-1">
                  Model Architecture
                </label>
                <select
                  value={newArch}
                  onChange={(e) => setNewArch(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white focus:outline-none focus:border-[#0078D4]"
                >
                  <option value="Isolation Forest + 1D-CNN">Isolation Forest + 1D-CNN</option>
                  <option value="AutoEncoder + Classifier">AutoEncoder + Classifier</option>
                  <option value="Wavelet + 1D-CNN">Wavelet + 1D-CNN</option>
                  <option value="LOF + Random Forest">LOF + Random Forest</option>
                </select>
              </div>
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
                Create &amp; Open Canvas
              </button>
            </div>
          </form>
        </div>
      )}

      {importModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <form
            onSubmit={handleImportSubmit}
            className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#242424]">
                Import AnomaSense Pipeline JSON
              </h2>
              <button
                type="button"
                onClick={onCloseImportModal}
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-[13px]">
              <p className="text-[#616161]">
                Upload or paste an exported AnomaSense JSON pipeline definition to persist it to the database.
              </p>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-[#FAFAFA] hover:bg-[#F0F0F0] text-[12px] font-medium text-[#242424] cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-[#525252]" />
                Choose .json file
                <input
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const txt = await file.text();
                    setImportJson(txt);
                    setImportError('');
                    e.target.value = '';
                  }}
                />
              </label>
              <textarea
                rows={5}
                value={importJson}
                onChange={(e) => setImportJson(e.target.value)}
                placeholder={'{\n  "name": "Gearbox_Acoustic_Monitor",\n  "domain": "Vibration",\n  "sourceLabel": "MQTT Sub",\n  "modelArch": "Isolation Forest + 1D-CNN"\n}'}
                className="w-full px-3 py-2 rounded-[6px] border border-[#D1D1D1] font-mono text-[12px] focus:outline-none focus:border-[#0078D4]"
              />
              {importError && <p className="text-[12px] text-[#C50F1F]">{importError}</p>}
            </div>
            <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E0E0E0] flex justify-end gap-2">
              <button
                type="button"
                onClick={onCloseImportModal}
                className="px-3.5 py-1.5 text-[13px] font-medium rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white cursor-pointer"
              >
                Import Project
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const ProjectsHeaderActions: React.FC<{
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onNewProject: () => void;
  onImportProject: () => void;
  activeSourcesCount: number;
}> = ({
  searchQuery,
  onSearchChange,
  onNewProject,
  onImportProject,
  activeSourcesCount,
}) => (
  <>
    <div className="relative hidden sm:block">
      <Search className="w-3.5 h-3.5 text-[#707070] absolute left-2.5 top-1/2 -translate-y-1/2" />
      <input
        type="text"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search projects..."
        className="w-52 pl-8 pr-3 py-1.5 text-[13px] rounded-[6px] border border-[#E0E0E0] bg-[#FAFAFA] focus:bg-white focus:outline-none focus:border-[#0078D4]"
      />
    </div>
    <button
      type="button"
      onClick={onNewProject}
      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Plus className="w-4 h-4" />
      New Project
    </button>
    <button
      type="button"
      onClick={onImportProject}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] border border-[#D1D1D1] bg-white hover:bg-[#F5F5F5] text-[#242424] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
    >
      <Upload className="w-3.5 h-3.5 text-[#525252]" />
      Import Project
    </button>
    <span
      className={`hidden md:inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 ${
        activeSourcesCount > 0
          ? 'bg-[#DFF6DD] text-[#107C10]'
          : 'border border-[#E0E0E0] bg-white text-[#525252]'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full ${
          activeSourcesCount > 0 ? 'bg-[#107C10]' : 'bg-[#9E9E9E]'
        }`}
      />
      {activeSourcesCount > 0
        ? `Connected | ${activeSourcesCount} Active Sources`
        : 'Standby | 0 Active Sources'}
    </span>
  </>
);
