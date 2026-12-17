import React, { useState } from 'react';
import { Lock, Mail, User as UserIcon } from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/apiClient';
import type { AuthUser } from '../types/signalflow';

interface AuthGateProps {
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const payload =
        mode === 'register'
          ? { email, name, password }
          : { email, password };
      const data = await apiFetch<{ user: AuthUser; token: string }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-[#F5F5F5] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-[#E0E0E0] rounded-[8px] shadow-[0_4px_16px_rgba(0,0,0,0.06)] overflow-hidden">
        <div className="px-6 py-5 border-b border-[#EAEAEA] flex items-center gap-3">
          <svg viewBox="0 0 32 32" className="w-8 h-8 shrink-0" fill="none">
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
          <div>
            <h1 className="text-[18px] font-semibold text-[#242424] leading-tight">
              AnomaSense
            </h1>
            <p className="text-[12px] text-[#616161]">
              Time-Series DSP, Anomaly Detection &amp; Edge Deployment Workbench
            </p>
          </div>
        </div>

        <div className="px-6 pt-4">
          <div className="grid grid-cols-2 bg-[#F3F3F3] p-1 rounded-[6px] border border-[#E5E5E5]">
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`py-1.5 text-[13px] font-medium rounded-[5px] cursor-pointer transition-colors ${
                mode === 'register'
                  ? 'bg-white text-[#242424] shadow-xs'
                  : 'text-[#616161] hover:text-[#242424]'
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`py-1.5 text-[13px] font-medium rounded-[5px] cursor-pointer transition-colors ${
                mode === 'login'
                  ? 'bg-white text-[#242424] shadow-xs'
                  : 'text-[#616161] hover:text-[#242424]'
              }`}
            >
              Sign In
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-[13px]">
          {mode === 'register' && (
            <div>
              <label className="block text-[12px] font-semibold text-[#242424] mb-1">
                Engineer Name
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  className="w-full pl-9 pr-3 py-2 rounded-[6px] border border-[#D1D1D1] focus:outline-none focus:border-[#0078D4]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[12px] font-semibold text-[#242424] mb-1">
              Work Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="engineer@plant.local"
                className="w-full pl-9 pr-3 py-2 rounded-[6px] border border-[#D1D1D1] focus:outline-none focus:border-[#0078D4]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#242424] mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-[#707070] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="w-full pl-9 pr-3 py-2 rounded-[6px] border border-[#D1D1D1] focus:outline-none focus:border-[#0078D4]"
              />
            </div>
          </div>

          {error && (
            <div className="rounded-[6px] bg-[#FDE7E9] border border-[#F3B8BE] px-3 py-2 text-[12px] text-[#C50F1F]">
              {error}
            </div>
          )}

          {mode === 'register' && (
            <p className="text-[12px] text-[#616161] leading-relaxed">
              Creating an account provisions your database workspace with 20 domain-calibrated time-series anomaly presets, 66 DSP/ML blocks, and 8 protocol data sources.
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 rounded-[6px] bg-[#0078D4] hover:bg-[#106EBE] text-white font-medium transition-colors cursor-pointer disabled:opacity-60"
          >
            {loading
              ? mode === 'register'
                ? 'Provisioning Workspace...'
                : 'Signing In...'
              : mode === 'register'
              ? 'Create Account & Initialize 20 Presets'
              : 'Sign In to Workspace'}
          </button>
        </form>
      </div>
    </div>
  );
};
