import React, { useCallback, useEffect, useState } from "react";
import { fetchMe, joinOrg } from "./auth";
import { useBackGuard } from "./backGuard";
import { rememberCheckout, lessonUrl } from "./entry";
import { topics, type Lesson } from "./site/routes";
import {
  TrainingAvailability,
  SectionNotice,
  useTrainingAvailability,
} from "./trainingAvailability";
import App from "./App";
import { ModeSelector, type Mode } from "./ModeSelector";
import { ListeningScreen } from "./ListeningScreen";
import { GrammarScreen } from "./GrammarScreen";
import { LevelTestScreen } from "./LevelTestScreen";
import { LearningScreen } from "./LearningScreen";
import { SrsScreen } from "./SrsScreen";
import { BottomNav } from "./BottomNav";
import { AccountSheet } from "./AccountSheet";
import { LeaderboardScreen } from "./LeaderboardScreen";
import { SubscribeScreen } from "./SubscribeScreen";
import { SubscriptionOffer, requestSubscription } from "./SubscriptionOffer";
import { OnboardingModal } from "./OnboardingModal";
import type { TabKey } from "./tabs";
export default function TabShell({
  lesson,
  payment,
  paidLesson,
  initialTab,
  initialMode,
  initialPromo,
  initialSchool,
  initialSubscribe,
  onLoggedOut,
}: {
  lesson?: Lesson;
  payment?: string;
  paidLesson?: Lesson;
  initialTab?: TabKey;
  initialMode?: Mode | null;
  initialPromo?: string;
  initialSchool?: string;
  initialSubscribe?: boolean;
  onLoggedOut: () => void;
}) {
  // mode != null → юзер в тренировочном экране (Speaking/Listening/Grammar).
  // В этом случае ни один tab не подсвечен в BottomNav.
  // Клик по любому tab → выходим из mode и переключаемся.
  const [tab, setTab] = useState<TabKey>(initialTab ?? "home");
  const [mode, setMode] = useState<Mode | null>(initialMode ?? null);
  // Deep-link скидки: если бот открыл мини-апп с ?promo=CODE — сразу
  // показываем экран тарифов с авто-применённой скидкой.
  // Тарифы открываются сразу в трёх случаях: пришёл промокод из бота,
  // бот открыл мини-апп с ?subscribe=1, или человек нажал на лендинге
  // «Оплатить сразу» и только что зарегистрировался. Намерение гасим
  // здесь же — оно одноразовое.
  const [subscribeOpen, setSubscribeOpen] = useState<boolean>(
    () => !!(initialPromo && initialPromo.trim()) || !!initialSubscribe,
  );
  const [onboardingManual, setOnboardingManual] = useState<boolean>(false);
  const [subscriptionCatalog, setSubscriptionCatalog] = useState(
    !!initialPromo?.trim(),
  );
  const [subscriptionPromo] = useState(initialPromo);
  const [skipEntryOffer] = useState(
    () => subscribeOpen || !!initialSchool || !!payment,
  );
  const [toolAccess, setToolAccess] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      if (!document.hidden)
        void fetchMe().then((me) => {
          if (alive) setToolAccess(!!me?.has_subscription);
        });
    };
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("subscription:paid", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("subscription:paid", refresh);
    };
  }, []);
  useEffect(() => {
    const error = () => {
      setOrgToast(
        "Не удалось загрузить предложение. Проверьте соединение и попробуйте снова.",
      );
    };
    window.addEventListener("subscription:error", error);
    return () => window.removeEventListener("subscription:error", error);
  }, []);
  // B2B: ?school=CODE — подключаем к школе и показываем результат тостом.
  const [orgToast, setOrgToast] = useState<string>("");

  useEffect(() => {
    if (!initialSchool) return;
    let alive = true;
    void (async () => {
      const r = await joinOrg(initialSchool);
      if (!alive) return;
      const name = r?.org_name || "школа";
      if (!r) {
        setOrgToast("⚠️ Не получилось подключиться к школе. Попробуй позже.");
      } else if (r.status === "ok") {
        setOrgToast(
          `🎓 Ты подключён к школе «${name}» — полный доступ открыт!`,
        );
      } else if (r.status === "already") {
        setOrgToast(`🎓 Ты уже ученик школы «${name}».`);
      } else if (r.status === "no_seats") {
        setOrgToast(
          `😔 В школе «${name}» нет свободных мест — сообщи администратору.`,
        );
      } else {
        setOrgToast(
          "⚠️ Код приглашения недействителен или срок доступа истёк.",
        );
      }
      setTimeout(() => {
        if (alive) setOrgToast("");
      }, 8000);
    })();
    return () => {
      alive = false;
    };
  }, [initialSchool]);

  useEffect(() => {
    if (subscribeOpen && !subscriptionCatalog && toolAccess === false) {
      setSubscribeOpen(false);
      requestSubscription();
    }
  }, [subscribeOpen, subscriptionCatalog, toolAccess]);

  const [receipt, setReceipt] = useState(payment);
  const [activeLesson, setLesson] = useState(lesson);
  useEffect(() => {
    if (mode !== "speaking") setLesson(undefined);
  }, [mode]);
  useEffect(() => {
    const save = () => rememberCheckout(activeLesson);
    window.addEventListener("et:checkout", save);
    return () => window.removeEventListener("et:checkout", save);
  }, [activeLesson]);
  const switchTab = (next: TabKey) => {
    if (next === "words" && !toolAccess) {
      requestSubscription();
      return;
    }
    setMode(null);
    setTab(next);
  };
  const exitMode = useCallback(() => setMode(null), []);

  // Аппаратная «Назад» на Android: возвращает на предыдущий экран внутри
  // приложения, а не закрывает его. Каждый глубокий экран сторожит себя
  // сам — так вложенность (тарифы поверх режима) работает естественно.
  useBackGuard(mode !== null, exitMode);
  useBackGuard(
    subscribeOpen,
    useCallback(() => setSubscribeOpen(false), []),
  );
  useBackGuard(
    onboardingManual,
    useCallback(() => setOnboardingManual(false), []),
  );

  const availability = useTrainingAvailability();
  const section =
    mode === "speaking" || mode === "listening" || mode === "grammar"
      ? mode
      : null;
  const unavailable = !!(section && availability?.[section]);
  const protectedMode =
    mode === "learning" ||
    mode === "speaking" ||
    mode === "listening" ||
    mode === "grammar" ||
    tab === "words";
  useEffect(() => {
    if (protectedMode && !unavailable && toolAccess === false) {
      if (!activeLesson) {
        setMode(null);
        setTab("home");
      }
      requestSubscription();
    }
  }, [protectedMode, toolAccess, unavailable]);
  let body: React.ReactNode;
  if (section && unavailable) {
    body = <SectionNotice section={section} onExit={exitMode} />;
  } else if (protectedMode && activeLesson && toolAccess === false) {
    body = (
      <section className="site-retry guide-paper">
        <h2>
          {topics[activeLesson.id].title} · {activeLesson.level}
        </h2>
        <p>Шаг {activeLesson.step + 1}. Для разговора с ИИ нужна подписка.</p>
        <button
          className="lp-btn lp-btn--primary lp-btn--md"
          onClick={() => requestSubscription()}
        >
          Посмотреть условия
        </button>
        <button className="lp-btn lp-btn--ghost" onClick={exitMode}>
          К занятиям
        </button>
      </section>
    );
  } else if (protectedMode && toolAccess !== true) {
    body = <p role="status">Проверяем доступ…</p>;
  } else if (mode === "speaking") {
    body = <App lesson={activeLesson} onExit={exitMode} />;
  } else if (mode === "listening") {
    body = <ListeningScreen onExit={exitMode} />;
  } else if (mode === "grammar") {
    body = <GrammarScreen onExit={exitMode} />;
  } else if (mode === "level") {
    body = (
      <LevelTestScreen
        onExit={exitMode}
        onLearning={() => setMode("learning")}
      />
    );
  } else if (mode === "learning") {
    body = (
      <LearningScreen onExit={exitMode} onPlacement={() => setMode("level")} />
    );
  } else if (tab === "home") {
    body = (
      <ModeSelector
        payment={receipt}
        onReceiptClosed={(paid) => {
          setReceipt(undefined);
          if (paid && paidLesson) location.replace(lessonUrl(paidLesson));
        }}
        onPick={(m) => {
          if (
            ["learning", "speaking", "listening", "grammar", "srs"].includes(
              m,
            ) &&
            !toolAccess
          ) {
            requestSubscription();
            return;
          }
          if (m === "srs") {
            setTab("words");
            return;
          }
          setMode(m);
        }}
        onLoggedOut={onLoggedOut}
      />
    );
  } else if (tab === "leaderboard") {
    body = <LeaderboardScreen />;
  } else if (tab === "words") {
    body = <SrsScreen onExit={() => setTab("home")} />;
  } else {
    body = (
      <AccountSheet
        embedded
        onLoggedOut={onLoggedOut}
        onOpenSubscribe={() => {
          setSubscriptionCatalog(true);
          setSubscribeOpen(true);
        }}
        onOpenTutorial={() => setOnboardingManual(true)}
      />
    );
  }

  // В режиме тренировки ни один таб не активен — но нав видна и кликабельна.
  // При клике exit'имся из mode и переключаемся.
  const activeForNav: TabKey | undefined = mode ? undefined : tab;

  return (
    <div className="app-shell">
      {orgToast && (
        <div
          role="status"
          style={{
            position: "fixed",
            top: 12,
            left: 12,
            right: 12,
            zIndex: 60,
            padding: "12px 16px",
            borderRadius: 14,
            background: "var(--bg-2, #fff)",
            color: "var(--text, #222)",
            border: "1px solid var(--border, rgba(0,0,0,0.12))",
            boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
            fontSize: 14,
            lineHeight: 1.4,
            textAlign: "center",
          }}
        >
          {orgToast}
        </div>
      )}
      <div className="app-shell__body">
        <TrainingAvailability.Provider value={availability}>
          {body}
        </TrainingAvailability.Provider>
      </div>
      <BottomNav active={activeForNav as TabKey} onChange={switchTab} />
      {subscribeOpen && (
        <SubscribeScreen
          allowPlanSelection={subscriptionCatalog}
          initialPromoCode={subscriptionPromo}
          onClose={() => setSubscribeOpen(false)}
        />
      )}
      {onboardingManual && (
        <OnboardingModal
          open
          markDoneOnFinish={false}
          onClose={() => setOnboardingManual(false)}
        />
      )}
      <SubscriptionOffer
        enabled={
          !skipEntryOffer &&
          !activeLesson &&
          !subscribeOpen &&
          !onboardingManual
        }
      />
    </div>
  );
}
