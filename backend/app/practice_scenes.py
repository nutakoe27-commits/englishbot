"""Five bounded turns. No URLs, role instructions or arbitrary prompts from the client."""

import re

# Situation, English cue, translation, scaffolding, editable example.
SCENES = {}


def scene(key, title, closing, rows):
    SCENES[key] = (title, closing, [line.split("|") for line in rows.strip().splitlines()])


scene(
    "coffee",
    "Кофейня",
    "Обсудили заказ в кофейне",
    """
Ты в кофейне. Закажи напиток.|Hi! What can I get for you?|Привет! Что вам приготовить?|I'd like — мне бы · coffee — кофе|I'd like a coffee, please.
Выбери размер.|What size would you like?|Какой размер вы хотите?|small — маленький · large — большой|Large, please.
Уточни, нужно ли молоко.|Would you like milk?|Хотите молоко?|with — с · without — без|Yes, a little milk, please.
Реши, где выпьешь кофе.|Is that for here or to go?|Здесь или с собой?|for here — здесь · to go — с собой|To go, please.
Закончи заказ.|Anything else?|Что-нибудь ещё?|that's all — это всё · thanks — спасибо|No, that's all. Thanks!
""",
)
scene(
    "work",
    "На встрече",
    "Потренировались представляться на встрече",
    """
Ты на первой встрече команды. Придумай себе роль.|Hi! What do you do?|Привет! Чем ты занимаешься?|I work as — я работаю · designer — дизайнер|I'm a designer.
Опиши текущую задачу.|What are you working on?|Над чем ты сейчас работаешь?|a new app — новое приложение · a website — сайт|I'm working on an app.
Расскажи про команду.|Who do you work with?|С кем ты работаешь?|with — с · a small team — небольшая команда|I work with a small team.
Предложи свою помощь.|How can you help us?|Чем ты можешь нам помочь?|I can — я могу · show — показать|I can show you an example.
Предложи время следующего созвона.|When can we talk again?|Когда мы можем ещё раз поговорить?|tomorrow — завтра · at ten — в десять|How about tomorrow at ten?
""",
)
scene(
    "meet",
    "Новый знакомый",
    "Поговорили о встрече с новым знакомым",
    """
Ты в разговорном клубе. Придумай себе имя.|Hi, I'm Sam. And you?|Привет, я Сэм. А ты?|I'm — я · nice to meet you — приятно познакомиться|I'm Alex. Nice to meet you!
Поделись увлечением.|What do you do for fun?|Что тебе нравится делать в свободное время?|I like — мне нравится · cycling — кататься на велосипеде|I like cycling.
Предложи общее занятие.|What can we do together?|Что можно сделать вместе?|let's — давай · go for a walk — пойдём гулять|Let's go for a walk.
Выбери день.|Are you free on Saturday?|В субботу ты свободен?|yes — да · on Sunday — в воскресенье|Yes, after lunch.
Договорись о месте.|Where shall we meet?|Где встретимся?|near — рядом · the park — парк|Let's meet near the park.
""",
)
scene(
    "start",
    "Первые фразы",
    "Собрали первые фразы для знакомства",
    """
Поздоровайся с Сэмом.|Hello!|Привет!|hi — привет · hello — здравствуй|Hi!
Как настроение?|How are you?|Как дела?|fine — хорошо · thanks — спасибо|Fine, thanks.
Скажи, что тебе нравится.|Do you like music?|Тебе нравится музыка?|yes — да · I do — нравится|Yes, I do.
Попробуй собрать фразу из трёх слов.|What do you like?|Что тебе нравится?|I — я · like — люблю · jazz — джаз|I like jazz.
Попрощайся.|Bye! See you soon!|Пока! До скорого!|bye — пока · see you — увидимся|Bye, Sam!
""",
)
scene(
    "hotel",
    "Заселение в отель",
    "Потренировались заселяться в отель",
    """
Ты на стойке регистрации. Бронь вымышленная, на имя Robin Reed.|Hello! Do you have a reservation?|Здравствуйте! У вас есть бронь?|a reservation — бронь · under — на имя|Yes, under Robin Reed.
Уточни срок проживания.|How many nights are you staying?|На сколько ночей вы остановитесь?|for — на · two nights — две ночи|For two nights.
Выбери тихий номер.|Is a room by the lift OK?|Вас устроит номер у лифта?|quiet — тихий · away from — подальше от|Could I have a quiet room?
Уточни, включён ли завтрак.|Would you like breakfast?|Хотите завтрак?|included — включён · price — цена|Is breakfast included?
Перед тем как взять ключ, спроси о выезде.|Here's your key. Any questions?|Вот ваш ключ. Есть вопросы?|what time — во сколько · check out — выехать|What time is check-out?
""",
)
scene(
    "interview",
    "Собеседование",
    "Провели репетицию собеседования",
    """
Ты устраиваешься в книжный клуб. Придумай себе профессию.|Tell me about yourself.|Расскажите о себе.|I am — я · teacher — учитель|I'm a teacher and I love books.
Расскажи об опыте.|Have you run an event before?|Вы раньше проводили мероприятия?|I organised — я организовал · a reading — чтение|I organised a reading at school.
Опиши задачу одного из участников.|What can you do for our club?|Что вы можете сделать для клуба?|I can — я могу · invite — приглашать|I can invite new readers.
Предложи признак успеха.|How will you measure success?|Как вы оцените успех?|count — считать · visitors — посетители|I'll count the visitors.
Задай встречный вопрос.|What would you like to ask me?|О чём вы хотели бы меня спросить?|how often — как часто · meet — встречаться|How often does the club meet?
""",
)
scene(
    "shop",
    "Магазин",
    "Обсудили покупку одежды",
    """
Найди куртку.|Can I help you?|Вам помочь?|looking for — ищу · jacket — куртка|I'm looking for a jacket.
Назови размер.|What size do you need?|Какой вам нужен размер?|medium — средний · small — маленький|Medium, please.
Выбери цвет.|How about blue?|Как насчёт синего?|prefer — предпочитаю · green — зелёный|I'd prefer green.
Попроси примерить.|What do you think of this one?|Как вам вот эта?|try on — примерить · this — это|Can I try it on?
Реши, брать ли куртку.|It's forty pounds. Would you like it?|Она стоит сорок фунтов. Берёте?|take — взять · too much — слишком дорого|I'll take it, thanks.
""",
)
scene(
    "airport",
    "В аэропорту",
    "Прошли диалог на стойке регистрации",
    """
Ты регистрируешься на вымышленный рейс в Рим.|Where are you flying today?|Куда вы сегодня летите?|to — в · Rome — Рим|To Rome.
Уточни число сумок.|Any bags to check in?|Сдаёте багаж?|one bag — одна сумка · just — только|Just one bag.
Выбери место.|Window or aisle?|У окна или у прохода?|window seat — место у окна · aisle — проход|An aisle seat, please.
Попроси повторить.|Boarding starts at ten fifteen.|Посадка начинается в десять пятнадцать.|repeat — повторить · slowly — медленно|Could you repeat that slowly?
Узнай номер выхода.|Ten fifteen. Here is your boarding pass.|Десять пятнадцать. Вот ваш посадочный талон.|which — какой · gate — выход|Which gate do I need?
""",
)
scene(
    "restaurant",
    "Ужин в кафе",
    "Обсудили ужин в кафе",
    """
Закажи ужин.|Are you ready to order?|Готовы заказать?|I'd like — мне бы · fish — рыба|I'd like the grilled fish.
Спроси о составе соуса.|Do you want the lemon sauce?|Хотите лимонный соус?|what — что · in — в|What's in the sauce?
Попроси заменить гарнир.|Would you like chips with that?|Подать с картошкой фри?|salad — салат · instead — вместо этого|Could I have salad instead?
Выбери напиток.|Anything to drink?|Что-нибудь выпить?|still water — вода без газа · sparkling — газированная|Still water, please.
Закончи ужин и попроси счёт.|Would you like dessert?|Хотите десерт?|the bill — счёт · please — пожалуйста|Just the bill, please.
""",
)
scene(
    "travel",
    "Трансфер",
    "Обсудили поездку от аэропорта",
    """
Найди автобус до отеля.|Where are you going?|Куда вы едете?|to — в · hotel — отель|To the City Hotel.
Назови число пассажиров.|How many passengers?|Сколько пассажиров?|just me — только я · two — двое|Just me.
Уточни время отправления.|The bus is outside.|Автобус на улице.|when — когда · leave — отправляться|When does it leave?
Спроси, сколько ехать.|We leave at nine.|Мы отправляемся в девять.|how long — как долго · take — занимать|How long does it take?
Выбери способ оплаты.|Cash or card?|Наличными или картой?|by card — картой · cash — наличные|By card, please.
""",
)
scene(
    "doctor",
    "Запись на приём",
    "Обсудили запись вымышленного героя",
    """
Запиши вымышленного Сэма на приём. Без личных данных.|How can I help you?|Чем вам помочь?|book — записать · appointment — приём|I'd like to book an appointment.
Назови только вымышленное имя.|Who is it for?|Для кого запись?|for — для · Sam — Сэм|For Sam.
Назови день.|What day is best?|Какой день удобнее?|Monday — понедельник · tomorrow — завтра|Monday, please.
Уточни время.|Is the morning OK?|Утром удобно?|what time — во сколько · exactly — точно|What time exactly?
Подтверди или перенеси встречу.|Can Sam come at ten?|Сэм может прийти в десять?|yes — да · later — позже|Yes, ten is fine.
""",
)


