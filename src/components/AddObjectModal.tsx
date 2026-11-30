import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Film,
  Images,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { CapturedDraft, ServerHealthInfo } from '../types/album';
import {
  extractDraftFromVideoFile,
  prepareDraftFromPhotoFiles,
} from '../utils/qualityCheck';

interface AddObjectModalProps {
  isOpen: boolean;
  serverHealth: ServerHealthInfo;
  onClose: () => void;
  onStartGuidedCapture: () => void;
  onMediaPrepared: (draft: CapturedDraft) => void;
}

export const AddObjectModal: React.FC<AddObjectModalProps> = ({
  isOpen,
  serverHealth,
  onClose,
  onStartGuidedCapture,
  onMediaPrepared,
}) => {
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const photosInputRef = useRef<HTMLInputElement | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressLabel, setProgressLabel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingDraft, setPendingDraft] = useState<CapturedDraft | null>(null);

  if (!isOpen) return null;

  const resetState = () => {
    setIsAnalyzing(false);
    setProgressPct(0);
    setProgressLabel('');
    setErrorMsg('');
    setPendingDraft(null);
  };

  const handleClose = () => {
    if (isAnalyzing) return;
    resetState();
    onClose();
  };

  const handleVideoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg('');
    setPendingDraft(null);
    setIsAnalyzing(true);
    setProgressPct(5);
    setProgressLabel('Чтение видеофайла...');

    try {
      const draft = await extractDraftFromVideoFile(file, (pct, label) => {
        setProgressPct(pct);
        setProgressLabel(label);
      });
      setIsAnalyzing(false);
      if (draft.qualityReport && draft.qualityReport.issues.length > 0) {
        setPendingDraft(draft);
      } else {
        resetState();
        onMediaPrepared(draft);
      }
    } catch (err) {
      setIsAnalyzing(false);
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка обработки видео');
    }
  };

  const handlePhotosSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = '';

    setErrorMsg('');
    setPendingDraft(null);
    setIsAnalyzing(true);
    setProgressPct(5);
    setProgressLabel('Загрузка фотографий...');

    try {
      const draft = await prepareDraftFromPhotoFiles(files, (pct, label) => {
        setProgressPct(pct);
        setProgressLabel(label);
      });
      setIsAnalyzing(false);
      if (draft.qualityReport && draft.qualityReport.issues.length > 0) {
        setPendingDraft(draft);
      } else {
        resetState();
        onMediaPrepared(draft);
      }
    } catch (err) {
      setIsAnalyzing(false);
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка обработки фотографий');
    }
  };

  const hasBlockingError = Boolean(
    pendingDraft?.qualityReport?.issues.some((issue) => issue.severity === 'error'),
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#231E1A]/50 p-3 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-object-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-3xl bg-[#FAF8F5] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E6DFD5] bg-white px-5 py-4">
          <div>
            <h2
              id="add-object-title"
              className="text-lg font-bold text-[#231E1A] sm:text-xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Добавить памятную вещь
            </h2>
            <p className="mt-0.5 text-xs text-[#6E645B]">
              Выберите способ фиксации объекта (IDEF3)
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isAnalyzing}
            aria-label="Закрыть окно добавления"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#6E645B] transition-colors hover:bg-[#FAF8F5] hover:text-[#231E1A] disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 p-5">
          {/* Mode 1: Guided 9-step camera capture */}
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => {
              resetState();
              onStartGuidedCapture();
            }}
            data-testid="mode-guided-capture"
            className="group flex w-full items-start gap-3.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 text-left shadow-xs transition-all hover:border-[#D96B43] hover:shadow-md active:scale-[0.99] disabled:opacity-50"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#D96B43] transition-colors group-hover:bg-[#D96B43] group-hover:text-white">
              <Camera className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#231E1A]">
                  Пошаговая съёмка по подсказкам
                </span>
                <span className="rounded-lg bg-[#F3EDE4] px-2 py-0.5 text-[11px] font-semibold text-[#5E544C]">
                  9 ракурсов
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#6E645B]">
                Экранная рамка, призрак предыдущего кадра и уровень наклона: 8 шагов по кругу и вид сверху.
              </p>
            </div>
          </button>

          {/* Mode 2: Upload MP4/WebM/MOV video */}
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => videoInputRef.current?.click()}
            data-testid="mode-video-upload"
            className="group flex w-full items-start gap-3.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 text-left shadow-xs transition-all hover:border-[#6F8B58] hover:shadow-md active:scale-[0.99] disabled:opacity-50"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EEF5E9] text-[#6F8B58] transition-colors group-hover:bg-[#6F8B58] group-hover:text-white">
              <Film className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#231E1A]">
                  Загрузить видеофайл
                </span>
                <span className="rounded-lg bg-[#EEF5E9] px-2 py-0.5 text-[11px] font-semibold text-[#3F5A2B]">
                  MP4 / MOV
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#6E645B]">
                Плавный обход предмета (4–20 сек). Автоматически извлечём кадры и проверим резкость.
              </p>
            </div>
          </button>

          {/* Mode 3: Upload series of photos */}
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => photosInputRef.current?.click()}
            data-testid="mode-photos-upload"
            className="group flex w-full items-start gap-3.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 text-left shadow-xs transition-all hover:border-[#C9965B] hover:shadow-md active:scale-[0.99] disabled:opacity-50"
          >
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FAF2E6] text-[#C9965B] transition-colors group-hover:bg-[#C9965B] group-hover:text-white">
              <Images className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-[#231E1A]">
                  Загрузить серию фотографий
                </span>
                <span className="rounded-lg bg-[#FAF2E6] px-2 py-0.5 text-[11px] font-semibold text-[#8A6132]">
                  JPG / PNG
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#6E645B]">
                Выберите от 1 до 36 готовых снимков с разных сторон для 2.5D-витрины или 3D-реконструкции.
              </p>
            </div>
          </button>

          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/*"
            onChange={handleVideoSelected}
            className="hidden"
          />
          <input
            ref={photosInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handlePhotosSelected}
            className="hidden"
          />

          {/* Progress indicator during local frame extraction & sharpness check */}
          {isAnalyzing && (
            <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4">
              <div className="flex items-center justify-between text-xs font-semibold text-[#231E1A]">
                <span>{progressLabel}</span>
                <span className="tabular-nums text-[#D96B43]">{progressPct}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F3EDE4]">
                <div
                  className="h-full rounded-full bg-[#D96B43] transition-all duration-150"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#E7B5A7] bg-[#FDF0EC] p-3.5 text-xs text-[#A63A22]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* A1/A2 Quality Issues / Reshoot remarks */}
          {pendingDraft && pendingDraft.qualityReport && (
            <div
              data-testid="upload-quality-remarks"
              className={`rounded-2xl border p-4 ${
                hasBlockingError
                  ? 'border-[#E7B5A7] bg-[#FDF0EC]'
                  : 'border-[#E6D4B8] bg-[#FCF7EE]'
              }`}
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    hasBlockingError ? 'text-[#B84A32]' : 'text-[#A87534]'
                  }`}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="text-sm font-bold text-[#231E1A]">
                    Замечания к исходной съёмке
                  </h3>
                  <p className="mt-0.5 text-xs text-[#5E544C]">
                    Чётких кадров: {pendingDraft.qualityReport.sharpFrames} из{' '}
                    {pendingDraft.qualityReport.totalFrames} · Средняя резкость:{' '}
                    {pendingDraft.qualityReport.averageSharpness}
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {pendingDraft.qualityReport.issues.map((issue, idx) => (
                      <li key={idx} className="text-xs leading-relaxed text-[#231E1A]">
                        <span className="font-semibold">• {issue.message}</span>{' '}
                        <span className="text-[#5E544C]">{issue.recommendation}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="mt-3.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const source = pendingDraft.source;
                    setPendingDraft(null);
                    if (source === 'video') {
                      videoInputRef.current?.click();
                    } else {
                      photosInputRef.current?.click();
                    }
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E6DFD5] bg-white px-3 py-1.5 text-xs font-semibold text-[#231E1A] hover:bg-[#FAF8F5]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Выбрать другой файл</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const readyDraft = pendingDraft;
                    resetState();
                    onMediaPrepared(readyDraft);
                  }}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#D96B43] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#C25832]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {hasBlockingError ? 'Всё равно продолжить (2.5D)' : 'Продолжить'}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Server pipeline status hint */}
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#F3EDE4]/80 px-3.5 py-2.5 text-xs text-[#5E544C]">
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
              {serverHealth.reachable
                ? 'Сервер 3D подключён — доступна сборка .glb (очередь 1 GPU)'
                : 'Локальный автономный режим — мгновенное сохранение в 2.5D'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
