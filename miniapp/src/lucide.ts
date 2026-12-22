/**
 * lucide.ts — helper для рендеринга иконок lucide из локального пакета.
 *
 * Скрипт запрашивается при первом появлении иконок.
 * Иконки используются как <i data-lucide="user-round" /> в JSX, и lucide
 * заменяет их на inline <svg> при вызове window.lucide.createIcons().
 *
 * После каждого React-render надо повторно вызвать createIcons() — иначе
 * новые иконки в DOM останутся пустыми <i> элементами. Hook useLucide()
 * это делает в useEffect.
 */

import { useEffect } from "react";

declare global {
  interface Window {
    lucide?: {
      createIcons: (opts?: { attrs?: Record<string, string | number> }) => void;
    };
  }
}

/** Перерендерить все <i data-lucide> в SVG. Безопасно: no-op если lucide не загружен.
 *
 *  Батчинг через requestAnimationFrame: createIcons() сканирует ВЕСЬ документ,
 *  а на экране со списком каждый <Icon> зовёт renderIcons() на mount — без
 *  батчинга N иконок дают N полных проходов по DOM (O(n²), сотни тысяч
 *  операций на больших списках → зависание/краш мобильного WebView). */
let _iconsScheduled = false;
export function renderIcons(): void {
  if (!window.lucide && !document.getElementById("lucide-lib")) {
    const tag=document.createElement("script");
    tag.id="lucide-lib";tag.src=import.meta.env.DEV?"/node_modules/lucide/dist/umd/lucide.min.js":"/lucide.min.js";tag.onload=renderIcons;
    document.head.appendChild(tag);
  }
  if (_iconsScheduled) return;
  _iconsScheduled = true;
  requestAnimationFrame(() => {
    _iconsScheduled = false;
    try {
      window.lucide?.createIcons({ attrs: { "stroke-width": "1.75" } });
    } catch {
      /* lucide ещё не загружен — попробуем при следующем render */
    }
  });
}

/** Hook: перерендеривает иконки после каждого commit'a компонента.
 *  Передай зависимость, при изменении которой иконки должны обновиться (опц.). */
export function useLucide(dep?: unknown): void {
  useEffect(() => {
    renderIcons();
  }, [dep]);
}
