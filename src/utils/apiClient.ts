import type {
  AlbumItem,
  QualityIssue,
  ReconstructionJob,
  ServerHealthInfo,
  SupportTicket,
  SupportTicketCategory,
} from '../types/album';

const STORAGE_URL_KEY = 'album3d_server_url';

function getDefaultBaseUrl(): string {
  const envUrl =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL
      ? String(import.meta.env.VITE_API_URL)
      : '';
  return envUrl.replace(/\/+$/, '');
}

export function getSavedServerUrl(): string {
  if (typeof localStorage !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_URL_KEY);
    if (saved !== null) {
      return saved.replace(/\/+$/, '');
    }
  }
  return getDefaultBaseUrl();
}

export function setSavedServerUrl(url: string): void {
  if (typeof localStorage === 'undefined') return;
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(STORAGE_URL_KEY);
  } else {
    localStorage.setItem(STORAGE_URL_KEY, cleaned);
  }
}

export function resolveApiAssetUrl(pathOrUrl?: string): string | undefined {
  if (!pathOrUrl) return undefined;
  if (/^(https?:|data:|blob:)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  const base = getSavedServerUrl();
  if (!base) return pathOrUrl;
  return `${base}${pathOrUrl.startsWith('/') ? '' : '/'}${pathOrUrl}`;
}

async function fetchJsonWithTimeout<T>(
  path: string,
  init?: RequestInit,
  timeoutMs = 4500,
): Promise<T> {
  const base = getSavedServerUrl();
  const url = `${base}${path}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw new Error(bodyText || `HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkServerHealth(): Promise<ServerHealthInfo> {
  const checkedAt = new Date().toISOString();
  try {
    const data = await fetchJsonWithTimeout<{
      status: string;
      single_worker: boolean;
      queue_length: number;
      active_job_id: string | null;
      pipeline_mode: string;
      gpu_available: boolean;
    }>('/api/health', undefined, 2800);

    return {
      reachable: data.status === 'ok',
      status: data.status,
      singleWorker: Boolean(data.single_worker),
      queueLength: Number(data.queue_length ?? 0),
      activeJobId: data.active_job_id ?? null,
      pipelineMode: data.pipeline_mode ?? 'unknown',
      gpuAvailable: Boolean(data.gpu_available),
      checkedAt,
    };
  } catch {
    return {
      reachable: false,
      status: 'offline',
      singleWorker: true,
      queueLength: 0,
      activeJobId: null,
      pipelineMode: 'local_fallback',
      gpuAvailable: false,
      checkedAt,
    };
  }
}

interface BackendJobDto {
  id: string;
  item_id: string;
  stage: ReconstructionJob['stage'];
  progress: number;
  queue_position: number;
  stage_label: string;
  glb_url?: string | null;
  issues?: QualityIssue[];
  error_message?: string | null;
  updated_at: string;
}

function mapJobDto(dto: BackendJobDto): ReconstructionJob {
  return {
    id: dto.id,
    itemId: dto.item_id,
    stage: dto.stage,
    progress: dto.progress,
    queuePosition: dto.queue_position,
    stageLabel: dto.stage_label,
    glbUrl: resolveApiAssetUrl(dto.glb_url ?? undefined),
    issues: dto.issues ?? [],
    errorMessage: dto.error_message ?? undefined,
    updatedAt: dto.updated_at,
  };
}

export async function submitReconstructionJob(params: {
  itemId: string;
  title: string;
  note: string;
  accentHex: string;
  source: AlbumItem['source'];
  videoFile?: File;
  photoFiles?: File[];
  frameDataUrls?: string[];
}): Promise<{ job: ReconstructionJob; itemId: string }> {
  const form = new FormData();
  form.append('item_id', params.itemId);
  form.append('title', params.title);
  form.append('note', params.note);
  form.append('accent_hex', params.accentHex);
  form.append('source', params.source);

  if (params.videoFile) {
    form.append('video', params.videoFile, params.videoFile.name);
  } else if (params.photoFiles && params.photoFiles.length > 0) {
    for (const file of params.photoFiles) {
      form.append('frames', file, file.name);
    }
  } else if (params.frameDataUrls && params.frameDataUrls.length > 0) {
    for (let i = 0; i < params.frameDataUrls.length; i++) {
      const blob = await dataUrlToBlob(params.frameDataUrls[i]);
      form.append('frames', blob, `frame_${String(i).padStart(2, '0')}.png`);
    }
  }

  const res = await fetchJsonWithTimeout<{ job: BackendJobDto; item_id: string }>(
    '/api/jobs',
    {
      method: 'POST',
      body: form,
    },
    30000,
  );
  return {
    job: mapJobDto(res.job),
    itemId: res.item_id,
  };
}

export async function fetchJobStatus(jobId: string): Promise<ReconstructionJob> {
  const dto = await fetchJsonWithTimeout<BackendJobDto>(`/api/jobs/${encodeURIComponent(jobId)}`);
  return mapJobDto(dto);
}

export async function syncUpdateItemOnServer(
  itemId: string,
  patch: { title: string; note: string; accentHex: string },
): Promise<boolean> {
  try {
    await fetchJsonWithTimeout(`/api/items/${encodeURIComponent(itemId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: patch.title,
        note: patch.note,
        accent_hex: patch.accentHex,
      }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncDeleteItemOnServer(itemId: string): Promise<boolean> {
  try {
    await fetchJsonWithTimeout(`/api/items/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
    return true;
  } catch {
    return false;
  }
}

interface SupportTicketDto {
  id: string;
  subject: string;
  category: SupportTicketCategory;
  message: string;
  item_id?: string | null;
  item_title?: string | null;
  status: SupportTicket['status'];
  response?: string | null;
  created_at: string;
  updated_at: string;
}

function mapTicketDto(dto: SupportTicketDto): SupportTicket {
  return {
    id: dto.id,
    subject: dto.subject,
    category: dto.category,
    message: dto.message,
    itemId: dto.item_id ?? undefined,
    itemTitle: dto.item_title ?? undefined,
    status: dto.status,
    response: dto.response ?? undefined,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    syncedWithServer: true,
  };
}

export async function fetchSupportTicketsFromServer(): Promise<SupportTicket[] | null> {
  try {
    const list = await fetchJsonWithTimeout<SupportTicketDto[]>('/api/support');
    return list.map(mapTicketDto);
  } catch {
    return null;
  }
}

export async function submitSupportTicketToServer(payload: {
  subject: string;
  category: SupportTicketCategory;
  message: string;
  itemId?: string;
  itemTitle?: string;
}): Promise<SupportTicket | null> {
  try {
    const dto = await fetchJsonWithTimeout<SupportTicketDto>('/api/support', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: payload.subject,
        category: payload.category,
        message: payload.message,
        item_id: payload.itemId ?? null,
        item_title: payload.itemTitle ?? null,
      }),
    });
    return mapTicketDto(dto);
  } catch {
    return null;
  }
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return response.blob();
}
