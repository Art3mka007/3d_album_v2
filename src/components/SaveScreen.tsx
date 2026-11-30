import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  Eraser,
  Layers,
  Server,
  Sparkles,
} from 'lucide-react';
import {
  PODIUM_THEMES,
  getPodiumTheme,
  type CapturedDraft,
  type CapturedViewFrame,
  type ReconstructionQualityPreset,
  type ServerHealthInfo,
} from '../types/album';
import { requestServerCutout } from '../utils/apiClient';
import { removeBackgroundToTransparentPng } from '../utils/backgroundRemoval';

export type SaveTargetMode = 'local_25d' | 'server_3d';

interface SaveScreenProps {
  draft: CapturedDraft;
  serverHealth: ServerHealthInfo;
  onBack: () => void;
  onSave: (data: {
    title: string;
    note: string;
    views: CapturedViewFrame[];
    rawViews: CapturedViewFrame[];
    coverUrl: string;
    accentHex: string;
    targetMode: SaveTargetMode;
    qualityPreset: ReconstructionQualityPreset;
    serverCutoutApplied: boolean;
  }) => void;
}

export const SaveScreen: React.FC<SaveScreenProps> = ({
  draft,
  serverHealth,
  onBack,
  onSave,
}) => {
  const [title, setTitle] = useState(draft.suggestedTitle ?? '');
  const [note, setNote] = useState('');
  const [accentHex, setAccentHex] = useState(draft.accentHex ?? PODIUM_THEMES[0].hex);
  const [formError, setFormError] = useState('');
  const [targetMode, setTargetMode] = useState<SaveTargetMode>(
    serverHealth.reachable ? 'server_3d' : 'local_25d',
  );
  const [qualityPreset, setQualityPreset] = useState<ReconstructionQualityPreset>('standard');

  const shouldAutoCutout = draft.source !== 'demo';
  const [cutoutFrames, setCutoutFrames] = useState<CapturedViewFrame[]>(draft.frames);
  const [isRemovingBg, setIsRemovingBg] = useState(shouldAutoCutout);
  const [bgStatusText, setBgStatusText] = useState('Подготовка ракурсов...');
  const [serverCutoutApplied, setServerCutoutApplied] = useState(false);
  const [sensitivity, setSensitivity] = useState(28);
  const [keepOriginalBg, setKeepOriginalBg] = useState(false);
  const [forceLocalCutout, setForceLocalCutout] = useState(false);

  useEffect(() => {
    let cancelled = false;

    if (keepOriginalBg || !shouldAutoCutout) {
      setCutoutFrames(draft.frames);
      setServerCutoutApplied(false);
      setIsRemovingBg(false);
      return;
    }

    async function processCutout() {
      setIsRemovingBg(true);
      setServerCutoutApplied(false);

      // Prefer real server-side OpenCV GrabCut / rembg segmentation when server is reachable
      if (serverHealth.reachable && !forceLocalCutout) {
        setBgStatusText('Серверная обрезка фона (OpenCV GrabCut / rembg)...');
        try {
          const serverCleaned = await requestServerCutout(draft.frames);
          if (cancelled) return;
          setCutoutFrames(serverCleaned);
          setServerCutoutApplied(true);
          setIsRemovingBg(false);
          return;
        } catch {
          if (cancelled) return;
          // Graceful fallback to local browser cutout
        }
      }

      const processed: CapturedViewFrame[] = [];
      for (let i = 0; i < draft.frames.length; i++) {
        if (cancelled) return;
        setBgStatusText(`Локальное вырезание фона: ${i + 1}/${draft.frames.length}`);
        const frame = draft.frames[i];
        const transparentUrl = await removeBackgroundToTransparentPng(
          frame.dataUrl,
          sensitivity,
        );
        if (cancelled) return;
        processed.push({
          ...frame,
          dataUrl: transparentUrl,
        });
      }

      if (!cancelled) {
        setCutoutFrames(processed);
        setServerCutoutApplied(false);
        setIsRemovingBg(false);
      }
    }

    processCutout().catch(() => {
      if (!cancelled) {
        setCutoutFrames(draft.frames);
        setServerCutoutApplied(false);
        setIsRemovingBg(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [draft.frames, sensitivity, keepOriginalBg, shouldAutoCutout, serverHealth.reachable, forceLocalCutout]);

  const frontCutout = cutoutFrames[0]?.dataUrl || draft.coverUrl;
  const podium = getPodiumTheme(accentHex);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setFormError('Введите название памятной вещи');
      return;
    }

    onSave({
      title: title.trim(),
      note: note.trim(),
      views: cutoutFrames,
      rawViews: draft.frames,
      coverUrl: frontCutout,
      accentHex,
      targetMode,
      qualityPreset,
      serverCutoutApplied,
    });
  };

  const issues = draft.qualityReport?.issues ?? [];

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-12 text-[#231E1A]">
      <header className="mx-auto flex max-w-2xl items-center gap-3 px-4 pt-5 pb-3 sm:px-6">
        <button
          type="button"
          onClick={onBack}
          aria-label="Вернуться в альбом"
          className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white text-[#231E1A] shadow-xs transition-colors hover:bg-[#F3EDE4]"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div>
          <h1
            className="text-xl font-bold text-[#231E1A] sm:text-2xl"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Сохранение в витрину
          </h1>
          <p className="text-xs text-[#6E645B]">
            {isRemovingBg
              ? bgStatusText
              : serverCutoutApplied
                ? 'Фон вырезан на сервере (OpenCV GrabCut / rembg)'
                : 'Ракурсы подготовлены'}
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pt-2 sm:px-6">
        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl bg-white p-5 shadow-[0_6px_24px_rgba(35,30,26,0.06)] sm:p-6"
        >
          {issues.length > 0 && (
            <div className="rounded-2xl border border-[#E6D4B8] bg-[#FCF7EE] p-3.5 text-xs text-[#5E544C]">
              <div className="flex items-center gap-2 font-semibold text-[#231E1A]">
                <AlertTriangle className="h-4 w-4 text-[#C9965B]" aria-hidden="true" />
                <span>Замечания к съёмке</span>
              </div>
              <ul className="mt-1.5 space-y-1">
                {issues.map((issue, idx) => (
                  <li key={idx}>• {issue.message}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Live cutout preview standing on selected 2.5D podium + 9-angle strip */}
          <div className="space-y-3 rounded-2xl bg-[#F3EDE4]/70 p-4">
            <div className="relative flex flex-col items-center pt-1">
              <div className="relative z-10 h-32 w-32">
                <img
                  src={frontCutout}
                  alt="Вырезанный ракурс 0° на подиуме"
                  className="h-full w-full object-contain drop-shadow-[0_8px_14px_rgba(35,30,26,0.18)]"
                />
              </div>
              <svg viewBox="0 0 240 48" className="-mt-8 h-10 w-44" aria-hidden="true">
                <ellipse cx="120" cy="30" rx="108" ry="15" fill="#E6DDD1" />
                <path
                  d="M 24 15 L 24 25 A 96 14 0 0 0 216 25 L 216 15 Z"
                  fill={podium.sideFill}
                />
                <ellipse cx="120" cy="15" rx="96" ry="14" fill={podium.rimFill} />
                <ellipse cx="120" cy="14" rx="88" ry="11.5" fill={podium.topFill} />
                <ellipse cx="120" cy="14" rx="56" ry="7" fill="rgba(35, 30, 26, 0.22)" />
              </svg>
            </div>

            <div className="grid grid-cols-9 gap-1.5 pt-1">
              {cutoutFrames.map((frame) => (
                <div
                  key={frame.stepIndex}
                  className="overflow-hidden rounded-lg bg-white/75 p-0.5"
                  title={frame.shortLabel}
                >
                  <img
                    src={frame.dataUrl}
                    alt={frame.shortLabel}
                    className="aspect-square w-full object-contain"
                  />
                </div>
              ))}
            </div>

            {shouldAutoCutout && (
              <div className="space-y-2 border-t border-[#E6DFD5] pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#5E544C]">
                    <Sparkles className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
                    {serverCutoutApplied
                      ? 'Серверная сегментация (GrabCut)'
                      : 'Браузерная обрезка фона'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {serverHealth.reachable && !keepOriginalBg && (
                      <button
                        type="button"
                        onClick={() => setForceLocalCutout((v) => !v)}
                        className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-[#5E544C] hover:bg-[#EFE8DE]"
                      >
                        {forceLocalCutout ? 'Использовать серверный вырез' : 'Ручная настройка'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setKeepOriginalBg((v) => !v)}
                      className={`inline-flex min-h-[32px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                        keepOriginalBg
                          ? 'bg-[#231E1A] text-white'
                          : 'bg-white text-[#5E544C] hover:bg-[#EFE8DE]'
                      }`}
                    >
                      <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{keepOriginalBg ? 'Вернуть обрезку' : 'Исходный фон'}</span>
                    </button>
                  </div>
                </div>
                {!keepOriginalBg && (!serverCutoutApplied || forceLocalCutout) && (
                  <input
                    id="cutout-sensitivity"
                    type="range"
                    min={14}
                    max={58}
                    step={2}
                    value={sensitivity}
                    onChange={(e) => setSensitivity(Number(e.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-[#D96B43]"
                  />
                )}
              </div>
            )}
          </div>

          <div>
            <label htmlFor="item-title" className="block text-sm font-semibold text-[#231E1A]">
              Название вещи
            </label>
            <input
              id="item-title"
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (formError) setFormError('');
              }}
              placeholder="Например, Терракотовый чайник"
              className="mt-1.5 min-h-[46px] w-full rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 text-sm text-[#231E1A] placeholder-[#9B8F84] focus:border-[#D96B43] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="item-note" className="block text-sm font-semibold text-[#231E1A]">
              Заметка или воспоминание
            </label>
            <textarea
              id="item-note"
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Откуда эта вещь и почему она дорога?"
              className="mt-1.5 w-full rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-3 text-sm text-[#231E1A] placeholder-[#9B8F84] focus:border-[#D96B43] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <span className="block text-sm font-semibold text-[#231E1A]">
              Оттенок подиума
            </span>
            <div className="mt-2 flex flex-wrap gap-2.5">
              {PODIUM_THEMES.map((opt) => {
                const active = accentHex === opt.hex;
                return (
                  <button
                    key={opt.hex}
                    type="button"
                    onClick={() => setAccentHex(opt.hex)}
                    data-testid={`podium-option-${opt.label}`}
                    className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#231E1A] bg-[#FAF8F5] text-[#231E1A]'
                        : 'border-[#E6DFD5] bg-white text-[#6E645B] hover:bg-[#FAF8F5]'
                    }`}
                  >
                    <span
                      className="h-3.5 w-3.5 rounded-full"
                      style={{ backgroundColor: opt.hex }}
                      aria-hidden="true"
                    />
                    <span>{opt.label}</span>
                    {active && <Check className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-sm font-semibold text-[#231E1A]">
              Режим сохранения и сборки
            </span>
            <div className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => setTargetMode('local_25d')}
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-left transition-colors ${
                  targetMode === 'local_25d'
                    ? 'border-[#231E1A] bg-[#FAF8F5]'
                    : 'border-[#E6DFD5] bg-white hover:bg-[#FAF8F5]'
                }`}
              >
                <Layers className="mt-0.5 h-4 w-4 shrink-0 text-[#D96B43]" aria-hidden="true" />
                <div>
                  <div className="text-xs font-bold text-[#231E1A]">Локальный 2.5D</div>
                  <div className="mt-0.5 text-[11px] text-[#6E645B]">
                    Быстрое сохранение 9 ракурсов на устройстве (офлайн).
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setTargetMode('server_3d')}
                className={`flex items-start gap-2.5 rounded-2xl border p-3 text-left transition-colors ${
                  targetMode === 'server_3d'
                    ? 'border-[#6F8B58] bg-[#F4F8F1]'
                    : 'border-[#E6DFD5] bg-white hover:bg-[#FAF8F5]'
                }`}
              >
                {serverHealth.reachable ? (
                  <Server className="mt-0.5 h-4 w-4 shrink-0 text-[#6F8B58]" aria-hidden="true" />
                ) : (
                  <Box className="mt-0.5 h-4 w-4 shrink-0 text-[#6F8B58]" aria-hidden="true" />
                )}
                <div>
                  <div className="text-xs font-bold text-[#231E1A]">
                    {serverHealth.reachable ? '3D-модель GLB (Сервер)' : '3D-конвейер (Демо)'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#6E645B]">
                    {serverHealth.reachable
                      ? 'Обрезка GrabCut + объёмная 3D-реконструкция (Visual Hull / Meshroom) в .glb.'
                      : 'Сервер отключён: покажет этапы конвейера в демо-режиме.'}
                  </div>
                </div>
              </button>
            </div>

            {targetMode === 'server_3d' && (
              <div className="mt-3 rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] p-3">
                <span className="block text-xs font-semibold text-[#231E1A]">
                  Предпочтения реконструкции (IDEF0 A2/A3)
                </span>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {[
                    { id: 'fast' as const, label: 'Быстрая', hint: 'До 8 МБ · 768px' },
                    { id: 'standard' as const, label: 'Стандарт', hint: 'До 15 МБ · 1024px' },
                    { id: 'high' as const, label: 'Высокая', hint: 'До 25 МБ · 1280px' },
                  ].map((opt) => {
                    const active = qualityPreset === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setQualityPreset(opt.id)}
                        className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                          active
                            ? 'border-[#6F8B58] bg-white text-[#231E1A] shadow-xs'
                            : 'border-[#E6DFD5] bg-white/60 text-[#6E645B] hover:bg-white'
                        }`}
                      >
                        <div className="text-xs font-bold">{opt.label}</div>
                        <div className="mt-0.5 text-[10px] text-[#8B7F74]">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {formError && (
            <p
              className="rounded-xl bg-[#FDF0EC] px-3.5 py-2.5 text-sm font-medium text-[#B84A32]"
              data-testid="save-form-error"
            >
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={isRemovingBg}
            data-testid="save-album-btn"
            className="min-h-[48px] w-full rounded-2xl bg-[#D96B43] px-5 py-3 text-base font-semibold text-white shadow-sm transition-colors hover:bg-[#C25832] active:scale-[0.99] disabled:opacity-60"
          >
            {isRemovingBg
              ? 'Вырезаем фон...'
              : targetMode === 'server_3d'
                ? 'Отправить на 3D-сборку и сохранить'
                : 'Сохранить в альбом'}
          </button>
        </form>
      </main>
    </div>
  );
};
