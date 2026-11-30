/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { AddObjectModal } from './components/AddObjectModal';
import { CaptureScreen } from './components/CaptureScreen';
import { GalleryScreen } from './components/GalleryScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProcessingScreen } from './components/ProcessingScreen';
import { SaveScreen, type SaveTargetMode } from './components/SaveScreen';
import { ServerStatusModal } from './components/ServerStatusModal';
import { SupportModal } from './components/SupportModal';
import { ViewerScreen } from './components/ViewerScreen';
import type {
  AlbumItem,
  AppScreen,
  CapturedDraft,
  CapturedViewFrame,
  ReconstructionJob,
  ServerHealthInfo,
  SupportTicket,
  SupportTicketCategory,
} from './types/album';
import {
  SEED_TEMPLATES,
  createAlbumItem,
  deleteAlbumItem,
  filterAlbumItems,
  updateAlbumItemMetadata,
} from './utils/albumStorage';
import {
  checkServerHealth,
  fetchJobStatus,
  fetchSupportTicketsFromServer,
  submitReconstructionJob,
  submitSupportTicketToServer,
  syncDeleteItemOnServer,
  syncUpdateItemOnServer,
} from './utils/apiClient';
import {
  dbDeleteItem,
  dbGetAllItems,
  dbGetSupportTickets,
  dbPutItem,
  dbPutManyItems,
  dbPutSupportTicket,
} from './utils/db';
import { generateSeedItemViews } from './utils/demoStudio';

const DEFAULT_HEALTH: ServerHealthInfo = {
  reachable: false,
  status: 'checking',
  singleWorker: true,
  queueLength: 0,
  activeJobId: null,
  pipelineMode: 'local_fallback',
  gpuAvailable: false,
  checkedAt: '',
};

const DEMO_PIPELINE_STAGES: Array<{
  stage: ReconstructionJob['stage'];
  progress: number;
  label: string;
}> = [
  { stage: 'extracting_frames', progress: 22, label: 'A1: Извлечение и проверка кадров...' },
  { stage: 'filtering_quality', progress: 46, label: 'A2: Фильтрация резкости OpenCV...' },
  { stage: 'reconstructing', progress: 74, label: 'A3: Фотограмметрия Meshroom (GPU)...' },
  { stage: 'optimizing_glb', progress: 92, label: 'A4: Оптимизация сетки и экспорт .glb...' },
  { stage: 'completed', progress: 100, label: 'Модель готова к просмотру!' },
];