def prompt(scene, n, difficulty, turns):
    task, en, ru, hint, example = SCENES[scene][2][n]
    answers = " ".join(t["answer"] for t in turns if t["scene"] == scene).lower()
    if scene == "coffee":
        if n == 1 and re.search(r"\b(small|medium|large|big)\b", answers):
            task, en, ru, hint, example = (
                "Выбери температуру.",
                "Hot or iced?",
                "Горячий или со льдом?",
                "hot — горячий · iced — со льдом",
                "Hot, please.",
            )
        if n == 2 and re.search(r"\b(milk|latte|cappuccino)\b", answers):
            task, en, ru, hint, example = (
                "Уточни, какое молоко нужно.",
                "What kind of milk would you like?",
                "Какое молоко вы хотите?",
                "oat — овсяное · regular — обычное",
                "Oat milk, please.",
            )
            if re.search(r"\b(no|without|oat|almond|soy) milk\b", answers):
                task, en, ru, hint, example = (
                    "Уточни, нужен ли сахар.",
                    "Any sugar?",
                    "Сахар нужен?",
                    "no — нет · a little — немного",
                    "No sugar, thanks.",
                )
        if n == 3 and re.search(r"\b(to go|for here|takeaway)\b", answers):
            task, en, ru, hint, example = (
                "Выбери способ оплаты.",
                "Cash or card?",
                "Наличными или картой?",
                "by card — картой · cash — наличные",
                "By card, please.",
            )
    if difficulty == "A2":
        task += " Добавь одну деталь."
    if difficulty == "B1":
        task += " Свяжи две мысли, объясни свой выбор."
        hint += " · because — потому что"
    return dict(task=task, en=en, ru=ru, hint=hint, example=example)
