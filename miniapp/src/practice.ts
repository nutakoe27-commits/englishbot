import { useEffect, useRef } from "react";
import { API_BASE, getToken } from "./auth";
import { practiceLink, topics } from "./site/routes";
import { ymReachGoal } from "./metrika";

export type Destination = {
  mode: string;
  topic?: string;
  step?: number;
  reverse?: boolean;
  level?: string;
};
export type Practice = {
  revision: number;
  n: number;
  scene: string | null;
  difficulty: "A1" | "A2" | "B1";
  started: boolean;
  completed: boolean;
  paused: boolean;
  unavailable: boolean;
  destination?: Destination;
  pending?: { id: number; url?: string; plan: string; renew?: number };
};
export type Turn = {
  slot: number;
  scene: string;
  en: string;
  ru: string;
  answer: string;
  tip: string;
  better: string;
  kind: string;
  achieved: boolean;
};
export type Dialog = Practice & {
  turns: Turn[];
  title?: string;
  closing?: string;
  prompt?: {
    task: string;
    en: string;
    ru: string;
    hint: string;
    example: string;
  };
};
export function destinationURL(d?: Destination | null) {
  if (!d) return;
  if (d.topic && Object.prototype.hasOwnProperty.call(topics, d.topic))
    return practiceLink(d.topic, d.level || "A1", d.step, d.reverse);
  if (["learning", "listening", "grammar", "srs", "speaking"].includes(d.mode))
    return "/app?mode=" + d.mode;
}

export function unique() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const n = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
    return (c === "x" ? n : (n & 3) | 8).toString(16);
  });
}

export async function practiceRequest<T = Dialog>(
  path: string,
  body: object,
  keepalive = false,
): Promise<T> {
  const token = getToken();
  if (!token) throw Error("account");
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    path === "answer" ? 55000 : 15000,
  );
  try {
    const response = await fetch(API_BASE + "/api/first-practice/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      signal: controller.signal,
      cache: "no-store",
      keepalive,
      body: JSON.stringify(body),
    });
    if (token !== getToken()) throw Error("account");
    if (!response.ok) throw Error((await response.json()).detail || "offline");
    if (path === "audio") return (await response.blob()) as T;
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function signal(name: string, step: number) {
  const payload = { name, step, request_id: unique() };
  const token = getToken();
  void practiceRequest("signal", payload, true).catch(() => {
    if (getToken() === token)
      void practiceRequest("signal", payload, true).catch(() => {});
  });
  try {
    ymReachGoal(name);
  } catch {
    /* Counters are best effort. */
  }
}

export function useSeen<T extends HTMLElement>(
  key: string | undefined,
  send: () => void,
) {
  const ref = useRef<T>(null),
    sent = useRef("");
  const latest = useRef(send);
  latest.current = send;
  useEffect(() => {
    const el = ref.current;
    if (!key || !el || sent.current === key) return;
    let visible = false;
    const check = () => {
      if (
        visible &&
        !document.hidden &&
        sent.current !== key &&
        el.isConnected
      ) {
        sent.current = key;
        latest.current();
      }
    };
    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
        check();
      },
      { threshold: [0.25] },
    );
    io.observe(el);
    document.addEventListener("visibilitychange", check);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", check);
    };
  }, [key]);
  return ref;
}
