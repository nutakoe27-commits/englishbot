"""ORM-модели. Зеркалят схему из db/migrations/0001_init.sql.

Таблицы создаёт DBA вручную через SQL — мы тут только описываем mapping
для запросов из Python. Это упрощает миграции на проде.
"""

from __future__ import annotations

from datetime import datetime, time, date
from typing import Optional

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Enum as SAEnum,
    ForeignKey,
    Integer,
    Numeric,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True,
    )
    tg_id: Mapped[Optional[int]] = mapped_column(BigInteger, unique=True)
    username: Mapped[Optional[str]] = mapped_column(String(64))
    first_name: Mapped[Optional[str]] = mapped_column(String(128))
    last_name: Mapped[Optional[str]] = mapped_column(String(128))
    language_code: Mapped[Optional[str]] = mapped_column(String(8))
    # Миграция 0020: email (от Google/Apple) + мульти-провайдерный вход.
    email: Mapped[Optional[str]] = mapped_column(String(255))
    # Миграция 0021: хеш argon2 для нативной (email+password) регистрации.
    password_hash: Mapped[Optional[str]] = mapped_column(String(255))

    subscription_until: Mapped[Optional[datetime]] = mapped_column(DateTime)

    reminder_time: Mapped[time] = mapped_column(Time, nullable=False, default=time(19, 0))
    reminder_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)

    is_blocked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)

    # ── Streak (миграция 0004) ──
    streak_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    best_streak_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_practice_date: Mapped[Optional[date]] = mapped_column(Date)

    # ── Onboarding goal (миграция 0004) ──
    # travel | work | daily | exam | fun | NULL (до прохождения онбординга)
    learning_goal: Mapped[Optional[str]] = mapped_column(String(32))

    # ── Last session role (миграция 0005) ──
    # Роль из последней сессии. Используется assign_daily_quest для умной
    # выдачи role-квестов: не подсовывать barista-квест юзеру, который
    # сидит в doctor — verify никогда не пройдёт.
    last_session_role: Mapped[Optional[str]] = mapped_column(String(64))

    # ── Win-back (миграция 0007) ──
    # Когда последний раз слали win-back-сообщение неактивному юзеру.
    # Дедупликация: не чаще 1 раза в 7 дней.
    last_winback_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    # ── Bot activation (миграция 0009) ──
    # Когда юзер впервые написал боту в Telegram (любой апдейт). NULL = юзер
    # появился только из Mini App, бота в чате не открывал. Заполняется один
    # раз — bot middleware пишет только если поле было NULL.
    bot_activated_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    tutorial_done_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    # ── Тест уровня (миграция 0035) ──
    # Результат последнего теста. Подхватывают все режимы, поэтому поле
    # на юзере, а не только в истории прохождений.
    cefr_level: Mapped[Optional[str]] = mapped_column(String(4))
    cefr_tested_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    # ── Рефералка (миграция 0032) ──
    # Личный код приглашения: t.me/<bot>?start=ref_<ref_code>. Выдаётся лениво
    # при первом открытии /invite — у старых юзеров NULL.
    ref_code: Mapped[Optional[str]] = mapped_column(String(16))
    # Аналитическая ссылка (ad_links.id), по которой юзер впервые пришёл.
    source_link_id: Mapped[Optional[int]] = mapped_column(BigInteger)


class SubscriptionOfferState(Base):
    """Account-wide cooldown and the single saved subscription feedback answer."""

    __tablename__ = "subscription_offer_state"

    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    first_shown_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_shown_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    reason_code: Mapped[Optional[str]] = mapped_column(String(40))
    answered_at: Mapped[Optional[datetime]] = mapped_column(DateTime, index=True)
    answer_impression_id: Mapped[Optional[str]] = mapped_column(String(36))


class SubscriptionOfferImpression(Base):
    __tablename__ = "subscription_offer_impressions"
    campaign: Mapped[str] = mapped_column(String(32), nullable=False, default="intro_week")

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    audience: Mapped[str] = mapped_column(String(24), nullable=False)
    payment_cursor: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    shown_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, index=True)
    declined_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    clicked_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    initial_clicked_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    followup_clicked_at: Mapped[Optional[datetime]] = mapped_column(DateTime)


