import { LandingNav } from "../LandingNav";
import { publicLinks } from "./routes";

export type Visitor = {
  authed: boolean;
  onLogin: () => void;
  onOpenApp: () => void;
};
export function Header({ authed, onLogin, onOpenApp }: Visitor) {
  return (
    <LandingNav
      items={publicLinks}
      cta={
        authed
          ? { label: "Продолжить занятия", onClick: onOpenApp }
          : { label: "Войти", onClick: onLogin }
      }
    />
  );
}
export function Footer() {
  return (
    <footer className="lp-footer">
      <div className="lp-container lp-footer__links">
        <a href="/">English Tutor</a>
        {publicLinks.map((item) => (
          <a key={item.href} href={item.href}>
            {item.label}
          </a>
        ))}
        <a href="/podcasts">Подкасты</a>
        <a href="/dialogues">Диалоги с переводом</a>
        <a href="/speaking/interview">Собеседование</a>
        <a href="/speaking/travel">Путешествия</a>
        <a href="/angliyskiy-s-ii.html">Как учиться с ИИ</a>
        <a href="/oferta.html">Публичная оферта</a>
        <a href="/oferta-school.html">Оферта для школ</a>
        <a href="/privacy.html">Политика конфиденциальности</a>
        <a href="/terms.html">Условия использования</a>
        <a href="https://t.me/kmo_ai">Канал проекта</a>
        <a href="https://t.me/kmo_ai_english_bot">Telegram-бот</a>
        <a href="https://t.me/NuTak0e">Помощь с оплатой</a>
      </div>
    </footer>
  );
}
