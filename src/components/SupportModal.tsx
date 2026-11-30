import React, { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  LifeBuoy,
  MessageSquarePlus,
  Send,
  Shield,
  X,
} from 'lucide-react';
import type {
  AlbumItem,
  SupportTicket,
  SupportTicketCategory,
  SupportTicketStatus,
  UserProfile,
} from '../types/album';
import { formatRussianDate } from '../utils/albumStorage';

interface SupportModalProps {
  isOpen: boolean;
  items: AlbumItem[];
  tickets: SupportTicket[];
  currentUser: UserProfile | null;
  serverReachable: boolean;
  onClose: () => void;
  onSubmitTicket: (payload: {
    subject: string;
    category: SupportTicketCategory;
    message: string;
    itemId?: string;
    itemTitle?: string;
  }) => Promise<void>;
  onSpecialistRespond?: (
    ticketId: string,
    payload: { status: SupportTicketStatus; response: string },
  ) => Promise<void>;
}

const CATEGORY_OPTIONS: Array<{ value: SupportTicketCategory; label: string }> = [
  { value: 'capture_quality', label: 'Проблема со съёмкой / кадрами' },
  { value: 'reconstruction_error', label: 'Ошибка 3D-реконструкции' },
  { value: 'viewer_vr', label: 'Просмотр 3D / WebXR (VR)' },
  { value: 'other', label: 'Другой вопрос' },
];

function getTicketStatusMeta(status: SupportTicketStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'resolved':
      return {
        label: 'Решена',
        className: 'bg-[#EEF5E9] text-[#3F5A2B] border-[#CFE0C2]',
      };
    case 'in_progress':
      return {
        label: 'В работе',
        className: 'bg-[#FDF3EB] text-[#B6522F] border-[#F0CFC4]',
      };
    case 'open':
    default:
      return {
        label: 'Принята',
        className: 'bg-[#F5EFE6] text-[#5E544C] border-[#E6DFD5]',
      };
  }
}

