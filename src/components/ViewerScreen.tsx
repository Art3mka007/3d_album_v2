import React, { useCallback, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  Glasses,
  Layers,
  MoveHorizontal,
  Pencil,
  RotateCcw,
  Server,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  PODIUM_THEMES,
  type AlbumItem,
  type CameraPreset,
  type LightingPreset,
  type ViewerDisplayMode,
} from '../types/album';
import {
  formatRussianDate,
  getStatusBadgeMeta,
  resolveItemStatus,
} from '../utils/albumStorage';
import { resolveApiAssetUrl } from '../utils/apiClient';
import { ShowcaseStage } from './ShowcaseStage';
import { ViewerCanvas } from '../three/ViewerCanvas';

const ORBIT_PRESETS: Array<{ id: Exclude<CameraPreset, 'top'>; label: string }> = [
  { id: 'front', label: 'Спереди' },
  { id: 'right', label: 'Справа' },
  { id: 'back', label: 'Сзади' },
  { id: 'left', label: 'Слева' },
];

interface ViewerScreenProps {
  item: AlbumItem;
  serverReachable: boolean;
  onBack: () => void;
  onDelete: (id: string) => void;
  onUpdateItem: (
    id: string,
    patch: { title: string; note: string; accentHex: string },
  ) => Promise<void> | void;
  onOpenProcessing?: (item: AlbumItem) => void;
  onReconstruct3D?: (item: AlbumItem) => Promise<void>;
}

