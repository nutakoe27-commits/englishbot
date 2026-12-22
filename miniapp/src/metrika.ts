import { pages, topics } from "./site/routes";
import { isAppMode } from "./appMode";

const COUNTER_ID = 109924904;

/** ID счётчика MyTracker (web). Пусто — MyTracker выключен. */
const MT_ID = String(import.meta.env.VITE_MYTRACKER_ID || "").trim();

type YmFn = (counterId: number, action: string, ...args: unknown[]) => void;
type TmrQueue = { push: (ev: Record<string, unknown>) => void };

declare global {
  interface Window {
    _tmr?: TmrQueue | Record<string, unknown>[];
  }
}

function ym(): YmFn | null {
  // @ts-expect-error — ym инжектится глобально из index.html
  const fn = typeof window !== "undefined" ? window.ym : undefined;
  return typeof fn === "function" ? fn : null;
}

function tmr(): TmrQueue | null {
  if (!MT_ID || typeof window === "undefined") return null;
  const q = window._tmr;
  return q && typeof (q as TmrQueue).push === "function"
    ? (q as TmrQueue)
    : null;
}

/** Откуда открыто приложение — отдельным параметром в каждом событии
 *  MyTracker, чтобы делить Telegram Mini App, установленное приложение
 *  (PWA/TWA из RuStore) и обычный браузер. */
function platform(): string {
  try {
    // @ts-expect-error — Telegram SDK кладёт объект в window
    if (window.Telegram?.WebApp?.initData) return "telegram";
    return isAppMode() ? "app" : "web";
  } catch {
    return "web";
  }
}

/** Подключить счётчик MyTracker. Вызывается один раз при старте (main.tsx).
 *  Первый pageView уходит отсюда, дальше — виртуальные хиты через ymHit. */
export function initMyTracker(): void {
  if (!MT_ID || typeof document === "undefined") return;
  const w = window as Window & { _tmr?: Record<string, unknown>[] };
  w._tmr = (w._tmr as Record<string, unknown>[]) || [];

  if (document.getElementById("tmr-code")) return;
  const s = document.createElement("script");
  s.type = "text/javascript";
  s.async = true;
  s.id = "tmr-code";
  s.src = "https://top-fwz1.mail.ru/js/code.js";
  const first = document.getElementsByTagName("script")[0];
  if (first?.parentNode) first.parentNode.insertBefore(s, first);
  else document.head.appendChild(s);
}

let landing = "/app",
  route = "/app",
  channel = "unknown",
  session = "pending",
  lastHit = "";
const seen = new Set<string>();
export function setSession(member: boolean) {
  session = member ? "member" : "guest";
}
const safePath = (path: string) =>
  Object.prototype.hasOwnProperty.call(pages, path) ||
  ["/app", "/subscribe", "/subscribe/thanks"].includes(path)
    ? path
    : "/404";

export function registrationSource(incoming: URL) {
  try {
    if (incoming.searchParams.has("yclid")) sessionStorage.setItem("et_direct_v1","1");
    if (sessionStorage.getItem("et_direct_v1")==="1" && channel==="paid") return "direct_ads";
  } catch { /* storage is optional */ }
  return channel==="paid"?"campaign":channel;
}
function source(incoming: URL) {
  const p = incoming.searchParams;
  let host = "";
  try {
    host = new URL(document.referrer).hostname;
  } catch {
    /* no referrer */
  }
  if (host === incoming.hostname) return "";
  if (p.has("yclid") || /^(paid|cpc|ppc)$/i.test(p.get("utm_medium") || ""))
    return "paid";
  if (p.has("utm_source")) return "campaign";
  if (/(^|\.)ya(ndex)?\.ru$/i.test(host)) return "yandex";
  return host ? "referral" : "unknown";
}
export function initAnalytics(incoming: URL, path: string) {
  route = safePath(path);
  const first = source(incoming);
  try {
    const key = "et_source_v1";
    const stored = sessionStorage.getItem(key) || "";
    const valid = [
      "paid",
      "campaign",
      "yandex",
      "referral",
      "unknown",
    ].includes(stored);
    channel = valid ? stored : first || "unknown";
    const storedPath = sessionStorage.getItem("et_landing") || "";
    landing = valid && pages[storedPath] ? storedPath : route;
    sessionStorage.setItem("et_landing", landing);
    sessionStorage.setItem(key, channel);
  } catch {
    channel = first || "unknown";
    landing = route;
  }
  // No automatic page view, click capture, form tracking or session replay.
  // The application has already consumed identity, attribution and return data.
  if (
    route !== "/404" &&
    location.hostname === "englishbot.krichigindocs.ru" &&
    !ym()
  ) {
    const w = window as Window & { ym?: YmFn };
    const queue = Object.assign(
      function (...args: unknown[]) {
        queue.a.push(args);
      },
      { a: [] as unknown[][], l: Date.now() },
    );
    w.ym = queue;
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://mc.yandex.ru/metrika/tag.js?id=" + COUNTER_ID;
    document.head.appendChild(script);
  }
  ym()?.(COUNTER_ID, "init", {
    defer: true,
    webvisor: false,
    clickmap: false,
    trackLinks: false,
    referrer: "",
    sendTitle: false,
    url: location.origin + route,
  });
  if (route !== "/404") initMyTracker();
  ymHit(route);
}
export function ymHit(url: string, title?: string) {
  const path = safePath(new URL(url, location.origin).pathname);
  if (lastHit === path) return;
  lastHit = path;
  const clean = location.origin + path;
  ym()?.(COUNTER_ID, "hit", clean, {
    title: title || pages[path]?.[0] || "English Tutor",
    referer: "",
  });
  tmr()?.push({
    id: MT_ID,
    type: "pageView",
    url: clean,
    referrer: "",
    start: Date.now(),
  });
}
export function ymReachGoal(
  name: string,
  params: Record<string, unknown> = {},
) {
  if (
    [
      "public_view",
      "landing_view",
      "level_landing_view",
      "schools_landing_view",
      "auth_success",
      "registration",
      "scenario_restored",
      "first_voice_answer",
    ].includes(name)
  ) {
    if (seen.has(name)) return;
    seen.add(name);
  }
  const safe: Record<string, string> = {
    route,
    landing,
    channel,
    session,
    platform: platform(),
    device: window.innerWidth < 768 ? "mobile" : "desktop",
  };
  const level = String(params.level || params.cefr || "");
  if (/^(A[12]|B[12]|C1)$/.test(level)) safe.level = level;
  const exercise = String(params.exercise || "");
  if (Object.prototype.hasOwnProperty.call(topics, exercise))
    safe.exercise = exercise;
  ym()?.(COUNTER_ID, "reachGoal", name, safe);
  tmr()?.push({ id: MT_ID, type: "reachGoal", goal: name, params: safe });
}

// The authoritative ledger is server-side. Suppress duplicate browser callbacks
// on Back or repeated links without handing a payment reference to a counter.
export async function confirmedReturn(
  name: "subscription_paid" | "school_connected",
  id: number,
) {
  const key = "et_confirmed_v1";
  try {
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(name + "-" + id),
    );
    const tag = Array.from(new Uint8Array(bytes), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");
    const seen: string[] = JSON.parse(localStorage.getItem(key) || "[]");
    if (seen.includes(tag)) return;
    localStorage.setItem(key, JSON.stringify([tag, ...seen].slice(0, 50)));
  } catch {
    if (seen.has(name)) return;
    seen.add(name);
  }
  ymReachGoal(name);
}