class UserIdentity(Base):
    """Личность пользователя у внешнего провайдера (миграция 0020).

    Один users.id может иметь несколько identity (telegram + native + vk).
    UNIQUE(provider, provider_uid) — одна внешняя личность принадлежит одному
    аккаунту. Для telegram provider_uid = строковый tg_id.
    """

    __tablename__ = "user_identities"

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True,
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # Storage is still a MySQL ENUM. Read legacy providers as strings so a
    # restored schema can preserve old identities without breaking /auth/me.
    # New login routes only create the currently supported providers.
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    provider_uid: Mapped[str] = mapped_column(String(191), nullable=False)
    email: Mapped[Optional[str]] = mapped_column(String(255))
    # Для provider='vk': через какой сервис VK ID вошли — vk | ok | mail
    # (миграция 0040). Для остальных провайдеров NULL.
    via: Mapped[Optional[str]] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class AuthAction(Base):
    """Одноразовый токен для Telegram deep-link и подтверждений в боте
    (миграция 0022).

    Жизненный цикл: pending → done | cancelled | failed (final).
    Старые expired-row'ы можно периодически чистить, но это не обязательно
    (статус pending + просрочка достаточны для отказа).
    """

    __tablename__ = "auth_actions"

    token: Mapped[str] = mapped_column(String(40), primary_key=True)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    user_id: Mapped[Optional[int]] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE")
    )
    resulting_user_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    consumed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Session(Base):
    __tablename__ = "sessions"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    grammar_status: Mapped[Optional[str]] = mapped_column(String(16))
    grammar_last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    grammar_result: Mapped[Optional[dict]] = mapped_column(JSON)
    grammar_preparation_id: Mapped[Optional[str]] = mapped_column(String(64), unique=True)
    learning_lesson_id: Mapped[Optional[str]] = mapped_column(String(36), index=True)
    used_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    mode: Mapped[str] = mapped_column(
        SAEnum("voice", "chat", "listening", "grammar", "srs", "lesson", name="session_mode"),
        nullable=False,
        default="voice",
    )
    level: Mapped[Optional[str]] = mapped_column(String(8))
    role: Mapped[Optional[str]] = mapped_column(String(64))


