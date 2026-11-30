import React from 'react';
import {
  Layers,
  LifeBuoy,
  Plus,
  Search,
  Server,
  User,
  WifiOff,
  X,
} from 'lucide-react';
import type { AlbumItem, ServerHealthInfo, UserProfile } from '../types/album';
import {
  formatRussianCount,
  formatRussianDate,
  getStatusBadgeMeta,
  resolveItemStatus,
} from '../utils/albumStorage';
import { resolveCoverUrl } from '../utils/demoCovers';
import { PWAInstallButton } from './PWAInstallButton';

interface GalleryScreenProps {
  items: AlbumItem[];
  totalCount: number;
  searchQuery: string;
  serverHealth: ServerHealthInfo;
  currentUser: UserProfile | null;
  openTicketCount: number;
  onSearchChange: (value: string) => void;
  onSelectItem: (item: AlbumItem) => void;
  onOpenCapture: () => void;
  onOpenSupport: () => void;
  onOpenServerStatus: () => void;
  onOpenAuth: () => void;
}

export const GalleryScreen: React.FC<GalleryScreenProps> = ({
  items,
  totalCount,
  searchQuery,
  serverHealth,
  currentUser,
  openTicketCount,
  onSearchChange,
  onSelectItem,
  onOpenCapture,
  onOpenSupport,
  onOpenServerStatus,
  onOpenAuth,
}) => {
  const hasSearch = searchQuery.trim().length > 0;

  return (
    <div className="min-h-screen bg-[#FAF8F5] pb-24 text-[#231E1A]">
      <header className="mx-auto max-w-6xl px-4 pt-6 pb-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1
              className="text-2xl font-bold tracking-tight text-[#231E1A] sm:text-3xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              3D-Альбом
            </h1>
            <p className="mt-1 text-sm tabular-nums text-[#6E645B]" data-testid="album-count">
              В коллекции · {formatRussianCount(totalCount)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenAuth}
              data-testid="auth-open-btn"
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                currentUser
                  ? 'border-[#231E1A] bg-[#231E1A] text-white hover:bg-[#3A322C]'
                  : 'border-[#E6DFD5] bg-white text-[#231E1A] hover:bg-[#F3EDE4]'
              }`}
            >
              <User className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{currentUser ? currentUser.name : 'Войти'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenServerStatus}
              data-testid="server-status-btn"
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                serverHealth.reachable
                  ? 'border-[#CFE0C2] bg-[#EEF5E9] text-[#3F5A2B] hover:bg-[#E2EED9]'
                  : 'border-[#E6DFD5] bg-white text-[#6E645B] hover:bg-[#F3EDE4]'
              }`}
            >
              {serverHealth.reachable ? (
                <Server className="h-3.5 w-3.5 text-[#6F8B58]" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-[#8B7F74]" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {serverHealth.reachable ? 'Сервер 3D онлайн' : 'Автономно'}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenSupport}
              data-testid="support-open-btn"
              className="relative inline-flex min-h-[40px] items-center gap-1.5 rounded-2xl border border-[#E6DFD5] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#231E1A] shadow-xs transition-colors hover:bg-[#F3EDE4]"
            >
              <LifeBuoy className="h-3.5 w-3.5 text-[#D96B43]" aria-hidden="true" />
              <span className="hidden sm:inline">Поддержка</span>
              {openTicketCount > 0 && (
                <span className="ml-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#D96B43] px-1 text-[10px] font-bold tabular-nums text-white">
                  {openTicketCount}
                </span>
              )}
            </button>

            <PWAInstallButton />
          </div>
        </div>

        <div className="relative mt-4">
          <label htmlFor="album-search" className="sr-only">
            Поиск по названию или заметке
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-4 h-4 w-4 -translate-y-1/2 text-[#8B7F74]"
            aria-hidden="true"
          />
          <input
            id="album-search"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Поиск по названию или заметке..."
            className="min-h-[46px] w-full rounded-2xl border border-[#E6DFD5] bg-white pr-11 pl-11 text-sm text-[#231E1A] placeholder-[#9B8F84] shadow-[0_2px_10px_rgba(35,30,26,0.03)] transition-colors focus:border-[#D96B43] focus:outline-none"
          />
          {hasSearch && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Очистить поиск"
              className="absolute top-1/2 right-1.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-[#6E645B] hover:bg-[#FAF8F5] hover:text-[#231E1A]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 sm:px-6">
        {items.length === 0 ? (
          <div className="mt-8 rounded-3xl border border-[#E6DFD5] bg-white p-8 text-center shadow-[0_4px_20px_rgba(35,30,26,0.05)]">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#D96B43]">
              <Layers className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-lg font-semibold text-[#231E1A]">
              {hasSearch ? 'Ничего не найдено' : 'Альбом пока пуст'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-sm text-sm text-[#6E645B]">
              {hasSearch
                ? 'Попробуйте изменить поисковый запрос или сбросить фильтр.'
                : 'Нажмите «+», чтобы снять предмет пошагово, загрузить видео или серию фотографий.'}
            </p>
            {hasSearch ? (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-2xl bg-[#F3EDE4] px-5 py-2.5 text-sm font-medium text-[#231E1A] transition-colors hover:bg-[#E9E0D3]"
              >
                Сбросить поиск
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenCapture}
                className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-2xl bg-[#D96B43] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#C25832]"
              >
                Добавить первую вещь
              </button>
            )}
          </div>
        ) : (
          <div
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
            data-testid="album-grid"
          >
            {items.map((item) => {
              const frontUrl = item.views?.[0]?.dataUrl || item.coverUrl;
              const coverSrc = resolveCoverUrl(frontUrl);
              const status = resolveItemStatus(item);
              const badge = getStatusBadgeMeta(status);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectItem(item)}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-[#EFE8DE] bg-white text-left shadow-[0_4px_18px_rgba(35,30,26,0.06)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_rgba(35,30,26,0.09)] active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D96B43]"
                >
                  <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-gradient-to-b from-[#F5EFE6] to-[#EAE0D2]">
                    <span
                      className={`absolute top-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold shadow-xs ${badge.bgClass} ${badge.textClass}`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                      {badge.label}
                    </span>

                    {coverSrc ? (
                      <>
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-4 h-3.5 w-36 rounded-full bg-[#231E1A]/14 blur-sm"
                        />
                        <img
                          src={coverSrc}
                          alt={item.title}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="relative z-10 h-full w-full object-contain p-3 drop-shadow-[0_10px_14px_rgba(35,30,26,0.14)] transition-transform duration-300 group-hover:scale-[1.04]"
                        />
                      </>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-[#EFE8DE] text-[#8B7F74]">
                        <Layers className="h-8 w-8" aria-hidden="true" />
                      </div>
                    )}

                    {status === 'processing' && (
                      <div className="absolute inset-x-0 bottom-0 z-20 h-1 bg-[#E6DFD5]">
                        <div
                          className="h-full bg-[#D96B43] transition-all duration-300"
                          style={{ width: `${item.processingProgress ?? 15}%` }}
                        />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    <h2 className="text-lg font-semibold leading-snug text-[#231E1A]">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-xs tabular-nums text-[#8B7F74]">
                      {formatRussianDate(item.createdAt)} · {item.views?.length ?? 9} ракурсов
                    </p>
                    {item.note && (
                      <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-[#5E544C]">
                        {item.note}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      <button
        type="button"
        onClick={onOpenCapture}
        aria-label="Добавить вещь"
        data-testid="fab-add"
        className="fixed right-5 bottom-6 z-30 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D96B43] text-white shadow-[0_8px_24px_rgba(217,107,67,0.38)] ring-4 ring-[#FAF8F5]/90 transition-transform duration-150 hover:bg-[#C25832] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#231E1A]"
      >
        <Plus className="h-7 w-7" aria-hidden="true" />
      </button>
    </div>
  );
};
