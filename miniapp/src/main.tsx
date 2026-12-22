import { claimSavedTest } from "./LevelLanding";
import { pages } from "./site/routes";
import React, { useEffect, useState } from "react";
import ReactDOM from "react-dom/client";
import WebApp from "@twa-dev/sdk";
import "./ds/styles.css";
import "./ds-react/components.css";
import { initTheme } from "./theme";
import { initViewport } from "./viewport";
import { registerServiceWorker } from "./pwa";
import { syncPush } from "./push";
import { registrationHeaders } from "./auth";
import { registrationSource } from "./metrika";
import { getInstallId } from "./mtInstall";
import { isAppMode } from "./appMode";
import { captureInstallId } from "./mtInstall";
import {
  extractYandexCallback,
  installFetchAuth,
  getToken,
  loginTelegramInitData,
  telegramRegistration,
  verifySession,
  logout,
} from "./auth";
import {
  resolveEntry,
  saveIntent,
  clearIntent,
  resumeIntent,
  rememberCheckout,
  checkoutLesson,
  lessonState,
  readLesson,
} from "./entry";
import { PublicSite } from "./site/PublicSite";
import { initAnalytics, ymReachGoal, setSession } from "./metrika";
import { LoginScreen } from "./LoginScreen";
const TabShell = React.lazy(() => import("./TabShell"));
const Battle = React.lazy(() =>
  import("./BattleScreen").then((m) => ({ default: m.BattleScreen })),
);