export const SupportModal: React.FC<SupportModalProps> = ({
  isOpen,
  items,
  tickets,
  currentUser,
  serverReachable,
  onClose,
  onSubmitTicket,
  onSpecialistRespond,
}) => {
  const isSpecialist = currentUser?.role === 'support';
  const [tab, setTab] = useState<'create' | 'list' | 'specialist'>('create');
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<SupportTicketCategory>('capture_quality');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [justSubmitted, setJustSubmitted] = useState(false);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replyStatuses, setReplyStatuses] = useState<Record<string, SupportTicketStatus>>({});

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject.trim()) {
      setError('Укажите краткую тему обращения');
      return;
    }
    if (!message.trim()) {
      setError('Опишите проблему или вопрос');
      return;
    }
    setError('');
    setSubmitting(true);

    try {
      const linkedItem = items.find((i) => i.id === selectedItemId);
      await onSubmitTicket({
        subject: subject.trim(),
        category,
        message: message.trim(),
        itemId: linkedItem?.id,
        itemTitle: linkedItem?.title,
      });
      setSubject('');
      setMessage('');
      setSelectedItemId('');
      setJustSubmitted(true);
      setTab('list');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#231E1A]/50 p-3 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="support-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-[#FAF8F5] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E6DFD5] bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#D96B43]">
              <LifeBuoy className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="support-modal-title"
                className="text-lg font-bold text-[#231E1A]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Поддержка «3D-Альбома»
              </h2>
              <p className="text-xs text-[#6E645B]">
                {serverReachable
                  ? 'Заявка сохраняется на сервере и отправляется специалисту (IDEF0 A6)'
                  : 'Автономный режим — заявка сохраняется локально'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть поддержку"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#6E645B] hover:bg-[#FAF8F5] hover:text-[#231E1A]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#E6DFD5] bg-white px-5 py-2.5">
          <button
            type="button"
            onClick={() => {
              setTab('create');
              setJustSubmitted(false);
            }}
            data-testid="support-tab-create"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'create'
                ? 'bg-[#D96B43] text-white'
                : 'bg-[#FAF8F5] text-[#5E544C] hover:bg-[#F3EDE4]'
            }`}
          >
            <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Новое обращение</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('list')}
            data-testid="support-tab-list"
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'list'
                ? 'bg-[#231E1A] text-white'
                : 'bg-[#FAF8F5] text-[#5E544C] hover:bg-[#F3EDE4]'
            }`}
          >
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Обращения ({tickets.length})</span>
          </button>
          {isSpecialist && (
            <button
              type="button"
              onClick={() => setTab('specialist')}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                tab === 'specialist'
                  ? 'bg-[#6F8B58] text-white'
                  : 'bg-[#EEF5E9] text-[#3F5A2B] hover:bg-[#E1EED8]'
              }`}
            >
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Кабинет специалиста</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'create' ? (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="support-category" className="block text-xs font-semibold text-[#231E1A]">
                  Категория обращения
                </label>
                <select
                  id="support-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SupportTicketCategory)}
                  className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                >
                  {CATEGORY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {items.length > 0 && (
                <div>
                  <label htmlFor="support-item" className="block text-xs font-semibold text-[#231E1A]">
                    Карточка объекта (необязательно)
                  </label>
                  <select
                    id="support-item"
                    value={selectedItemId}
                    onChange={(e) => setSelectedItemId(e.target.value)}
                    className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                  >
                    <option value="">Без привязки к объекту</option>
                    {items.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="support-subject" className="block text-xs font-semibold text-[#231E1A]">
                  Тема
                </label>
                <input
                  id="support-subject"
                  type="text"
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Например, Модель не строится по видео"
                  className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] placeholder-[#9B8F84] focus:border-[#D96B43] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="support-message" className="block text-xs font-semibold text-[#231E1A]">
                  Описание
                </label>
                <textarea
                  id="support-message"
                  rows={4}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Расскажите, что произошло и на каком этапе возникла сложность..."
                  className="mt-1 w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 py-2.5 text-sm text-[#231E1A] placeholder-[#9B8F84] focus:border-[#D96B43] focus:outline-none"
                />
              </div>

              {error && (
                <p className="rounded-xl bg-[#FDF0EC] px-3 py-2 text-xs font-medium text-[#B84A32]">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                data-testid="support-submit-btn"
                className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl bg-[#D96B43] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#C25832] disabled:opacity-60"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                <span>{submitting ? 'Отправка...' : 'Отправить заявку'}</span>
              </button>
            </form>
          ) : tab === 'list' ? (
            <div className="space-y-3">
              {justSubmitted && (
                <div className="flex items-center gap-2 rounded-2xl border border-[#CFE0C2] bg-[#EEF5E9] p-3 text-xs font-semibold text-[#3F5A2B]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Обращение зарегистрировано. Статус обновляется в списке ниже.</span>
                </div>
              )}

              {tickets.length === 0 ? (
                <div className="rounded-2xl bg-white p-6 text-center text-sm text-[#6E645B]">
                  У вас пока нет обращений в службу поддержки.
                </div>
              ) : (
                tickets.map((ticket) => {
                  const statusMeta = getTicketStatusMeta(ticket.status);
                  return (
                    <article
                      key={ticket.id}
                      className="rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-bold text-[#231E1A]">{ticket.subject}</h3>
                        <span
                          className={`shrink-0 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${statusMeta.className}`}
                        >
                          {statusMeta.label}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#8B7F74]">
                        {formatRussianDate(ticket.createdAt)}
                        {ticket.itemTitle ? ` · Объект: ${ticket.itemTitle}` : ''}
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-[#574E46]">
                        {ticket.message}
                      </p>
                      {ticket.response && (
                        <div className="mt-2.5 rounded-xl bg-[#F5EFE6] p-2.5 text-xs text-[#231E1A]">
                          <span className="font-semibold text-[#D96B43]">Ответ поддержки: </span>
                          <span>{ticket.response}</span>
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {tickets.length === 0 ? (
                <div className="rounded-2xl bg-white p-6 text-center text-sm text-[#6E645B]">
                  Входящих обращений пока нет.
                </div>
              ) : (
                tickets.map((ticket) => {
                  const draftReply = replyDrafts[ticket.id] ?? ticket.response ?? '';
                  const draftStatus = replyStatuses[ticket.id] ?? ticket.status;
                  return (
                    <article
                      key={ticket.id}
                      className="space-y-2.5 rounded-2xl border border-[#E6DFD5] bg-white p-4 shadow-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-[#231E1A]">{ticket.subject}</h3>
                          <p className="text-[11px] text-[#6E645B]">
                            От: {ticket.userName || 'Гость'} ({ticket.userEmail || 'локально'})
                          </p>
                        </div>
                        <select
                          value={draftStatus}
                          onChange={(e) =>
                            setReplyStatuses((prev) => ({
                              ...prev,
                              [ticket.id]: e.target.value as SupportTicketStatus,
                            }))
                          }
                          className="rounded-lg border border-[#E6DFD5] bg-[#FAF8F5] px-2 py-1 text-xs font-semibold text-[#231E1A]"
                        >
                          <option value="open">Принята</option>
                          <option value="in_progress">В работе</option>
                          <option value="resolved">Решена</option>
                        </select>
                      </div>
                      <p className="text-xs text-[#574E46]">{ticket.message}</p>
                      <textarea
                        rows={2}
                        value={draftReply}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                        }
                        placeholder="Введите ответ специалиста..."
                        className="w-full rounded-xl border border-[#E6DFD5] bg-[#FAF8F5] px-3 py-2 text-xs text-[#231E1A] focus:border-[#6F8B58] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          onSpecialistRespond?.(ticket.id, {
                            status: draftStatus,
                            response: draftReply,
                          })
                        }
                        className="min-h-[36px] rounded-xl bg-[#6F8B58] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5B7547]"
                      >
                        Сохранить ответ (A63)
                      </button>
                    </article>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
