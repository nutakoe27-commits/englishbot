/**
 * AccountSheet.tsx — «Аккаунт»: привязки входа (Telegram), ссылка на канал
 * @kmo_ai, выход. Открывается из угла экрана выбора режима.
 *
 * Поддерживаются провайдеры: telegram (deep-link), native (email+password),
 * yandex (OAuth, PR-7). Google/Apple убраны миграцией 0021.
 */

import { useCallback, useEffect, useState } from "react";
import WebApp from "@twa-dev/sdk";
import {
  extractYandexCallback,
  fetchMe,
  leaveOrg,
  logout,
  pollAuth,
  requestUnlinkNative,
  setPassword,
  setToken,
  startTelegramFlow,
  startYandexFlow,
  type MeInfo,
  fetchRecurring,
  setRecurring,
  type RecurringState,
  startVkFlow,
  type VkVia,
} from "./auth";
import { LevelPicker } from "./LevelPicker";
import "./Learning.css";
import { ThemeToggle } from "./ThemeToggle";
import { VK_VIA_LABEL, VkViaRow } from "./ProviderIcons";
import { _oauthErrorMessage } from "./LoginScreen";
import { SchoolCabinetScreen } from "./SchoolCabinetScreen";
import {
  disablePush, enablePush, pushState, pushSubscribed, type PushState,
} from "./push";

interface Props {
  onLoggedOut: () => void;
  /** Обязателен в sheet-режиме (default), не нужен в embedded (tab). */
  onClose?: () => void;
  onOpenSubscribe?: () => void;
  onOpenTutorial?: () => void;
  /** embedded=true → рендерится как fullscreen-tab без backdrop'a и без
   *  sheet-обёртки. Используется в BottomNav-табе «Профиль». */
  embedded?: boolean;
}

const PROVIDER_LABEL: Record<string, string> = {
  telegram: "Telegram",
  native: "Email/пароль",
  yandex: "Яндекс ID",
  vk: "VK ID (ВК, OK, Mail.ru)",
};

// Ключ pending TG link-токена в sessionStorage. На монтировании компонента
// возобновляем poll, если юзер вернулся из Telegram.
const PENDING_TG_KEY = "englishbot_tg_link_pending";

function ChangePassword() {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (password !== fields.get("repeat")) {
      setMessage("Новые пароли не совпадают.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const result = await setPassword(password, undefined, String(fields.get("current")));
      if (result.ok) {
        setEditing(false);
        setMessage("Пароль изменён. При следующем входе используй новый пароль.");
      } else {
        setMessage(result.error === "wrong_current_password" ? "Неверный текущий пароль." :
          "Не удалось изменить пароль. Проверь данные и попробуй снова.");
      }
    } catch {
      setMessage("Проверь подключение к интернету и попробуй снова.");
    } finally { setBusy(false); }
  };
  return <div className="acc-link-block">
    {editing ? <form className="acc-pwd-form" onSubmit={submit}>
      <div className="acc-link-title">Смена пароля</div>
      <input className="login-input" type="password" name="current" required autoComplete="current-password"
        aria-label="Текущий пароль" placeholder="Текущий пароль" />
      <input className="login-input" type="password" name="password" required minLength={8} maxLength={128}
        autoComplete="new-password" aria-label="Новый пароль" placeholder="Новый пароль (от 8 символов)" />
      <input className="login-input" type="password" name="repeat" required maxLength={128}
        autoComplete="new-password" aria-label="Повтори новый пароль" placeholder="Повтори новый пароль" />
      <button className="btn btn--primary" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить пароль"}</button>
      <button type="button" className="btn btn--ghost" disabled={busy}
        onClick={() => { setEditing(false); setMessage(""); }}>Отмена</button>
    </form> : <button className="btn btn--ghost acc-link-btn" type="button"
      onClick={() => { setEditing(true); setMessage(""); }}>Сменить пароль</button>}
    {message && <p role="status" className="acc-msg">{message}</p>}
  </div>;
}

