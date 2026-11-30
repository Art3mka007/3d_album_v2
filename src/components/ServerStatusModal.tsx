import React, { useState } from 'react';
import { CheckCircle2, Cpu, RefreshCw, Server, WifiOff, X } from 'lucide-react';
import type { ServerHealthInfo } from '../types/album';
import { getSavedServerUrl, setSavedServerUrl } from '../utils/apiClient';

interface ServerStatusModalProps {
  isOpen: boolean;
  health: ServerHealthInfo;
  onClose: () => void;
  onRefreshHealth: () => Promise<void>;
}

export const ServerStatusModal: React.FC<ServerStatusModalProps> = ({
  isOpen,
  health,
  onClose,
  onRefreshHealth,
}) => {
  const [urlInput, setUrlInput] = useState(() => getSavedServerUrl());
  const [checking, setChecking] = useState(false);

  if (!isOpen) return null;

  const handleSaveAndCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedServerUrl(urlInput);
    setChecking(true);
    try {
      await onRefreshHealth();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#231E1A]/50 p-3 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="server-modal-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-[#FAF8F5] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E6DFD5] bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-2xl ${
                health.reachable
                  ? 'bg-[#EEF5E9] text-[#6F8B58]'
                  : 'bg-[#F5EFE6] text-[#8B7F74]'
              }`}
            >
              {health.reachable ? (
                <Server className="h-5 w-5" aria-hidden="true" />
              ) : (
                <WifiOff className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2
                id="server-modal-title"
                className="text-base font-bold text-[#231E1A]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Локальный сервер 3D-обработки
              </h2>
              <p className="text-xs text-[#6E645B]">
                {health.reachable
                  ? 'Подключён к домашнему GPU-серверу'
                  : 'Автономный локальный режим (без сервера)'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть настройки сервера"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#6E645B] hover:bg-[#FAF8F5]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#6E645B]">Состояние API:</span>
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  health.reachable ? 'text-[#3F5A2B]' : 'text-[#8B7F74]'
                }`}
              >
                {health.reachable ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Онлайн
                  </>
                ) : (
                  'Офлайн / Не настроен'
                )}
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between">
              <span className="text-[#6E645B]">Режим очереди:</span>
              <span className="inline-flex items-center gap-1 font-medium text-[#231E1A]">
                <Cpu className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
                1 GPU · 1 задача одновременно
              </span>
            </div>

            {health.reachable && (
              <>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[#6E645B]">Задач в очереди:</span>
                  <span className="font-semibold tabular-nums text-[#231E1A]">
                    {health.queueLength}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[#6E645B]">Сегментация фона:</span>
                  <span className="font-medium text-[#231E1A]">
                    {health.cutoutEngine || 'opencv_grabcut'}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[#6E645B]">3D-реконструкция:</span>
                  <span className="font-medium text-[#231E1A]">
                    {health.reconstructionEngine || health.pipelineMode} ({health.gpuAvailable ? 'GPU' : 'CPU'})
                  </span>
                </div>
              </>
            )}
          </div>

          <form onSubmit={handleSaveAndCheck} className="space-y-2.5">
            <label htmlFor="server-url-input" className="block text-xs font-semibold text-[#231E1A]">
              URL локального FastAPI-сервера
            </label>
            <input
              id="server-url-input"
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="http://localhost:8000"
              className="min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] placeholder-[#9B8F84] focus:border-[#D96B43] focus:outline-none"
            />
            <p className="text-[11px] leading-relaxed text-[#6E645B]">
              Оставьте пустым для относительного пути <code>/api</code> (при работе через Nginx/Docker) или укажите адрес домашнего сервера.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                type="submit"
                disabled={checking}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-2xl bg-[#D96B43] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C25832] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
                <span>{checking ? 'Проверка...' : 'Сохранить и проверить'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