// Error boundary — без него любая runtime-ошибка в React 18 размонтирует
// всё дерево и оставляет пустой #root (чёрный экран в Telegram). Здесь мы
// хотя бы выведем текст ошибки, чтобы её было видно на устройстве.
interface BoundaryProps {
  children: React.ReactNode;
}
interface BoundaryState {
  error: Error | null;
}
class ErrorBoundary extends React.Component<BoundaryProps, BoundaryState> {
  constructor(props: BoundaryProps) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error("[mini-app crashed]", error, info);
  }
  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 20,
            color: "#fff",
            background: "#171512",
            minHeight: "100vh",
            fontFamily: "monospace",
            fontSize: 13,
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
          }}
        >
          <strong style={{ color: "#ff8a8a" }}>Mini App crashed</strong>
          {"\n\n"}
          {String(
            this.state.error?.stack ||
              this.state.error?.message ||
              this.state.error,
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

function readStartParam(): string {
  try {
    const raw =
      (WebApp.initDataUnsafe?.start_param as string | undefined) || "";
    if (raw) return raw;
  } catch {
    /* fallthrough */
  }
  try {
    if (typeof window !== "undefined") {
      const m = window.location.hash.match(/tgWebAppStartParam=([^&]+)/);
      if (m) return decodeURIComponent(m[1]);
    }
  } catch {
    /* malformed payload */
  }
  return "";
}

initTheme();
initViewport();
installFetchAuth();
const incoming = new URL(location.href);
captureInstallId();
const telegram = WebApp.initData || "";
const installed = isAppMode() || !!telegram;
const callback = extractYandexCallback();
const resumed =
  callback?.mode !== "link" && callback ? resumeIntent(installed) : undefined;
const refreshLesson =
  incoming.pathname === "/app" && !incoming.search && !callback
    ? readLesson(history.state?.etLesson)
    : undefined;
const entry =
  resumed ||
  resolveEntry(
    callback ? new URL("/app", location.origin) : incoming,
    installed,
    readStartParam(),
  );
clearIntent();
if(incoming.pathname==="/app"&&!incoming.search&&!callback&&getToken()&&history.state?.etMode==="listening")entry.mode="listening";
if (refreshLesson) {
  entry.lesson = refreshLesson;
  entry.mode = "speaking";
}
const paidLesson =
  entry.payment && entry.study && getToken() ? checkoutLesson() : undefined;
let from = entry.fromLevel ? "/level" : "";
try {
  const ref = sessionStorage.getItem("et_back");
  sessionStorage.removeItem("et_back");
  if (ref && entry.study) {
    const value = JSON.parse(ref);
    if (
      pages[value.path] &&
      Date.now() - value.at < 15000 &&
      Date.now() >= value.at
    )
      from = value.path;
  }
} catch {
  /* no previous page */
}
function rememberPage() {
  if (!pages[entry.path]) return;
  try {
    sessionStorage.setItem(
      "et_back",
      JSON.stringify({ path: entry.path, at: Date.now() }),
    );
  } catch {
    /* optional */
  }
}
document.addEventListener(
  "click",
  (ev) => {
    const a = (ev.target as HTMLElement)?.closest?.("a");
    if (
      a?.origin === location.origin &&
      ["/app", "/subscribe"].includes(a.pathname)
    )
      rememberPage();
  },
  true,
);

// Only known, non-sensitive intra-page anchors may survive boot. Read the
// attribution channel and special actions from the original URL, never a log.
const startLevel = /^#(A1|A2|B1|B2|C1)$/.test(incoming.hash)
  ? incoming.hash.slice(1)
  : undefined;
const anchor = /^#(calc|pricing|school-order|practice|catalog)$/.test(
  incoming.hash,
)
  ? incoming.hash
  : "";
const route = entry.path.startsWith("//") ? "/404" : entry.path;
history.replaceState(
  entry.lesson
    ? {
        etLesson:
          history.state?.etLesson && refreshLesson
            ? history.state.etLesson
            : lessonState(entry.lesson),
      }
    : null,
  "",
  route + anchor,
);
function consumeLesson() {
  if (history.state?.etLesson) history.replaceState(null, "");
}
if (entry.study || entry.payment) {
  const robots =
    document.querySelector<HTMLMetaElement>('meta[name="robots"]') ||
    document.createElement("meta");
  robots.name = "robots";
  robots.content = "noindex,nofollow";
  document.head.append(robots);
  document.title = "Занятия · English Tutor";
  document.querySelector("link[rel=canonical]")?.remove();
}
initAnalytics(
  incoming,
  entry.study && (entry.subscribe || entry.payment || entry.promo)
    ? "/subscribe"
    : entry.path,
);
Object.assign(registrationHeaders,{
  "X-ET-Platform":telegram?"telegram":getInstallId()||document.referrer.startsWith("android-app://")?"android":isAppMode()?"pwa":/Android/.test(navigator.userAgent)?"android":"web",
  "X-ET-Channel":registrationSource(incoming),
  "X-ET-Entry":entry.school||entry.connect?"school":entry.payment?"payment":entry.battle?"battle":entry.promo?"promo":entry.subscribe?"checkout":entry.lesson?"lesson":entry.mode||(entry.study?"app":"unknown")
});
window.addEventListener("load", () => void registerServiceWorker());
const checked = telegram ? loginTelegramInitData(telegram) : verifySession();
const root = document.getElementById("root")!;
function expire() {
  clearIntent();
  consumeLesson();
  rememberCheckout();
  try {
    sessionStorage.removeItem("et_level_result");
    localStorage.removeItem("et_level_result");
  } catch {
    /* private */
  }
  document.documentElement.classList.add("checking");
  location.replace(entry.study ? "/app" : route);
}
addEventListener("storage", (e) => {
  if (e.key === "englishbot_jwt" || e.key === null) expire();
});
addEventListener("pageshow", (e) => {
  if (e.persisted) expire();
});
addEventListener("pagehide", () => {
  if (getToken()) document.documentElement.classList.add("checking");
});
addEventListener("et:expired", expire);

function Root() {
  const [state, setState] = useState<
    "checking" | "member" | "guest" | "offline"
  >("checking");
  const [login, setLogin] = useState(!!callback?.error);
  const [connect, setConnect] = useState(entry.connect);
  const authed = state === "member";
  const protectedEntry = entry.study || !!entry.payment;
  const needsLogin = login || (!authed && state === "guest" && protectedEntry);

  useEffect(() => {
    let alive = true;
    checked.then((ok) => {
      if (!alive) return;
      if (!ok && getToken() && !telegram) {
        setState("offline");
        if (!protectedEntry && pages[entry.path]) ymReachGoal("public_view");
        return;
      }
      setSession(ok);
      setState(ok ? "member" : "guest");
      if (!protectedEntry && pages[entry.path]) ymReachGoal("public_view");
      if (ok && (telegramRegistration || callback?.registered))
        ymReachGoal("registration");
      if (ok && ((callback?.jwt && callback.mode !== "link") || telegram))
        ymReachGoal("auth_success");
    });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (authed) void syncPush();
  }, [authed]);
  useEffect(() => {
    if (needsLogin) ymReachGoal("auth_start");
  }, [needsLogin]);
  useEffect(() => {
    if (!authed) return;
    consumeLesson();
    if (entry.fromLevel && entry.lesson) claimSavedTest();
  }, [authed]);
  const openApp = () => {
    rememberPage();
    location.assign("/app");
  };
  const startLogin = (school = false) => {
    setConnect(school);
    setLogin(true);
  };
  if (needsLogin)
    return (
      <LoginScreen
        register={isAppMode() && !telegram}
        oauthError={callback?.error}
        beforeOAuth={() => saveIntent({ ...entry, connect })}
        onCancel={
          installed
            ? undefined
            : () => {
                clearIntent();
                consumeLesson();
                if (!protectedEntry) {
                  setConnect(false);
                  setLogin(false);
                  return;
                }
                if (from) {
                  location.replace(from);
                  return;
                }
                if (entry.lesson) {
                  const origin = Object.keys(pages).find((path) =>
                    path.endsWith("/" + entry.lesson!.id),
                  );
                  location.replace(origin || "/speaking");
                  return;
                }
                location.replace("/");
              }
        }
        onAuthed={() => {
          clearIntent();
          setSession(true);
          ymReachGoal("auth_success");
          setLogin(false);
          setState("member");
        }}
      />
    );
  if (!protectedEntry || (entry.path === "/schools" && authed)) {
    return (
      <PublicSite
        startLevel={startLevel}
        path={entry.path}
        authed={authed}
        connect={connect}
        payment={entry.payment}
        onLogin={startLogin}
        onOpenApp={openApp}
      />
    );
  }
  if (state === "offline")
    return (
      <div className="site-retry">
        Не удалось проверить вход.{" "}
        <button onClick={() => location.reload()}>Повторить</button>
      </div>
    );
  if (!authed) return <div role="status">Проверяем вход…</div>;
  return (
    <React.Suspense fallback={<div role="status">Открываем занятия…</div>}>
      {entry.battle ? (
        <Battle battleId={entry.battle.id} side={entry.battle.side} />
      ) : (
        <TabShell
          initialTab={entry.mode === "srs" ? "words" : "home"}
          initialMode={
            entry.mode === "srs"
              ? null
              : (entry.mode as import("./ModeSelector").Mode | null)
          }
          lesson={entry.lesson}
          initialSchool={entry.school}
          initialPromo={entry.promo}
          payment={entry.payment}
          paidLesson={paidLesson}
          initialSubscribe={entry.subscribe}
          onLoggedOut={() => {
            logout();
            expire();
          }}
        />
      )}
    </React.Suspense>
  );
}

function Reveal() {
  React.useLayoutEffect(() => {
    document.documentElement.classList.remove("checking");
    if (telegram) {
      WebApp.ready();
      WebApp.expand();
    }
  }, []);
  return (
    <ErrorBoundary>
      <Root />
    </ErrorBoundary>
  );
}
const tree = (
  <React.StrictMode>
    <Reveal />
  </React.StrictMode>
);
// Stateful returns (saved score, school calculator, OAuth) are fresh mounts.
if (
  !startLevel &&
  root.hasChildNodes() &&
  !entry.study &&
  !callback &&
  !entry.payment &&
  !["/schools", "/level"].includes(entry.path) &&
  entry.path === incoming.pathname
)
  ReactDOM.hydrateRoot(root, tree);
else ReactDOM.createRoot(root).render(tree);