export function AccountSheet({ onClose, onLoggedOut, onOpenSubscribe, onOpenTutorial, embedded = false }: Props) {
  const [me, setMe] = useState<MeInfo | null>(null);
  const [loading, setLoading] = useState(true);
  // B2B: кабинет школы (fullscreen-popover), только для teacher/admin.
  const [cabinetOpen, setCabinetOpen] = useState(false);
  const [msg, setMsg] = useState<string>("");
  const [tgPending, setTgPending] = useState<{ token: string; url: string } | null>(null);
  const [tgBusy, setTgBusy] = useState<boolean>(false);
  // Уведомления в браузере. Состояний два, и они независимы: разрешение
  // (его даёт браузер и обратно уже не забирает) и наличие подписки.
  // Переключатель показывает именно подписку — иначе после отключения он
  // врал бы, что уведомления всё ещё включены.
  const [push, setPush] = useState<PushState>(() => pushState());
  const [pushOn, setPushOn] = useState<boolean>(false);
  const [pushBusy, setPushBusy] = useState<boolean>(false);

  const inTelegram = (() => {
    try { return !!WebApp.initData; } catch { return false; }
  })();

  // Подписка живёт в браузере, а не у нас: человек мог отключить
  // уведомления в настройках сайта или почистить данные мимо приложения.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const on = await pushSubscribed();
      if (alive) { setPushOn(on); setPush(pushState()); }
    })();
    return () => { alive = false; };
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setMe(await fetchMe());
    setLoading(false);
  }, []);

  // B2B: выход из школы по инициативе ученика. Место освобождается,
  // повторный переход по инвайт-ссылке подключит обратно.
  const handleLeaveOrg = useCallback(async () => {
    const name = me?.org?.name || "школы";
    const sure = window.confirm(
      `Выйти из школы «${name}»? Доступ, открытый школой, пропадёт. ` +
      "Вернуться можно по ссылке-приглашению.",
    );
    if (!sure) return;
    const r = await leaveOrg();
    setMsg(r ? "Ты вышел из школы." : "Не получилось выйти. Попробуй позже.");
    void reload();
  }, [me, reload]);

  useEffect(() => { void reload(); }, [reload]);

  const linked = new Set((me?.identities || []).map((i) => i.provider));
  const hasTelegram = linked.has("telegram");
  const hasNative = linked.has("native");
  const hasYandex = linked.has("yandex");
  const hasVk = linked.has("vk");

  // ── Привязка через Яндекс OAuth: после возврата (#yandex_jwt=…) ────────
  const [yandexBusy, setYandexBusy] = useState<boolean>(false);
  useEffect(() => {
    const r = extractYandexCallback();
    if (!r) return;
    const service = r.provider === "vk" ? (r.via ? VK_VIA_LABEL[r.via] : "VK ID") : "Яндекс";
    if (r.error) {
      setMsg(_oauthErrorMessage(r.error, service));
      return;
    }
    if (r.jwt && r.mode === "link") {
      setToken(r.jwt);                  // мог обновиться после merge
      setMsg(r.merged
        ? "Аккаунты объединены ✓ — данные сохранены."
        : `${service} привязан ✓`);
      void reload();
    }
  }, [reload]);

  const [vkBusy, setVkBusy] = useState<boolean>(false);
  const startVkLink = async (via: VkVia) => {
    if (vkBusy) return;
    setVkBusy(true); setMsg("");
    try {
      const r = await startVkFlow("link", via);
      if (!r) { setMsg(`Не удалось запустить привязку ${VK_VIA_LABEL[via]}. Попробуй позже.`); return; }
      window.location.href = r.url;
    } finally { setVkBusy(false); }
  };

  const startYandexLink = async () => {
    if (yandexBusy) return;
    setYandexBusy(true); setMsg("");
    try {
      const r = await startYandexFlow("link");
      if (!r) { setMsg("Не удалось запустить привязку Яндекса. Попробуй позже."); return; }
      window.location.href = r.url;
    } finally { setYandexBusy(false); }
  };

  const [pwdEmail, setPwdEmail] = useState<string>("");
  const [pwd1, setPwd1] = useState<string>("");
  const [pwdBusy, setPwdBusy] = useState<boolean>(false);
  // Если у юзера уже есть email — поле в форме скроем; используем существующий.
  const accountEmail = me?.email ?? "";

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdBusy) return;
    if (pwd1.length < 8) { setMsg("Пароль слишком короткий — минимум 8 символов."); return; }
    setPwdBusy(true); setMsg("");
    try {
      const r = await setPassword(pwd1, accountEmail ? undefined : pwdEmail);
      if (r.ok) {
        setMsg("Пароль задан ✓ — теперь можно войти по email на сайте.");
        setPwd1(""); setPwdEmail("");
        void reload();
      } else if (r.error === "email_taken") {
        setMsg("Этот email уже занят другим аккаунтом.");
      } else if (r.error === "weak_password") {
        setMsg("Пароль слишком короткий — минимум 8 символов.");
      } else if (r.error === "bad_email") {
        setMsg("Введи корректный email.");
      } else if (r.error === "email_required") {
        setMsg("Сначала укажи email.");
      } else {
        setMsg("Не удалось сохранить пароль.");
      }
    } finally { setPwdBusy(false); }
  };

  // ── Отвязка email/пароля через подтверждение в боте ────────────────────
  const [unlinkBusy, setUnlinkBusy] = useState(false);
  const handleRequestUnlinkNative = async () => {
    if (unlinkBusy) return;
    setUnlinkBusy(true); setMsg("");
    try {
      const r = await requestUnlinkNative();
      if (r.ok) {
        setMsg(
          "Отправили подтверждение в Telegram-бот. Открой чат, нажми " +
          "«✅ Подтвердить» — и обнови этот экран.",
        );
      } else if (r.error === "no_telegram") {
        setMsg("Сначала привяжи Telegram — это запасной способ входа.");
      } else if (r.error === "telegram_send_failed") {
        setMsg("Не получилось отправить сообщение в Telegram. Проверь, что не блокировал бота.");
      } else {
        setMsg("Не удалось запросить отвязку. Попробуй позже.");
      }
    } finally { setUnlinkBusy(false); }
  };

  // ── Привязка Telegram через deep-link в бот + poll ─────────────────────
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(PENDING_TG_KEY);
      if (raw) {
        const p = JSON.parse(raw) as { token: string; url: string };
        if (p?.token) setTgPending(p);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    if (!tgPending) return;
    let cancelled = false;
    let attempts = 0;
    const tick = async () => {
      if (cancelled) return;
      attempts++;
      const r = await pollAuth(tgPending.token);
      if (cancelled) return;
      if (r.status === "done") {
        sessionStorage.removeItem(PENDING_TG_KEY);
        setTgPending(null);
        setMsg("Telegram привязан ✓ — данные объединены.");
        void reload();
        return;
      }
      if (r.status === "cancelled" || r.status === "failed" || r.status === "expired") {
        sessionStorage.removeItem(PENDING_TG_KEY);
        setTgPending(null);
        setMsg("Не удалось привязать Telegram. Попробуй ещё раз.");
        return;
      }
      if (attempts > 200) {
        sessionStorage.removeItem(PENDING_TG_KEY);
        setTgPending(null);
        setMsg("Время вышло. Открой Telegram ещё раз.");
        return;
      }
      setTimeout(tick, 3000);
    };
    void tick();
    return () => { cancelled = true; };
  }, [tgPending, reload]);

  const startTelegramLink = async () => {
    if (tgBusy) return;
    setTgBusy(true); setMsg("");
    try {
      const r = await startTelegramFlow("link");
      if (!r) { setMsg("Не удалось запустить привязку. Попробуй позже."); return; }
      try { sessionStorage.setItem(PENDING_TG_KEY, JSON.stringify(r)); } catch { /* ignore */ }
      setTgPending(r);
      window.location.href = r.url;
    } finally { setTgBusy(false); }
  };

  // Обёртка зависит от embedded: или fullscreen-tab (.profile-screen)
  // или модалка (.sheet-backdrop + .sheet).
  const wrapperClass = embedded ? "profile-screen" : "sheet-backdrop";
  const innerClass = embedded ? "ps-inner" : "sheet";
  const headerClass = embedded ? "ps-header" : "sheet__header";
  const titleClass = embedded ? "ps-title" : "sheet__title";
  const contentClass = embedded ? "ps-content" : "sheet__content";
  const footerClass = embedded ? "ps-footer" : "sheet__footer";

  return (
    <div className={wrapperClass} onClick={embedded ? undefined : onClose}>
      <div className={innerClass} onClick={embedded ? undefined : (e) => e.stopPropagation()}>
        <header className={headerClass}>
          <h2 className={titleClass}>{embedded ? "Профиль" : "Аккаунт"}</h2>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ThemeToggle />
            {!embedded && onClose && (
              <button className="sheet__close" onClick={onClose} aria-label="Закрыть">✕</button>
            )}
          </div>
        </header>

        <div className={contentClass}>
          {loading ? (
            <p className="acc-hint">Загрузка…</p>
          ) : (
            <>
              {onOpenSubscribe && (
                <div className="acc-link-block">
                  <div className="acc-link-title">
                    {me?.subscription_until
                      ? `Подписка до ${_fmtSubUntil(me.subscription_until)}`
                      : "Подписка не активна"}
                  </div>
                  <button
                    type="button"
                    className="btn btn--primary acc-link-btn"
                    onClick={onOpenSubscribe}
                  >
                    {me?.subscription_until ? "Продлить подписку" : "Оформить подписку"}
                  </button>
                  <RecurringBlock subscriptionUntil={me?.subscription_until ?? null} />
                </div>
              )}

              {push !== "unsupported" && (
                <div className="acc-link-block">
                  <div className="acc-link-title">
                    {pushOn ? "🔔 Уведомления включены" : "🔔 Напоминания о занятиях"}
                  </div>
                  {push === "denied" ? (
                    <p className="acc-hint">
                      Уведомления заблокированы в настройках браузера для этого
                      сайта. Включить обратно можно только там — в адресной
                      строке нажми на замок рядом с адресом.
                    </p>
                  ) : (
                    <>
                      <p className="acc-hint">
                        {pushOn
                          ? "Будем присылать напоминание, если пропустишь пару дней. Не чаще одного раза в день."
                          : "Короткое напоминание в браузере, если пропустишь пару дней. Работает и без Telegram."}
                      </p>
                      <button
                        type="button"
                        className={pushOn ? "btn btn--ghost acc-link-btn" : "btn btn--primary acc-link-btn"}
                        disabled={pushBusy}
                        onClick={() => void (async () => {
                          setPushBusy(true);
                          if (pushOn) {
                            await disablePush();
                            setMsg("Уведомления отключены.");
                          } else {
                            await enablePush();
                            // Состояние перечитываем, а не берём из ответа:
                            // разрешение могли дать, а подписка не создаться
                            // (нет ключей на сервере, нет сети). Показываем
                            // то, что есть на самом деле.
                            const ok = await pushSubscribed();
                            setMsg(ok
                              ? "Готово — уведомления включены."
                              : "Не получилось включить. Проверь разрешение для сайта в настройках браузера.");
                          }
                          setPushOn(await pushSubscribed());
                          setPush(pushState());
                          setPushBusy(false);
                        })()}
                      >
                        {pushBusy
                          ? "Секунду…"
                          : pushOn ? "Отключить уведомления" : "Включить уведомления"}
                      </button>
                    </>
                  )}
                </div>
              )}

              <div className="acc-link-block">
                <LevelPicker value={me?.cefr_level || ''} onSaved={async () => {setMe(await fetchMe());}} />
              </div>

              {/* B2B: кабинет школы для учителя/админа школы. */}
              {me?.org && (me.org.role === "teacher" || me.org.role === "admin") && (
                <div className="acc-link-block">
                  <div className="acc-link-title">🏫 {me.org.name}</div>
                  <button
                    type="button"
                    className="btn btn--primary acc-link-btn"
                    onClick={() => setCabinetOpen(true)}
                  >
                    Кабинет школы
                  </button>
                </div>
              )}
              {me?.org && me.org.role === "student" && (
                <div className="acc-link-block">
                  <div className="acc-link-title">
                    🏫 Ты ученик школы «{me.org.name}» — полный доступ открыт школой.
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost acc-link-btn"
                    onClick={() => void handleLeaveOrg()}
                  >
                    Выйти из школы
                  </button>
                </div>
              )}

              <div className="acc-link-title">Способы входа</div>
              <p className="acc-hint">
                Привяжи второй способ — не потеряешь прогресс, если один из них
                заблокируют. Если у него уже есть свой аккаунт, они объединятся.
              </p>
              <div className="acc-list">
                {(["telegram", "native", "yandex", "vk"] as const).map((p) => {
                  const id = me?.identities.find((i) => i.provider === p);
                  const via = id?.via === "vk" || id?.via === "ok" || id?.via === "mail" ? id.via : null;
                  return (
                    <div key={p} className="acc-row">
                      <span className="acc-row__name">{p === "vk" && via ? VK_VIA_LABEL[via] : PROVIDER_LABEL[p]}</span>
                      {id ? (
                        <span className="acc-row__on">
                          ✓ {id.email || "привязан"}
                        </span>
                      ) : (
                        <span className="acc-row__off">не привязан</span>
                      )}
                    </div>
                  );
                })}
              </div>

              {hasNative && <ChangePassword />}

              {!hasTelegram && !inTelegram && (
                tgPending ? (
                  <div className="acc-link-block">
                    <div className="acc-link-title">⏳ Ждём подтверждения в Telegram</div>
                    <p className="acc-hint">
                      Открой Telegram и нажми «Start» в боте. Этот экран
                      обновится автоматически.
                    </p>
                    <a className="btn btn--primary acc-link-btn" href={tgPending.url}>
                      Открыть Telegram ещё раз
                    </a>
                  </div>
                ) : (
                  <div className="acc-link-block">
                    <button
                      type="button"
                      className="btn btn--primary acc-link-btn"
                      onClick={startTelegramLink}
                      disabled={tgBusy}
                    >
                      ✈️ Привязать Telegram
                    </button>
                    <p className="acc-hint">Откроется приложение Telegram, нажми «Start».</p>
                  </div>
                )
              )}

              {!hasYandex && !inTelegram && (
                <div className="acc-link-block">
                  <button
                    type="button"
                    className="btn btn--primary acc-link-btn"
                    onClick={startYandexLink}
                    disabled={yandexBusy}
                  >
                    🟡 Привязать Яндекс ID
                  </button>
                  <p className="acc-hint">
                    Перейдёшь на oauth.yandex.ru, вернёшься на сайт уже привязанным.
                  </p>
                </div>
              )}

              {!hasVk && !inTelegram && (
                <div className="acc-link-block">
                  <div className="acc-link-title">Привязать ВКонтакте, Одноклассники или Mail.ru</div>
                  <VkViaRow onPick={(via) => void startVkLink(via)} disabled={vkBusy} size={48} />
                  <p className="acc-hint" style={{ marginTop: 8 }}>
                    Перейдёшь на страницу VK ID, вернёшься на сайт уже привязанным.
                  </p>
                </div>
              )}

              {!hasNative && (
                <form className="acc-link-block acc-pwd-form" onSubmit={handleSetPassword}>
                  <div className="acc-link-title">
                    Задать пароль (для входа по email)
                  </div>
                  {!accountEmail && (
                    <input
                      className="login-input"
                      type="email"
                      placeholder="Email"
                      value={pwdEmail}
                      onChange={(e) => setPwdEmail(e.target.value)}
                      required
                      inputMode="email"
                      maxLength={255}
                    />
                  )}
                  <input
                    className="login-input"
                    type="password"
                    placeholder="Пароль (от 8 символов)"
                    value={pwd1}
                    onChange={(e) => setPwd1(e.target.value)}
                    required
                    minLength={8}
                    maxLength={128}
                  />
                  <button
                    type="submit"
                    className="btn btn--primary"
                    disabled={pwdBusy}
                  >
                    {pwdBusy ? "…" : "Задать пароль"}
                  </button>
                </form>
              )}

              {hasTelegram && hasNative && (
                <div className="acc-link-block">
                  <div className="acc-link-title">Снять email/пароль</div>
                  <p className="acc-hint">
                    Останется только вход через Telegram. Подтвердить нужно
                    будет в Telegram-боте.
                  </p>
                  <button
                    type="button"
                    className="btn btn--ghost acc-link-btn"
                    onClick={handleRequestUnlinkNative}
                    disabled={unlinkBusy}
                  >
                    {unlinkBusy ? "…" : "Отвязать email/пароль"}
                  </button>
                </div>
              )}

              {msg && <p className="acc-msg">{msg}</p>}

              {onOpenTutorial && (
                <button
                  type="button"
                  className="acc-channel"
                  onClick={onOpenTutorial}
                >
                  📖 Открыть гид заново
                </button>
              )}

              <a
                className="acc-channel"
                href="https://t.me/kmo_ai"
                target="_blank"
                rel="noreferrer"
              >
                📣 Новости проекта — @kmo_ai
              </a>
              <a
                className="acc-channel"
                href="https://t.me/NuTak0e"
                target="_blank"
                rel="noreferrer"
              >
                ✍️ Связаться с автором — @NuTak0e
              </a>
            </>
          )}
        </div>

        <footer className={footerClass}>
          {!inTelegram && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => { logout(); onLoggedOut(); }}
            >
              Выйти
            </button>
          )}
          {!embedded && onClose && (
            <button type="button" className="btn btn--primary" onClick={onClose}>
              Готово
            </button>
          )}
        </footer>
      </div>
      {cabinetOpen && (
        <SchoolCabinetScreen onClose={() => setCabinetOpen(false)} />
      )}
    </div>
  );
}

