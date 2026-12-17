import React, { useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  Folder,
  GitFork,
  LogOut,
  RotateCcw,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthUser, NavView, ProjectItem } from '../types/signalflow';

interface AppShellProps {
  user: AuthUser;
  activeView: NavView;
  onNavigate: (view: NavView) => void;
  activeProject: ProjectItem;
  headerRight: React.ReactNode;
  anomalyThreshold: number;
  onChangeThreshold: (val: number) => void;
  onSignOut: () => void;
  onResetWorkspace?: () => Promise<void> | void;
  onDeleteAccount?: () => Promise<void> | void;
  children: React.ReactNode;
}

const NAV_ITEMS: {
  id: NavView;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: 'projects', label: 'Projects', icon: Folder },
  { id: 'experiment', label: 'Experiment Canvas', icon: GitFork },
  { id: 'sources', label: 'Data Sources', icon: Database },
  { id: 'deployment', label: 'Deployment', icon: Cpu },
  { id: 'telemetry', label: 'Telemetry & Logging', icon: Activity },
];

export const AppShell: React.FC<AppShellProps> = ({
  user,
  activeView,
  onNavigate,
  activeProject,
  headerRight,
  anomalyThreshold,
  onChangeThreshold,
  onSignOut,
  onResetWorkspace,
  onDeleteAccount,
  children,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'reset' | 'delete' | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const renderBreadcrumb = () => {
    switch (activeView) {
      case 'projects':
        return (
          <span className="flex items-center gap-1.5 text-[18px] font-normal text-[#424242] whitespace-nowrap">
            <Folder className="w-4 h-4 text-[#616161]" strokeWidth={1.75} />
            Projects
          </span>
        );
      case 'experiment':
        return (
          <span className="text-[18px] font-normal text-[#424242] whitespace-nowrap">
            {activeProject.name}
          </span>
        );
      case 'sources':
        return (
          <span className="flex items-center gap-1.5 text-[18px] font-normal text-[#424242] whitespace-nowrap">
            <Database className="w-4 h-4 text-[#616161]" strokeWidth={1.75} />
            Data Sources
          </span>
        );
      case 'deployment':
        return (
          <span className="flex items-center gap-2 text-[18px] font-normal text-[#424242] whitespace-nowrap">
            <span className="text-[#616161]">{activeProject.name}</span>
            <span className="text-[#9E9E9E]">/</span>
            <span className="flex items-center gap-1.5 font-semibold text-[#242424]">
              <Cpu className="w-4 h-4 text-[#424242]" strokeWidth={1.75} />
              Deployment
            </span>
          </span>
        );
      case 'telemetry':
        return (
          <span className="flex items-center gap-2 text-[18px] font-normal text-[#424242] whitespace-nowrap">
            <span className="text-[#616161]">{activeProject.name}</span>
            <span className="text-[#9E9E9E]">/</span>
            <span className="flex items-center gap-1.5 font-semibold text-[#242424]">
              <Activity className="w-4 h-4 text-[#424242]" strokeWidth={1.75} />
              Telemetry &amp; Logging
            </span>
          </span>
        );
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-[#F5F5F5] text-[#242424]">
      <header className="h-[56px] shrink-0 bg-[#FFFFFF] border-b border-[#E0E0E0] px-4 flex items-center justify-between gap-4 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            title="AnomaSense Projects"
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-md hover:bg-[#EBF3FC] transition-colors cursor-pointer"
          >
            <svg viewBox="0 0 32 32" className="w-7 h-7" fill="none">
              <path
                d="M16 2.5L27.7 9.25V22.75L16 29.5L4.3 22.75V9.25L16 2.5Z"
                fill="#0078D4"
              />
              <path
                d="M6.5 16H11L13.5 10.5L16.5 21.5L19.5 13.5L21.5 16H25.5"
                stroke="#FFFFFF"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <span className="text-[18px] font-semibold tracking-tight text-[#242424] whitespace-nowrap shrink-0">
            AnomaSense
          </span>
          <span className="text-[18px] text-[#BDBDBD] font-light select-none shrink-0">
            /
          </span>
          <div className="min-w-0 truncate">{renderBreadcrumb()}</div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">{headerRight}</div>
      </header>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <aside
          aria-label="Primary Navigation"
          className="w-[56px] shrink-0 bg-[#F0F0F0] border-r border-[#E0E0E0] flex flex-col items-center justify-between py-2.5 z-20"
        >
          <nav className="flex flex-col items-center gap-1.5 w-full">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className="relative w-full h-11 flex items-center justify-center group cursor-pointer focus:outline-none"
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full bg-[#0078D4]"
                    />
                  )}
                  <span
                    className={`w-10 h-10 rounded-[8px] flex items-center justify-center transition-colors duration-150 ${
                      isActive
                        ? 'bg-[#EBF3FC] text-[#0078D4]'
                        : 'text-[#525252] group-hover:bg-[#E5E5E5] group-hover:text-[#242424]'
                    }`}
                  >
                    <Icon className="w-[20px] h-[20px]" strokeWidth={1.75} />
                  </span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Account & Settings"
            aria-label="Account & Settings"
            className="w-10 h-10 rounded-[8px] flex items-center justify-center text-[#525252] hover:bg-[#E5E5E5] hover:text-[#242424] transition-colors cursor-pointer"
          >
            <Settings className="w-[20px] h-[20px]" strokeWidth={1.75} />
          </button>
        </aside>

        <main className="flex-1 min-w-0 min-h-0 overflow-hidden flex flex-col">
          {children}
        </main>
      </div>

      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="bg-white border border-[#E0E0E0] rounded-[8px] shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E0E0E0] flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-[#242424]">
                Workspace &amp; Account Settings
              </h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1 rounded hover:bg-[#F3F3F3] text-[#616161] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-[13px]">
              <div className="rounded-[6px] bg-[#FAFAFA] border border-[#EAEAEA] p-3">
                <p className="font-semibold text-[#242424]">{user.name}</p>
                <p className="text-[12px] text-[#616161]">{user.email}</p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-medium text-[#242424]">
                    Global Anomaly Score Threshold
                  </label>
                  <span className="font-mono text-[12px] font-semibold text-[#0078D4] tabular-nums">
                    {anomalyThreshold.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.35}
                  max={0.95}
                  step={0.05}
                  value={anomalyThreshold}
                  onChange={(e) => onChangeThreshold(parseFloat(e.target.value))}
                  className="w-full accent-[#0078D4] cursor-pointer"
                />
                <p className="text-[12px] text-[#707070] mt-1">
                  Persisted on your server profile. Frames above this threshold trigger critical anomaly events.
                </p>
              </div>

              <div className="pt-3 border-t border-[#EAEAEA] space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-[#242424]">Session</p>
                    <p className="text-[12px] text-[#707070]">
                      End your authenticated server session.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      setConfirmAction(null);
                      setSettingsOpen(false);
                      onSignOut();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-[6px] border border-[#E0E0E0] bg-white hover:bg-[#F3F3F3] text-[#242424] cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign Out
                  </button>
                </div>

                {onResetWorkspace && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#F0F0F0]">
                    <div>
                      <p className="font-medium text-[#242424]">Reset Workspace</p>
                      <p className="text-[12px] text-[#707070]">
                        Restore all 20 presets &amp; 8 connections to fresh defaults.
                      </p>
                    </div>
                    {confirmAction === 'reset' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={async () => {
                            setActionBusy(true);
                            try {
                              await onResetWorkspace();
                              setConfirmAction(null);
                              setSettingsOpen(false);
                            } finally {
                              setActionBusy(false);
                            }
                          }}
                          className="px-2.5 py-1.5 text-[12px] font-medium rounded-[6px] bg-[#0078D4] text-white hover:bg-[#106EBE] cursor-pointer disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => setConfirmAction(null)}
                          className="px-2 py-1.5 text-[12px] rounded-[6px] border border-[#E0E0E0] text-[#616161] hover:bg-[#F3F3F3] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => setConfirmAction('reset')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-[6px] border border-[#E0E0E0] bg-white hover:bg-[#EBF3FC] text-[#0078D4] cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reset
                      </button>
                    )}
                  </div>
                )}

                {onDeleteAccount && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#F0F0F0]">
                    <div>
                      <p className="font-medium text-[#C50F1F]">Delete Account</p>
                      <p className="text-[12px] text-[#707070]">
                        Permanently remove this account and all saved projects.
                      </p>
                    </div>
                    {confirmAction === 'delete' ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={async () => {
                            setActionBusy(true);
                            try {
                              await onDeleteAccount();
                              setConfirmAction(null);
                              setSettingsOpen(false);
                            } finally {
                              setActionBusy(false);
                            }
                          }}
                          className="px-2.5 py-1.5 text-[12px] font-medium rounded-[6px] bg-[#C50F1F] text-white hover:bg-[#A80000] cursor-pointer disabled:opacity-50"
                        >
                          Delete Forever
                        </button>
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => setConfirmAction(null)}
                          className="px-2 py-1.5 text-[12px] rounded-[6px] border border-[#E0E0E0] text-[#616161] hover:bg-[#F3F3F3] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => setConfirmAction('delete')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium rounded-[6px] border border-[#F3B8BE] bg-white hover:bg-[#FDE7E9] text-[#C50F1F] cursor-pointer whitespace-nowrap disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E0E0E0] flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setConfirmAction(null);
                  setSettingsOpen(false);
                }}
                className="px-4 py-1.5 text-[13px] font-medium rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
