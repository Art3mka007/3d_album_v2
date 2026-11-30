import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  RefreshCw,
} from 'lucide-react';
import type { AlbumItem, PipelineStage, ReconstructionJob } from '../types/album';

interface ProcessingScreenProps {
  item: AlbumItem;
  job: ReconstructionJob;
  onBackToGallery: () => void;
  onOpenViewer: () => void;
  onReshoot: () => void;
}

const PIPELINE_STEPS: Array<{
  stage: PipelineStage;
  code: string;
  title: string;
  subtitle: string;
}> = [
  {
    stage: 'extracting_frames',
    code: 'A1',
    title: 'Извлечение и проверка кадров',
    subtitle: 'FFmpeg декодирование, контроль длительности и присутствия объекта',
  },
  {
    stage: 'filtering_quality',
    code: 'A2',
    title: 'Фильтрация по резкости',
    subtitle: 'OpenCV отбор смазанных кадров и выпуск паспорта набора',
  },
  {
    stage: 'reconstructing',
    code: 'A3',
    title: 'Фотограмметрия 3D-сетки',
    subtitle: 'Meshroom (AliceVision GPU): SfM-камеры, плотное облако и OBJ',
  },
  {
    stage: 'optimizing_glb',
    code: 'A4',
    title: 'Оптимизация и экспорт .glb',
    subtitle: 'Blender headless: очистка шума, упрощение сетки и упаковка текстур',
  },
];

const STAGE_ORDER: PipelineStage[] = [
  'queued',
  'extracting_frames',
  'filtering_quality',
  'reconstructing',
  'optimizing_glb',
  'completed',
];

export const ProcessingScreen: React.FC<ProcessingScreenProps> = ({
  item,
  job,
  onBackToGallery,
  onOpenViewer,
  onReshoot,
}) => {
  const currentIdx = STAGE_ORDER.indexOf(job.stage);
  const isReshoot = job.stage === 'needs_reshoot';
  const isFailed = job.stage === 'failed';
  const isDone = job.stage === 'completed';

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-12 text-[#231E1A]">
      <header className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 pt-5 pb-3 sm:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToGallery}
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
              {item.title}
            </h1>
            <p className="text-xs text-[#6E645B]">
              {job.isDemoSimulation
                ? 'Демонстрация серверного конвейера (A1–A4)'
                : 'Серверная очередь реконструкции (1 GPU)'}
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 pt-2 sm:px-6">
        <section className="rounded-3xl bg-white p-6 shadow-[0_8px_30px_rgba(35,30,26,0.06)]">
          {/* Progress header */}
          <div className="flex flex-col items-center text-center">
            {isReshoot || isFailed ? (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#B84A32]">
                <AlertTriangle className="h-8 w-8" aria-hidden="true" />
              </div>
            ) : isDone ? (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#EEF5E9] text-[#6F8B58]">
                <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
              </div>
            ) : (
              <div className="relative flex h-24 w-24 items-center justify-center">
                <svg
                  className="h-24 w-24 animate-spin"
                  style={{ animationDuration: '2.4s' }}
                  viewBox="0 0 96 96"
                  aria-hidden="true"
                >
                  <circle cx="48" cy="48" r="40" fill="none" stroke="#EFE8DE" strokeWidth="5" />
                  <circle
                    cx="48"
                    cy="48"
                    r="40"
                    fill="none"
                    stroke="#D96B43"
                    strokeWidth="5"
                    strokeLinecap="round"
                    strokeDasharray="160 260"
                  />
                </svg>
                <span className="absolute text-sm font-bold tabular-nums text-[#231E1A]">
                  {job.progress}%
                </span>
              </div>
            )}

            <h2 className="mt-4 text-lg font-bold text-[#231E1A]">
              {isReshoot
                ? 'Требуется пересъёмка материала'
                : isFailed
                  ? 'Ошибка обработки задания'
                  : isDone
                    ? '3D-модель GLB готова'
                    : job.stageLabel}
            </h2>

            {job.stage === 'queued' && (
              <p className="mt-1 inline-flex items-center gap-1.5 rounded-xl bg-[#FAF8F5] px-3 py-1 text-xs font-medium text-[#5E544C]">
                <Clock className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
                <span>
                  Позиция в однопоточной очереди GPU: {Math.max(1, job.queuePosition)}
                </span>
              </p>
            )}

            {!isReshoot && !isFailed && (
              <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#F3EDE4]">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isDone ? 'bg-[#6F8B58]' : 'bg-[#D96B43]'
                  }`}
                  style={{ width: `${job.progress}%` }}
                />
              </div>
            )}
          </div>

          {/* Pipeline A1..A4 timeline */}
          <div className="mt-6 space-y-2.5">
            {PIPELINE_STEPS.map((step) => {
              const stepIdx = STAGE_ORDER.indexOf(step.stage);
              const stepDone = isDone || (currentIdx > stepIdx && !isReshoot && !isFailed);
              const stepActive = job.stage === step.stage;

              return (
                <div
                  key={step.stage}
                  className={`flex items-start gap-3 rounded-2xl border p-3.5 transition-colors ${
                    stepActive
                      ? 'border-[#D96B43] bg-[#FDF6F3]'
                      : stepDone
                        ? 'border-[#CFE0C2] bg-[#F5F9F2]'
                        : 'border-[#EFE8DE] bg-[#FAF8F5]/60'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${
                      stepDone
                        ? 'bg-[#6F8B58] text-white'
                        : stepActive
                          ? 'bg-[#D96B43] text-white'
                          : 'bg-[#E6DFD5] text-[#5E544C]'
                    }`}
                  >
                    {stepDone ? '✓' : step.code}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-[#231E1A]">{step.title}</span>
                      {stepActive && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D96B43]">
                          <Cpu className="h-3 w-3" aria-hidden="true" />
                          <span>Выполняется</span>
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-[#6E645B]">{step.subtitle}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Quality remarks if needs_reshoot */}
          {(isReshoot || isFailed) && (
            <div className="mt-5 rounded-2xl border border-[#E7B5A7] bg-[#FDF0EC] p-4">
              <h3 className="text-sm font-bold text-[#A63A22]">
                {isReshoot ? 'Замечания к исходной съёмке' : 'Подробности ошибки'}
              </h3>
              {job.errorMessage && (
                <p className="mt-1 text-xs text-[#5E544C]">{job.errorMessage}</p>
              )}
              {job.issues.length > 0 && (
                <ul className="mt-2 space-y-1.5 text-xs text-[#231E1A]">
                  {job.issues.map((issue, idx) => (
                    <li key={idx}>
                      • <strong>{issue.message}</strong> {issue.recommendation}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Actions */}
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
            {isDone && (
              <button
                type="button"
                onClick={onOpenViewer}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#D96B43] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#C25832]"
              >
                <Box className="h-4 w-4" aria-hidden="true" />
                <span>Открыть 3D-модель</span>
              </button>
            )}

            {(isReshoot || isFailed) && (
              <button
                type="button"
                onClick={onReshoot}
                className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl bg-[#D96B43] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#C25832]"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Повторить съёмку</span>
              </button>
            )}

            <button
              type="button"
              onClick={onBackToGallery}
              className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] px-5 py-2.5 text-sm font-semibold text-[#231E1A] transition-colors hover:bg-[#F3EDE4]"
            >
              <Layers className="h-4 w-4" aria-hidden="true" />
              <span>В альбом (работа идёт в фоне)</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