export const ViewerScreen: React.FC<ViewerScreenProps> = ({
  item,
  serverReachable,
  onBack,
  onDelete,
  onUpdateItem,
  onOpenProcessing,
  onReconstruct3D,
}) => {
  const status = resolveItemStatus(item);
  const badge = getStatusBadgeMeta(status);
  const hasRealGlb = Boolean(item.glbUrl);
  const isSeedProcedural = item.id.startsWith('seed-');

  const [displayMode, setDisplayMode] = useState<ViewerDisplayMode>(
    status === 'ready_3d' && hasRealGlb ? '3d' : '2.5d',
  );
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [lightingPreset, setLightingPreset] = useState<LightingPreset>('museum');
  const [resetCameraVersion, setResetCameraVersion] = useState(0);
  const [vrStereoMode, setVrStereoMode] = useState(false);
  const [webXrSupported, setWebXrSupported] = useState(false);
  const [webXrActive, setWebXrActive] = useState(false);
  const [webXrRequestVersion, setWebXrRequestVersion] = useState(0);
  const [submitting3d, setSubmitting3d] = useState(false);

  const [sheetExpanded, setSheetExpanded] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(item.title);
  const [editNote, setEditNote] = useState(item.note);
  const [editAccentHex, setEditAccentHex] = useState(item.accentHex ?? PODIUM_THEMES[0].hex);
  const [editError, setEditError] = useState('');

  const [requestedPreset, setRequestedPreset] = useState<CameraPreset>('front');
  const [presetVersion, setPresetVersion] = useState(0);
  const [activePreset, setActivePreset] = useState<CameraPreset | null>('front');
  const [topActive, setTopActive] = useState(false);

  const handleSelectPreset = (preset: CameraPreset) => {
    setRequestedPreset(preset);
    setPresetVersion((v) => v + 1);
  };

  const handleActiveStateChange = useCallback(
    (state: {
      topActive: boolean;
      activeDeg: number;
      activePreset: CameraPreset | null;
    }) => {
      setTopActive(state.topActive);
      setActivePreset(state.activePreset);
    },
    [],
  );

  const handleStartEdit = () => {
    setEditTitle(item.title);
    setEditNote(item.note);
    setEditAccentHex(item.accentHex ?? PODIUM_THEMES[0].hex);
    setEditError('');
    setConfirmDelete(false);
    setIsEditing(true);
    setSheetExpanded(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) {
      setEditError('Название вещи не может быть пустым');
      return;
    }
    await onUpdateItem(item.id, {
      title: editTitle.trim(),
      note: editNote.trim(),
      accentHex: editAccentHex,
    });
    setIsEditing(false);
  };

  const handleVrClick = () => {
    if (displayMode !== '3d') {
      setDisplayMode('3d');
    }
    if (webXrSupported) {
      setWebXrRequestVersion((v) => v + 1);
    } else {
      setVrStereoMode((v) => !v);
    }
  };

  const handleTrigger3D = async () => {
    if (!onReconstruct3D || submitting3d) return;
    setSubmitting3d(true);
    try {
      await onReconstruct3D(item);
    } finally {
      setSubmitting3d(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#F3EDE4] text-[#231E1A]">
      {/* Top Bar */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-2 px-4 pt-4">
        <button
          type="button"
          onClick={onBack}
          aria-label="Вернуться в альбом"
          className="flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl bg-white px-3.5 py-2 text-sm font-medium text-[#231E1A] shadow-sm transition-colors hover:bg-[#FAF8F5]"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Назад</span>
        </button>

        {/* 2.5D / 3D Mode Switcher */}
        <div
          role="group"
          aria-label="Режим просмотра"
          className="flex items-center rounded-2xl bg-white p-1 shadow-sm"
        >
          <button
            type="button"
            onClick={() => {
              setDisplayMode('2.5d');
              setVrStereoMode(false);
            }}
            data-testid="viewer-mode-25d"
            aria-pressed={displayMode === '2.5d'}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-semibold transition-colors ${
              displayMode === '2.5d'
                ? 'bg-[#D96B43] text-white'
                : 'text-[#5E544C] hover:bg-[#FAF8F5]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" aria-hidden="true" />
            <span>2.5D</span>
          </button>
          <button
            type="button"
            onClick={() => setDisplayMode('3d')}
            data-testid="viewer-mode-3d"
            aria-pressed={displayMode === '3d'}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-3 py-1 text-xs font-semibold transition-colors ${
              displayMode === '3d'
                ? 'bg-[#231E1A] text-white'
                : 'text-[#5E544C] hover:bg-[#FAF8F5]'
            }`}
          >
            <Box className="h-3.5 w-3.5" aria-hidden="true" />
            <span>3D {hasRealGlb ? 'GLB' : ''}</span>
          </button>
        </div>

        {/* 3D Controls: Reset Camera + Lighting + Gyroscope + VR/WebXR */}
        <div className="flex items-center gap-1.5">
          {displayMode === '3d' && (hasRealGlb || isSeedProcedural) && (
            <>
              <button
                type="button"
                onClick={() => setResetCameraVersion((v) => v + 1)}
                title="Сбросить ракурс камеры"
                aria-label="Сбросить ракурс камеры"
                className="flex min-h-[40px] items-center gap-1 rounded-2xl bg-white px-2.5 py-1.5 text-xs font-semibold text-[#5E544C] shadow-sm transition-colors hover:bg-[#FAF8F5]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() =>
                  setLightingPreset((prev) => (prev === 'museum' ? 'bright' : 'museum'))
                }
                title={lightingPreset === 'museum' ? 'Тёплый свет музея' : 'Яркий студийный свет'}
                aria-label="Переключить студийное освещение"
                className={`flex min-h-[40px] items-center gap-1 rounded-2xl px-2.5 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
                  lightingPreset === 'bright'
                    ? 'bg-[#C9965B] text-white'
                    : 'bg-white text-[#5E544C] hover:bg-[#FAF8F5]'
                }`}
              >
                <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setGyroEnabled((v) => !v)}
                aria-pressed={gyroEnabled}
                title="Управление наклоном устройства"
                className={`flex min-h-[40px] items-center gap-1.5 rounded-2xl px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
                  gyroEnabled
                    ? 'bg-[#6F8B58] text-white'
                    : 'bg-white text-[#5E544C] hover:bg-[#FAF8F5]'
                }`}
              >
                <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Гироскоп</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleVrClick}
            data-testid="viewer-vr-btn"
            aria-pressed={vrStereoMode || webXrActive}
            title={
              webXrSupported
                ? 'Открыть в VR-шлеме (WebXR)'
                : 'Стерео-режим VR (Cardboard / предпросмотр)'
            }
            className={`flex min-h-[40px] items-center gap-1.5 rounded-2xl px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors ${
              vrStereoMode || webXrActive
                ? 'bg-[#D96B43] text-white'
                : 'bg-white text-[#231E1A] hover:bg-[#FAF8F5]'
            }`}
          >
            <Glasses className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{webXrSupported ? 'WebXR' : 'VR'}</span>
          </button>
        </div>
      </header>

      {/* Main Stage: 2.5D Podium OR Three.js 3D / GLB Canvas */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-1">
        {displayMode === '2.5d' ? (
          <ShowcaseStage
            item={item}
            requestedPreset={requestedPreset}
            presetVersion={presetVersion}
            onActiveStateChange={handleActiveStateChange}
          />
        ) : !hasRealGlb && !isSeedProcedural ? (
          <div className="flex h-full w-full items-center justify-center px-4">
            <div className="max-w-sm rounded-3xl border border-[#E6DFD5] bg-white p-6 text-center shadow-lg">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#D96B43]">
                <Box className="h-7 w-7" aria-hidden="true" />
              </div>
              <h2 className="mt-3 text-base font-bold text-[#231E1A]">
                3D-модель (.glb) ещё не построена
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-[#6E645B]">
                Эта карточка сохранена как локальная 2.5D-витрина. Чтобы получить объёмную 3D-модель, запустите серверную реконструкцию по вашим ракурсам.
              </p>
              <div className="mt-4 flex flex-col gap-2">
                {serverReachable && onReconstruct3D ? (
                  <button
                    type="button"
                    disabled={submitting3d}
                    onClick={handleTrigger3D}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-[#D96B43] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C25832] disabled:opacity-60"
                  >
                    <Server className="h-4 w-4" aria-hidden="true" />
                    <span>{submitting3d ? 'Отправка на сервер...' : 'Построить 3D-модель (.glb)'}</span>
                  </button>
                ) : (
                  <p className="rounded-xl bg-[#FAF8F5] px-3 py-2 text-[11px] text-[#8B7F74]">
                    Подключите локальный сервер 3D-обработки в настройках галереи.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => setDisplayMode('2.5d')}
                  className="inline-flex min-h-[40px] items-center justify-center rounded-2xl bg-[#F3EDE4] px-4 py-2 text-xs font-semibold text-[#231E1A]"
                >
                  Вернуться к 2.5D-просмотру
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="h-full w-full overflow-hidden rounded-2xl">
            <ViewerCanvas
              item={item}
              gyroEnabled={gyroEnabled}
              vrMode={vrStereoMode}
              lightingPreset={lightingPreset}
              resetCameraVersion={resetCameraVersion}
              webXrRequestVersion={webXrRequestVersion}
              onWebXrSupportChange={setWebXrSupported}
              onWebXrActiveChange={setWebXrActive}
            />
          </div>
        )}
      </div>

      {/* Bottom dock */}
      <div className="relative z-10 mt-auto flex flex-col items-center">
        {displayMode === '2.5d' ? (
          <div className="mb-2.5 flex max-w-[96vw] items-center gap-2">
            <nav
              aria-label="Круговые ракурсы"
              className="flex items-center gap-1 rounded-2xl bg-white p-1 shadow-sm"
            >
              {ORBIT_PRESETS.map((preset) => {
                const active = !topActive && activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    data-testid={`preset-btn-${preset.id}`}
                    aria-pressed={active}
                    className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-xl px-2.5 py-1.5 text-xs font-medium transition-colors sm:px-3.5 ${
                      active
                        ? 'bg-[#D96B43] text-white'
                        : 'text-[#5E544C] hover:bg-[#FAF8F5] hover:text-[#231E1A]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={() => handleSelectPreset('top')}
              data-testid="preset-btn-top"
              aria-pressed={topActive}
              className={`flex min-h-[48px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-2xl px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors ${
                topActive
                  ? 'bg-[#231E1A] text-white'
                  : 'bg-white text-[#231E1A] hover:bg-[#FAF8F5]'
              }`}
            >
              <Layers
                className={`h-3.5 w-3.5 shrink-0 ${topActive ? 'text-[#E88A66]' : 'text-[#D96B43]'}`}
                aria-hidden="true"
              />
              <span>Сверху</span>
            </button>
          </div>
        ) : (
          (hasRealGlb || isSeedProcedural) && (
            <div className="mb-2 flex items-center gap-1.5 rounded-xl bg-white/85 px-3 py-1 text-[11px] font-medium text-[#5E544C] shadow-xs">
              <MoveHorizontal className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
              <span>Вращайте одним пальцем, масштабируйте двумя</span>
            </div>
          )
        )}

        <section
          aria-label="Описание вещи"
          className="w-full max-w-2xl rounded-t-3xl bg-white px-5 pt-2.5 pb-6 shadow-[0_-8px_30px_rgba(35,30,26,0.12)]"
        >
          <button
            type="button"
            onClick={() => setSheetExpanded((v) => !v)}
            aria-expanded={sheetExpanded}
            aria-label={sheetExpanded ? 'Свернуть панель' : 'Развернуть панель'}
            className="mx-auto flex h-8 w-24 items-center justify-center rounded-full text-[#8B7F74] hover:bg-[#FAF8F5]"
          >
            {sheetExpanded ? (
              <ChevronDown className="h-5 w-5" />
            ) : (
              <ChevronUp className="h-5 w-5" />
            )}
          </button>

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1
                  className="truncate text-xl font-bold text-[#231E1A]"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {item.title}
                </h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-0.5 text-[11px] font-semibold ${badge.bgClass} ${badge.textClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                  {badge.label}
                </span>
              </div>
              <p className="mt-0.5 text-xs tabular-nums text-[#8B7F74]">
                {formatRussianDate(item.createdAt)} · {item.views.length} ракурсов ·{' '}
                {displayMode === '3d' ? '3D WebGL-сцена' : '2.5D-витрина'}
              </p>
            </div>

            {!isEditing && (
              <button
                type="button"
                onClick={handleStartEdit}
                data-testid="edit-item-btn"
                aria-label="Редактировать описание карточки"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] text-[#5E544C] transition-colors hover:bg-[#F3EDE4] hover:text-[#231E1A]"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
          </div>

          {sheetExpanded && (
            <div className="mt-3 space-y-4">
              {isEditing ? (
                <form onSubmit={handleSaveEdit} className="space-y-3 rounded-2xl bg-[#FAF8F5] p-3.5">
                  <div>
                    <label htmlFor="edit-item-title" className="block text-xs font-semibold text-[#231E1A]">
                      Название
                    </label>
                    <input
                      id="edit-item-title"
                      type="text"
                      value={editTitle}
                      onChange={(e) => {
                        setEditTitle(e.target.value);
                        if (editError) setEditError('');
                      }}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E6DFD5] bg-white px-3 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="edit-item-note" className="block text-xs font-semibold text-[#231E1A]">
                      Описание / заметка
                    </label>
                    <textarea
                      id="edit-item-note"
                      rows={2}
                      value={editNote}
                      onChange={(e) => setEditNote(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-[#E6DFD5] bg-white px-3 py-2 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-semibold text-[#231E1A]">Оттенок подиума</span>
                    <div className="mt-1.5 flex flex-wrap gap-2">
                      {PODIUM_THEMES.map((opt) => {
                        const active = editAccentHex === opt.hex;
                        return (
                          <button
                            key={opt.hex}
                            type="button"
                            onClick={() => setEditAccentHex(opt.hex)}
                            className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium ${
                              active
                                ? 'border-[#231E1A] bg-white text-[#231E1A]'
                                : 'border-[#E6DFD5] bg-white/70 text-[#6E645B]'
                            }`}
                          >
                            <span
                              className="h-3 w-3 rounded-full"
                              style={{ backgroundColor: opt.hex }}
                            />
                            <span>{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {editError && (
                    <p className="text-xs font-medium text-[#B84A32]">{editError}</p>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setIsEditing(false)}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E6DFD5] bg-white px-3 text-xs font-semibold text-[#231E1A]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Отмена</span>
                    </button>
                    <button
                      type="submit"
                      data-testid="save-edit-item-btn"
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#D96B43] px-3 text-xs font-semibold text-white hover:bg-[#C25832]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Сохранить</span>
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {item.note && (
                    <p className="text-sm leading-relaxed text-[#574E46]">{item.note}</p>
                  )}

                  {status === 'processing' && onOpenProcessing && (
                    <button
                      type="button"
                      onClick={() => onOpenProcessing(item)}
                      className="flex w-full items-center justify-between rounded-2xl border border-[#F0CFC4] bg-[#FDF6F3] px-4 py-2.5 text-xs font-semibold text-[#B6522F]"
                    >
                      <span>Идёт 3D-обработка ({item.processingProgress ?? 10}%)</span>
                      <span>Открыть этапы →</span>
                    </button>
                  )}

                  {item.qualityIssues && item.qualityIssues.length > 0 && (
                    <div className="rounded-2xl border border-[#E6D4B8] bg-[#FCF7EE] p-3 text-xs text-[#5E544C]">
                      <div className="flex items-center gap-1.5 font-semibold text-[#A63A22]">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Замечания к съёмке</span>
                      </div>
                      <ul className="mt-1 space-y-1">
                        {item.qualityIssues.map((q, idx) => (
                          <li key={idx}>• {q.message}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {!confirmDelete ? (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      {hasRealGlb && item.glbUrl && (
                        <a
                          href={resolveApiAssetUrl(item.glbUrl)}
                          download={`${item.title.replace(/[^\wа-яА-ЯёЁ-]+/g, '_') || 'model'}.glb`}
                          className="flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-[#CFE0C2] bg-[#EEF5E9] px-4 py-2.5 text-sm font-medium text-[#3F5A2B] transition-colors hover:bg-[#E1EED8] sm:w-auto"
                        >
                          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Скачать .glb</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(true)}
                        className="flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-[#E6DFD5] bg-[#FAF8F5] px-4 py-2.5 text-sm font-medium text-[#B84A32] transition-colors hover:bg-[#FDF0EC] sm:w-auto"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>Удалить из альбома</span>
                      </button>
                    </div>
                  ) : (
                    <div
                      role="alertdialog"
                      aria-label="Подтверждение удаления"
                      className="rounded-2xl border border-[#F0CFC4] bg-[#FDF6F3] p-3.5"
                    >
                      <p className="text-sm font-medium text-[#231E1A]">
                        Удалить «{item.title}» из альбома?
                      </p>
                      <div className="mt-3 flex gap-2.5">
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(false)}
                          className="min-h-[44px] flex-1 rounded-xl border border-[#E6DFD5] bg-white px-3 py-2 text-sm font-medium text-[#231E1A]"
                        >
                          Отмена
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(item.id)}
                          className="min-h-[44px] flex-1 rounded-xl bg-[#B84A32] px-3 py-2 text-sm font-semibold text-white hover:bg-[#9E3C26]"
                        >
                          Подтвердить
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
