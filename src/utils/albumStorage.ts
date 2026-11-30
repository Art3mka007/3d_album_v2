import {
  CAPTURE_STEPS,
  type AlbumItem,
  type CaptureSource,
  type CapturedViewFrame,
  type ModelStatus,
  type PipelineStage,
  type QualityIssue,
} from '../types/album';

export interface SeedItemTemplate {
  id: 'seed-zenit' | 'seed-sneakers' | 'seed-avocado';
  title: string;
  note: string;
  createdAt: string;
  source: CaptureSource;
  accentHex: string;
  status: ModelStatus;
}

export const SEED_TEMPLATES: SeedItemTemplate[] = [
  {
    id: 'seed-zenit',
    title: 'Старый Зенит',
    note: 'Дедушкин плёночный фотоаппарат 1978 года с объективом Гелиос-44. Сняли на него первую семейную поездку к морю.',
    createdAt: '2026-10-14T11:30:00.000Z',
    source: 'demo',
    accentHex: '#4A433D',
    status: 'local_25d',
  },
  {
    id: 'seed-sneakers',
    title: 'Любимые кеды',
    note: 'Терракотовые парусиновые кеды, в которых прошёл 40 километров по осеннему Петербургу и ни разу не натёр ноги.',
    createdAt: '2026-09-28T16:15:00.000Z',
    source: 'demo',
    accentHex: '#D96B43',
    status: 'local_25d',
  },
  {
    id: 'seed-avocado',
    title: 'Авокадо-сувенир',
    note: 'Керамическая фигурка ручной работы из маленькой гончарной мастерской. Деревянная косточка вынимается.',
    createdAt: '2026-08-19T09:45:00.000Z',
    source: 'demo',
    accentHex: '#6F8B58',
    status: 'local_25d',
  },
];

export function filterAlbumItems(items: AlbumItem[], query: string): AlbumItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return items;
  return items.filter((item) => {
    const titleMatch = item.title.toLowerCase().includes(normalized);
    const noteMatch = item.note.toLowerCase().includes(normalized);
    return titleMatch || noteMatch;
  });
}

export interface CreateAlbumItemInput {
  title: string;
  note: string;
  views: CapturedViewFrame[];
  coverUrl?: string;
  source: CaptureSource;
  accentHex?: string;
  nowIso?: string;
  id?: string;
  status?: ModelStatus;
  glbUrl?: string;
  jobId?: string;
  pipelineStage?: PipelineStage;
  processingProgress?: number;
  qualityIssues?: QualityIssue[];
  syncedWithServer?: boolean;
}

export function createAlbumItem(input: CreateAlbumItemInput): AlbumItem {
  const trimmedTitle = input.title.trim();
  if (!trimmedTitle) {
    throw new Error('Название вещи не может быть пустым');
  }
  if (!input.views || input.views.length === 0) {
    throw new Error('Необходимо минимум 1 фото ракурса');
  }
  const nowIso = input.nowIso ?? new Date().toISOString();
  const id =
    input.id ?? `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  // Cover always defaults to 0° (front view)
  const frontCoverUrl = input.views[0]?.dataUrl || input.coverUrl || '';

  return {
    id,
    title: trimmedTitle,
    note: input.note.trim(),
    createdAt: nowIso,
    coverUrl: frontCoverUrl,
    views: input.views,
    source: input.source,
    accentHex: input.accentHex ?? '#D96B43',
    status: input.status ?? (input.glbUrl ? 'ready_3d' : 'local_25d'),
    glbUrl: input.glbUrl,
    jobId: input.jobId,
    pipelineStage: input.pipelineStage,
    processingProgress: input.processingProgress,
    qualityIssues: input.qualityIssues,
    syncedWithServer: input.syncedWithServer,
  };
}

export function updateAlbumItemMetadata(
  items: AlbumItem[],
  id: string,
  patch: { title: string; note: string; accentHex: string },
): AlbumItem[] {
  const trimmedTitle = patch.title.trim();
  if (!trimmedTitle) {
    throw new Error('Название вещи не может быть пустым');
  }
  const nowIso = new Date().toISOString();
  return items.map((item) =>
    item.id === id
      ? {
          ...item,
          title: trimmedTitle,
          note: patch.note.trim(),
          accentHex: patch.accentHex,
          updatedAt: nowIso,
        }
      : item,
  );
}

export function deleteAlbumItem(items: AlbumItem[], id: string): AlbumItem[] {
  return items.filter((item) => item.id !== id);
}

export function resolveItemStatus(item: AlbumItem): ModelStatus {
  if (item.status) return item.status;
  if (item.glbUrl) return 'ready_3d';
  return 'local_25d';
}

export function getStatusBadgeMeta(status: ModelStatus): {
  label: string;
  bgClass: string;
  textClass: string;
  dotClass: string;
} {
  switch (status) {
    case 'ready_3d':
      return {
        label: '3D-модель GLB',
        bgClass: 'bg-[#EEF5E9] border-[#CFE0C2]',
        textClass: 'text-[#3F5A2B]',
        dotClass: 'bg-[#6F8B58]',
      };
    case 'processing':
      return {
        label: 'В обработке',
        bgClass: 'bg-[#FDF3EB] border-[#F0CFC4]',
        textClass: 'text-[#B6522F]',
        dotClass: 'bg-[#D96B43] animate-pulse',
      };
    case 'needs_reshoot':
      return {
        label: 'Замечания к съёмке',
        bgClass: 'bg-[#FDF0EC] border-[#E7B5A7]',
        textClass: 'text-[#A63A22]',
        dotClass: 'bg-[#B84A32]',
      };
    case 'local_25d':
    default:
      return {
        label: 'Локальный 2.5D',
        bgClass: 'bg-[#F5EFE6] border-[#E6DFD5]',
        textClass: 'text-[#5E544C]',
        dotClass: 'bg-[#8B7F74]',
      };
  }
}

export function getCaptureStepMeta(stepIndex: number) {
  const clamped = Math.max(0, Math.min(CAPTURE_STEPS.length - 1, stepIndex));
  return CAPTURE_STEPS[clamped];
}

const RU_MONTHS = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

export function formatRussianDate(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return 'Недавно';
  }
  const day = date.getUTCDate();
  const month = RU_MONTHS[date.getUTCMonth()] ?? '';
  const year = date.getUTCFullYear();
  return `${day} ${month} ${year}`;
}

export function formatRussianCount(count: number): string {
  const abs = Math.abs(count) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return `${count} вещей`;
  if (last === 1) return `${count} вещь`;
  if (last >= 2 && last <= 4) return `${count} вещи`;
  return `${count} вещей`;
}
