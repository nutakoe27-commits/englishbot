import React, { useCallback, useEffect, useState } from "react";
import { fetchMe, joinOrg, getToken, type MeInfo } from "./auth";
import { FirstPractice } from "./FirstPractice";
import { destinationURL, type Destination, type Practice } from "./practice";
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
  const [me, setMe] = useState<MeInfo | null>(null);
  const [retry, setRetry] = useState(false);
  const [practiceOpen, setPracticeOpen] = useState(false);
  const [destination, setDestination] = useState<Destination | undefined>(() =>
    lesson
      ? {
          mode: "speaking",
          topic: lesson.id,
          level: lesson.level,
          step: lesson.step,
          reverse: lesson.reverse,
        }
      : initialTab === "words"
        ? { mode: "srs" }
        : initialMode && initialMode !== "level"
          ? { mode: initialMode }
          : undefined,
  );
  const [receipt, setReceipt] = useState(payment);
  const practice = me?.first_practice;
  const pending = practice?.pending;
  const toolAccess = me ? !!me.has_subscription : null;
  const shouldTry = practice && !practice.completed && !pending;
  const generation = React.useRef(0);
  const first = React.useRef(true);
  const refresh = useCallback(() => {
    if (document.hidden) return;
    const seq = ++generation.current,
      token = getToken();
    const timer = window.setTimeout(() => {
      if (generation.current === seq) setRetry(true);
    }, 12000);
    void fetchMe().then((next) => {
      clearTimeout(timer);
      if (seq !== generation.current || token !== getToken()) return;
      if (!next) {
        setRetry(true);
        return;
      }
      setRetry(false);
      const d = next.first_practice;
      if (!d || d.pending || next.has_subscription) setPracticeOpen(false);
      if (d?.pending) {
        setSubscribeOpen(false);
        setTab("home");
        setMode(null);
      }
      if (first.current) {
        first.current = false;
        if (
          !skipEntryOffer &&
          initialMode !== "level" &&
          d &&
          !d.pending &&
          !next.has_subscription &&
          (!d.paused ||
            (!d.completed && (initialMode || initialTab === "words")))
        ) {
          setPracticeOpen(true);
          setMode(null);
          setTab("home");
        }
      }
      setMe(next);
    });
  }, []);
  const updatePractice = useCallback((value: Practice) => {
    setMe((current) =>
      current?.first_practice &&
      current.first_practice.revision <= value.revision
        ? { ...current, first_practice: value }
        : current,
    );
  }, []);
  const choose = (target?: Mode) => {
    if (pending) {
      setTab("home");
      setMode(null);
      refresh();
      return;
    }
    if (!shouldTry) {
      requestSubscription();
      return;
    }
    if (target) setDestination({ mode: target });
    setPracticeOpen(true);
    setMode(null);
    setTab("home");
  };
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("subscription:paid", refresh);
    return () => {
      generation.current++;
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
      refresh();
      setTimeout(() => {
        if (alive) setOrgToast("");
      }, 8000);
    })();
    return () => {
      alive = false;
    };
  }, [initialSchool]);

  useEffect(() => {
    if (
      !pending &&
      subscribeOpen &&
      !subscriptionCatalog &&
      toolAccess === false
    ) {
      setSubscribeOpen(false);
      requestSubscription();
    }
  }, [subscribeOpen, subscriptionCatalog, toolAccess]);

  const [activeLesson, setLesson] = useState(lesson);
  useEffect(() => {
    if (mode !== "speaking") setLesson(undefined);
    // Only restore the standalone listening settings, never a receipt or offer.
    if (
      !history.state?.etGuard &&
      (history.state?.etMode || (toolAccess && mode === "listening"))
    )
      history.replaceState(
        toolAccess && mode === "listening" ? { etMode: "listening" } : null,
        "",
      );
  }, [mode, toolAccess]);
  useEffect(() => {
    const save = () => rememberCheckout(activeLesson);
    window.addEventListener("et:checkout", save);
    return () => window.removeEventListener("et:checkout", save);
  }, [activeLesson]);
  const switchTab = (next: TabKey) => {
    if (next === "words" && !toolAccess) {
      choose("srs");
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
    mode === "srs" ||
    mode === "learning" ||
    mode === "speaking" ||
    mode === "listening" ||
    mode === "grammar" ||
    tab === "words";
  useEffect(() => {
    if (
      protectedMode &&
      !unavailable &&
      toolAccess === false &&
      !practiceOpen &&
      !pending &&
      !subscribeOpen &&
      !receipt &&
      !initialSchool
    ) {
      if (shouldTry) {
        choose(mode || "srs");
        return;
      }
      if (!activeLesson) {
        setMode(null);
        setTab("home");
      }
      requestSubscription();
    }
  }, [protectedMode, toolAccess, unavailable, practiceOpen, !!pending]);
  const showPractice = !!(
    practiceOpen &&
    practice &&
    !pending &&
    !receipt &&
    !toolAccess
  );
  const catalog = () => {
    setSubscriptionCatalog(true);
    setSubscribeOpen(true);
  };
  if (!me || (retry && practice && !receipt)) {
    return (
      <div className="fp-wait" role="status">
        {retry ? (
          <>
            <p>Не удалось проверить доступ.</p>
            <button
              onClick={() => {
                setRetry(false);
                refresh();
              }}
            >
              Повторить
            </button>
          </>
        ) : (
          "Проверяем доступ…"
        )}
      </div>
    );
  }
  let body: React.ReactNode;
  if (showPractice && practice) {
    body = (
      <FirstPractice
        initial={practice}
        destination={destination}
        onChange={updatePractice}
        onExit={() => {
          setPracticeOpen(false);
          setTab("home");
          setMode(null);
          refresh();
        }}
        onRefresh={refresh}
        onCatalog={catalog}
      />
    );
  } else if (section && unavailable) {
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
        suppressGuide={
          !!practice || !!me.practice_member || subscribeOpen || !!initialSchool
        }
        practiceCard={
          pending && !receipt ? (
            <section className="fp">
              <h2>Есть незавершённая оплата</h2>
              <p>Сначала проверь статус. Повторно платить не нужно.</p>
              <button
                className="fp-secondary"
                onClick={() =>
                  location.replace("/app?payment_id=" + pending.id)
                }
              >
                Проверить оплату
              </button>
              {pending.url && pending.url.startsWith("https://") ? (
                <a className="fp-link" href={pending.url}>
                  Продолжить оплату
                </a>
              ) : pending.plan === "trial7" ? (
                <button
                  className="fp-link"
                  onClick={() => requestSubscription()}
                >
                  Вернуться к условиям
                </button>
              ) : null}
            </section>
          ) : practice && !receipt ? (
            <button className="fp-resume" onClick={() => setPracticeOpen(true)}>
              {practice.completed
                ? "Итог знакомства · 5 из 5"
                : "Продолжить знакомство · " + practice.n + " из 5"}
            </button>
          ) : null
        }
        onReceiptClosed={(paid) => {
          setReceipt(undefined);
          const target = paidLesson
            ? lessonUrl(paidLesson)
            : destinationURL(me.practice_return || practice?.destination);
          if (paid && target) location.replace(target);
          else refresh();
        }}
        onPick={(m) => {
          if (
            ["learning", "speaking", "listening", "grammar", "srs"].includes(
              m,
            ) &&
            !toolAccess
          ) {
            choose(m);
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
          if (pending) setTab("home");
          else catalog();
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
      {!showPractice && (
        <BottomNav active={activeForNav as TabKey} onChange={switchTab} />
      )}
      {subscribeOpen && (
        <SubscribeScreen
          placement={tab === "profile" ? "profile" : "direct"}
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
        key={String(toolAccess) + "-" + (pending?.id || "")}
        enabled={
          !practice &&
          !me.practice_member &&
          !mode &&
          tab === "home" &&
          !skipEntryOffer &&
          !activeLesson &&
          !subscribeOpen &&
          !onboardingManual
        }
      />
    </div>
  );
}
