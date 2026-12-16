import { useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  ApiError,
  clearToken,
  getToken,
  setToken,
  type BroadcastJobStatus,
  type ChartPoint,
  type Metrics,
  type OnlineResponse,
  type RetentionCohort,
  type TrainingSection, type AIRoute, type AISettings, type AIProvider,
  type TrainingSettings,
  type UserBrief,
  type UserDetail,
  type UserSession,
  type LearningProgram,
  type PaymentItem,
  type PaymentsMonthChart,
  type PromoItem,
  type PromoActivation,
  type OrgItem,
  type OrgMemberItem,
  type ReferralsResponse,
  type AdLinkItem,
  type AdLinkHit,
  type UserReferral,
  type LevelTestsResponse,
  type AuthStats,
  type PushStats,
  type PushSendResult,
} from "./api";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import {
  S,
  colors,
  fmtDate,
  fmtRub,
  fmtSeconds,
  userFullName,
} from "./ui";
import { useIsMobile } from "./useIsMobile";
import { SubscriptionOffersPage } from "./SubscriptionOffersPage";

// На узких экранах делаем саму таблицу горизонтально прокручиваемой
// (display:block + overflow-x), чтобы колонки не сжимались до нечитаемости.
// whiteSpace:nowrap не даёт ячейкам переноситься — таблица скроллится целиком.
function tableStyle(isMobile: boolean, extra?: React.CSSProperties): React.CSSProperties {
  const base = { ...S.table, ...(extra ?? {}) };
  if (!isMobile) return base;
  return {
    ...base,
    display: "block",
    overflowX: "auto",
    whiteSpace: "nowrap",
    WebkitOverflowScrolling: "touch",
  };
}

// Сетка метрик: на мобиле уже минимальная ширина колонки → 2 в ряд на телефоне.
function metricsGridStyle(isMobile: boolean): React.CSSProperties {
  return {
    ...S.metricsGrid,
    gridTemplateColumns: isMobile
      ? "repeat(auto-fit, minmax(130px, 1fr))"
      : "repeat(auto-fit, minmax(170px, 1fr))",
  };
}

