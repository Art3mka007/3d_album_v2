import React, { useState } from 'react';
import { CheckCircle2, LogIn, LogOut, ShieldCheck, Trash2, UserPlus, X } from 'lucide-react';
import type { AuthSession, UserProfile } from '../types/album';
import { deleteCurrentAccount, loginUser, registerUser } from '../utils/apiClient';

interface AuthModalProps {
  isOpen: boolean;
  currentUser: UserProfile | null;
  serverReachable: boolean;
  onClose: () => void;
  onAuthenticated: (session: AuthSession) => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  currentUser,
  serverReachable,
  onClose,
  onAuthenticated,
  onLogout,
  onAccountDeleted,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [consent152fz, setConsent152fz] = useState(true);
  const [showSupportField, setShowSupportField] = useState(false);
  const [supportCode, setSupportCode] = useState('');
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!serverReachable) {
      setError('Сервер 3D не подключён. В автономном режиме профиль не требуется.');
      return;
    }

    if (mode === 'register') {
      if (!name.trim()) {
        setError('Введите ваше имя');
        return;
      }
      if (!consent152fz) {
        setError('Для регистрации необходимо согласие на обработку данных (152-ФЗ).');
        return;
      }
      if (password.length < 6) {
        setError('Пароль должен содержать минимум 6 символов');
        return;
      }
    }

    setLoading(true);
    try {
      const session =
        mode === 'register'
          ? await registerUser({
              email: email.trim(),
              password,
              name: name.trim(),
              consent152fz,
              supportCode: supportCode.trim() || undefined,
            })
          : await loginUser({
              email: email.trim(),
              password,
            });
      onAuthenticated(session);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка авторизации');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#231E1A]/50 p-3 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-[#FAF8F5] shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E6DFD5] bg-white px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#FDF0EC] text-[#D96B43]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="auth-modal-title"
                className="text-lg font-bold text-[#231E1A]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {currentUser ? 'Профиль «3D-Альбома»' : 'Серверный профиль'}
              </h2>
              <p className="text-xs text-[#6E645B]">
                Разграничение доступа и хранение по 152-ФЗ
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно профиля"
            className="flex h-10 w-10 items-center justify-center rounded-xl text-[#6E645B] hover:bg-[#FAF8F5]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          {currentUser ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#E6DFD5] bg-white p-4">
                <div className="flex items-center gap-2 text-sm font-bold text-[#231E1A]">
                  <CheckCircle2 className="h-4 w-4 text-[#6F8B58]" aria-hidden="true" />
                  <span>{currentUser.name}</span>
                  <span className="rounded-lg bg-[#F5EFE6] px-2 py-0.5 text-[11px] font-semibold text-[#5E544C]">
                    {currentUser.role === 'support' ? 'Специалист поддержки' : 'Пользователь'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#6E645B]">{currentUser.email}</p>
                <p className="mt-2 text-[11px] text-[#3F5A2B]">
                  ✓ Согласие на обработку данных (152-ФЗ) зафиксировано; ваши модели и заявки изолированы от других аккаунтов.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteAccount(false);
                  onLogout();
                  onClose();
                }}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-2xl border border-[#E6DFD5] bg-white px-4 py-2 text-sm font-semibold text-[#231E1A] hover:bg-[#F3EDE4]"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span>Выйти из профиля</span>
              </button>

              {!confirmDeleteAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteAccount(true)}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-2xl border border-[#F0CFC4] bg-[#FDF6F3] px-4 py-2 text-xs font-semibold text-[#B84A32] hover:bg-[#FDF0EC]"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Удалить аккаунт и данные (152-ФЗ)</span>
                </button>
              ) : (
                <div className="rounded-2xl border border-[#E7B5A7] bg-[#FDF0EC] p-3.5 text-xs">
                  <p className="font-semibold text-[#A63A22]">
                    Безвозвратно удалить профиль, все 3D-модели и обращения на сервере?
                  </p>
                  {error && <p className="mt-1 font-medium text-[#B84A32]">{error}</p>}
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteAccount(false)}
                      className="min-h-[38px] flex-1 rounded-xl border border-[#E6DFD5] bg-white px-3 font-semibold text-[#231E1A]"
                    >
                      Отмена
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={async () => {
                        setLoading(true);
                        setError('');
                        try {
                          await deleteCurrentAccount();
                          setConfirmDeleteAccount(false);
                          onAccountDeleted();
                          onClose();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Не удалось удалить аккаунт');
                        } finally {
                          setLoading(false);
                        }
                      }}
                      className="min-h-[38px] flex-1 rounded-xl bg-[#B84A32] px-3 font-semibold text-white hover:bg-[#9E3C26] disabled:opacity-60"
                    >
                      {loading ? 'Удаление...' : 'Подтвердить'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="mb-4 flex gap-2 rounded-2xl bg-white p-1 shadow-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    mode === 'login' ? 'bg-[#D96B43] text-white' : 'text-[#5E544C] hover:bg-[#FAF8F5]'
                  }`}
                >
                  <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Вход</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                  }}
                  className={`flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    mode === 'register' ? 'bg-[#231E1A] text-white' : 'text-[#5E544C] hover:bg-[#FAF8F5]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Регистрация</span>
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                {mode === 'register' && (
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-semibold text-[#231E1A]">
                      Имя
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Например, Артём"
                      className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="auth-email" className="block text-xs font-semibold text-[#231E1A]">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="auth-password" className="block text-xs font-semibold text-[#231E1A]">
                    Пароль
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Минимум 6 символов"
                    className="mt-1 min-h-[44px] w-full rounded-2xl border border-[#E6DFD5] bg-white px-3.5 text-sm text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                  />
                </div>

                {mode === 'register' && (
                  <>
                    <label className="flex items-start gap-2.5 rounded-2xl bg-white p-3 text-xs text-[#5E544C]">
                      <input
                        type="checkbox"
                        checked={consent152fz}
                        onChange={(e) => setConsent152fz(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#D96B43]"
                      />
                      <span>
                        Согласен на хранение и обработку съёмок в локальном серверном контуре согласно 152-ФЗ «О персональных данных».
                      </span>
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowSupportField((v) => !v)}
                      className="text-[11px] font-medium text-[#8B7F74] hover:text-[#231E1A]"
                    >
                      {showSupportField ? 'Скрыть код сотрудника' : 'Регистрация специалиста поддержки?'}
                    </button>

                    {showSupportField && (
                      <div>
                        <input
                          type="text"
                          value={supportCode}
                          onChange={(e) => setSupportCode(e.target.value)}
                          placeholder="Код приглашения (необязательно)"
                          className="min-h-[40px] w-full rounded-xl border border-[#E6DFD5] bg-white px-3 text-xs text-[#231E1A] focus:border-[#D96B43] focus:outline-none"
                        />
                      </div>
                    )}
                  </>
                )}

                {error && (
                  <p className="rounded-xl bg-[#FDF0EC] px-3 py-2 text-xs font-medium text-[#B84A32]">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="min-h-[46px] w-full rounded-2xl bg-[#D96B43] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#C25832] disabled:opacity-60"
                >
                  {loading
                    ? 'Подождите...'
                    : mode === 'register'
                      ? 'Создать профиль'
                      : 'Войти в альбом'}
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] w-full rounded-xl text-xs font-medium text-[#6E645B] hover:text-[#231E1A]"
                >
                  Продолжить без входа (локальный режим)
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