/** Автопродление месячной подписки: статус, следующее списание, отключение.
 *  Показывается, только если у человека есть (или была) автоподписка. */
function RecurringBlock({ subscriptionUntil }: { subscriptionUntil: string | null }) {
  const [st, setSt] = useState<RecurringState | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirmOff, setConfirmOff] = useState(false);
  // Управление (карта, отмена) свёрнуто: в профиле видна только строка о
  // продлении, детали — по нажатию «Управление подпиской».
  const [manageOpen, setManageOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetchRecurring().then((r) => { if (alive) setSt(r); });
    return () => { alive = false; };
  }, []);

  if (!st || !["active", "canceled", "failed"].includes(st.status)) return null;

  const act = async (action: "cancel" | "resume") => {
    setBusy(true); setErr("");
    const r = await setRecurring(action);
    setBusy(false); setConfirmOff(false);
    if (r.ok) { setSt(r.state); return; }
    setErr(
      r.error === "subscription_expired"
        ? "Подписка уже закончилась — оформи её заново."
        : r.error === "method_failed"
          ? "Карта больше не принимает автосписания — оформи подписку заново."
          : "Не получилось. Попробуй ещё раз.",
    );
  };

  const amount = st.amount_rub ?? 0;
  const next = st.next_charge_at ? _fmtSubUntil(st.next_charge_at) : "";
  return (
    <div className="acc-renew">
      {st.status === "active" && (
        <>
          <div className="acc-renew__row">🔁 Подписка продлевается автоматически</div>
          <div className="acc-renew__muted">Следующее списание — {next}</div>
          {!manageOpen ? (
            <button type="button" className="acc-renew__btn acc-renew__btn--quiet" onClick={() => setManageOpen(true)}>
              Управление подпиской
            </button>
          ) : !confirmOff ? (
            <>
              <div className="acc-renew__muted">
                {amount} ₽ каждые {st.period_days ?? 30} дней
                {st.method_title ? ` · ${st.method_title}` : ""}
              </div>
              <button type="button" className="acc-renew__btn acc-renew__btn--quiet" disabled={busy} onClick={() => setConfirmOff(true)}>
                Отменить подписку
              </button>
            </>
          ) : (
            <div className="acc-renew__warn">
              <b>Отменить подписку?</b>
              <span>
                Автопродление остановится, а сохранённая карта будет отвязана —
                списаний больше не будет. Полный доступ сохранится
                {subscriptionUntil ? ` до ${_fmtSubUntil(subscriptionUntil)}` : " до конца оплаченного периода"},
                после этого для занятий потребуется подписка. Прогресс и результаты сохранятся.
              </span>
              <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                <button type="button" className="acc-renew__btn acc-renew__btn--danger" disabled={busy} onClick={() => void act("cancel")}>
                  Да, отменить
                </button>
                <button type="button" className="acc-renew__btn" disabled={busy} onClick={() => { setConfirmOff(false); setManageOpen(false); }}>
                  Оставить подписку
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {st.status === "canceled" && (
        <>
          <div className="acc-renew__row">✓ Подписка отменена, карта отвязана</div>
          <div className="acc-renew__muted">
            Автоматических списаний больше не будет. Полный доступ
            {subscriptionUntil
              ? ` до ${_fmtSubUntil(subscriptionUntil).replace(/\.$/, "")}.`
              : " до конца оплаченного периода."}
            {" "}Оформить подписку снова можно в любой момент кнопкой «Продлить подписку».
          </div>
        </>
      )}
      {st.status === "failed" && (
        <>
          <div className="acc-renew__row">⚠️ Подписка не продлилась</div>
          <div className="acc-renew__muted">
            Не получилось списать оплату с сохранённой карты. Оформи месяц заново —
            новая карта сохранится, и продление снова пойдёт автоматически.
          </div>
        </>
      )}
      {err && <div className="acc-renew__muted" style={{ color: "var(--error)" }}>{err}</div>}
    </div>
  );
}

function _fmtSubUntil(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("ru-RU", { year: "numeric", month: "long", day: "numeric" });
  } catch { return iso; }
}
