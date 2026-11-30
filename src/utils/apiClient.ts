import {
  CAPTURE_STEPS,
  type AlbumItem,
  type AuthSession,
  type CapturedViewFrame,
  type QualityIssue,
  type ReconstructionJob,
  type ReconstructionQualityPreset,
  type ServerHealthInfo,
  type SupportTicket,
  type SupportTicketCategory,
  type SupportTicketStatus,
  type UserProfile,
} from '../types/album';

const STORAGE_URL_KEY = 'album3d_server_url';
const AUTH_TOKEN_KEY = 'album3d_auth_token';
const AUTH_USER_KEY = 'album3d_auth_user';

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

export function getStoredAuthSession(): AuthSession | null {
  if (typeof localStorage === 'undefined') return null;
  const token = localStorage.getItem(AUTH_TOKEN_KEY);
  const rawUser = localStorage.getItem(AUTH_USER_KEY);
  if (!token || !rawUser) return null;
  try {
    const user = JSON.parse(rawUser) as UserProfile;
    if (!user?.id || !user?.email) return null;
    return { accessToken: token, user };
  } catch {
    return null;
  }
}

export function saveAuthSession(session: AuthSession | null): void {
  if (typeof localStorage === 'undefined') return;
  if (!session) {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
    return;
  }
  localStorage.setItem(AUTH_TOKEN_KEY, session.accessToken);
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(session.user));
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
  timeoutMs = 6000,
): Promise<T> {
  const base = getSavedServerUrl();
  const url = `${base}${path}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const headers = new Headers(init?.headers);
  const session = getStoredAuthSession();
  if (session?.accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${session.accessToken}`);
  }

  try {
    const response = await fetch(url, {
      ...init,
      headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      let detail = '';
      try {
        const errJson = (await response.json()) as { detail?: string };
        detail = errJson.detail || '';
      } catch {
        detail = await response.text().catch(() => '');
      }
      throw new Error(detail || `HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

interface UserDto {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'support';
  consent_152fz: boolean;
  created_at: string;
}

function mapUserDto(dto: UserDto): UserProfile {
  return {
    id: dto.id,
    email: dto.email,
    name: dto.name,
    role: dto.role,
    consent152fz: Boolean(dto.consent_152fz),
    createdAt: dto.created_at,
  };
}

export async function registerUser(payload: {
  email: string;
  password: string;
  name: string;
  consent152fz: boolean;
  supportCode?: string;
}): Promise<AuthSession> {
  const res = await fetchJsonWithTimeout<{ access_token: string; user: UserDto }>(
    '/api/auth/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: payload.email,
        password: payload.password,
        name: payload.name,
        consent_152fz: payload.consent152fz,
        support_code: payload.supportCode || null,
      }),
    },
    8000,
  );
  const session: AuthSession = {
    accessToken: res.access_token,
    user: mapUserDto(res.user),
  };
  saveAuthSession(session);
  return session;
}

export async function loginUser(payload: {
  email: string;
  password: string;
}): Promise<AuthSession> {
  const res = await fetchJsonWithTimeout<{ access_token: string; user: UserDto }>(
    '/api/auth/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    8000,
  );
  const session: AuthSession = {
    accessToken: res.access_token,
    user: mapUserDto(res.user),
  };
  saveAuthSession(session);
  return session;
}

export async function fetchCurrentUser(): Promise<UserProfile | null> {
  if (!getStoredAuthSession()) return null;
  try {
    const dto = await fetchJsonWithTimeout<UserDto>('/api/auth/me', undefined, 3500);
    const user = mapUserDto(dto);
    const existing = getStoredAuthSession();
    if (existing) {
      saveAuthSession({ accessToken: existing.accessToken, user });
    }
    return user;
  } catch {
    return null;
  }
}

export function logoutUser(): void {
  saveAuthSession(null);
}

export async function deleteCurrentAccount(): Promise<void> {
  await fetchJsonWithTimeout<{ deleted: boolean }>(
    '/api/auth/me',
    { method: 'DELETE' },
    10000,
  );
  saveAuthSession(null);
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
      cutout_engine?: string;
      reconstruction_engine?: string;
    }>('/api/health', undefined, 2800);

    return {
      reachable: data.status === 'ok',
      status: data.status,
      singleWorker: Boolean(data.single_worker),
      queueLength: Number(data.queue_length ?? 0),
      activeJobId: data.active_job_id ?? null,
      pipelineMode: data.pipeline_mode ?? 'unknown',
      gpuAvailable: Boolean(data.gpu_available),
      cutoutEngine: data.cutout_engine,
      reconstructionEngine: data.reconstruction_engine,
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

export async function requestServerCutout(
  frames: CapturedViewFrame[],
): Promise<CapturedViewFrame[]> {
  const form = new FormData();
  for (let i = 0; i < frames.length; i++) {
    const blob = await dataUrlToBlob(frames[i].dataUrl);
    form.append('frames', blob, `raw_${String(i).padStart(2, '0')}.png`);
  }
  const res = await fetchJsonWithTimeout<{ count: number; frames: string[] }>(
    '/api/cutout',
    {
      method: 'POST',
      body: form,
    },
    45000,
  );
  if (!res.frames || res.frames.length !== frames.length) {
    throw new Error('Сервер вернул неполный набор вырезанных кадров');
  }
  return frames.map((frame, idx) => ({
    ...frame,
    dataUrl: res.frames[idx] || frame.dataUrl,
  }));
}

interface BackendItemDto {
  id: string;
  user_id?: string | null;
  title: string;
  note: string;
  accent_hex: string;
  source: AlbumItem['source'];
  status: AlbumItem['status'];
  glb_url?: string | null;
  cover_url?: string | null;
  views?: Array<{
    step_index: number;
    short_label: string;
    yaw_deg: number;
    tilt_deg: number;
    url: string;
  }>;
  job_id?: string | null;
  quality_issues?: QualityIssue[];
  created_at: string;
  updated_at: string;
}

export async function fetchServerItems(): Promise<AlbumItem[] | null> {
  try {
    const list = await fetchJsonWithTimeout<BackendItemDto[]>('/api/items', undefined, 5000);
    return list
      .filter((dto) => Boolean(dto.glb_url || (dto.views && dto.views.length > 0)))
      .map((dto) => {
        const mappedViews: CapturedViewFrame[] =
          dto.views && dto.views.length > 0
            ? dto.views.map((v) => ({
                stepIndex: v.step_index,
                shortLabel: v.short_label,
                yawDeg: v.yaw_deg,
                tiltDeg: v.tilt_deg,
                dataUrl: resolveApiAssetUrl(v.url) || v.url,
              }))
            : CAPTURE_STEPS.map((s) => ({
                stepIndex: s.index,
                shortLabel: s.shortLabel,
                yawDeg: s.yawDeg,
                tiltDeg: s.tiltDeg,
                dataUrl: resolveApiAssetUrl(dto.cover_url ?? undefined) || '',
              }));

        return {
          id: dto.id,
          ownerId: dto.user_id ?? undefined,
          title: dto.title,
          note: dto.note,
          createdAt: dto.created_at,
          updatedAt: dto.updated_at,
          coverUrl: resolveApiAssetUrl(dto.cover_url ?? undefined) || mappedViews[0]?.dataUrl || '',
          views: mappedViews,
          source: dto.source,
          accentHex: dto.accent_hex,
          status: dto.status,
          glbUrl: resolveApiAssetUrl(dto.glb_url ?? undefined),
          jobId: dto.job_id ?? undefined,
          qualityIssues: dto.quality_issues ?? [],
          syncedWithServer: true,
          serverCutoutApplied: Boolean(dto.views && dto.views.length > 0),
        };
      });
  } catch {
    return null;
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
  cutout_urls?: string[];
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
    cutoutUrls: (dto.cutout_urls ?? []).map((u) => resolveApiAssetUrl(u) || u),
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
  qualityPreset?: ReconstructionQualityPreset;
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
  form.append('quality_preset', params.qualityPreset ?? 'standard');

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
    60000,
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

export async function syncCreateLocalItemOnServer(params: {
  itemId: string;
  title: string;
  note: string;
  accentHex: string;
  source: AlbumItem['source'];
  frameDataUrls: string[];
}): Promise<boolean> {
  try {
    const form = new FormData();
    form.append('item_id', params.itemId);
    form.append('title', params.title);
    form.append('note', params.note);
    form.append('accent_hex', params.accentHex);
    form.append('source', params.source);
    for (let i = 0; i < params.frameDataUrls.length; i++) {
      const blob = await dataUrlToBlob(params.frameDataUrls[i]);
      form.append('frames', blob, `view_${String(i).padStart(2, '0')}.png`);
    }
    await fetchJsonWithTimeout('/api/items', { method: 'POST', body: form }, 25000);
    return true;
  } catch {
    return false;
  }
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
  user_id?: string | null;
  user_email?: string | null;
  user_name?: string | null;
  subject: string;
  category: SupportTicketCategory;
  message: string;
  item_id?: string | null;
  item_title?: string | null;
  status: SupportTicketStatus;
  response?: string | null;
  created_at: string;
  updated_at: string;
}

function mapTicketDto(dto: SupportTicketDto): SupportTicket {
  return {
    id: dto.id,
    userId: dto.user_id ?? undefined,
    userEmail: dto.user_email ?? undefined,
    userName: dto.user_name ?? undefined,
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

export async function respondSupportTicketOnServer(
  ticketId: string,
  payload: { status: SupportTicketStatus; response: string },
): Promise<SupportTicket | null> {
  try {
    const dto = await fetchJsonWithTimeout<SupportTicketDto>(
      `/api/support/${encodeURIComponent(ticketId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    return mapTicketDto(dto);
  } catch {
    return null;
  }
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const response = await fetch(dataUrl);
  return response.blob();
}
