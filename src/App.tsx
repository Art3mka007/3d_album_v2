/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { AddObjectModal } from './components/AddObjectModal';
import { AuthModal } from './components/AuthModal';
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
  AuthSession,
  CapturedDraft,
  CapturedViewFrame,
  ReconstructionJob,
  ReconstructionQualityPreset,
  ServerHealthInfo,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  UserProfile,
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
  fetchCurrentUser,
  fetchJobStatus,
  fetchServerItems,
  fetchSupportTicketsFromServer,
  getStoredAuthSession,
  logoutUser,
  respondSupportTicketOnServer,
  submitReconstructionJob,
  submitSupportTicketToServer,
  syncCreateLocalItemOnServer,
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
  { stage: 'reconstructing', progress: 74, label: 'A3: Фотограмметрия Meshroom / Visual Hull...' },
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
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(
    () => getStoredAuthSession()?.user ?? null,
  );
  const [serverHealth, setServerHealth] = useState<ServerHealthInfo>(DEFAULT_HEALTH);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [jobsById, setJobsById] = useState<Record<string, ReconstructionJob>>({});
  const [activeProcessingItemId, setActiveProcessingItemId] = useState<string | null>(null);
  const [readyToast, setReadyToast] = useState<{ itemId: string; title: string } | null>(null);

  const syncFromServer = useCallback(async () => {
    const [verifiedUser, serverItems, serverTickets] = await Promise.all([
      fetchCurrentUser(),
      fetchServerItems(),
      fetchSupportTicketsFromServer(),
    ]);
    if (verifiedUser) {
      setCurrentUser(verifiedUser);
    }
    if (serverItems && serverItems.length > 0) {
      setItems((prev) => {
        const byId = new Map<string, AlbumItem>();
        for (const item of prev) {
          byId.set(item.id, item);
        }
        for (const srv of serverItems) {
          const existing = byId.get(srv.id);
          byId.set(srv.id, existing ? { ...existing, ...srv } : srv);
        }
        return Array.from(byId.values()).sort((a, b) =>
          b.createdAt.localeCompare(a.createdAt),
        );
      });
    }
    if (serverTickets) {
      setTickets(serverTickets);
    }
  }, []);

  const refreshHealth = useCallback(async () => {
    const info = await checkServerHealth();
    setServerHealth(info);
    if (info.reachable) {
      await syncFromServer();
    }
  }, [syncFromServer]);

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

                // Upgrade 2.5D frames with server-cleaned GrabCut/rembg transparent PNGs
                let upgradedViews = item.views;
                let upgradedCover = item.coverUrl;
                if (remoteJob.cutoutUrls && remoteJob.cutoutUrls.length > 0) {
                  upgradedViews = item.views.map((v, idx) => ({
                    ...v,
                    dataUrl: remoteJob.cutoutUrls![idx] ?? v.dataUrl,
                  }));
                  upgradedCover = remoteJob.cutoutUrls[0] || upgradedCover;
                }

                const nextItem: AlbumItem = {
                  ...item,
                  status: nextStatus,
                  glbUrl: remoteJob.glbUrl ?? item.glbUrl,
                  views: upgradedViews,
                  coverUrl: upgradedCover,
                  serverCutoutApplied: Boolean(remoteJob.cutoutUrls?.length) || item.serverCutoutApplied,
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
    rawViews: CapturedViewFrame[];
    coverUrl: string;
    accentHex: string;
    targetMode: SaveTargetMode;
    qualityPreset: ReconstructionQualityPreset;
    serverCutoutApplied: boolean;
  }) => {
    if (!draft) return;

    const itemId = `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (form.targetMode === 'local_25d') {
      const synced =
        serverHealth.reachable && currentUser
          ? await syncCreateLocalItemOnServer({
              itemId,
              title: form.title,
              note: form.note,
              accentHex: form.accentHex,
              source: draft.source,
              frameDataUrls: form.views.map((v) => v.dataUrl),
            })
          : false;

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
        syncedWithServer: synced,
      });
      newItem.ownerId = synced ? currentUser?.id : undefined;
      newItem.serverCutoutApplied = form.serverCutoutApplied;
      setItems((prev) => [newItem, ...prev]);
      await dbPutItem(newItem);
      setDraft(null);
      setScreen('gallery');
      return;
    }

    if (serverHealth.reachable) {
      try {
        const { job } = await submitReconstructionJob({
          itemId,
          title: form.title,
          note: form.note,
          accentHex: form.accentHex,
          source: draft.source,
          qualityPreset: form.qualityPreset,
          videoFile: draft.rawVideoFile,
          photoFiles: draft.rawPhotoFiles,
          // Send raw unmangled frames so server GrabCut + Visual Hull runs at full fidelity
          frameDataUrls: form.rawViews.map((v) => v.dataUrl),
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
        newItem.ownerId = currentUser?.id;
        newItem.serverCutoutApplied = form.serverCutoutApplied;
        setItems((prev) => [newItem, ...prev]);
        setJobsById((prev) => ({ ...prev, [job.id]: job }));
        await dbPutItem(newItem);
        setActiveProcessingItemId(newItem.id);
        setDraft(null);
        setScreen('processing');
        return;
      } catch {
        // Fall through to demo simulation if request fails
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

  const handleReconstructExistingItem = async (item: AlbumItem) => {
    if (!serverHealth.reachable) return;
    const { job } = await submitReconstructionJob({
      itemId: item.id,
      title: item.title,
      note: item.note,
      accentHex: item.accentHex ?? '#D96B43',
      source: item.source,
      frameDataUrls: item.views.map((v) => v.dataUrl),
    });
    const updated: AlbumItem = {
      ...item,
      status: 'processing',
      jobId: job.id,
      pipelineStage: job.stage,
      processingProgress: job.progress,
      syncedWithServer: true,
    };
    setItems((prev) => prev.map((it) => (it.id === item.id ? updated : it)));
    setJobsById((prev) => ({ ...prev, [job.id]: job }));
    await dbPutItem(updated);
    setActiveProcessingItemId(item.id);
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

  const handleSpecialistRespond = async (
    ticketId: string,
    payload: { status: SupportTicketStatus; response: string },
  ) => {
    const updated = await respondSupportTicketOnServer(ticketId, payload);
    if (updated) {
      setTickets((prev) => prev.map((t) => (t.id === ticketId ? updated : t)));
      await dbPutSupportTicket(updated);
    }
  };

  const handleAuthenticated = async (session: AuthSession) => {
    setCurrentUser(session.user);
    await syncFromServer();
  };

  const handleLogout = () => {
    logoutUser();
    setCurrentUser(null);
    // Keep only local/seed items in view after logging out of server profile
    setItems((prev) => prev.filter((item) => !item.ownerId));
  };

  const handleAccountDeleted = async () => {
    const toRemove = items.filter((item) => item.ownerId || item.syncedWithServer);
    for (const item of toRemove) {
      await dbDeleteItem(item.id);
    }
    setCurrentUser(null);
    setTickets([]);
    setItems((prev) => prev.filter((item) => !item.ownerId && !item.syncedWithServer));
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
          currentUser={currentUser}
          openTicketCount={openTicketCount}
          onSearchChange={setSearchQuery}
          onSelectItem={(item) => {
            setSelectedItemId(item.id);
            setScreen('viewer');
          }}
          onOpenCapture={() => setAddModalOpen(true)}
          onOpenSupport={() => setSupportModalOpen(true)}
          onOpenServerStatus={() => setServerModalOpen(true)}
          onOpenAuth={() => setAuthModalOpen(true)}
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
          serverReachable={serverHealth.reachable}
          onBack={() => {
            setSelectedItemId(null);
            setScreen('gallery');
          }}
          onDelete={handleDeleteItem}
          onUpdateItem={handleUpdateItem}
          onReconstruct3D={handleReconstructExistingItem}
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

      <AuthModal
        isOpen={authModalOpen}
        currentUser={currentUser}
        serverReachable={serverHealth.reachable}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
        onLogout={handleLogout}
        onAccountDeleted={handleAccountDeleted}
      />

      <SupportModal
        isOpen={supportModalOpen}
        items={items}
        tickets={tickets}
        currentUser={currentUser}
        serverReachable={serverHealth.reachable}
        onClose={() => setSupportModalOpen(false)}
        onSubmitTicket={handleSubmitTicket}
        onSpecialistRespond={handleSpecialistRespond}
      />

      <ServerStatusModal
        isOpen={serverModalOpen}
        health={serverHealth}
        onClose={() => setServerModalOpen(false)}
        onRefreshHealth={refreshHealth}
      />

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