export default function App() {
  const [items, setItems] = useState<AlbumItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [screen, setScreen] = useState<AppScreen>('gallery');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [streamPromise, setStreamPromise] = useState<Promise<MediaStream> | null>(null);
  const [draft, setDraft] = useState<CapturedDraft | null>(null);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);

  const [serverHealth, setServerHealth] = useState<ServerHealthInfo>(DEFAULT_HEALTH);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [jobsById, setJobsById] = useState<Record<string, ReconstructionJob>>({});
  const [activeProcessingItemId, setActiveProcessingItemId] = useState<string | null>(null);
  const [readyToast, setReadyToast] = useState<{ itemId: string; title: string } | null>(null);

  const refreshHealth = useCallback(async () => {
    const info = await checkServerHealth();
    setServerHealth(info);
    if (info.reachable) {
      const serverTickets = await fetchSupportTicketsFromServer();
      if (serverTickets) {
        setTickets(serverTickets);
      }
    }
  }, []);

  // Load items & tickets from IndexedDB; check backend health
  useEffect(() => {
    let cancelled = false;

    async function initApp() {
      const [existingItems, localTickets] = await Promise.all([
        dbGetAllItems(),
        dbGetSupportTickets(),
      ]);
      if (cancelled) return;

      if (existingItems.length > 0) {
        setItems(existingItems);
      } else {
        const seeded: AlbumItem[] = SEED_TEMPLATES.map((tpl) => {
          const views = generateSeedItemViews(tpl.id);
          return {
            ...tpl,
            coverUrl: views[0]?.dataUrl ?? '',
            views,
          };
        });
        await dbPutManyItems(seeded);
        if (cancelled) return;
        setItems(seeded);
      }

      setTickets(localTickets);
      setIsLoaded(true);
      refreshHealth();
    }

    initApp();
    return () => {
      cancelled = true;
    };
  }, [refreshHealth]);

  // Poll active server jobs and advance demo pipeline simulations
  useEffect(() => {
    const activeJobs = Object.values(jobsById).filter(
      (job) =>
        job.stage !== 'completed' &&
        job.stage !== 'needs_reshoot' &&
        job.stage !== 'failed',
    );
    if (activeJobs.length === 0) return;

    const timer = window.setInterval(async () => {
      for (const job of activeJobs) {
        if (job.isDemoSimulation) {
          const nextStep =
            DEMO_PIPELINE_STAGES.find((s) => s.progress > job.progress) ??
            DEMO_PIPELINE_STAGES[DEMO_PIPELINE_STAGES.length - 1];
          const updatedJob: ReconstructionJob = {
            ...job,
            stage: nextStep.stage,
            progress: nextStep.progress,
            stageLabel: nextStep.label,
            updatedAt: new Date().toISOString(),
          };
          setJobsById((prev) => ({ ...prev, [job.id]: updatedJob }));

          setItems((prev) =>
            prev.map((item) => {
              if (item.id !== job.itemId) return item;
              const nextItem: AlbumItem = {
                ...item,
                status: nextStep.stage === 'completed' ? 'local_25d' : 'processing',
                pipelineStage: nextStep.stage,
                processingProgress: nextStep.progress,
              };
              dbPutItem(nextItem);
              if (nextStep.stage === 'completed') {
                setReadyToast({ itemId: item.id, title: item.title });
              }
              return nextItem;
            }),
          );
        } else {
          try {
            const remoteJob = await fetchJobStatus(job.id);
            setJobsById((prev) => ({ ...prev, [job.id]: remoteJob }));

            setItems((prev) =>
              prev.map((item) => {
                if (item.id !== remoteJob.itemId) return item;
                const nextStatus: AlbumItem['status'] =
                  remoteJob.stage === 'completed'
                    ? 'ready_3d'
                    : remoteJob.stage === 'needs_reshoot' || remoteJob.stage === 'failed'
                      ? 'needs_reshoot'
                      : 'processing';
                const nextItem: AlbumItem = {
                  ...item,
                  status: nextStatus,
                  glbUrl: remoteJob.glbUrl ?? item.glbUrl,
                  pipelineStage: remoteJob.stage,
                  processingProgress: remoteJob.progress,
                  qualityIssues:
                    remoteJob.issues.length > 0 ? remoteJob.issues : item.qualityIssues,
                };
                dbPutItem(nextItem);
                if (remoteJob.stage === 'completed' && item.status !== 'ready_3d') {
                  setReadyToast({ itemId: item.id, title: item.title });
                }
                return nextItem;
              }),
            );
          } catch {
            // Keep polling on transient network hiccup
          }
        }
      }
    }, 1300);

    return () => window.clearInterval(timer);
  }, [jobsById]);

  const filteredItems = useMemo(
    () => filterAlbumItems(items, searchQuery),
    [items, searchQuery],
  );

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId],
  );

  const activeProcessingItem = useMemo(
    () => items.find((item) => item.id === activeProcessingItemId) ?? null,
    [items, activeProcessingItemId],
  );

  const activeProcessingJob = useMemo(() => {
    if (!activeProcessingItem?.jobId) return null;
    return jobsById[activeProcessingItem.jobId] ?? null;
  }, [activeProcessingItem, jobsById]);

  const openTicketCount = useMemo(
    () => tickets.filter((t) => t.status !== 'resolved').length,
    [tickets],
  );

  // Trigger getUserMedia directly inside user's click handler
  const handleStartGuidedCapture = () => {
    setAddModalOpen(false);
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      const promise = navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      setStreamPromise(promise);
    } else {
      setStreamPromise(null);
    }
    setScreen('capture');
  };

  const handleCaptureComplete = (captured: CapturedDraft) => {
    setDraft(captured);
    setStreamPromise(null);
    setScreen('save');
  };

  const handleSaveItem = async (form: {
    title: string;
    note: string;
    views: CapturedViewFrame[];
    coverUrl: string;
    accentHex: string;
    targetMode: SaveTargetMode;
  }) => {
    if (!draft) return;

    const itemId = `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (form.targetMode === 'local_25d') {
      const newItem = createAlbumItem({
        id: itemId,
        title: form.title,
        note: form.note,
        views: form.views,
        coverUrl: form.coverUrl,
        source: draft.source,
        accentHex: form.accentHex,
        status: 'local_25d',
        qualityIssues: draft.qualityReport?.issues,
      });
      setItems((prev) => [newItem, ...prev]);
      await dbPutItem(newItem);
      setDraft(null);
      setScreen('gallery');
      return;
    }

    // Server 3D reconstruction (with automatic demo pipeline simulation if offline)
    if (serverHealth.reachable) {
      try {
        const { job } = await submitReconstructionJob({
          itemId,
          title: form.title,
          note: form.note,
          accentHex: form.accentHex,
          source: draft.source,
          videoFile: draft.rawVideoFile,
          photoFiles: draft.rawPhotoFiles,
          frameDataUrls: form.views.map((v) => v.dataUrl),
        });
        const newItem = createAlbumItem({
          id: itemId,
          title: form.title,
          note: form.note,
          views: form.views,
          coverUrl: form.coverUrl,
          source: draft.source,
          accentHex: form.accentHex,
          status: 'processing',
          jobId: job.id,
          pipelineStage: job.stage,
          processingProgress: job.progress,
          syncedWithServer: true,
        });
        setItems((prev) => [newItem, ...prev]);
        setJobsById((prev) => ({ ...prev, [job.id]: job }));
        await dbPutItem(newItem);
        setActiveProcessingItemId(newItem.id);
        setDraft(null);
        setScreen('processing');
        return;
      } catch {
        // Fall through to demo simulation / local fallback if server request failed
      }
    }

    const simJobId = `sim-${Date.now()}`;
    const simJob: ReconstructionJob = {
      id: simJobId,
      itemId,
      stage: 'queued',
      progress: 8,
      queuePosition: 1,
      stageLabel: 'Постановка в однопоточную очередь (демо)...',
      issues: [],
      updatedAt: new Date().toISOString(),
      isDemoSimulation: true,
    };
    const newItem = createAlbumItem({
      id: itemId,
      title: form.title,
      note: form.note,
      views: form.views,
      coverUrl: form.coverUrl,
      source: draft.source,
      accentHex: form.accentHex,
      status: 'processing',
      jobId: simJobId,
      pipelineStage: 'queued',
      processingProgress: 8,
    });

    setItems((prev) => [newItem, ...prev]);
    setJobsById((prev) => ({ ...prev, [simJobId]: simJob }));
    await dbPutItem(newItem);
    setActiveProcessingItemId(newItem.id);
    setDraft(null);
    setScreen('processing');
  };

  const handleUpdateItem = async (
    id: string,
    patch: { title: string; note: string; accentHex: string },
  ) => {
    let updatedItem: AlbumItem | undefined;
    setItems((prev) => {
      const next = updateAlbumItemMetadata(prev, id, patch);
      updatedItem = next.find((item) => item.id === id);
      return next;
    });
    if (updatedItem) {
      await dbPutItem(updatedItem);
      if (serverHealth.reachable && updatedItem.syncedWithServer) {
        syncUpdateItemOnServer(id, patch);
      }
    }
  };

  const handleDeleteItem = async (id: string) => {
    const target = items.find((i) => i.id === id);
    setItems((prev) => deleteAlbumItem(prev, id));
    await dbDeleteItem(id);
    if (serverHealth.reachable && target?.syncedWithServer) {
      syncDeleteItemOnServer(id);
    }
    setSelectedItemId(null);
    setScreen('gallery');
  };

  const handleSubmitTicket = async (payload: {
    subject: string;
    category: SupportTicketCategory;
    message: string;
    itemId?: string;
    itemTitle?: string;
  }) => {
    const serverTicket = serverHealth.reachable
      ? await submitSupportTicketToServer(payload)
      : null;

    const ticket: SupportTicket = serverTicket ?? {
      id: `ticket-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      subject: payload.subject,
      category: payload.category,
      message: payload.message,
      itemId: payload.itemId,
      itemTitle: payload.itemTitle,
      status: 'open',
      response:
        'Заявка сохранена локально. При подключении к серверу специалист поддержки рассмотрит её по регламенту A6.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      syncedWithServer: false,
    };

    setTickets((prev) => [ticket, ...prev]);
    await dbPutSupportTicket(ticket);
  };

  if (!isLoaded) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] px-6 text-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-[#E6DFD5] border-t-[#D96B43]" />
        <h1
          className="mt-4 text-lg font-bold text-[#231E1A]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          3D-Альбом
        </h1>
        <p className="mt-1 text-xs text-[#6E645B]">Загрузка локальной коллекции...</p>
      </div>
    );
  }

  return (
    <>
      {screen === 'gallery' && (
        <GalleryScreen
          items={filteredItems}
          totalCount={items.length}
          searchQuery={searchQuery}
          serverHealth={serverHealth}
          openTicketCount={openTicketCount}
          onSearchChange={setSearchQuery}
          onSelectItem={(item) => {
            setSelectedItemId(item.id);
            setScreen('viewer');
          }}
          onOpenCapture={() => setAddModalOpen(true)}
          onOpenSupport={() => setSupportModalOpen(true)}
          onOpenServerStatus={() => setServerModalOpen(true)}
        />
      )}

      {screen === 'capture' && (
        <CaptureScreen
          initialStreamPromise={streamPromise}
          onCancel={() => {
            setStreamPromise(null);
            setScreen('gallery');
          }}
          onComplete={handleCaptureComplete}
        />
      )}

      {screen === 'save' && draft && (
        <SaveScreen
          draft={draft}
          serverHealth={serverHealth}
          onBack={() => {
            setDraft(null);
            setScreen('gallery');
          }}
          onSave={handleSaveItem}
        />
      )}

      {screen === 'processing' && activeProcessingItem && activeProcessingJob && (
        <ProcessingScreen
          item={activeProcessingItem}
          job={activeProcessingJob}
          onBackToGallery={() => {
            setActiveProcessingItemId(null);
            setScreen('gallery');
          }}
          onOpenViewer={() => {
            setSelectedItemId(activeProcessingItem.id);
            setActiveProcessingItemId(null);
            setScreen('viewer');
          }}
          onReshoot={() => {
            setActiveProcessingItemId(null);
            handleStartGuidedCapture();
          }}
        />
      )}

      {screen === 'viewer' && selectedItem && (
        <ViewerScreen
          item={selectedItem}
          onBack={() => {
            setSelectedItemId(null);
            setScreen('gallery');
          }}
          onDelete={handleDeleteItem}
          onUpdateItem={handleUpdateItem}
          onOpenProcessing={
            selectedItem.jobId && jobsById[selectedItem.jobId]
              ? (it) => {
                  setActiveProcessingItemId(it.id);
                  setScreen('processing');
                }
              : undefined
          }
        />
      )}

      <AddObjectModal
        isOpen={addModalOpen}
        serverHealth={serverHealth}
        onClose={() => setAddModalOpen(false)}
        onStartGuidedCapture={handleStartGuidedCapture}
        onMediaPrepared={(preparedDraft) => {
          setAddModalOpen(false);
          setDraft(preparedDraft);
          setScreen('save');
        }}
      />

      <SupportModal
        isOpen={supportModalOpen}
        items={items}
        tickets={tickets}
        serverReachable={serverHealth.reachable}
        onClose={() => setSupportModalOpen(false)}
        onSubmitTicket={handleSubmitTicket}
      />

      <ServerStatusModal
        isOpen={serverModalOpen}
        health={serverHealth}
        onClose={() => setServerModalOpen(false)}
        onRefreshHealth={refreshHealth}
      />

      {/* Notification toast when background 3D reconstruction finishes (IDEF0 A54) */}
      {readyToast && screen === 'gallery' && (
        <div
          role="status"
          className="fixed bottom-6 left-4 z-40 flex max-w-xs items-center gap-3 rounded-2xl bg-[#231E1A] px-4 py-3 text-xs text-white shadow-xl"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-[#86D993]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Модель «{readyToast.title}» готова</div>
            <button
              type="button"
              onClick={() => {
                setSelectedItemId(readyToast.itemId);
                setReadyToast(null);
                setScreen('viewer');
              }}
              className="mt-0.5 font-semibold text-[#E88A66] underline-offset-2 hover:underline"
            >
              Открыть просмотр →
            </button>
          </div>
          <button
            type="button"
            onClick={() => setReadyToast(null)}
            aria-label="Закрыть уведомление"
            className="text-white/70 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <OfflineIndicator />
    </>
  );
}