// ─── Простейший hash-router: #/dashboard, #/users, #/user/123, #/settings ────
function useRoute(): [string, (r: string) => void] {
  const [route, setRoute] = useState<string>(
    () => window.location.hash.replace(/^#/, "") || "/dashboard"
  );
  useEffect(() => {
    const onHash = () =>
      setRoute(window.location.hash.replace(/^#/, "") || "/dashboard");
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const navigate = (to: string) => {
    window.location.hash = to;
  };
  return [route, navigate];
}

// ─── Root ────────────────────────────────────────────────────────────────────
export default function App() {
  const [authed, setAuthed] = useState<boolean>(() => !!getToken());
  const [checking, setChecking] = useState<boolean>(!!getToken());

  // При старте, если в localStorage есть токен — проверяем, что он живой.
  useEffect(() => {
    if (!getToken()) {
      setChecking(false);
      return;
    }
    (async () => {
      try {
        await api.me();
        setAuthed(true);
      } catch {
        clearToken();
        setAuthed(false);
      } finally {
        setChecking(false);
      }
    })();
  }, []);

  if (checking) {
    return (
      <div style={S.page}>
        <div style={{ ...S.container, paddingTop: 80, textAlign: "center" }}>
          <div style={S.muted}>Проверяем доступ…</div>
        </div>
      </div>
    );
  }

  if (!authed) {
    return <Login onAuthed={() => setAuthed(true)} />;
  }

  return <Shell onLogout={() => setAuthed(false)} />;
}

// ─── Login ───────────────────────────────────────────────────────────────────
function Login({ onAuthed }: { onAuthed: () => void }) {
  const [token, setT] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await api.me(token.trim());
      setToken(token.trim());
      onAuthed();
    } catch (e) {
      if (e instanceof ApiError) {
        setErr(
          e.status === 401
            ? "Неверный токен"
            : e.status === 503
            ? "ADMIN_TOKEN не задан на сервере (см. .env)"
            : e.message
        );
      } else {
        setErr("Не удалось связаться с сервером");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        ...S.page,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <form
        onSubmit={submit}
        style={{
          ...S.card,
          width: "100%",
          maxWidth: 360,
          margin: 0,
        }}
      >
        <h1 style={{ ...S.h2, marginBottom: 4 }}>🛠 Admin Panel</h1>
        <p style={{ ...S.muted, marginBottom: 20 }}>AI English Tutor</p>
        <label style={S.label}>ADMIN_TOKEN</label>
        <input
          style={S.input}
          type="password"
          value={token}
          onChange={(e) => setT(e.target.value)}
          placeholder="Токен из .env ADMIN_TOKEN"
          autoFocus
        />
        {err && <div style={{ ...S.erroror, marginTop: 12 }}>{err}</div>}
        <button
          type="submit"
          disabled={busy || !token.trim()}
          style={{
            ...S.btn,
            width: "100%",
            marginTop: 16,
            opacity: busy || !token.trim() ? 0.6 : 1,
          }}
        >
          {busy ? "Проверяем…" : "Войти"}
        </button>
      </form>
    </div>
  );
}

// ─── Shell (header + routes) ─────────────────────────────────────────────────
function Shell({ onLogout }: { onLogout: () => void }) {
  const [route, navigate] = useRoute();
  const isMobile = useIsMobile();

  const logout = () => {
    clearToken();
    onLogout();
    navigate("/dashboard");
  };

  let view: JSX.Element;
  if (route.startsWith("/user/")) {
    const idStr = route.slice("/user/".length);
    const id = parseInt(idStr, 10);
    view = isNaN(id) ? (
      <UsersList />
    ) : (
      <UserPage id={id} onBack={() => navigate("/users")} />
    );
  } else if (route === "/users") {
    view = <UsersList />;
  } else if (route === "/payments") {
    view = <PaymentsPage />;
  } else if (route === "/subscription-offers") {
    view = <SubscriptionOffersPage onUser={id => navigate(`/user/${id}`)} />;
  } else if (route === "/promo") {
    view = <PromosPage />;
  } else if (route === "/orgs") {
    view = <OrgsPage />;
  } else if (route === "/referrals") {
    view = <ReferralsPage />;
  } else if (route === "/level-tests") {
    view = <LevelTestsPage />;
  } else if (route === "/push") {
    view = <PushPage />;
  } else if (route === "/broadcast") {
    view = <BroadcastPage />;
  } else if (route === "/settings") {
    view = <SettingsPage />;
  } else {
    view = <Dashboard />;
  }

  const navBtn = (path: string, label: string) => {
    const active =
      path === route || (path === "/users" && route.startsWith("/user/"));
    return (
      <button
        style={{
          ...S.navLink,
          ...(active ? S.navLinkActive : {}),
          whiteSpace: "nowrap",
          flexShrink: 0,
        }}
        onClick={() => navigate(path)}
      >
        {label}
      </button>
    );
  };

  return (
    <div style={S.page}>
      <header
        style={{
          ...S.header,
          ...(isMobile
            ? { flexDirection: "column", alignItems: "stretch", gap: 10, padding: "12px 14px" }
            : {}),
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <h1 style={{ ...S.headerTitle, ...(isMobile ? { fontSize: 16 } : {}) }}>
            🛠 Admin · English Tutor
          </h1>
          {isMobile && (
            <button style={S.btnSecondary} onClick={logout}>
              Выйти
            </button>
          )}
        </div>
        <nav
          style={{ ...S.nav, minWidth: 0, overflowX: "auto", ...(isMobile ? { gap: 6, flex: "none" } : {}) }}
          className={isMobile ? "adm-nav-scroll" : undefined}
        >
          {navBtn("/dashboard", "Метрики")}
          {navBtn("/users", "Пользователи")}
          {navBtn("/payments", "Платежи")}
          {navBtn("/subscription-offers", "Опрос подписки")}
          {navBtn("/promo", "Промокоды")}
          {navBtn("/orgs", "Школы")}
          {navBtn("/referrals", "Рефералка")}
          {navBtn("/level-tests", "Тест уровня")}
          {navBtn("/push", "Уведомления")}
          {navBtn("/broadcast", "Массовые")}
          {navBtn("/settings", "Настройки")}
        </nav>
        {!isMobile && (
          <button style={S.btnSecondary} onClick={logout}>
            Выйти
          </button>
        )}
      </header>
      <div
        style={{
          ...S.container,
          ...(isMobile ? { padding: 14 } : {}),
        }}
      >
        {view}
      </div>
    </div>
  );
}

// ─── Режимы: метки и бейджи ──────────────────────────────────────────────────
const MODE_META: Record<string, { label: string; emoji: string }> = {
  voice: { label: "Разговор", emoji: "🎙" },
  chat: { label: "Чат", emoji: "💬" },
  listening: { label: "Слушание", emoji: "🎧" },
  grammar: { label: "Грамматика", emoji: "📝" },
  srs: { label: "Слова", emoji: "📚" },
  lesson: { label: "Полный урок", emoji: "📖" },
};

function modeMeta(mode: string): { label: string; emoji: string } {
  return MODE_META[mode] ?? { label: mode, emoji: "•" };
}

// Провайдеры входа → компактные иконки для списка/детали.
// Ключи способов входа приходят с backend'а (Repo.identity_key): у VK ID
// важно, через какой сервис вошли — vk:vk / vk:ok / vk:mail.
const PROVIDER_EMOJI: Record<string, string> = {
  telegram: "✈️",
  native: "✉️",
  yandex: "🟡",
  vk: "🔵",
  "vk:vk": "🔵",
  "vk:ok": "🟠",
  "vk:mail": "📧",
};
const PROVIDER_NAME: Record<string, string> = {
  telegram: "Telegram",
  native: "Email/пароль",
  yandex: "Яндекс ID",
  vk: "ВКонтакте",
  "vk:vk": "ВКонтакте",
  "vk:ok": "Одноклассники",
  "vk:mail": "Mail.ru",
  none: "Без привязки (Mini App до входа)",
};
function authProvidersLabel(providers?: string[]): string {
  if (!providers || providers.length === 0) return "—";
  return providers.map((p) => PROVIDER_EMOJI[p] ?? p).join(" ");
}
function providerNames(providers?: string[]): string {
  return (providers || []).map((p) => PROVIDER_NAME[p] ?? p).join(", ");
}

function modeBadgeStyle(mode: string): React.CSSProperties {
  if (mode === "voice") return S.modeBadgeVoice;
  if (mode === "listening") return S.modeBadgeListening;
  if (mode === "grammar") return S.modeBadgeGrammar;
  return S.modeBadgeChat;
}

// ─── Онлайн-панель: кто сейчас занимается (автообновление 5с) ─────────────────
function OnlinePanel({ onOpenUser }: { onOpenUser: (id: number) => void }) {
  const isMobile = useIsMobile();
  const [online, setOnline] = useState<OnlineResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const tick = async () => {
      try {
        const r = await api.online();
        if (!cancelled) {
          setOnline(r);
          setErr(null);
        }
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  const count = online?.count ?? 0;
  const bm = online?.by_mode ?? {};

  return (
    <div style={{ ...S.card, marginBottom: 20 }}>
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 14,
          flexWrap: "wrap",
        }}
      >
        <h3 style={{ ...S.h3, margin: 0 }}>
          🟢 Сейчас занимается: {count}
        </h3>
        <span style={S.muted}>
          {modeMeta("voice").emoji} {bm.voice ?? 0} ·{" "}
          {modeMeta("chat").emoji} {bm.chat ?? 0} ·{" "}
          {modeMeta("listening").emoji} {bm.listening ?? 0} ·{" "}
          {modeMeta("grammar").emoji} {bm.grammar ?? 0} ·{" "}
          {modeMeta("srs").emoji} {bm.srs ?? 0}
        </span>
      </div>

      {err && <div style={{ ...S.muted, marginTop: 8 }}>Не удалось обновить: {err}</div>}

      {count === 0 ? (
        <div style={{ ...S.muted, marginTop: 12 }}>Сейчас никого нет онлайн.</div>
      ) : (
        <table style={tableStyle(isMobile, { marginTop: 12 })}>
          <thead>
            <tr>
              <th style={S.th}>Юзер</th>
              <th style={S.th}>Режим</th>
              <th style={S.th}>Уровень</th>
              <th style={S.th}>Тема/роль</th>
              <th style={S.th}>В сессии</th>
            </tr>
          </thead>
          <tbody>
            {(online?.sessions ?? []).map((s) => (
              <tr key={s.user_id}>
                <td style={S.td}>
                  <a
                    href={`#/user/${s.user_id}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onOpenUser(s.user_id);
                    }}
                    style={{ color: colors.primary, cursor: "pointer" }}
                  >
                    {s.username
                      ? `@${s.username}`
                      : s.first_name || `#${s.user_id}`}
                  </a>
                </td>
                <td style={S.td}>
                  <span style={modeBadgeStyle(s.mode)}>
                    {modeMeta(s.mode).emoji} {modeMeta(s.mode).label}
                  </span>
                </td>
                <td style={S.td}>{s.level || "—"}</td>
                <td style={S.td}>{s.role || "—"}</td>
                <td style={S.td}>{fmtSeconds(s.duration_sec)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ─── Карточка «Режимы сегодня» + топ listening-категорий ─────────────────────
function TokenUsageCard() {
  const [days, setDays] = useState(30);
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof api.aiTokens>> | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setUsage(null);
    setError("");
    api.aiTokens(days).then(data => { if (active) setUsage(data); })
      .catch(e => { if (active) setError(String(e)); });
    return () => { active = false; };
  }, [days]);
  return <section style={{...S.card, marginBottom: 16}} aria-labelledby="token-usage-title">
    <header className="token-usage-header">
      <h3 id="token-usage-title" style={{...S.h3, margin: 0}}>Расход токенов</h3>
      <div className="token-period" role="group" aria-label="Период расхода токенов">
        {([1, 7, 30] as const).map(period => <button key={period} type="button"
          aria-pressed={period === days} onClick={() => setDays(period)}>
          {period === 1 ? "Сегодня" : period + " дней"}
        </button>)}
      </div>
    </header>
    {error && <p role="alert" style={S.erroror}>{error}</p>}
    {!usage && !error && <p role="status" style={S.muted}>Загружаем…</p>}
    {usage && <div className="token-providers">
      {(["local", "polza"] as const).map(key => {
        const row = usage[key] ?? {input: 0, output: 0};
        return <article key={key} className="token-provider">
          <h4>{key === "local" ? "Свой GPU" : "Polza AI"}</h4>
          <strong aria-label="Всего токенов">{(row.input + row.output).toLocaleString("ru-RU")}</strong>
          <dl>{([["Входные", row.input], ["Выходные", row.output]] as const).map(([name, n]) =>
            <div key={name}><dt>{name}</dt><dd>{n.toLocaleString("ru-RU")}</dd></div>)}</dl>
        </article>;
      })}
    </div>}
    <p className="token-note">По данным текстовых моделей с момента включения учёта. Дни по Москве.</p>
  </section>;
}

function ModesTodayCard({ metrics }: { metrics: Metrics }) {
  const isMobile = useIsMobile();
  const modes = metrics.modes_today ?? {};
  const order = ["voice", "chat", "listening", "grammar", "srs"];
  const topCats = metrics.listening_top_categories ?? [];

  return (
    <div style={{ ...S.card, marginTop: 20 }}>
      <h3 style={S.h3}>Режимы сегодня</h3>
      <div style={metricsGridStyle(isMobile)}>
        {order.map((mode) => {
          const stat = modes[mode] ?? { sessions: 0, minutes: 0 };
          const meta = modeMeta(mode);
          return (
            <div key={mode} style={S.metricCard}>
              <p style={S.metricValue}>
                {meta.emoji} {stat.sessions}
              </p>
              <p style={S.metricLabel}>
                {meta.label} · {stat.minutes} мин
              </p>
            </div>
          );
        })}
      </div>

      {topCats.length > 0 && (
        <div style={{ marginTop: 14 }}>
          <p style={{ ...S.metricLabel, marginBottom: 8 }}>
            🎧 Топ тем подкастов (7 дней)
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {topCats.map((c) => (
              <span key={c.category} style={S.modeBadgeListening}>
                {c.category} · {c.count}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Карточка «Средний активный юзер» (заходил более 2 раз) ──────────────────
function ActiveAvgCard({ metrics }: { metrics: Metrics }) {
  const isMobile = useIsMobile();
  // Основной показатель — за 30 дней (живая активность); фолбэк — за всё время.
  const avg30 = metrics.active_avg_30d;
  const avgAll = metrics.active_avg;
  const primary = avg30 && avg30.active_users > 0 ? avg30 : avgAll;
  if (!primary || primary.active_users === 0) return null;
  const isWindow = primary === avg30;

  const order = ["speaking", "listening", "grammar", "srs"];
  const bm = primary.by_mode_minutes ?? {};

  return (
    <div style={{ ...S.card, marginTop: 20 }}>
      <h3 style={S.h3}>Средний активный юзер</h3>
      <p style={{ ...S.metricLabel, marginTop: -6, marginBottom: 14 }}>
        По {primary.active_users} юзерам, заходившим более 2 раз
        {isWindow ? " за 30 дней" : " (за всё время)"} · в среднем{" "}
        <b>{primary.avg_minutes_total} мин</b> на человека
      </p>
      <div style={metricsGridStyle(isMobile)}>
        {order.map((mode) => {
          const meta = modeMeta(mode);
          return (
            <div key={mode} style={S.metricCard}>
              <p style={S.metricValue}>
                {meta.emoji} {bm[mode] ?? 0}
              </p>
              <p style={S.metricLabel}>{meta.label} · мин/чел</p>
            </div>
          );
        })}
      </div>
      {isWindow && avgAll && avgAll.active_users > 0 && (
        <p style={{ ...S.metricLabel, marginTop: 12 }}>
          За всё время: <b>{avgAll.avg_minutes_total} мин</b>/чел ·{" "}
          {avgAll.active_users} активных юзеров
        </p>
      )}
    </div>
  );
}

// ─── Dashboard ───────────────────────────────────────────────────────────────
function Dashboard() {
  const isMobile = useIsMobile();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [dauSeries, setDauSeries] = useState<ChartPoint[] | null>(null);
  const [revSeries, setRevSeries] = useState<ChartPoint[] | null>(null);
  const [newUsersSeries, setNewUsersSeries] = useState<ChartPoint[] | null>(null);
  const [retention, setRetention] = useState<RetentionCohort[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [_dashRoute, dashNavigate] = useRoute();

  const load = async () => {
    setErr(null);
    try {
      // Графики и retention тянем параллельно с основными метриками — их
      // ошибки не должны убивать основной дашборд (catch → пустые массивы).
      const [m, dau, rev, nu, ret] = await Promise.all([
        api.metrics(),
        api.chartSeries("dau", 30).catch(() => ({ series: [] as ChartPoint[] })),
        api.chartSeries("revenue", 30).catch(() => ({ series: [] as ChartPoint[] })),
        api.chartSeries("new-users", 30).catch(() => ({ series: [] as ChartPoint[] })),
        api.retention(30).catch(() => ({ cohorts: [] as RetentionCohort[] })),
      ]);
      setMetrics(m);
      setDauSeries(dau.series);
      setRevSeries(rev.series);
      setNewUsersSeries(nu.series);
      setRetention(ret.cohorts);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (err) return <div style={S.erroror}>{err}</div>;
  if (!metrics) return <div style={S.muted}>Загружаем метрики…</div>;

  // Берём всё через num() — если backend вдруг вернёт null/undefined,
  // не падаем, а показываем 0.
  const num = (v: number | null | undefined): string =>
    (v == null ? 0 : v).toString();
  const items: { label: string; value: string; description?: string }[] = [
    { label: "В Mini App всего", value: num(metrics.total_users) },
    { label: "Активировали бота", value: num(metrics.bot_activated_total) },
    { label: "Новых в Mini App сегодня", value: num(metrics.new_users_today) },
    { label: "Активаций бота сегодня", value: num(metrics.bot_activated_today) },
    { label: "Активных подписок", value: num(metrics.active_subscriptions) },
    { label: "Заблокировано", value: num(metrics.blocked_users) },
    { label: "DAU (сегодня)", value: num(metrics.dau) },
    { label: "WAU (7 дн.)", value: num(metrics.wau) },
    { label: "MAU (30 дн.)", value: num(metrics.mau) },
    { label: "Минут сегодня", value: num(metrics.minutes_today) },
    {
      label: "LTV платного подписчика",
      value: metrics.paid_subscriber_ltv_rub == null ? "—" : fmtRub(metrics.paid_subscriber_ltv_rub),
      description: "Средняя сумма всех успешных оплат личной подписки на одного плательщика за всё время.",
    },
    { label: "Выручка всего", value: fmtRub(metrics.total_revenue_rub ?? 0) },
  ];

  return (
    <div>
      <OnlinePanel onOpenUser={(uid) => dashNavigate(`/user/${uid}`)} />

      <h2 style={S.h2}>Метрики</h2>
      <div style={metricsGridStyle(isMobile)}>
        {items.map((it) => (
          <div key={it.label} style={S.metricCard} title={it.description}>
            <p style={S.metricValue}>{it.value}</p>
            <p style={S.metricLabel}>{it.label}</p>
          </div>
        ))}
      </div>

      <ModesTodayCard metrics={metrics} />
      <ActiveAvgCard metrics={metrics} />
      <AuthStatsCard />

      <ChartBlock
        title="DAU за 30 дней"
        data={dauSeries}
        color={colors.primary}
        kind="line"
      />
      <ChartBlock
        title="Выручка за 30 дней (₽)"
        data={revSeries}
        color={colors.success}
        kind="bar"
        valueFormatter={(v) => `${v.toLocaleString("ru-RU")} ₽`}
      />
      <ChartBlock
        title="Новые юзеры за 30 дней"
        data={newUsersSeries}
        color={colors.warning}
        kind="bar"
      />

      <RetentionTable data={retention} />
    </div>
  );
}

// ─── Способы входа (миграция 0040) ───────────────────────────────────────────

const AUTH_ORDER = ["yandex", "vk:vk", "vk:ok", "vk:mail", "native", "telegram", "none"];

function AuthStatsCard() {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<AuthStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setData(null); setErr(null);
    api.authStats(days).then((r) => { if (alive) setData(r); })
      .catch((e) => { if (alive) setErr(e instanceof Error ? e.message : String(e)); });
    return () => { alive = false; };
  }, [days]);

  const keys = data
    ? Array.from(new Set([...AUTH_ORDER, ...Object.keys(data.signups), ...Object.keys(data.totals)]))
        .filter((k) => (data.signups[k] || 0) + (data.totals[k] || 0) > 0)
    : [];
  const maxSignup = data ? Math.max(1, ...Object.values(data.signups)) : 1;
  return (
    <div style={S.chartCard}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ ...S.chartTitle, margin: 0 }}>🔑 Способы входа</h3>
        <div style={{ display: "flex", gap: 6 }}>
          {[7, 30, 90].map((d) => (
            <button key={d} style={days === d ? S.tabActive : S.tab} onClick={() => setDays(d)}>{d} дн.</button>
          ))}
        </div>
      </div>
      {err && <div style={S.error}>{err}</div>}
      {!data ? (
        !err && <div style={S.muted}>Загрузка…</div>
      ) : keys.length === 0 ? (
        <div style={S.muted}>Нет данных</div>
      ) : (
        <>
          <div style={{ fontSize: 13, color: colors.textMuted, margin: "8px 0 12px" }}>
            Регистрации за {data.period_days} дн. по первому способу входа (всего новых: {data.new_users})
            и сколько привязок каждого способа сейчас.
          </div>
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Способ</th>
                <th style={S.th}>Регистрации</th>
                <th style={S.th}>Доля</th>
                <th style={S.th}>Привязано всего</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => {
                const n = data.signups[k] || 0;
                return (
                  <tr key={k}>
                    <td style={S.td}>{PROVIDER_EMOJI[k] ?? ""} {PROVIDER_NAME[k] ?? k}</td>
                    <td style={S.td}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ width: `${Math.round(100 * n / maxSignup)}px`, height: 8, borderRadius: 4, background: colors.primary, opacity: n ? 1 : 0.15 }} />
                        <b>{n}</b>
                      </div>
                    </td>
                    <td style={S.td}>{data.new_users ? `${Math.round(100 * n / data.new_users)}%` : "—"}</td>
                    <td style={S.td}>{data.totals[k] ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ─── Чарты и retention для дашборда ──────────────────────────────────────────

function ChartBlock({
  title,
  data,
  color,
  kind,
  valueFormatter,
}: {
  title: string;
  data: ChartPoint[] | null;
  color: string;
  kind: "line" | "bar";
  valueFormatter?: (v: number) => string;
}) {
  if (data === null) {
    return (
      <div style={S.chartCard}>
        <h3 style={S.chartTitle}>{title}</h3>
        <div style={S.muted}>Загрузка…</div>
      </div>
    );
  }
  if (data.length === 0) {
    return (
      <div style={S.chartCard}>
        <h3 style={S.chartTitle}>{title}</h3>
        <div style={S.muted}>Нет данных</div>
      </div>
    );
  }
  // Короткая ось X: ДД.ММ, потому что 30 точек YYYY-MM-DD не влезает.
  const formatted = data.map((p) => ({
    ...p,
    label: p.date.slice(5).replace("-", "."),
  }));
  return (
    <div style={S.chartCard}>
      <h3 style={S.chartTitle}>{title}</h3>
      <div style={{ width: "100%", height: 220 }}>
        <ResponsiveContainer>
          {kind === "line" ? (
            <LineChart data={formatted} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
              <CartesianGrid stroke={colors.border} strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: colors.textMuted }} />
              <YAxis tick={{ fontSize: 11, fill: colors.textMuted }} allowDecimals={false} />
              <Tooltip
                formatter={(v: number) =>
                  valueFormatter ? valueFormatter(v) : String(v)
                }
                labelStyle={{ color: colors.text }}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke={color}
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          ) : (
            <BarChart data={formatted} margin={{ top: 8, right: 16, bottom: 4, left: 0 }}>
              <CartesianGrid stroke={colors.border} strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: colors.textMuted }} />
              <YAxis tick={{ fontSize: 11, fill: colors.textMuted }} allowDecimals={false} />
              <Tooltip
                formatter={(v: number) =>
                  valueFormatter ? valueFormatter(v) : String(v)
                }
                labelStyle={{ color: colors.text }}
              />
              <Bar dataKey="value" fill={color} isAnimationActive={false} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function RetentionTable({ data }: { data: RetentionCohort[] | null }) {
  const isMobile = useIsMobile();
  if (data === null) {
    return (
      <div style={S.chartCard}>
        <h3 style={S.chartTitle}>Retention по cohort'ам (D1 / D7 / D30)</h3>
        <div style={S.muted}>Загрузка…</div>
      </div>
    );
  }
  if (data.length === 0) {
    return (
      <div style={S.chartCard}>
        <h3 style={S.chartTitle}>Retention по cohort'ам (D1 / D7 / D30)</h3>
        <div style={S.muted}>Нет данных</div>
      </div>
    );
  }
  const cell = (val: number | null, size: number) => {
    if (val === null) return "—";
    const pct = size > 0 ? Math.round((val / size) * 100) : 0;
    return `${val} (${pct}%)`;
  };
  return (
    <div style={S.chartCard}>
      <h3 style={S.chartTitle}>Retention по cohort'ам (D1 / D7 / D30)</h3>
      <table style={tableStyle(isMobile)}>
        <thead>
          <tr>
            <th style={S.th}>Cohort</th>
            <th style={S.th}>Size</th>
            <th style={S.th}>D1</th>
            <th style={S.th}>D7</th>
            <th style={S.th}>D30</th>
          </tr>
        </thead>
        <tbody>
          {data.map((c) => (
            <tr key={c.cohort_date}>
              <td style={S.td}>{c.cohort_date}</td>
              <td style={S.td}>{c.size}</td>
              <td style={S.td}>{cell(c.d1, c.size)}</td>
              <td style={S.td}>{cell(c.d7, c.size)}</td>
              <td style={S.td}>{cell(c.d30, c.size)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Users list ──────────────────────────────────────────────────────────────
function subscriptionLabel(user: UserBrief) {
  if (!user.has_subscription) return "нет";
  if (user.subscription_until && Date.parse(user.subscription_until) > Date.now()) {
    return `до ${fmtDate(user.subscription_until)}`;
  }
  return "Школьный доступ";
}

const USERS_PAGE = 50;

function UsersList() {
  const isMobile = useIsMobile();
  const [q, setQ] = useState("");
  // appliedQ — текущий "зафиксированный" запрос, по которому уже идёт
  // пагинация. Меняем только при submit/Enter, чтобы не дёргать запрос
  // на каждый keypress.
  const [appliedQ, setAppliedQ] = useState("");
  const [subscription, setSubscription] = useState("");
  const latest = useRef(0);
  const [items, setItems] = useState<UserBrief[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [_, navigate] = useRoute();

  const loadPage = async (query: string, offset: number, filter: string) => {
    const request = ++latest.current;
    setLoading(true);
    setErr(null);
    try {
      const list = await api.users(query, USERS_PAGE, offset, filter ? filter === "active" : undefined);
      if (request !== latest.current) return;
      const batch = Array.isArray(list) ? list : [];
      setItems((prev) => {
        const base = offset === 0 || prev === null ? [] : prev;
        return [...base, ...batch];
      });
      setHasMore(batch.length === USERS_PAGE);
    } catch (e) {
      if (request !== latest.current) return;
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      if (request === latest.current) setLoading(false);
    }
  };

  useEffect(() => {
    loadPage("", 0, "");
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setAppliedQ(q);
    setItems([]);
    setHasMore(true);
    loadPage(q, 0, subscription);
  };

  const loadMore = () => {
    if (loading || !hasMore || items === null) return;
    loadPage(appliedQ, items.length, subscription);
  };

  return (
    <div>
      <h2 style={S.h2}>Пользователи</h2>
      <form onSubmit={submit} style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
        <select aria-label="Фильтр по подписке" style={S.input} value={subscription} onChange={(e) => {
          const filter = e.target.value;
          setSubscription(filter);
          setAppliedQ(q);
          setItems(null);
          void loadPage(q, 0, filter);
        }}>
          <option value="">Все пользователи</option>
          <option value="active">С активной подпиской</option>
          <option value="inactive">Без активной подписки</option>
        </select>
        <input
          style={{ ...S.input, flex: 1 }}
          placeholder="Поиск: имя, @username, tg_id или email"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button type="submit" style={S.btn} disabled={loading}>
          {loading ? "…" : "Найти"}
        </button>
      </form>

      {err && <div style={S.erroror}>{err}</div>}
      {items && (
        <div style={S.card}>
          {items.length === 0 ? (
            <div style={S.muted}>Никого не нашли.</div>
          ) : (
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Имя</th>
                  <th style={S.th}>@username</th>
                  <th style={S.th}>TG ID</th>
                  <th style={S.th}>Вход</th>
                  <th style={S.th}>Подписка</th>
                  <th style={S.th}>Автопродление</th>
                  <th style={S.th}>Блок</th>
                  <th style={S.th}>Создан</th>
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr
                    key={u.id}
                    style={S.rowClickable}
                    onClick={() => navigate(`/user/${u.id}`)}
                  >
                    <td style={S.td}>{userFullName(u)}</td>
                    <td style={S.td}>{u.username ? `@${u.username}` : "—"}</td>
                    <td style={S.td}>{u.tg_id ?? "—"}</td>
                    <td style={S.td}>{authProvidersLabel(u.auth_providers)}</td>
                    <td style={S.td}>
                      {u.has_subscription ? (
                        <span
                          style={{
                            ...S.badge,
                            backgroundColor: colors.successBg,
                            color: colors.success,
                          }}
                        >
                          {subscriptionLabel(u)}
                        </span>
                      ) : (
                        <span style={{ ...S.badge, color: colors.textMuted }}>
                          нет
                        </span>
                      )}
                    </td>
                    <td style={S.td}>{u.auto_renew_enabled ? "Включено" : "Отключено"}</td>
                    <td style={S.td}>
                      {u.is_blocked ? (
                        <span
                          style={{
                            ...S.badge,
                            backgroundColor: colors.dangerBg,
                            color: colors.danger,
                          }}
                        >
                          заблокирован
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={S.td}>{fmtDate(u.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {items.length > 0 && (
            <div
              style={{
                display: "flex",
                justifyContent: "center",
                marginTop: 12,
                gap: 12,
                alignItems: "center",
              }}
            >
              <span style={S.muted}>Показано: {items.length}</span>
              {hasMore && (
                <button
                  style={S.btnSecondary}
                  onClick={loadMore}
                  disabled={loading}
                >
                  {loading ? "Загружаем…" : "Загрузить ещё"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── User detail ─────────────────────────────────────────────────────────────
function AdminPasswordReset({ user }: { user: UserDetail }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get("password"));
    if (password !== fields.get("repeat")) {
      setError("Пароли не совпадают");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.resetPassword(user.id, password);
      setEditing(false);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось сохранить пароль");
    } finally { setBusy(false); }
  };
  return <div style={{marginTop: 12}}>
    {editing ? <form onSubmit={submit} style={{...S.card, display: "grid", gap: 10, maxWidth: 420}}>
      <strong>Новый пароль для {user.email || "ID " + user.id}</strong>
      <input type="password" name="password" required minLength={8} maxLength={128} style={S.input}
        autoComplete="new-password" aria-label="Новый пароль" placeholder="Новый пароль (от 8 символов)" />
      <input type="password" name="repeat" required maxLength={128} style={S.input}
        autoComplete="new-password" aria-label="Повторите пароль" placeholder="Повторите пароль" />
      {error && <span role="alert" style={S.erroror}>{error}</span>}
      <div style={{display: "flex", gap: 8, flexWrap: "wrap"}}>
        <button style={S.btn} disabled={busy}>{busy ? "Сохраняем…" : "Сохранить пароль"}</button>
        <button type="button" style={S.btnSecondary} disabled={busy}
          onClick={() => { setEditing(false); setError(""); }}>Отмена</button>
      </div>
    </form> : <button style={S.btnSecondary} onClick={() => {
      setSaved(false); setEditing(true);
    }}>Сменить пароль</button>}
    {saved && <p style={S.success} role="status">Пароль изменён</p>}
  </div>;
}

function CancelAutopay({ user, onSaved }: { user: UserDetail; onSaved: (user: UserDetail) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function cancel() {
    setBusy(true);
    setError("");
    try {
      onSaved(await api.cancelAutopay(user.id));
    } catch {
      setError("Не удалось подтвердить отключение. Проверьте статус и попробуйте снова.");
    } finally { setBusy(false); }
  }
  return <div style={{ marginTop: 16 }}>
    {!confirming ? <button style={S.btnSecondary} onClick={() => setConfirming(true)}>Отключить автоплатёж</button> :
      <div style={{ border: "1px solid #e4c5ad", borderRadius: 14, padding: 16, maxWidth: 490 }}>
        <strong>Отключить автоплатёж для пользователя №{user.id}?</strong>
        <p style={{ ...S.muted, lineHeight: 1.55 }}>Карта будет отвязана. Новых списаний и повторных попыток не будет.
          Оплаченный доступ сохранится. Для подключения понадобится новая оплата.</p>
        <div style={{display:"flex", gap:10, flexWrap:"wrap"}}>
          <button style={S.btnDanger} disabled={busy} onClick={cancel}>{busy ? "Отключаем…" : "Да, отключить"}</button>
          <button style={S.btnSecondary} disabled={busy} onClick={() => {setConfirming(false); setError("");}}>Отмена</button>
        </div>
        {error && <p role="alert" style={S.erroror}>{error}</p>}
      </div>}
  </div>;
}

function UserPage({ id, onBack }: { id: number; onBack: () => void }) {
  const [u, setU] = useState<UserDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "sessions">("overview");

  const load = async () => {
    setErr(null);
    try {
      setU(await api.user(id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  useEffect(() => {
    load();
  }, [id]);

  if (err) return <div style={S.erroror}>{err}</div>;
  if (!u) return <div style={S.muted}>Загружаем…</div>;

  const withToast = async (fn: () => Promise<UserDetail>, success: string) => {
    setErr(null);
    setMsg(null);
    try {
      setU(await fn());
      setMsg(success);
      setTimeout(() => setMsg(null), 2500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <button style={{ ...S.btnSecondary, marginBottom: 12 }} onClick={onBack}>
        ← К списку
      </button>
      <h2 style={S.h2}>{userFullName(u)}</h2>
      <div style={S.muted}>
        tg_id {u.tg_id ?? "—"}
        {u.username ? ` · @${u.username}` : ""} · язык {u.language_code || "—"}{" "}
        · создан {fmtDate(u.created_at)}
      </div>
      <div style={{ ...S.muted, marginTop: 4 }}>
        Вход: {authProvidersLabel(u.auth_providers)}
        {u.auth_providers && u.auth_providers.length
          ? ` (${providerNames(u.auth_providers)})`
          : ""}
        {u.email ? ` · ${u.email}` : ""}
      </div>

      {u.id === id && u.auth_providers?.includes("native") && <AdminPasswordReset key={id} user={u} />}

      {msg && <div style={{ ...S.success, marginTop: 12 }}>{msg}</div>}
      {err && <div style={{ ...S.erroror, marginTop: 12 }}>{err}</div>}

      <div style={{ ...S.tabs, marginTop: 16 }}>
        <button
          style={tab === "overview" ? S.tabActive : S.tab}
          onClick={() => setTab("overview")}
        >
          Обзор
        </button>
        <button
          style={tab === "sessions" ? S.tabActive : S.tab}
          onClick={() => setTab("sessions")}
        >
          Сессии
        </button>
      </div>

      {tab === "sessions" && <SessionsTab userId={id} />}
      {tab === "overview" && (
        <>
      {/* ── Статус ──────────────────────── */}
      <div style={{ ...S.card, marginTop: 0 }}>
        <h3 style={S.h3}>Статус</h3>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <StatusPill
            label="Подписка"
            value={subscriptionLabel(u)}
            tone={u.has_subscription ? "success" : "muted"}
          />
          <StatusPill label="Автопродление" value={u.auto_renew_enabled ? "Включено" : "Отключено"} tone={u.auto_renew_enabled ? "success" : "muted"} />
          {u.cefr_level && (
            <StatusPill
              label="Уровень (тест)"
              value={
                u.cefr_level +
                (u.cefr_tested_at ? ` · ${fmtDate(u.cefr_tested_at)}` : "")
              }
              tone="muted"
            />
          )}
          <StatusPill
            label="Блокировка"
            value={u.is_blocked ? "заблокирован" : "активен"}
            tone={u.is_blocked ? "danger" : "success"}
          />
          <StatusPill
            label="Сегодня"
            value={fmtSeconds(u.used_seconds_today)}
            tone="muted"
          />
          <StatusPill
            label="Бонус сегодня"
            value={fmtSeconds(u.bonus_seconds_today ?? 0)}
            tone={(u.bonus_seconds_today ?? 0) > 0 ? "success" : "muted"}
          />
          <StatusPill
            label="Практика всего"
            value={fmtSeconds(u.used_seconds_total ?? 0)}
            tone="muted"
          />
          <StatusPill
            label="Напоминание"
            value={
              u.reminder_enabled
                ? `в ${(u.reminder_hour_msk ?? 19).toString().padStart(2, "0")}:00 МСК`
                : "выключено"
            }
            tone={u.reminder_enabled ? "success" : "muted"}
          />
        </div>
        {u.auto_renew_enabled && <CancelAutopay key={u.id} user={u} onSaved={updated => {
          setU(updated);
          setMsg("Автоплатёж отключён. Карта отвязана.");
        }} />}
      </div>

      {/* ── Рефералка ───────────────────── */}
      <UserReferralCard userId={id} />
      <LearningProgramCard userId={id} />

      {/* ── Активность (стрик / режимы / словарь / медали) ── */}
      <div style={{ ...S.card, marginTop: 16 }}>
        <h3 style={S.h3}>Активность</h3>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <StatusPill
            label="Стрик"
            value={
              (u.streak_current ?? 0) > 0
                ? `🔥 ${u.streak_current} дн. · рекорд ${u.streak_best ?? 0}`
                : `нет · рекорд ${u.streak_best ?? 0}`
            }
            tone={(u.streak_current ?? 0) > 0 ? "success" : "muted"}
          />
          <StatusPill
            label="Последняя практика"
            value={u.last_practice_date ? fmtDate(u.last_practice_date) : "—"}
            tone="muted"
          />
          <StatusPill
            label="Слов в словаре"
            value={(u.words_count ?? 0).toString()}
            tone={(u.words_count ?? 0) > 0 ? "success" : "muted"}
          />
          <StatusPill
            label="📝 Темы грамматики"
            value={`${u.grammar_topics_done ?? 0} / ${u.grammar_topics_total ?? 0}`}
            tone={(u.grammar_topics_done ?? 0) > 0 ? "success" : "muted"}
          />
          <StatusPill
            label="Медали"
            value={`${u.achievements_earned ?? 0} / ${u.achievements_total ?? 0}`}
            tone={(u.achievements_earned ?? 0) > 0 ? "success" : "muted"}
          />
        </div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 12 }}>
          {["voice", "chat", "listening", "grammar", "srs", "lesson"].map((mode) => {
            const mins = (u.minutes_by_mode ?? {})[mode] ?? 0;
            const meta = modeMeta(mode);
            return (
              <StatusPill
                key={mode}
                label={`${meta.emoji} ${meta.label}`}
                value={`${mins} мин`}
                tone={mins > 0 ? "success" : "muted"}
              />
            );
          })}
        </div>
      </div>

      <GrantCard userId={u.id} onDone={(nu) => setU(nu)} />

      {/* ── Написать сообщение ───────────── */}
      <SendMessageCard user={u} />

      {/* ── Блокировка ──────────────── */}
      <div style={S.card}>
        <h3 style={S.h3}>Блокировка</h3>
        <p style={S.muted}>
          Заблокированный пользователь не сможет вести сессии и использовать бота.
        </p>
        {u.is_blocked ? (
          <button
            style={S.btn}
            onClick={() =>
              withToast(() => api.block(u.id, false), "Разблокирован")
            }
          >
            Разблокировать
          </button>
        ) : (
          <button
            style={S.btnDanger}
            onClick={() =>
              withToast(() => api.block(u.id, true), "Заблокирован")
            }
          >
            Заблокировать
          </button>
        )}
      </div>

      {/* ── Напоминание ─────────────────── */}
      <ReminderCard user={u} onDone={(nu) => setU(nu)} />

      {/* ── Удаление аккаунта (необратимо) ─── */}
      <DeleteAccountCard user={u} onDeleted={onBack} />
        </>
      )}
    </div>
  );
}

// ─── Sessions tab (на UserPage) ──────────────────────────────────────────────

function SessionsTab({ userId }: { userId: number }) {
  const isMobile = useIsMobile();
  const [sessions, setSessions] = useState<UserSession[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSessions(null);
    setErr(null);
    api
      .userSessions(userId, 30)
      .then((r) => {
        if (!cancelled) setSessions(r.sessions);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setErr(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (err) return <div style={S.erroror}>{err}</div>;
  if (sessions === null) return <div style={S.muted}>Загружаем…</div>;
  if (sessions.length === 0) {
    return (
      <div style={S.card}>
        <div style={S.muted}>Юзер ещё не занимался.</div>
      </div>
    );
  }

  return (
    <div style={S.card}>
      <h3 style={S.h3}>Последние сессии</h3>
      <table style={tableStyle(isMobile)}>
        <thead>
          <tr>
            <th style={S.th}>Дата/время</th>
            <th style={S.th}>Длительность</th>
            <th style={S.th}>Режим</th>
            <th style={S.th}>Уровень</th>
            <th style={S.th}>Роль</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id}>
              <td style={S.td}>{fmtDate(s.started_at)}</td>
              <td style={S.td}>
                {fmtSeconds(s.used_seconds)}
                {s.status === "abandoned" ? (
                  <span style={{ ...S.muted, marginLeft: 6 }}>(прервана)</span>
                ) : s.status === "paused" ? (
                  <span style={{ ...S.muted, marginLeft: 6 }}>(приостановлена)</span>
                ) : s.ended_at === null && (
                  <span style={{ ...S.muted, marginLeft: 6 }}>(в процессе)</span>
                )}
              </td>
              <td style={S.td}>
                <span style={modeBadgeStyle(s.mode)}>
                  {modeMeta(s.mode).emoji} {modeMeta(s.mode).label}
                </span>
              </td>
              <td style={S.td}>{s.level || "—"}</td>
              <td style={S.td}>{s.role || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function LearningProgramCard({userId}: {userId: number}) {
  const [data,setData]=useState<LearningProgram | null>(null), [error,setError]=useState("");
  useEffect(() => {let alive=true; void api.learningProgram(userId).then(result => {if(alive) setData(result);})
    .catch(e => {if(alive) setError(String(e));}); return () => {alive=false;};},[userId]);
  if(error) return <div style={S.card}><h3 style={S.h3}>Учебная программа</h3><p style={S.muted}>Не удалось загрузить: {error}</p></div>;
  if(!data?.enabled) return null;
  const p=data.profile;
  return <div style={S.card}><h3 style={S.h3}>Учебная программа</h3>
    {!p ? <p style={S.muted}>Программа пока не создана.</p> : <>
      <p><b>{p.level}</b> · {p.goal_label} · завершено {p.completed_count} уроков</p>
      <p>{p.checkpoint_due ? "Ожидается проверка уровня" : `До проверки: ${p.until_checkpoint} уроков`}</p>
      {data.next_lesson && <p>Следующий: {data.next_lesson.content.spec.ordinal}. {data.next_lesson.content.spec.title} · {data.next_lesson.status === "active" ? "в процессе" : data.next_lesson.status === "paused" ? "приостановлен" : "готов"} · этап {data.next_lesson.step_index+1}/6</p>}
      <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>{data.skills?.map(skill => <StatusPill key={skill.key} label={skill.label} value={skill.accuracy === null ? "пока не оценено" : `${skill.accuracy}% · ${skill.attempts} наблюдений`} tone="muted" />)}</div>
      {!!data.history?.length && <><h4>История диагностик</h4>{data.history.map(item => <p key={item.id}>{fmtDate(item.date)} · после {item.after_count} уроков: {item.result.level_before} → {item.result.cefr}</p>)}</>}
    </>}
  </div>;
}

function SendMessageCard({ user }: { user: UserDetail }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (!user?.id) {
      setErr("Не удалось определить id юзера — обновите страницу.");
      return;
    }
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      await api.sendUserMessage(user.id, t);
      setOk("Сообщение доставлено");
      setText("");
      setTimeout(() => {
        setOk(null);
        setOpen(false);
      }, 1500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={S.card}>
      <h3 style={S.h3}>Написать сообщение</h3>
      <p style={S.muted}>
        Бот отправит сообщение напрямую этому пользователю. Поддерживается HTML.
      </p>
      <button
        type="button"
        style={S.btn}
        onClick={() => {
          setOpen(true);
          setErr(null);
          setOk(null);
        }}
        disabled={user.is_blocked}
      >
        ✉ Написать
      </button>
      {user.is_blocked && (
        <div style={{ ...S.muted, marginTop: 8 }}>
          Юзер заблокирован — отправка недоступна.
        </div>
      )}

      {open && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={() => !busy && setOpen(false)}
        >
          <form
            onSubmit={submit}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: colors.card,
              padding: 20,
              borderRadius: 10,
              maxWidth: 520,
              width: "100%",
              boxShadow: "0 10px 40px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={S.h3}>
              Сообщение для {userFullName(user)}
            </h3>
            <div style={{ ...S.muted, marginBottom: 10 }}>
              tg_id {user.tg_id}
              {user.username ? ` · @${user.username}` : ""}
            </div>
            {ok && <div style={S.success}>{ok}</div>}
            {err && <div style={S.erroror}>{err}</div>}
            <textarea
              style={{
                ...S.input,
                minHeight: 140,
                fontFamily: "inherit",
                resize: "vertical",
              }}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Текст сообщения (до 4000 символов, можно HTML-теги)"
              maxLength={4000}
              autoFocus
            />
            <div style={{ ...S.muted, marginTop: 4, fontSize: 12 }}>
              {text.length} / 4000
            </div>
            <div
              style={{
                display: "flex",
                gap: 8,
                marginTop: 12,
                justifyContent: "flex-end",
              }}
            >
              <button
                type="button"
                style={S.btnSecondary}
                onClick={() => setOpen(false)}
                disabled={busy}
              >
                Отмена
              </button>
              <button
                type="submit"
                style={S.btn}
                disabled={busy || !text.trim()}
              >
                {busy ? "Отправка…" : "Отправить"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function StatusPill({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone: "success" | "danger" | "muted" | "warning";
}) {
  const palette = {
    success: { bg: colors.successBg, fg: colors.success },
    danger: { bg: colors.dangerBg, fg: colors.danger },
    warning: { bg: colors.warningBg, fg: colors.warning },
    muted: { bg: "#f3f4f6", fg: colors.textMuted },
  }[tone];
  return (
    <div>
      <div style={{ ...S.muted, fontSize: 12, marginBottom: 2 }}>{label}</div>
      <span
        style={{
          ...S.badge,
          backgroundColor: palette.bg,
          color: palette.fg,
          fontSize: 13,
          padding: "4px 10px",
        }}
      >
        {value}
      </span>
    </div>
  );
}

function GrantCard({
  userId,
  onDone,
}: {
  userId: number;
  onDone: (u: UserDetail) => void;
}) {
  const [days, setDays] = useState<number>(30);
  const [plan, setPlan] = useState<string>("admin_grant");
  const [amount, setAmount] = useState<number>(0);
  const [notes, setNotes] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (days < 1) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const u = await api.grant(userId, {
        days,
        plan,
        amount_rub: amount,
        notes: notes.trim() || undefined,
      });
      onDone(u);
      setOk(`+${days} дней подписки выдано`);
      setNotes("");
      setTimeout(() => setOk(null), 2500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const quick = [7, 30, 90, 365];

  return (
    <form onSubmit={submit} style={S.card}>
      <h3 style={S.h3}>Продлить / подарить подписку</h3>
      {ok && <div style={S.success}>{ok}</div>}
      {err && <div style={S.erroror}>{err}</div>}

      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
        {quick.map((d) => (
          <button
            type="button"
            key={d}
            onClick={() => setDays(d)}
            style={{
              ...S.btnSecondary,
              ...(days === d
                ? {
                    borderColor: colors.primary,
                    color: colors.primary,
                    fontWeight: 600,
                  }
                : {}),
            }}
          >
            +{d} дн.
          </button>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: 12,
          marginBottom: 12,
        }}
      >
        <div>
          <label style={S.label}>Дней</label>
          <input
            style={S.input}
            type="number"
            min={1}
            max={3650}
            value={days}
            onChange={(e) => setDays(parseInt(e.target.value || "0", 10))}
          />
        </div>
        <div>
          <label style={S.label}>Тип</label>
          <select
            style={S.input}
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
          >
            <option value="admin_grant">admin_grant (обычное продление)</option>
            <option value="gift">gift (подарок)</option>
            <option value="manual_pay">manual_pay (ручная оплата)</option>
          </select>
        </div>
        <div>
          <label style={S.label}>Сумма ₽ (если была оплата)</label>
          <input
            style={S.input}
            type="number"
            min={0}
            step={0.01}
            value={amount}
            onChange={(e) => setAmount(parseFloat(e.target.value || "0"))}
          />
        </div>
      </div>
      <div style={{ marginBottom: 12 }}>
        <label style={S.label}>Заметка (опционально)</label>
        <input
          style={S.input}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Причина, номер тикета и т.п."
        />
      </div>
      <button type="submit" style={S.btn} disabled={busy || days < 1}>
        {busy ? "…" : "Выдать"}
      </button>
    </form>
  );
}

function ReminderCard({
  user,
  onDone,
}: {
  user: UserDetail;
  onDone: (u: UserDetail) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const update = async (body: { enabled?: boolean; hour_msk?: number }) => {
    setBusy(true);
    setErr(null);
    try {
      onDone(await api.reminder(user.id, body));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const hours = useMemo(() => [8, 10, 12, 15, 18, 19, 20, 21], []);

  return (
    <div style={S.card}>
      <h3 style={S.h3}>Напоминание</h3>
      {err && <div style={S.erroror}>{err}</div>}
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <label style={{ fontSize: 14 }}>
          <input
            type="checkbox"
            checked={user.reminder_enabled}
            disabled={busy}
            onChange={(e) => update({ enabled: e.target.checked })}
          />{" "}
          включено
        </label>
      </div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {hours.map((h) => (
          <button
            key={h}
            type="button"
            disabled={busy}
            onClick={() => update({ enabled: true, hour_msk: h })}
            style={{
              ...S.btnSecondary,
              ...(user.reminder_enabled && user.reminder_hour_msk === h
                ? {
                    borderColor: colors.primary,
                    color: colors.primary,
                    fontWeight: 600,
                  }
                : {}),
            }}
          >
            {h.toString().padStart(2, "0")}:00
          </button>
        ))}
      </div>
    </div>
  );
}

// ─── DeleteAccountCard — необратимое удаление профиля ───────────────────────
function DeleteAccountCard({
  user,
  onDeleted,
}: {
  user: UserDetail;
  onDeleted: () => void;
}) {
  const expected = String(user.tg_id ?? user.email ?? user.id);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const canDelete = confirm && typed.trim() === expected && !busy;

  const doDelete = async () => {
    if (!canDelete) return;
    setBusy(true);
    setErr(null);
    try {
      await api.deleteUser(user.id);
      onDeleted();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ ...S.card, borderColor: colors.danger, marginTop: 16 }}>
      <h3 style={{ ...S.h3, color: colors.danger }}>Удалить аккаунт</h3>
      <p style={{ ...S.muted, marginTop: 0 }}>
        <b>Это безвозвратно.</b> Будут удалены: сам юзер, привязки входа,
        сессии, словарь, платежи, прогресс грамматики, медали — всё связанное.
      </p>
      {err && <div style={S.erroror}>{err}</div>}

      <label style={{ display: "block", marginTop: 10, fontSize: 14 }}>
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => setConfirm(e.target.checked)}
          disabled={busy}
        />{" "}
        Я понимаю, что это необратимо.
      </label>

      <div style={{ marginTop: 8 }}>
        <div style={{ ...S.muted, marginBottom: 4 }}>
          Чтобы подтвердить, введи{" "}
          <code style={{ background: colors.card, padding: "1px 4px" }}>
            {expected}
          </code>{" "}
          (tg_id / email / id):
        </div>
        <input
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          disabled={!confirm || busy}
          placeholder={expected}
          style={{
            ...S.input,
            width: "100%",
            maxWidth: 320,
          }}
        />
      </div>

      <button
        type="button"
        onClick={doDelete}
        disabled={!canDelete}
        style={{
          ...S.btnDanger,
          marginTop: 10,
          opacity: canDelete ? 1 : 0.5,
          cursor: canDelete ? "pointer" : "not-allowed",
        }}
      >
        {busy ? "Удаляю…" : "Удалить аккаунт"}
      </button>
    </div>
  );
}

// ─── Payments ────────────────────────────────────────────────────────────────
const PAYMENT_STATUSES = ["", "succeeded", "pending", "canceled", "refunded"];
const PAYMENT_PLANS = ["", "trial3", "trial7", "monthly", "yearly", "twoyear", "gift", "admin_grant", "manual_pay", "org", "referral"];
const PAYMENTS_PAGE = 50;

const STATUS_LABEL: Record<string, string> = {
  succeeded: "✅ оплачено",
  pending: "⏳ ожидание",
  canceled: "❌ отменено",
  refunded: "↩ возврат",
};
const PLAN_LABEL: Record<string, string> = {
  trial3: "3 дня",
  trial7: "пробная неделя",
  monthly: "месяц",
  yearly: "год",
  gift: "подарок",
  admin_grant: "админ-грант",
  manual_pay: "ручная оплата",
  twoyear: "2 года",
  org: "школа (B2B)",
  referral: "🎁 рефералка",
};

function PaymentsPage() {
  const isMobile = useIsMobile();
  const [_, navigate] = useRoute();
  const [chart, setChart] = useState<PaymentsMonthChart | null>(null);
  const [chartErr, setChartErr] = useState<string | null>(null);
  const [items, setItems] = useState<PaymentItem[] | null>(null);
  const [total, setTotal] = useState<number>(0);
  const [page, setPage] = useState<number>(0);
  const [status, setStatus] = useState<string>("");
  const [plan, setPlan] = useState<string>("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.paymentsMonthChart()
      .then(setChart)
      .catch((e) => setChartErr(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    setItems(null);
    api.listPayments({
      limit: PAYMENTS_PAGE,
      offset: page * PAYMENTS_PAGE,
      status: status || undefined,
      plan: plan || undefined,
    })
      .then((r) => {
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  }, [page, status, plan]);

  const totalPages = Math.max(1, Math.ceil(total / PAYMENTS_PAGE));
  const monthLabel = chart?.month
    ? new Date(chart.month + "-01").toLocaleDateString("ru-RU", { month: "long", year: "numeric" })
    : "";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>💳 Платежи</h2>

      {/* Месячный график */}
      <div style={S.card}>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ ...S.h3, textTransform: "capitalize" }}>
            {monthLabel || "Текущий месяц"}
          </h3>
          {chart && (
            <div style={{ color: colors.textMuted, fontSize: 14 }}>
              Сумма за месяц:{" "}
              <span style={{ color: colors.success, fontWeight: 600, fontSize: 16 }}>
                {fmtRub(chart.total_rub)}
              </span>
              {"  ·  "}
              день {chart.today_day} из {chart.days_in_month}
            </div>
          )}
        </div>
        {chartErr && <div style={S.error}>Ошибка: {chartErr}</div>}
        {!chart && !chartErr && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
        {chart && (
          <div style={{ width: "100%", height: isMobile ? 200 : 260 }}>
            <ResponsiveContainer>
              <BarChart data={chart.series}>
                <CartesianGrid stroke={colors.border} strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="day"
                  stroke={colors.textMuted}
                  fontSize={11}
                  interval={isMobile ? 3 : 1}
                />
                <YAxis stroke={colors.textMuted} fontSize={11} />
                <Tooltip
                  contentStyle={{
                    background: colors.card,
                    border: `1px solid ${colors.border}`,
                    borderRadius: 6,
                  }}
                  formatter={(v: number) => [fmtRub(v), "₽"]}
                  labelFormatter={(d: number) => `День ${d}`}
                />
                <Bar dataKey="value" fill={colors.success} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Фильтры */}
      <div style={S.card}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Статус</span>
            <select
              value={status}
              onChange={(e) => { setPage(0); setStatus(e.target.value); }}
              style={S.input}
            >
              {PAYMENT_STATUSES.map((s) => (
                <option key={s} value={s}>{s ? STATUS_LABEL[s] || s : "— все —"}</option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Тариф</span>
            <select
              value={plan}
              onChange={(e) => { setPage(0); setPlan(e.target.value); }}
              style={S.input}
            >
              {PAYMENT_PLANS.map((p) => (
                <option key={p} value={p}>{p ? PLAN_LABEL[p] || p : "— все —"}</option>
              ))}
            </select>
          </label>
          <div style={{ marginLeft: "auto", color: colors.textMuted, fontSize: 13 }}>
            Всего: <b style={{ color: colors.text }}>{total}</b>
          </div>
        </div>
      </div>

      {/* Таблица */}
      <div style={S.card}>
        {err && <div style={S.error}>Ошибка: {err}</div>}
        {!items && !err && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
        {items && items.length === 0 && (
          <div style={{ color: colors.textMuted }}>Нет платежей по заданным фильтрам.</div>
        )}
        {items && items.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>ID</th>
                  <th style={S.th}>Дата (МСК)</th>
                  <th style={S.th}>Юзер</th>
                  <th style={S.th}>Тариф</th>
                  <th style={S.th}>Сумма</th>
                  <th style={S.th}>Статус</th>
                  <th style={S.th}>Дней</th>
                  <th style={S.th}>Заметка</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id}>
                    <td style={S.td}>{p.id}</td>
                    <td style={S.td}>{fmtDate(p.created_at)}</td>
                    <td style={S.td}>
                      <button
                        onClick={() => navigate(`/user/${p.user_id}`)}
                        style={{
                          background: "transparent",
                          border: 0,
                          color: colors.primary,
                          cursor: "pointer",
                          padding: 0,
                          font: "inherit",
                          textAlign: "left",
                        }}
                      >
                        {p.username ? `@${p.username}` : `#${p.user_id}`}
                      </button>
                      {p.tg_id && (
                        <div style={{ fontSize: 11, color: colors.textMuted }}>tg {p.tg_id}</div>
                      )}
                    </td>
                    <td style={S.td}>{PLAN_LABEL[p.plan] || p.plan}</td>
                    <td style={{ ...S.td, color: colors.success, fontWeight: 600 }}>
                      {fmtRub(p.amount_rub)}
                    </td>
                    <td style={S.td}>{STATUS_LABEL[p.status] || p.status}</td>
                    <td style={S.td}>{p.days_granted}</td>
                    <td style={{ ...S.td, color: colors.textMuted, fontSize: 12, maxWidth: 240 }}>
                      {p.notes || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {items && total > PAYMENTS_PAGE && (
          <div style={{ display: "flex", gap: 10, marginTop: 14, alignItems: "center" }}>
            <button
              style={S.btnSecondary}
              disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              ← Назад
            </button>
            <span style={{ color: colors.textMuted, fontSize: 13 }}>
              Страница {page + 1} из {totalPages}
            </span>
            <button
              style={S.btnSecondary}
              disabled={page + 1 >= totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Вперёд →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Промокоды ───────────────────────────────────────────────────────────────
function PromosPage() {
  const isMobile = useIsMobile();
  const [items, setItems] = useState<PromoItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState<string>("");
  const [discount, setDiscount] = useState<string>("10");
  const [busy, setBusy] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [acts, setActs] = useState<Record<string, PromoActivation[]>>({});

  const reload = () => {
    setItems(null);
    api.listPromos()
      .then((r) => setItems(r.items))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(reload, []);

  const create = async () => {
    const c = code.trim().toUpperCase();
    const d = parseInt(discount, 10);
    if (!c) { setErr("Введите код"); return; }
    if (isNaN(d) || d < 1 || d > 100) { setErr("Скидка 1–100%"); return; }
    setBusy(true); setErr(null);
    try {
      await api.createPromo(c, d);
      setCode(""); setDiscount("10");
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const toggle = async (p: PromoItem) => {
    try {
      await api.togglePromo(p.code, !p.active);
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const showActs = async (c: string) => {
    if (expanded === c) { setExpanded(null); return; }
    setExpanded(c);
    if (!acts[c]) {
      try {
        const r = await api.promoActivations(c);
        setActs((m) => ({ ...m, [c]: r.items }));
      } catch { /* ignore */ }
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>🎟 Промокоды</h2>

      {/* Создание */}
      <div style={S.card}>
        <h3 style={S.h3}>Создать промокод</h3>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Код</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="SALE20"
              style={{ ...S.input, textTransform: "uppercase", maxWidth: 180 }}
              maxLength={32}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Скидка %</span>
            <input
              type="number"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              min={1}
              max={100}
              style={{ ...S.input, maxWidth: 100 }}
            />
          </label>
          <button style={S.btn} onClick={create} disabled={busy}>
            {busy ? "…" : "Создать"}
          </button>
        </div>
        {err && <div style={{ ...S.error, marginTop: 12 }}>{err}</div>}
      </div>

      {/* Список */}
      <div style={S.card}>
        {!items && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
        {items && items.length === 0 && (
          <div style={{ color: colors.textMuted }}>Промокодов пока нет.</div>
        )}
        {items && items.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Код</th>
                  <th style={S.th}>Скидка</th>
                  <th style={S.th}>Активаций</th>
                  <th style={S.th}>Статус</th>
                  <th style={S.th}>Создан</th>
                  <th style={S.th}></th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <>
                    <tr key={p.code}>
                      <td style={{ ...S.td, fontWeight: 600 }}>{p.code}</td>
                      <td style={S.td}>{p.discount_percent}%</td>
                      <td style={S.td}>
                        <button
                          onClick={() => showActs(p.code)}
                          style={{ background: "transparent", border: 0, color: colors.primary, cursor: "pointer", padding: 0, font: "inherit" }}
                        >
                          {p.used_count} {expanded === p.code ? "▲" : "▼"}
                        </button>
                      </td>
                      <td style={S.td}>
                        <button
                          onClick={() => toggle(p)}
                          style={{
                            ...S.btnSecondary,
                            padding: "4px 10px",
                            fontSize: 12,
                            color: p.active ? colors.success : colors.textMuted,
                          }}
                        >
                          {p.active ? "вкл" : "выкл"}
                        </button>
                      </td>
                      <td style={{ ...S.td, fontSize: 12, color: colors.textMuted }}>
                        {p.created_at ? fmtDate(p.created_at) : "—"}
                      </td>
                      <td style={S.td}></td>
                    </tr>
                    {expanded === p.code && (
                      <tr key={p.code + "-acts"}>
                        <td colSpan={6} style={{ ...S.td, background: colors.bg }}>
                          {!acts[p.code] && <span style={{ color: colors.textMuted }}>Загрузка…</span>}
                          {acts[p.code] && acts[p.code].length === 0 && (
                            <span style={{ color: colors.textMuted }}>Ещё никто не активировал.</span>
                          )}
                          {acts[p.code] && acts[p.code].length > 0 && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              {acts[p.code].map((a, i) => (
                                <div key={i} style={{ fontSize: 13 }}>
                                  {a.username ? `@${a.username}` : `#${a.user_id}`}
                                  {a.tg_id ? ` · tg ${a.tg_id}` : ""}
                                  {" · "}{a.discount_percent}%
                                  {" · "}{a.created_at ? fmtDate(a.created_at) : ""}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── B2B: школы ──────────────────────────────────────────────────────────────
function OrgsPage() {
  const isMobile = useIsMobile();
  const [items, setItems] = useState<OrgItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState<string>("");
  const [seats, setSeats] = useState<string>("10");
  const [until, setUntil] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [members, setMembers] = useState<Record<number, OrgMemberItem[]>>({});
  // "<id>:tg" | "<id>:web" — какая из двух ссылок школы только что скопирована.
  const [copied, setCopied] = useState<string | null>(null);

  const reload = () => {
    setItems(null);
    api.listOrgs()
      .then((r) => setItems(r.items))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(reload, []);

  const create = async () => {
    const n = name.trim();
    const s = parseInt(seats, 10);
    if (!n) { setErr("Введите название школы"); return; }
    if (isNaN(s) || s < 1) { setErr("Мест — минимум 1"); return; }
    if (!until) { setErr("Укажите срок действия"); return; }
    setBusy(true); setErr(null);
    try {
      await api.createOrg({
        name: n, seats_total: s, valid_until: until,
        contact_email: email.trim() || undefined,
      });
      setName(""); setSeats("10"); setUntil(""); setEmail("");
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const toggle = async (o: OrgItem) => {
    try {
      await api.updateOrg(o.id, { active: !o.active });
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const extend = async (o: OrgItem) => {
    const v = window.prompt(
      `Новый срок действия для «${o.name}» (ГГГГ-ММ-ДД):`,
      o.valid_until ? o.valid_until.slice(0, 10) : "",
    );
    if (!v) return;
    try {
      await api.updateOrg(o.id, { valid_until: v.trim() });
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const resize = async (o: OrgItem) => {
    const v = window.prompt(`Количество мест для «${o.name}»:`, String(o.seats_total));
    if (!v) return;
    const n = parseInt(v, 10);
    if (isNaN(n) || n < 1) { setErr("Мест — минимум 1"); return; }
    try {
      await api.updateOrg(o.id, { seats_total: n });
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const copyLink = async (o: OrgItem, kind: "tg" | "web") => {
    try {
      await navigator.clipboard.writeText(
        kind === "tg" ? o.invite_link : o.invite_link_web,
      );
      setCopied(`${o.id}:${kind}`);
      setTimeout(() => setCopied(null), 1500);
    } catch { /* clipboard недоступен */ }
  };

  const showMembers = async (id: number) => {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    try {
      const r = await api.orgMembers(id);
      setMembers((m) => ({ ...m, [id]: r.items }));
    } catch { /* ignore */ }
  };

  const memberToggle = async (orgId: number, m: OrgMemberItem) => {
    try {
      await api.orgMemberActive(orgId, m.user_id, !m.active);
      const r = await api.orgMembers(orgId);
      setMembers((mm) => ({ ...mm, [orgId]: r.items }));
      reload();  // seats_used изменился
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const memberRole = async (orgId: number, m: OrgMemberItem) => {
    // student ↔ teacher; учитель получает кабинет школы и не занимает место.
    const next = m.role === "teacher" ? "student" : "teacher";
    try {
      await api.orgMemberRole(orgId, m.user_id, next);
      const r = await api.orgMembers(orgId);
      setMembers((mm) => ({ ...mm, [orgId]: r.items }));
      reload();  // seats_used изменился
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>🎓 Школы</h2>

      {/* Создание */}
      <div style={S.card}>
        <h3 style={S.h3}>Подключить школу</h3>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Название</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Skyrocket English"
              style={{ ...S.input, minWidth: 200 }}
              maxLength={128}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Мест</span>
            <input
              type="number"
              value={seats}
              onChange={(e) => setSeats(e.target.value)}
              min={1}
              style={{ ...S.input, maxWidth: 90 }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Доступ до</span>
            <input
              type="date"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              style={{ ...S.input, maxWidth: 170 }}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Email (опц.)</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@school.ru"
              style={{ ...S.input, minWidth: 180 }}
            />
          </label>
          <button style={S.btn} onClick={create} disabled={busy}>
            {busy ? "…" : "Создать"}
          </button>
        </div>
        {err && <div style={{ ...S.error, marginTop: 12 }}>{err}</div>}
      </div>

      {/* Список */}
      <div style={S.card}>
        {!items && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
        {items && items.length === 0 && (
          <div style={{ color: colors.textMuted }}>
            Школ пока нет. Создай первую и отправь администратору школы
            ссылку-приглашение — ученики подключатся по ней сами.
          </div>
        )}
        {items && items.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Школа</th>
                  <th style={S.th}>Приглашение</th>
                  <th style={S.th}>Места</th>
                  <th style={S.th}>Доступ до</th>
                  <th style={S.th}>Статус</th>
                  <th style={S.th}></th>
                </tr>
              </thead>
              <tbody>
                {items.map((o) => (
                  <>
                    <tr key={o.id}>
                      <td style={{ ...S.td, fontWeight: 600 }}>
                        {o.name}
                        {o.contact_email && (
                          <div style={{ fontSize: 11, color: colors.textMuted, fontWeight: 400 }}>
                            {o.contact_email}
                          </div>
                        )}
                      </td>
                      <td style={S.td}>
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          <span style={{ fontWeight: 600, fontSize: 12 }}>{o.invite_code}</span>
                          <div style={{ display: "flex", gap: 8 }}>
                            <button
                              onClick={() => copyLink(o, "tg")}
                              title={o.invite_link}
                              style={{ background: "transparent", border: 0, color: colors.primary, cursor: "pointer", padding: 0, font: "inherit", fontSize: 12 }}
                            >
                              {copied === `${o.id}:tg` ? "✓" : "TG ⧉"}
                            </button>
                            <button
                              onClick={() => copyLink(o, "web")}
                              title={o.invite_link_web}
                              style={{ background: "transparent", border: 0, color: colors.primary, cursor: "pointer", padding: 0, font: "inherit", fontSize: 12 }}
                            >
                              {copied === `${o.id}:web` ? "✓" : "Сайт ⧉"}
                            </button>
                          </div>
                        </div>
                      </td>
                      <td style={S.td}>
                        <button
                          onClick={() => showMembers(o.id)}
                          style={{ background: "transparent", border: 0, color: colors.primary, cursor: "pointer", padding: 0, font: "inherit" }}
                        >
                          {o.seats_used}/{o.seats_total} {expanded === o.id ? "▲" : "▼"}
                        </button>
                      </td>
                      <td style={{ ...S.td, fontSize: 12 }}>
                        {o.valid_until ? fmtDate(o.valid_until) : "—"}
                      </td>
                      <td style={S.td}>
                        <button
                          onClick={() => toggle(o)}
                          style={{
                            ...S.btnSecondary,
                            padding: "4px 10px",
                            fontSize: 12,
                            color: o.active ? colors.success : colors.textMuted,
                          }}
                        >
                          {o.active ? "вкл" : "выкл"}
                        </button>
                      </td>
                      <td style={{ ...S.td, whiteSpace: "nowrap" }}>
                        <button style={{ ...S.btnSecondary, padding: "4px 10px", fontSize: 12 }} onClick={() => extend(o)}>
                          продлить
                        </button>{" "}
                        <button style={{ ...S.btnSecondary, padding: "4px 10px", fontSize: 12 }} onClick={() => resize(o)}>
                          места
                        </button>
                      </td>
                    </tr>
                    {expanded === o.id && (
                      <tr key={o.id + "-members"}>
                        <td colSpan={6} style={{ ...S.td, background: colors.bg }}>
                          {!members[o.id] && <span style={{ color: colors.textMuted }}>Загрузка…</span>}
                          {members[o.id] && members[o.id].length === 0 && (
                            <span style={{ color: colors.textMuted }}>
                              Учеников пока нет — отправь школе ссылку-приглашение.
                            </span>
                          )}
                          {members[o.id] && members[o.id].length > 0 && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              {members[o.id].map((m) => (
                                <div key={m.user_id} style={{ fontSize: 13, display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                  <span style={{ opacity: m.active ? 1 : 0.5 }}>
                                    {m.first_name || "—"}
                                    {m.username ? ` (@${m.username})` : ""}
                                    {m.tg_id ? ` · tg ${m.tg_id}` : ""}
                                    {" · "}{m.role}
                                    {" · с "}{m.joined_at ? fmtDate(m.joined_at) : "—"}
                                    {!m.active && " · отключён"}
                                  </span>
                                  <button
                                    onClick={() => memberToggle(o.id, m)}
                                    style={{ ...S.btnSecondary, padding: "2px 8px", fontSize: 11 }}
                                  >
                                    {m.active ? "отключить" : "вернуть"}
                                  </button>
                                  <button
                                    onClick={() => memberRole(o.id, m)}
                                    title="Учитель видит кабинет школы и не занимает место"
                                    style={{ ...S.btnSecondary, padding: "2px 8px", fontSize: 11 }}
                                  >
                                    {m.role === "teacher" ? "→ ученик" : "→ учитель"}
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings ────────────────────────────────────────────────────────────────
const trainingSections: [TrainingSection, string][] = [
  ["speaking", "Разговор"], ["listening", "Слушание"], ["grammar", "Грамматика"],
];

function TrainingSettingsCard() {
  const [flags, setFlags] = useState<TrainingSettings | null>(null);
  const [saving, setSaving] = useState<TrainingSection | null>(null);
  const [error, setError] = useState("");
  const load = () => {
    setError("");
    api.training().then(setFlags).catch(e => setError(String(e)));
  };
  useEffect(load, []);
  const toggle = async (section: TrainingSection, unavailable: boolean) => {
    setSaving(section);
    setError("");
    try {
      const saved = await api.setTraining(section, unavailable);
      setFlags(current => current && ({...current, [section]: saved.unavailable}));
    } catch (e) { setError(String(e)); }
    finally { setSaving(null); }
  };
  return <section style={{...S.card, marginBottom: 16}}>
    <h3 style={S.h3}>Доступность тренажёров</h3>
    <p style={S.muted}>Изменения применяются сразу в тренажёрах и на соответствующих этапах уроков.</p>
    {error && <p role="alert" style={S.erroror}>{error} {!flags && <button onClick={load}>Повторить</button>}</p>}
    {!flags && !error && <p>Загружаем…</p>}
    {flags && trainingSections.map(([key, name]) => <label key={key} style={{
      display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, padding: "10px 0"
    }}>
      <strong>{name}</strong>
      <span style={{display: "flex", gap: 8, alignItems: "center"}}>
        {saving === key ? "Сохраняем…" : flags[key] ? "Временно недоступно" : "Доступно"}
        <input type="checkbox" role="switch" aria-label={"Доступ к разделу «" + name + "»"} checked={!flags[key]}
          disabled={saving !== null} onChange={e => void toggle(key, !e.target.checked)} />
      </span>
    </label>)}
  </section>;
}

const aiRoutes: [AIRoute, string][] = [
  ["speaking_llm", "Разговор · ответы преподавателя"],
  ["speaking_stt", "Разговор · распознавание речи"],
  ["speaking_tts", "Разговор и слова · озвучка"],
  ["listening_llm", "Слушание · сценарии"],
  ["listening_tts", "Слушание · озвучка"],
  ["grammar_llm", "Грамматика и подготовка уроков"],
];

function AISettingsCard() {
  const [config, setConfig] = useState<AISettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { api.ai().then(setConfig).catch(e => setError(String(e))); }, []);
  const save = async (route: AIRoute | "all", provider: AIProvider) => {
    setBusy(true);
    setError("");
    try {
      if (route === "all") {
        setConfig(await api.setAllAI(provider));
        return;
      }
      const saved = await api.setAI(route, provider);
      setConfig(current => current && ({...current, routes: {...current.routes, [route]: saved.provider}}));
    } catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };
  return <section style={{...S.card, marginBottom: 16}}>
    <h3 style={S.h3}>Провайдеры ИИ</h3>
    {error && <p role="alert">{error}</p>}
    {config && !config.configured && <p>Для подключения Polza добавьте POLZA_API_KEY в окружение backend.</p>}
    {config && <label style={{display: "flex", justifyContent: "space-between", gap: 8, padding: "12px 0"}}>
      <strong>Все режимы</strong>
      <select disabled={busy} value={new Set(Object.values(config.routes)).size === 1
        ? config.routes.speaking_llm : "mixed"} onChange={e => void save("all", e.target.value as AIProvider)}>
        <option disabled value="mixed">Смешанный режим</option>
        <option value="local">Свой GPU</option>
        <option value="polza" disabled={!config.configured}>Polza AI</option>
      </select>
    </label>}
    {config && aiRoutes.map(([route, label]) => <label key={route} style={{
      display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 8, padding: "8px 0",
    }}>{label}<select value={config.routes[route]} disabled={busy}
        onChange={e => void save(route, e.target.value as AIProvider)}>
        <option value="local">Свой GPU</option>
        <option value="polza" disabled={!config.configured}>Polza AI</option>
      </select></label>)}
  </section>;
}

function SettingsPage() {
  const [enabled, setEnabled] = useState(false);
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.maintenance();
        setEnabled(s.enabled);
        setMessage(s.message || "");
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e));
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const s = await api.setMaintenance({ enabled, message });
      setEnabled(s.enabled);
      setMessage(s.message);
      setOk("Сохранено");
      setTimeout(() => setOk(null), 2500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) return <div style={S.muted}>Загружаем…</div>;

  return (
    <div>
      <h2 style={S.h2}>Настройки</h2>
      <AISettingsCard />
      <TokenUsageCard />
      <TrainingSettingsCard />
      <form onSubmit={save} style={S.card}>
        <h3 style={S.h3}>Режим технических работ</h3>
        <p style={S.muted}>
          Когда включён — боту и mini app показывается сообщение ниже, новые
          WS-сессии не стартуют.
        </p>
        {ok && <div style={{ ...S.success, marginTop: 8 }}>{ok}</div>}
        {err && <div style={{ ...S.erroror, marginTop: 8 }}>{err}</div>}

        <label
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            fontSize: 14,
            margin: "12px 0",
          }}
        >
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          Включить режим тех.работ
        </label>

        <label style={S.label}>Сообщение пользователям</label>
        <textarea
          style={{ ...S.input, minHeight: 90, resize: "vertical" }}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Бот на техработах, вернёмся через 30 минут."
        />

        <div style={{ marginTop: 12 }}>
          <button type="submit" style={S.btn} disabled={busy}>
            {busy ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      </form>
    </div>
  );
}

// ─── Broadcast + Bulk Extend ─────────────────────────────────────────────────
function BroadcastPage() {
  return (
    <div>
      <h2 style={S.h2}>Массовые действия</h2>
      <BulkExtendCard />
      <BroadcastCard />
    </div>
  );
}

function BulkExtendCard() {
  const [days, setDays] = useState<number>(7);
  const [notes, setNotes] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const submit = async () => {
    setBusy(true);
    setOk(null);
    setErr(null);
    try {
      const r = await api.extendAllSubscriptions(days, notes.trim() || undefined);
      setOk(`Подписка продлена для ${r.affected} пользователей на +${days} дн.`);
      setNotes("");
      setConfirmOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const quick = [3, 7, 14, 30];

  return (
    <div style={S.card}>
      <h3 style={S.h3}>Продлить подписку всем активным</h3>
      <p style={S.muted}>
        Подписка будет продлена только тем пользователям, у которых она сейчас
        активна (subscription_until &gt; сейчас). Каждому создаётся запись в
        payments с типом admin_bulk для аудита.
      </p>
      {ok && <div style={{ ...S.success, marginBottom: 10 }}>{ok}</div>}
      {err && <div style={{ ...S.erroror, marginBottom: 10 }}>{err}</div>}

      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
        {quick.map((d) => (
          <button
            type="button"
            key={d}
            onClick={() => setDays(d)}
            style={{
              ...S.btnSecondary,
              ...(days === d
                ? {
                    borderColor: colors.primary,
                    color: colors.primary,
                    fontWeight: 600,
                  }
                : {}),
            }}
          >
            +{d} дн.
          </button>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "120px 1fr",
          gap: 12,
          marginBottom: 12,
        }}
      >
        <div>
          <label style={S.label}>Дней</label>
          <input
            style={S.input}
            type="number"
            min={1}
            max={3650}
            value={days}
            onChange={(e) => setDays(parseInt(e.target.value || "0", 10))}
          />
        </div>
        <div>
          <label style={S.label}>Заметка (опционально)</label>
          <input
            style={S.input}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Например: компенсация за сбой 20 апреля"
          />
        </div>
      </div>

      <button
        type="button"
        style={S.btn}
        disabled={busy || days < 1}
        onClick={() => setConfirmOpen(true)}
      >
        Продлить всем активным на +{days} дн.
      </button>

      {confirmOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={() => !busy && setConfirmOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: colors.card,
              padding: 20,
              borderRadius: 10,
              maxWidth: 440,
              width: "100%",
              boxShadow: "0 10px 40px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={S.h3}>Подтверждение</h3>
            <p>
              Продлить подписку <b>всем активным подписчикам</b> на{" "}
              <b>+{days} дн.</b>?
            </p>
            <p style={S.muted}>Это действие нельзя откатить одной кнопкой.</p>
            <div
              style={{
                display: "flex",
                gap: 8,
                marginTop: 12,
                justifyContent: "flex-end",
              }}
            >
              <button
                type="button"
                style={S.btnSecondary}
                onClick={() => setConfirmOpen(false)}
                disabled={busy}
              >
                Отмена
              </button>
              <button
                type="button"
                style={S.btn}
                onClick={submit}
                disabled={busy}
              >
                {busy ? "Продлеваем…" : "Да, продлить"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function BroadcastCard() {
  const [text, setText] = useState<string>("");
  const [job, setJob] = useState<BroadcastJobStatus | null>(null);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const loadStatus = async () => {
    try {
      const r = await api.broadcastStatus();
      setJob(r.job);
    } catch (e) {
      // Тихо — статус может падать
    }
  };

  // При монтировании загрузим статус один раз
  useEffect(() => {
    loadStatus();
  }, []);

  // Поллинг прогресса раз в секунду пока is_running
  useEffect(() => {
    if (!job || !job.is_running) return;
    const t = setInterval(loadStatus, 1000);
    return () => clearInterval(t);
  }, [job?.is_running]);

  const start = async () => {
    if (!text.trim()) return;
    setStarting(true);
    setErr(null);
    setOk(null);
    try {
      await api.startBroadcast(text);
      setOk("Рассылка запущена");
      setConfirmOpen(false);
      setTimeout(loadStatus, 200);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStarting(false);
    }
  };

  const cancel = async () => {
    setErr(null);
    setOk(null);
    try {
      await api.cancelBroadcast();
      setOk("Запрос на отмену отправлен");
      setTimeout(loadStatus, 200);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const running = !!job?.is_running;
  const progressPct =
    job && job.total > 0
      ? Math.min(100, Math.round(((job.sent + job.failed + job.blocked) / job.total) * 100))
      : 0;

  return (
    <div style={S.card}>
      <h3 style={S.h3}>Рассылка всем пользователям</h3>
      <p style={S.muted}>
        Сообщение будет отправлено всем незаблокированным пользователям через
        бота. Ограничение скорости — 25 сообщ/сек (чтобы не попасть в лимит
        Telegram). Заблокировавшие бота помечаются автоматически.
      </p>
      {ok && <div style={{ ...S.success, marginBottom: 10 }}>{ok}</div>}
      {err && <div style={{ ...S.erroror, marginBottom: 10 }}>{err}</div>}

      <label style={S.label}>Текст сообщения (до 4000 символов, HTML)</label>
      <textarea
        style={{
          ...S.input,
          minHeight: 140,
          fontFamily: "inherit",
          resize: "vertical",
          marginBottom: 6,
        }}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Например: Привет! Сегодня мы запустили новый режим тренировки..."
        maxLength={4000}
        disabled={running}
      />
      <div style={{ ...S.muted, fontSize: 12, marginBottom: 12 }}>
        {text.length} / 4000
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          style={S.btn}
          disabled={running || !text.trim() || starting}
          onClick={() => setConfirmOpen(true)}
        >
          {starting ? "Запускаем…" : "Запустить рассылку"}
        </button>
        {running && (
          <button type="button" style={S.btnDanger} onClick={cancel}>
            Отменить
          </button>
        )}
        <button type="button" style={S.btnSecondary} onClick={loadStatus}>
          Обновить статус
        </button>
      </div>

      {/* ── Прогресс / история ── */}
      {job && (
        <div
          style={{
            marginTop: 16,
            padding: 12,
            border: `1px solid ${colors.border}`,
            borderRadius: 8,
          }}
        >
          <div style={{ fontSize: 14, marginBottom: 8 }}>
            <b>Статус:</b>{" "}
            {job.is_running
              ? "идёт рассылка…"
              : job.cancelled
              ? "отменена"
              : job.error
              ? "завершена с ошибкой"
              : "завершена"}{" "}
            <span style={S.muted}>· job {job.job_id}</span>
          </div>

          <div
            style={{
              width: "100%",
              height: 10,
              background: "#eee",
              borderRadius: 999,
              overflow: "hidden",
              marginBottom: 8,
            }}
          >
            <div
              style={{
                width: `${progressPct}%`,
                height: "100%",
                background: colors.primary,
                transition: "width 0.5s",
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 14 }}>
            <span>
              Доставлено: <b>{job.sent}</b>
            </span>
            <span>
              Заблокировали бота: <b>{job.blocked}</b>
            </span>
            <span>
              Ошибок: <b>{job.failed}</b>
            </span>
            <span>
              Всего: <b>{job.total}</b>
            </span>
            <span style={S.muted}>{progressPct}%</span>
          </div>

          {job.error && (
            <div style={{ ...S.erroror, marginTop: 8 }}>Ошибка: {job.error}</div>
          )}
          {job.text_preview && (
            <div style={{ marginTop: 10, fontSize: 13 }}>
              <div style={S.muted}>Превью текста:</div>
              <div
                style={{
                  whiteSpace: "pre-wrap",
                  padding: 8,
                  background: "#f7f7f7",
                  borderRadius: 6,
                  marginTop: 4,
                }}
              >
                {job.text_preview}
              </div>
            </div>
          )}
        </div>
      )}

      {confirmOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.45)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: 16,
          }}
          onClick={() => !starting && setConfirmOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: colors.card,
              padding: 20,
              borderRadius: 10,
              maxWidth: 520,
              width: "100%",
              boxShadow: "0 10px 40px rgba(0,0,0,0.25)",
            }}
          >
            <h3 style={S.h3}>Подтвердите рассылку</h3>
            <p>Сообщение уйдёт всем незаблокированным пользователям:</p>
            <div
              style={{
                whiteSpace: "pre-wrap",
                padding: 10,
                background: "#f7f7f7",
                borderRadius: 6,
                fontSize: 13,
                maxHeight: 240,
                overflow: "auto",
                marginBottom: 12,
              }}
            >
              {text}
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                type="button"
                style={S.btnSecondary}
                onClick={() => setConfirmOpen(false)}
                disabled={starting}
              >
                Отмена
              </button>
              <button
                type="button"
                style={S.btn}
                onClick={start}
                disabled={starting || !text.trim()}
              >
                {starting ? "Запускаем…" : "Да, отправить всем"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Рефералка + ссылки для аналитики (миграция 0032) ────────────────────────
// ─── Веб-пуши ───────────────────────────────────────────────────────────────
// Канал до человека, не зависящий от Telegram: уведомление приходит в
// браузер и в установленное приложение. Подписка живёт в браузере, поэтому
// «отписался» мы узнаём только при отправке — отозванные подписки сервер
// удаляет прямо в процессе рассылки, отсюда колонка «отозвано» в итоге.

function PushPage() {
  const isMobile = useIsMobile();
  const [stats, setStats] = useState<PushStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [title, setTitle] = useState<string>("");
  const [body, setBody] = useState<string>("");
  const [url, setUrl] = useState<string>("/");
  const [userId, setUserId] = useState<string>("");
  const [busy, setBusy] = useState<boolean>(false);
  const [result, setResult] = useState<PushSendResult | null>(null);

  const reload = () => {
    setErr(null);
    api.pushStats()
      .then(setStats)
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(reload, []);

  const send = async () => {
    if (busy || !title.trim() || !body.trim()) return;
    const who = userId.trim()
      ? `пользователю #${userId.trim()}`
      : `всем подписчикам (${stats?.total ?? 0})`;
    if (!window.confirm(`Отправить уведомление ${who}?`)) return;
    setBusy(true);
    setResult(null);
    setErr(null);
    try {
      const r = await api.pushSend({
        title: title.trim(),
        body: body.trim(),
        url: url.trim() || "/",
        user_id: userId.trim() ? Number(userId.trim()) : undefined,
      });
      setResult(r);
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (err && !stats) return <div style={S.error}>{err}</div>;
  if (!stats) return <div style={{ color: colors.textMuted }}>Загрузка…</div>;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>🔔 Уведомления</h2>

      {!stats.configured && (
        <div style={S.error}>
          VAPID-ключи не заданы в .env — отправка недоступна. Как их
          сгенерировать, написано в docs/pwa-push.md.
        </div>
      )}

      <div style={S.card}>
        <div style={{ fontSize: 13, color: colors.textMuted, lineHeight: 1.6 }}>
          Веб-пуши идут мимо Telegram: уведомление приходит в браузер на
          телефоне и в установленное приложение. Подписка привязывается к
          аккаунту, если человек вошёл; подписавшиеся анонимно (например, на
          лендинге теста) получат общую рассылку, но не персональную.
          Уведомления не доходят на устройствах без сервисов Google, а на
          iPhone — только если сайт добавлен на домашний экран.
        </div>
      </div>

      <div style={metricsGridStyle(isMobile)}>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{stats.total}</div>
          <div style={S.metricLabel}>Подписок всего</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{stats.users}</div>
          <div style={S.metricLabel}>Из них с аккаунтом</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{stats.anonymous}</div>
          <div style={S.metricLabel}>Анонимных</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{stats.last_7_days}</div>
          <div style={S.metricLabel}>Новых за 7 дней</div>
        </div>
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>✉️ Отправить уведомление</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div>
            <div style={S.label}>Заголовок (до 80 символов)</div>
            <input
              style={S.input}
              value={title}
              maxLength={80}
              placeholder="Пора позаниматься"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div>
            <div style={S.label}>Текст (до 300 символов)</div>
            <textarea
              style={{ ...S.input, minHeight: 90, resize: "vertical" }}
              value={body}
              maxLength={300}
              placeholder="Ты не заходил три дня. Пятнадцать минут разговора — и форма вернётся."
              onChange={(e) => setBody(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            <div style={{ flex: "1 1 220px" }}>
              <div style={S.label}>Куда ведёт клик</div>
              <input
                style={S.input}
                value={url}
                placeholder="/"
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div style={{ flex: "1 1 220px" }}>
              <div style={S.label}>Только одному (id, пусто — всем)</div>
              <input
                style={S.input}
                value={userId}
                inputMode="numeric"
                placeholder="напр. 123 — для проверки на себе"
                onChange={(e) => setUserId(e.target.value.replace(/[^0-9]/g, ""))}
              />
            </div>
          </div>
          <button
            style={S.btn}
            disabled={busy || !stats.configured || !title.trim() || !body.trim()}
            onClick={() => void send()}
          >
            {busy ? "Отправляем…" : "Отправить"}
          </button>
          {err && <div style={S.error}>{err}</div>}
          {result && (
            <div style={S.success}>
              Отправлено: {result.sent} из {result.total}.{" "}
              {result.gone > 0 && `Отозвано и удалено: ${result.gone}. `}
              {result.failed > 0 && `Не доставлено: ${result.failed}.`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Тест уровня: воронка лендинга и распределение уровней ──────────────────
// Главная цифра здесь — конверсия лендинга: анонимный тест не создаёт юзера,
// поэтому «сколько начали» и «сколько бросили на середине» видно только по
// level_test_leads (миграция 0036), а не по истории прохождений.

const CEFR_ORDER = ["A1", "A2", "B1", "B2", "C1"];

function pct(part: number, whole: number): string {
  if (whole <= 0) return "—";
  return `${Math.round((part / whole) * 100)}%`;
}

/** Горизонтальная гистограмма распределения по уровням. */
function LevelBars({ data }: { data: Record<string, number> }) {
  const total = Object.values(data).reduce((a, b) => a + b, 0);
  if (total === 0) {
    return <div style={{ color: colors.textMuted }}>Пока нет данных.</div>;
  }
  const max = Math.max(...Object.values(data));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {CEFR_ORDER.filter((lv) => data[lv]).map((lv) => (
        <div
          key={lv}
          style={{
            display: "grid",
            gridTemplateColumns: "34px minmax(0, 1fr) 74px",
            alignItems: "center",
            gap: 10,
          }}
        >
          <span style={{ fontWeight: 700 }}>{lv}</span>
          <span
            style={{
              height: 10,
              borderRadius: 999,
              background: colors.border,
              overflow: "hidden",
            }}
          >
            <span
              style={{
                display: "block",
                height: "100%",
                width: `${Math.round((data[lv] / max) * 100)}%`,
                background: colors.primary,
                borderRadius: 999,
              }}
            />
          </span>
          <span style={{ color: colors.textMuted, textAlign: "right" }}>
            {data[lv]} · {pct(data[lv], total)}
          </span>
        </div>
      ))}
    </div>
  );
}

function leadStatus(item: {
  finished_at: string | null;
  claimed_at: string | null;
}): { label: string; color: string } {
  if (item.claimed_at) return { label: "зарегистрировался", color: colors.success };
  if (item.finished_at) return { label: "прошёл до конца", color: colors.text };
  return { label: "бросил", color: colors.textMuted };
}

function LevelTestsPage() {
  const isMobile = useIsMobile();
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<LevelTestsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr(null);
    api.levelTests(days, 50)
      .then((r) => { if (alive) setData(r); })
      .catch((e) => {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      });
    return () => { alive = false; };
  }, [days]);

  if (err) return <div style={S.error}>{err}</div>;
  if (!data) return <div style={{ color: colors.textMuted }}>Загрузка…</div>;

  const o = data.overview;
  const appTests = o.tests_by_source["app"] || 0;
  const landingTests = o.tests_by_source["landing"] || 0;
  const courseTests = o.tests_by_source["course"] || 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>🎯 Тест уровня</h2>

      <div style={S.card}>
        <div style={{ fontSize: 13, color: colors.textMuted, lineHeight: 1.6 }}>
          Публичный лендинг <b>/level</b> — тест из <b>{data.landing_questions}</b>{" "}
          заданий ({data.landing_grammar} на грамматику и {data.landing_vocab} на
          слова), проходится <b>анонимно</b>. Уровень человек видит сразу,
          а разбор по навыкам и AI-план открываются после регистрации — это и
          есть конверсия ниже. Тест внутри приложения длиннее по составу:{" "}
          {data.app_screens} экранов, из них {data.app_questions} заданий с
          подкастами на понимание на слух.
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            style={days === d ? S.tabActive : S.tab}
            onClick={() => setDays(d)}
          >
            {d} дн.
          </button>
        ))}
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>🪜 Воронка лендинга за {o.period_days} дн.</h3>
        <div style={metricsGridStyle(isMobile)}>
          <div style={S.metricCard}>
            <div style={S.metricValue}>{o.started}</div>
            <div style={S.metricLabel}>Начали тест</div>
          </div>
          <div style={S.metricCard}>
            <div style={S.metricValue}>{o.finished}</div>
            <div style={S.metricLabel}>
              Дошли до конца · {pct(o.finished, o.started)} от начавших
            </div>
          </div>
          <div style={S.metricCard}>
            <div style={S.metricValue}>{o.claimed}</div>
            <div style={S.metricLabel}>
              Зарегистрировались · {pct(o.claimed, o.finished)} от дошедших
            </div>
          </div>
          <div style={S.metricCard}>
            <div style={S.metricValue}>{pct(o.claimed, o.started)}</div>
            <div style={S.metricLabel}>Старт → регистрация</div>
          </div>
        </div>
        <div style={{ marginTop: 12, fontSize: 13, color: colors.textMuted }}>
          За всё время: начали {o.all_started}, дошли {o.all_finished},
          зарегистрировались {o.all_claimed}.
        </div>
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>📊 Уровни на лендинге за {o.period_days} дн.</h3>
        <div style={{ fontSize: 13, color: colors.textMuted, marginBottom: 12 }}>
          По завершённым прохождениям — включая тех, кто так и не
          зарегистрировался. Это портрет входящего трафика.
        </div>
        <LevelBars data={o.landing_levels} />
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>📚 Прохождения в истории за {o.period_days} дн.</h3>
        <div style={{ fontSize: 13, color: colors.textMuted, marginBottom: 12 }}>
          Записанные в <code>level_tests</code>, то есть привязанные к юзеру:
          из приложения <b>{appTests}</b>, с лендинга <b>{landingTests}</b>,
          из учебной программы <b>{courseTests}</b>.
        </div>
        <LevelBars data={o.test_levels} />
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>🕒 Последние прохождения с лендинга</h3>
        {data.feed.length === 0 && (
          <div style={{ color: colors.textMuted }}>
            Пока никто не открывал тест на лендинге. Если страница уже
            выложена, проверь, что применена миграция 0036.
          </div>
        )}
        {data.feed.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Начал</th>
                  <th style={S.th}>Статус</th>
                  <th style={S.th}>Уровень</th>
                  <th style={S.th}>Верных</th>
                  <th style={S.th}>Пользователь</th>
                </tr>
              </thead>
              <tbody>
                {data.feed.map((f, i) => {
                  const st = leadStatus(f);
                  return (
                    <tr key={`${f.started_at}-${i}`}>
                      <td style={S.td}>{fmtDate(f.started_at)}</td>
                      <td style={{ ...S.td, color: st.color }}>{st.label}</td>
                      <td style={{ ...S.td, fontWeight: 600 }}>{f.cefr || "—"}</td>
                      <td style={S.td}>
                        {f.total_cnt ? `${f.correct_cnt ?? 0} / ${f.total_cnt}` : "—"}
                      </td>
                      <td style={S.td}>
                        {f.claimed_user_id ? (
                          <a
                            href={`#/user/${f.claimed_user_id}`}
                            style={{ color: colors.primary, textDecoration: "none" }}
                          >
                            #{f.claimed_user_id}
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function ReferralsPage() {
  const isMobile = useIsMobile();
  const [tab, setTab] = useState<"program" | "links">("program");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <h2 style={S.h2}>🎁 Рефералка</h2>
      <div style={S.tabs}>
        <button
          style={tab === "program" ? S.tabActive : S.tab}
          onClick={() => setTab("program")}
        >
          Программа «приведи друга»
        </button>
        <button
          style={tab === "links" ? S.tabActive : S.tab}
          onClick={() => setTab("links")}
        >
          Ссылки для аналитики
        </button>
      </div>
      {tab === "program" ? (
        <ReferralProgramTab isMobile={isMobile} />
      ) : (
        <AdLinksTab isMobile={isMobile} />
      )}
    </div>
  );
}

function refWho(
  name: string | null,
  username: string | null,
  userId: number,
): string {
  if (username) return `@${username}`;
  if (name && name.trim()) return `${name.trim()} #${userId}`;
  return `#${userId}`;
}

function ReferralProgramTab({ isMobile }: { isMobile: boolean }) {
  const [days, setDays] = useState<number>(30);
  const [data, setData] = useState<ReferralsResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setErr(null);
    api.referrals(days, 50)
      .then((r) => { if (alive) setData(r); })
      .catch((e) => {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      });
    return () => { alive = false; };
  }, [days]);

  if (err) return <div style={S.error}>{err}</div>;
  if (!data) return <div style={{ color: colors.textMuted }}>Загрузка…</div>;

  const o = data.overview;
  const conv = o.total > 0 ? Math.round((o.rewarded / o.total) * 100) : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={S.card}>
        <div style={{ fontSize: 13, color: colors.textMuted, lineHeight: 1.6 }}>
          Пользователь берёт свою ссылку командой <b>/invite</b> в боте
          (<code>t.me/…?start=ref_КОД</code>). Схема односторонняя: если по
          ссылке приходит <b>новый</b> человек, <b>{data.days_referrer} дней
          </b> полного доступа получает <b>пригласивший</b>, и так за каждого
          без лимита. Пришедшему дни не начисляются
          {data.days_invited > 0 && (
            <> (сейчас в .env выставлено <b>{data.days_invited}</b> — схема
            двусторонняя)</>
          )}
          . Если человек <b>уже был зарегистрирован в боте</b>, дни не
          получает никто — такие переходы считаются как «без бонуса».
        </div>
      </div>

      <div style={S.metricsGrid}>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{o.rewarded}</div>
          <div style={S.metricLabel}>Приведено новых</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{o.skipped_existing}</div>
          <div style={S.metricLabel}>Переходов без бонуса</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{conv}%</div>
          <div style={S.metricLabel}>Доля новых из переходов</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{o.referrers}</div>
          <div style={S.metricLabel}>Активных пригласивших</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{o.days_granted}</div>
          <div style={S.metricLabel}>Выдано дней всего</div>
        </div>
        <div style={S.metricCard}>
          <div style={S.metricValue}>{o.period_rewarded}</div>
          <div style={S.metricLabel}>Новых за {o.period_days} дн.</div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        {[7, 30, 90].map((d) => (
          <button
            key={d}
            style={days === d ? S.tabActive : S.tab}
            onClick={() => setDays(d)}
          >
            {d} дн.
          </button>
        ))}
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>🏆 Топ пригласивших</h3>
        {data.top.length === 0 && (
          <div style={{ color: colors.textMuted }}>Пока никто никого не привёл.</div>
        )}
        {data.top.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Пользователь</th>
                  <th style={S.th}>Новых</th>
                  <th style={S.th}>Переходов</th>
                  <th style={S.th}>Дней получено</th>
                </tr>
              </thead>
              <tbody>
                {data.top.map((t) => (
                  <tr key={t.user_id}>
                    <td style={S.td}>
                      <a
                        href={`#/user/${t.user_id}`}
                        style={{ color: colors.primary, textDecoration: "none" }}
                      >
                        {refWho(t.first_name, t.username, t.user_id)}
                      </a>
                    </td>
                    <td style={{ ...S.td, fontWeight: 600 }}>{t.rewarded}</td>
                    <td style={S.td}>{t.total}</td>
                    <td style={S.td}>{t.days_earned}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div style={S.card}>
        <h3 style={S.h3}>Последние приглашения</h3>
        {data.feed.length === 0 && (
          <div style={{ color: colors.textMuted }}>Пусто.</div>
        )}
        {data.feed.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Когда</th>
                  <th style={S.th}>Кто привёл</th>
                  <th style={S.th}>Кого</th>
                  <th style={S.th}>Итог</th>
                </tr>
              </thead>
              <tbody>
                {data.feed.map((f) => (
                  <tr key={f.id}>
                    <td style={{ ...S.td, fontSize: 12, color: colors.textMuted }}>
                      {f.created_at ? fmtDate(f.created_at) : "—"}
                    </td>
                    <td style={S.td}>
                      <a
                        href={`#/user/${f.referrer_user_id}`}
                        style={{ color: colors.primary, textDecoration: "none" }}
                      >
                        {refWho(f.referrer_name, f.referrer_username, f.referrer_user_id)}
                      </a>
                    </td>
                    <td style={S.td}>
                      <a
                        href={`#/user/${f.invited_user_id}`}
                        style={{ color: colors.primary, textDecoration: "none" }}
                      >
                        {refWho(f.invited_name, f.invited_username, f.invited_user_id)}
                      </a>
                    </td>
                    <td style={S.td}>
                      {f.status === "rewarded" ? (
                        <span
                          style={{
                            ...S.badge,
                            background: colors.successBg,
                            color: colors.success,
                          }}
                        >
                          +{f.days_referrer} дн.
                        </span>
                      ) : (
                        <span
                          style={{
                            ...S.badge,
                            background: colors.warningBg,
                            color: colors.warning,
                          }}
                        >
                          был зарегистрирован
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function AdLinksTab({ isMobile }: { isMobile: boolean }) {
  const [items, setItems] = useState<AdLinkItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [hits, setHits] = useState<Record<number, AdLinkHit[]>>({});

  const reload = () => {
    setItems(null);
    api.listAdLinks()
      .then((r) => setItems(r.items))
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
  };
  useEffect(reload, []);

  const create = async () => {
    const c = code.trim();
    const t = title.trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(c)) {
      setErr("Код: латиница, цифры, _ и -, до 32 символов");
      return;
    }
    if (!t) { setErr("Введите название"); return; }
    setBusy(true); setErr(null);
    try {
      await api.createAdLink({ code: c, title: t, note: note.trim() || undefined });
      setCode(""); setTitle(""); setNote("");
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const copy = async (l: AdLinkItem) => {
    try {
      await navigator.clipboard.writeText(l.link);
      setCopied(l.id);
      setTimeout(() => setCopied(null), 1500);
    } catch { /* clipboard недоступен */ }
  };

  const toggle = async (l: AdLinkItem) => {
    try {
      await api.toggleAdLink(l.id, !l.active);
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const remove = async (l: AdLinkItem) => {
    if (!confirm(`Удалить ссылку «${l.title}» вместе со статистикой?`)) return;
    try {
      await api.deleteAdLink(l.id);
      reload();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const showHits = async (id: number) => {
    if (expanded === id) { setExpanded(null); return; }
    setExpanded(id);
    if (!hits[id]) {
      try {
        const r = await api.adLinkHits(id);
        setHits((m) => ({ ...m, [id]: r.items }));
      } catch { /* ignore */ }
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={S.card}>
        <h3 style={S.h3}>Создать ссылку</h3>
        <div style={{ fontSize: 13, color: colors.textMuted, marginBottom: 12, lineHeight: 1.6 }}>
          Метка источника для рекламы: <code>t.me/…?start=src_КОД</code>.
          Бонусных дней не даёт — только считает переходы, новых пользователей
          и их последующие оплаты.
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Код</span>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="yandex_aug"
              style={{ ...S.input, maxWidth: 180 }}
              maxLength={32}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Название</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Яндекс.Директ, август"
              style={{ ...S.input, maxWidth: 260 }}
              maxLength={128}
            />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontSize: 12, color: colors.textMuted }}>Заметка</span>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="необязательно"
              style={{ ...S.input, maxWidth: 240 }}
              maxLength={255}
            />
          </label>
          <button style={S.btn} onClick={create} disabled={busy}>
            {busy ? "…" : "Создать"}
          </button>
        </div>
        {err && <div style={{ ...S.error, marginTop: 12 }}>{err}</div>}
      </div>

      <div style={S.card}>
        {!items && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
        {items && items.length === 0 && (
          <div style={{ color: colors.textMuted }}>Ссылок пока нет.</div>
        )}
        {items && items.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table style={tableStyle(isMobile)}>
              <thead>
                <tr>
                  <th style={S.th}>Название</th>
                  <th style={S.th}>Ссылка</th>
                  <th style={S.th}>Клики</th>
                  <th style={S.th}>Людей</th>
                  <th style={S.th}>Новых</th>
                  <th style={S.th}>Оплатили</th>
                  <th style={S.th}>Выручка</th>
                  <th style={S.th}></th>
                </tr>
              </thead>
              <tbody>
                {items.map((l) => (
                  <>
                    <tr key={l.id}>
                      <td style={{ ...S.td, fontWeight: 600 }}>
                        {l.title}
                        {l.note && (
                          <div style={{ fontSize: 12, fontWeight: 400, color: colors.textMuted }}>
                            {l.note}
                          </div>
                        )}
                      </td>
                      <td style={S.td}>
                        <button
                          onClick={() => copy(l)}
                          style={{
                            ...S.btnSecondary,
                            padding: "4px 10px",
                            fontSize: 12,
                          }}
                          title={l.link}
                        >
                          {copied === l.id ? "скопировано ✓" : `src_${l.code}`}
                        </button>
                      </td>
                      <td style={S.td}>{l.clicks}</td>
                      <td style={S.td}>
                        <button
                          onClick={() => showHits(l.id)}
                          style={{
                            background: "transparent", border: 0,
                            color: colors.primary, cursor: "pointer",
                            padding: 0, font: "inherit",
                          }}
                        >
                          {l.unique_users} {expanded === l.id ? "▲" : "▼"}
                        </button>
                      </td>
                      <td style={{ ...S.td, fontWeight: 600 }}>{l.new_users}</td>
                      <td style={S.td}>{l.payers}</td>
                      <td style={S.td}>{fmtRub(l.revenue_rub)}</td>
                      <td style={S.td}>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            onClick={() => toggle(l)}
                            style={{
                              ...S.btnSecondary,
                              padding: "4px 10px",
                              fontSize: 12,
                              color: l.active ? colors.success : colors.textMuted,
                            }}
                          >
                            {l.active ? "вкл" : "выкл"}
                          </button>
                          <button
                            onClick={() => remove(l)}
                            style={{ ...S.btnDanger, padding: "4px 10px", fontSize: 12 }}
                          >
                            ✕
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded === l.id && (
                      <tr key={`${l.id}-hits`}>
                        <td colSpan={8} style={{ ...S.td, background: colors.bg }}>
                          {!hits[l.id] && (
                            <span style={{ color: colors.textMuted }}>Загрузка…</span>
                          )}
                          {hits[l.id] && hits[l.id].length === 0 && (
                            <span style={{ color: colors.textMuted }}>
                              По ссылке ещё никто не переходил.
                            </span>
                          )}
                          {hits[l.id] && hits[l.id].length > 0 && (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                              {hits[l.id].map((h, i) => (
                                <div key={i} style={{ fontSize: 13 }}>
                                  <a
                                    href={`#/user/${h.user_id}`}
                                    style={{ color: colors.primary, textDecoration: "none" }}
                                  >
                                    {refWho(h.first_name, h.username, h.user_id)}
                                  </a>
                                  {h.is_new_user ? " · новый" : " · уже был"}
                                  {h.subscribed ? " · подписка активна" : ""}
                                  {h.created_at ? ` · ${fmtDate(h.created_at)}` : ""}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Реферальная карточка юзера (миграция 0032) ──────────────────────────────
function UserReferralCard({ userId }: { userId: number }) {
  const [data, setData] = useState<UserReferral | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    setData(null);
    api.userReferral(userId)
      .then((r) => { if (alive) setData(r); })
      .catch((e) => {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      });
    return () => { alive = false; };
  }, [userId]);

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard недоступен */ }
  };

  return (
    <div style={{ ...S.card, marginTop: 16 }}>
      <h3 style={S.h3}>Рефералка</h3>
      {err && <div style={S.error}>{err}</div>}
      {!data && !err && <div style={{ color: colors.textMuted }}>Загрузка…</div>}
      {data && (
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
          <StatusPill
            label="Привёл новых"
            value={String(data.invited_rewarded)}
            tone={data.invited_rewarded > 0 ? "success" : "muted"}
          />
          <StatusPill
            label="Переходов всего"
            value={String(data.invited_total)}
            tone="muted"
          />
          <StatusPill
            label="Дней получено"
            value={String(data.days_earned)}
            tone="muted"
          />
          <button
            onClick={copy}
            style={{ ...S.btnSecondary, padding: "6px 12px", fontSize: 12 }}
            title={data.link}
          >
            {copied ? "скопировано ✓" : `ref_${data.code} — копировать ссылку`}
          </button>
        </div>
      )}
    </div>
  );
}