class DailyUsage(Base):
    __tablename__ = "daily_usage"

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    usage_date: Mapped[date] = mapped_column(Date, primary_key=True)
    used_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Добавлено в миграции 0002: бонус от выполненного квеста (сбрасывается вместе с днём).
    bonus_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # Миграция 0016: время ТОЛЬКО говорения (voice/chat) за день — для лимита.
    # used_seconds остаётся общим счётчиком (аналитика, все режимы).
    speaking_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Payment(Base):
    __tablename__ = "payments"
    checkout_data: Mapped[Optional[dict]] = mapped_column(JSON)

    # with_variant: в SQLite (локальные тесты) автоинкремент есть только у
    # INTEGER PRIMARY KEY; в MySQL тип прежний — BIGINT.
    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True,
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    amount_rub: Mapped[float] = mapped_column(Numeric(10, 2), nullable=False)
    plan: Mapped[str] = mapped_column(
        # 'org' — оплата пакета мест школой (B2B), личную подписку не продлевает.
        # 'referral' — бонусные дни за приглашение (миграция 0032).
        # 'trial7' — платный пробный период 7 дней (миграция 0033).
        SAEnum("trial3", "trial7", "monthly", "yearly", "twoyear", "gift",
               "admin_grant", "manual_pay", "org", "referral",
               name="payment_plan"),
        nullable=False,
    )
    status: Mapped[str] = mapped_column(
        SAEnum("pending", "succeeded", "canceled", "refunded", name="payment_status"),
        nullable=False,
        default="pending",
    )
    provider_payment_id: Mapped[Optional[str]] = mapped_column(String(64), unique=True)
    days_granted: Mapped[int] = mapped_column(Integer, nullable=False)
    granted_by_tg_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    notes: Mapped[Optional[str]] = mapped_column(String(500))
    # Промокод, применённый к платежу (аудит скидки).
    promo_code: Mapped[Optional[str]] = mapped_column(String(32))
    discount_percent: Mapped[Optional[int]] = mapped_column(Integer)
    # Автосписание по сохранённому способу оплаты (миграция 0039).
    recurring_subscription_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class PromoCode(Base):
    __tablename__ = "promo_codes"

    code: Mapped[str] = mapped_column(String(32), primary_key=True)
    discount_percent: Mapped[int] = mapped_column(Integer, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    used_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class PromoActivation(Base):
    __tablename__ = "promo_activations"
    __table_args__ = (UniqueConstraint("payment_id", name="uq_promo_payment"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    payment_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    discount_percent: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class Organization(Base):
    """B2B: школа английского (миграция 0029). Ученики школы получают полный
    доступ, пока школа активна и valid_until в будущем — см.
    Repo.has_active_subscription. settings — задел под white-label (фаза 4)."""

    __tablename__ = "organizations"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    invite_code: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    # Второй код (миграция 0031): переход по нему даёт роль teacher —
    # кабинет школы без занятия ученического места.
    teacher_code: Mapped[Optional[str]] = mapped_column(String(32), unique=True)
    is_trial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    seats_total: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    valid_until: Mapped[Optional[datetime]] = mapped_column(DateTime)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    contact_email: Mapped[Optional[str]] = mapped_column(String(255))
    settings: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OrgOrder(Base):
    """Заявка школы на подключение (миграция 0030). Создаётся до оплаты,
    после успешного платежа превращается в Organization (org_id)."""

    __tablename__ = "org_orders"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    payment_id: Mapped[int] = mapped_column(BigInteger, nullable=False, unique=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    school_name: Mapped[str] = mapped_column(String(128), nullable=False)
    contact_person: Mapped[Optional[str]] = mapped_column(String(128))
    contact_email: Mapped[Optional[str]] = mapped_column(String(255))
    seats: Mapped[int] = mapped_column(Integer, nullable=False)
    months: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_rub: Mapped[int] = mapped_column(Integer, nullable=False)
    org_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    # Что оплачивается (миграция 0031): новая школа, продление срока или
    # докупка мест к действующему пакету.
    kind: Mapped[str] = mapped_column(
        SAEnum("new", "renew", "seats", name="org_order_kind"),
        nullable=False, default="new",
    )
    target_org_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(
        SAEnum("pending", "done", "failed", name="org_order_status"),
        nullable=False, default="pending",
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OrgInvoiceRequest(Base):
    """Заявка школы на счёт и договор (миграция 0031). Многие школы не платят
    картой — заявка падает владельцу в Telegram и хранится здесь, чтобы лид
    не потерялся."""

    __tablename__ = "org_invoice_requests"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    school_name: Mapped[str] = mapped_column(String(128), nullable=False)
    inn: Mapped[Optional[str]] = mapped_column(String(32))
    contact_person: Mapped[Optional[str]] = mapped_column(String(128))
    contact_email: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[Optional[str]] = mapped_column(String(32))
    seats: Mapped[int] = mapped_column(Integer, nullable=False)
    months: Mapped[int] = mapped_column(Integer, nullable=False)
    amount_rub: Mapped[int] = mapped_column(Integer, nullable=False)
    comment: Mapped[Optional[str]] = mapped_column(String(1000))
    user_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(
        SAEnum("new", "done", name="org_invoice_status"),
        nullable=False, default="new",
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class OrgMember(Base):
    """Участник школы. role='student' занимает место (seat) и получает доступ;
    teacher/admin — для кабинета школы (фаза 2). active=0 освобождает место."""

    __tablename__ = "org_members"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    org_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    role: Mapped[str] = mapped_column(
        SAEnum("student", "teacher", "admin", name="org_member_role"),
        nullable=False, default="student",
    )
    group_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    joined_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class SettingKV(Base):
    __tablename__ = "settings_kv"

    key: Mapped[str] = mapped_column("key", String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# ─── Battle Mode (миграция 0002) ───────────────────────────────────────

class Battle(Base):
    """Дуэль между двумя юзерами — inline-вызов в групповом чате."""

    __tablename__ = "battles"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)

    initiator_tg_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    opponent_tg_id: Mapped[Optional[int]] = mapped_column(BigInteger)

    chat_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    chat_message_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    # id inline-сообщения (строка, т.к. Telegram даёт его как str). Нужен для edit.
    inline_message_id: Mapped[Optional[str]] = mapped_column(String(128))

    topic_key: Mapped[str] = mapped_column(String(64), nullable=False)

    status: Mapped[str] = mapped_column(
        SAEnum(
            "open", "accepted", "recording",
            "judged", "expired", "canceled",
            name="battle_status",
        ),
        nullable=False,
        default="open",
    )

    a_audio_path: Mapped[Optional[str]] = mapped_column(String(500))
    b_audio_path: Mapped[Optional[str]] = mapped_column(String(500))
    a_transcript: Mapped[Optional[str]] = mapped_column(Text)
    b_transcript: Mapped[Optional[str]] = mapped_column(Text)

    a_score: Mapped[Optional[dict]] = mapped_column(JSON)
    b_score: Mapped[Optional[dict]] = mapped_column(JSON)

    winner: Mapped[Optional[str]] = mapped_column(
        SAEnum("a", "b", "tie", name="battle_winner")
    )
    judge_comment: Mapped[Optional[str]] = mapped_column(Text)

    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# ─── Daily Quests (миграция 0002) ────────────────────────────────────

class QuestCatalog(Base):
    """Статический каталог квестов. Пополняется миграциями (INSERT IGNORE)."""

    __tablename__ = "quests_catalog"

    key: Mapped[str] = mapped_column("key", String(64), primary_key=True)

    type: Mapped[str] = mapped_column(
        SAEnum("lexical", "grammar", "role", name="quest_type"),
        nullable=False,
    )
    difficulty: Mapped[str] = mapped_column(
        SAEnum("easy", "medium", "hard", name="quest_difficulty"),
        nullable=False,
        default="medium",
    )
    target_level: Mapped[str] = mapped_column(
        SAEnum("A2", "B1", "B2", "C1", "any", name="quest_level"),
        nullable=False,
        default="any",
    )

    title_ru: Mapped[str] = mapped_column(String(200), nullable=False)
    description_ru: Mapped[str] = mapped_column(String(500), nullable=False)

    verification_rule: Mapped[dict] = mapped_column(JSON, nullable=False)

    reward_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=1800)
    badge_key: Mapped[Optional[str]] = mapped_column(String(64))

    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class UserQuest(Base):
    """Назначенный юзеру квест (один на день) + статус выполнения."""

    __tablename__ = "user_quests"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    quest_key: Mapped[str] = mapped_column(
        String(64), ForeignKey("quests_catalog.key", ondelete="CASCADE"), nullable=False
    )

    assigned_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    expired_at: Mapped[Optional[datetime]] = mapped_column(DateTime)

    verification_data: Mapped[Optional[dict]] = mapped_column(JSON)


# ─── Persistent learner state (миграция 0004) ─────────────────────────

class UserVocabulary(Base):
    """Слова/фразы из словарного запаса юзера.

    `source` различает откуда слово взялось:
      - 'tutor' (default): автоматически добавил session_recap.py после
        разговора, тьютор сам ввёл это слово в реплику.
      - 'user': юзер добавил вручную через Mini App (фича «Мои слова»).
        Такие слова имеют ПРИОРИТЕТ в системном промпте — тьютор должен
        вкручивать их в разговор активно. Также участвуют в SRS-режиме.
      - 'import': зарезервировано на массовый импорт из Anki/Quizlet/др.

    `translation` — перевод (RU); заполняется при добавлении из попапа
    перевода или вручную в Mini App. Показывается на обратной стороне
    SRS-карточки. `note` оставлен для обратной совместимости (старые rows).

    SRS-поля (Leitner-бокс) работают только для source='user' и хранят
    состояние карточки в системе интервального повторения. См.
    backend/app/srs.py для интервалов и логики.
    """

    __tablename__ = "user_vocabulary"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    word: Mapped[str] = mapped_column(String(64), nullable=False)
    translation: Mapped[Optional[str]] = mapped_column(String(255))
    first_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    times_used: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    context: Mapped[Optional[str]] = mapped_column(String(255))
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="tutor")
    note: Mapped[Optional[str]] = mapped_column(String(255))

    # SRS (Leitner box). 0 = новая/проваленная, 5 = выученная.
    srs_box: Mapped[int] = mapped_column(SmallInteger, nullable=False, default=0)
    srs_due_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    srs_correct_streak: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    srs_total_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    srs_last_reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)


class UserMistake(Base):
    """Лог ошибок, которые тьютор поправил во время сессии.

    Используется в build_system_prompt для гентл-reinforce: «эта категория
    регулярно ломается, по возможности подкидывай корректные конструкции».
    """

    __tablename__ = "user_mistakes"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # article | tense | preposition | word_choice | phrasal | other
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    bad_phrase: Mapped[str] = mapped_column(String(255), nullable=False)
    good_phrase: Mapped[str] = mapped_column(String(255), nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class UserAchievement(Base):
    """Заработанные медали для retention v1 (миграция 0007).

    PK (user_id, achievement_key) — INSERT идемпотентен: повторное награждение
    не дублирует строку, IntegrityError ловится в check_and_award.
    """

    __tablename__ = "user_achievements"

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    achievement_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    earned_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# ─── Grammar Learn (миграция 0011) ─────────────────────────────────────

class GrammarTopic(Base):
    """Статический каталог грамматических тем. Пополняется миграциями."""

    __tablename__ = "grammar_topics"

    key: Mapped[str] = mapped_column("key", String(64), primary_key=True)
    level: Mapped[str] = mapped_column(
        SAEnum("A1", "A2", "B1", "B2", "C1", name="grammar_topic_level"),
        nullable=False,
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False)
    title_ru: Mapped[str] = mapped_column(String(200), nullable=False)
    category: Mapped[str] = mapped_column(
        SAEnum(
            "article", "tense", "preposition", "word_choice", "phrasal", "other",
            name="grammar_topic_category",
        ),
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class GrammarLessonCache(Base):
    """Кеш LLM-сгенерированных уроков — общий для всех юзеров.

    Регенерация: DELETE строки → следующий запрос темы сгенерит заново.
    """

    __tablename__ = "grammar_lesson_cache"

    topic_key: Mapped[str] = mapped_column(
        String(64), ForeignKey("grammar_topics.key", ondelete="CASCADE"),
        primary_key=True,
    )
    theory: Mapped[str] = mapped_column(Text, nullable=False)
    exercises: Mapped[list] = mapped_column(JSON, nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class UserGrammarProgress(Base):
    """Прогресс юзера по темам Grammar Learn. Порог прохождения 70%."""

    __tablename__ = "user_grammar_progress"

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    topic_key: Mapped[str] = mapped_column(
        String(64), ForeignKey("grammar_topics.key", ondelete="CASCADE"),
        primary_key=True,
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    best_score: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


# ─── Рефералка и аналитические ссылки (миграция 0032) ───────────────────────

class Referral(Base):
    """Факт приглашения. UNIQUE(invited_user_id) — человека можно пригласить
    только один раз за всё время.

    status:
      rewarded         — получатель был новым, оба получили дни;
      skipped_existing — получатель уже был зарегистрирован в боте, поэтому
                         по требованию продукта НИКТО бонус не получил.
                         Строку всё равно пишем: она закрывает возможность
                         «привести» этого же человека повторно другой ссылкой.
    """

    __tablename__ = "referrals"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    referrer_user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    invited_user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    status: Mapped[str] = mapped_column(
        SAEnum("rewarded", "skipped_existing", name="referral_status"), nullable=False,
    )
    days_invited: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    days_referrer: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class AdLink(Base):
    """Ссылка для аналитики, создаётся в админке: t.me/<bot>?start=src_<code>.
    Никаких бонусов не даёт — только считает переходы и регистрации."""

    __tablename__ = "ad_links"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    code: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    note: Mapped[Optional[str]] = mapped_column(String(255))
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    clicks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class AdLinkHit(Base):
    """Уникальный переход (link_id, user_id). Повторные клики того же юзера
    увеличивают только ad_links.clicks."""

    __tablename__ = "ad_link_hits"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    link_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    is_new_user: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class UserNudge(Base):
    """Дедупликация проактивных сообщений юзеру (миграция 0033).

    UNIQUE(user_id, kind, dedup_key) + INSERT IGNORE даёт «отправить ровно
    один раз». dedup_key — то, что делает повод уникальным: id платежа,
    дата окончания подписки, значение стрика. Пустая строка = «один раз
    за всё время» (например, окончание приветственного доступа).
    """

    __tablename__ = "user_nudges"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    dedup_key: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class ListeningTopic(Base):
    """Тема подкаста, которую юзер уже слушал (миграция 0034).

    Категория лежит в sessions.role, но она широкая («история»); повторы
    случались именно на уровне конкретных сюжетов. Здесь храним то, что
    вернула модель, и подставляем в промпт как «этих тем избегай».
    """

    __tablename__ = "listening_topics"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    topic: Mapped[str] = mapped_column(String(160), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class LevelTest(Base):
    """Прохождение теста уровня (миграция 0035).

    answers — [{id, level, skill, correct}, ...]: тексты заданий лежат в
    коде (level_test_bank), поэтому хранить их в БД незачем, а по id
    прохождение восстанавливается полностью.
    """

    __tablename__ = "level_tests"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    cefr: Mapped[str] = mapped_column(String(4), nullable=False)
    correct_cnt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    total_cnt: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    answers: Mapped[Optional[dict]] = mapped_column(JSON)
    report: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    # 'app' — тест внутри мини-аппа, 'landing' — публичная страница /level
    # (миграция 0036). Составы заданий разные, поэтому в статистике их
    # нельзя складывать.
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="app")


class PushSubscription(Base):
    """Подписка браузера на web push (миграция 0037).

    endpoint — адрес, куда пушит браузерный сервис; p256dh и auth — ключи,
    которыми мы шифруем тело уведомления, так что промежуточный сервис его
    не читает.

    user_id может быть NULL: подписаться можно и до входа — например, с
    лендинга теста уровня, — а привязать к аккаунту позже.
    """

    __tablename__ = "push_subscriptions"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    endpoint: Mapped[str] = mapped_column(String(512), nullable=False)
    p256dh: Mapped[str] = mapped_column(String(255), nullable=False)
    auth: Mapped[str] = mapped_column(String(255), nullable=False)
    user_agent: Mapped[Optional[str]] = mapped_column(String(255))
    source: Mapped[str] = mapped_column(String(16), nullable=False, default="web")
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_ok_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    failed_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class LevelTestLead(Base):
    """Воронка публичного теста на лендинге (миграция 0036).

    Анонимное прохождение не создаёт юзера и до регистрации нигде не
    оставляет следа — значит, по level_tests нельзя посчитать ни сколько
    человек начали тест, ни сколько бросили его на середине. Эта таблица
    закрывает ровно эту дыру: строка заводится на старте и дополняется на
    финише и на claim.

    Персональных данных здесь нет — только идентификатор теста и итог.
    """

    __tablename__ = "level_test_leads"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    test_id: Mapped[str] = mapped_column(String(32), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    cefr: Mapped[Optional[str]] = mapped_column(String(4))
    correct_cnt: Mapped[Optional[int]] = mapped_column(Integer)
    total_cnt: Mapped[Optional[int]] = mapped_column(Integer)
    claimed_user_id: Mapped[Optional[int]] = mapped_column(BigInteger)
    claimed_at: Mapped[Optional[datetime]] = mapped_column(DateTime)


class MytrackerInstall(Base):
    """Связка аккаунта с установкой Android-приложения (миграция 0038).

    instance_id — идентификатор установки из SDK MyTracker. Нативная обёртка
    передаёт его в стартовый адрес, сайт отдаёт его бэкенду после входа.
    По нему серверные события (регистрация, оплата) привязываются к рекламе,
    с которой пришла установка.
    """

    __tablename__ = "mytracker_installs"

    user_id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    instance_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)


class MytrackerEvent(Base):
    """S2S outbox: a stable event key, payload and independent delivery state."""

    __tablename__ = "mytracker_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False)
    dedup_key: Mapped[str] = mapped_column(String(191), unique=True, nullable=False)
    method: Mapped[str] = mapped_column(String(32), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    next_attempt_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class RecurringSubscription(Base):
    """Автопродление месячной подписки (миграция 0039, docs/recurring.md)."""

    __tablename__ = "recurring_subscriptions"
    charge_before_hours: Mapped[Optional[int]] = mapped_column(Integer)
    setup_payment_id: Mapped[Optional[int]] = mapped_column(BigInteger)

    id: Mapped[int] = mapped_column(
        BigInteger().with_variant(Integer, "sqlite"), primary_key=True, autoincrement=True,
    )
    user_id: Mapped[int] = mapped_column(BigInteger, nullable=False, unique=True)
    plan: Mapped[str] = mapped_column(String(16), nullable=False, default="monthly")
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="active")
    payment_method_id: Mapped[str] = mapped_column(String(64), nullable=False)
    method_title: Mapped[Optional[str]] = mapped_column(String(64))
    amount_rub: Mapped[int] = mapped_column(Integer, nullable=False)
    period_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    email: Mapped[Optional[str]] = mapped_column(String(255))
    next_charge_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[Optional[str]] = mapped_column(String(255))
    locked_until: Mapped[Optional[datetime]] = mapped_column(DateTime)
    reminded_for: Mapped[Optional[datetime]] = mapped_column(DateTime)
    canceled_at: Mapped[Optional[datetime]] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
