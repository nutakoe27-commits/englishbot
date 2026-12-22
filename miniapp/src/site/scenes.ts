import type { Prompt } from "./Practice";
import type { Level } from "../tutorSettings";

export type Turn = [string, string];
export type Task = Prompt & {
  label: string;
  level: Level;
  reverse?: boolean;
  link?: string;
  reply?: string;
};
export type Scene = {
  intro: string;
  roles: [string, string];
  lines: Turn[];
  tips: Turn[];
  mistake: string;
  tasks: Task[];
  next: string;
  choicesTitle?: string;
};
export const scenes: Record<string, Scene> = {
  interview: {
    intro:
      "Представь, что претендуешь на место координатора в книжном клубе. За три вопроса научишься связывать опыт с результатом. Пользуйся вымышленными примерами, резюме и личные данные не нужны.",
    roles: ["Интервьюер", "Кандидат"],
    lines: [
      ["Tell me about yourself.", "Расскажите немного о себе."],
      [
        "I work in a bookshop. I also run a reading group.",
        "Я работаю в книжном магазине. Ещё я веду читательский клуб.",
      ],
      [
        "What experience do you have with events?",
        "Какой у вас опыт организации мероприятий?",
      ],
      [
        "I organised an evening with a local author. I invited three schools.",
        "Я организовал встречу с местным писателем. Пригласил три школы.",
      ],
      ["How did it go?", "Как всё прошло?"],
      [
        "We filled the room, and twelve students joined our group.",
        "Зал был полон, и двенадцать школьников вступили в наш клуб.",
      ],
      [
        "What would you do differently next time?",
        "Что бы вы сделали иначе в следующий раз?",
      ],
      [
        "I'd leave more time for questions.",
        "Я бы оставил больше времени на вопросы.",
      ],
    ],
    tips: [
      [
        "I work in a bookshop.",
        "Простой ответ. Укажи место работы, затем назови одну задачу.",
      ],
      [
        "I coordinate events that bring young readers and writers together.",
        "Развёрнутый ответ. Через that покажи, кому полезна твоя работа.",
      ],
      [
        "As a result, twelve students joined.",
        "Свяжи действие и наблюдаемый результат.",
      ],
    ],
    mistake:
      "I am work смешивает две формы. С глаголом действия достаточно I work. Перед профессией понадобится связка и артикль — I am a coordinator.",
    tasks: [
      {
        label: "О себе",
        level: "A2",
        question: "Tell me about yourself.",
        task: "Назови место работы, начни с I work.",
        sample: "I work in a bookshop. I help people choose books.",
        hint: "in a bookshop — в книжном магазине, at a library — в библиотеке.",
        check: /^I work (in|at|for|as)\b/i,
        rule: "После I work ищем in, at, for или as. Для должности подойдёт as a coordinator.",
      },
      {
        label: "Опыт",
        level: "B1",
        question: "What experience do you have with events?",
        task: "Расскажи об одном событии в прошлом. Используй организовал или провёл.",
        sample: "I organised a reading for children last week.",
        hint: "organised или organized — организовал, hosted — провёл.",
        check: /\bi (organised|organized|hosted)\b/i,
        rule: "Для законченного события тренируем I organised или I hosted в Past Simple.",
      },
      {
        label: "Результат",
        level: "B2",
        question: "What was the outcome?",
        task: "Назови результат встречи, начни с As a result.",
        sample: "As a result, twelve students joined the club.",
        hint: "joined the club — вступили в клуб.",
        check: /^as a result,? \w+/i,
        rule: "As a result связывает две мысли. Поставь запятую перед самим результатом.",
      },
    ],
    next: "/speaking/travel",
  },
  travel: {
    intro:
      "Ты прилетаешь вечером. Уточни у водителя, когда и откуда отправляется автобус. Потом договорись о позднем заселении и найди открытое кафе.",
    roles: ["Водитель", "Пассажир"],
    lines: [
      ["Are you looking for the hotel shuttle?", "Вы ищете автобус до отеля?"],
      ["Yes. What time does it leave?", "Да. Во сколько он отправляется?"],
      [
        "At half past eight. We've got ten minutes.",
        "В половине девятого. У нас ещё десять минут.",
      ],
      ["Where does it leave from?", "Откуда он отправляется?"],
      [
        "Bay four, just outside the arrivals hall.",
        "С четвёртой платформы, прямо у выхода из зала прилёта.",
      ],
      [
        "So that's bay four at eight thirty, right?",
        "Значит, четвёртая платформа, в восемь тридцать, верно?",
      ],
      [
        "That's right. I'll help you with your bag.",
        "Всё верно. Я помогу вам с сумкой.",
      ],
    ],
    tips: [
      [
        "Where can I catch the shuttle?",
        "В аэропорту спроси, где сесть на автобус до отеля.",
      ],
      [
        "Can I check in after nine?",
        "В отеле уточни, можно ли заселиться после девяти.",
      ],
      [
        "Is the kitchen still open?",
        "В кафе проверь, принимают ли ещё заказы на еду.",
      ],
    ],
    mistake:
      "В What time does it leaves? окончание повторяется. Когда в вопросе есть does, основной глагол остаётся в форме leave.",
    tasks: [
      {
        label: "Автобус",
        level: "A2",
        question: "Do you need a ride to the hotel?",
        task: "Уточни время и место отправления. Задай два вопроса про автобус с does it.",
        hint: "What time — во сколько, where … from — откуда.",
        sample: "What time does it leave? Where does it leave from?",
        check:
          /^(?=.*what time does it leave\b)(?=.*where does it leave from\b)/is,
        rule: "Ищем два оборота — What time does it leave и Where does it leave from. Можно спросить в любом порядке.",
        link: "/dialogues/airport",
      },
      {
        label: "Отель",
        level: "A2",
        question: "When will you arrive?",
        link: "/dialogues/hotel",
        task: "Спроси, можно ли заселиться после девяти.",
        hint: "check in — заселиться, after nine — после девяти.",
        sample: "Can I check in after nine?",
        check: /\b(can|could) i check in after (nine|9)\b/i,
        rule: "Тренируем Can I check in after …? После can не нужно to.",
      },
      {
        label: "Кафе",
        level: "A1",
        question: "We're closing soon. Can I help?",
        link: "/dialogues/restaurant",
        task: "Узнай, работает ли ещё кухня.",
        hint: "the kitchen — кухня, still open — ещё открыта.",
        sample: "Is the kitchen still open?",
        check: /\bis the kitchen still open\b/i,
        rule: "В вопросе ставим is перед the kitchen, а still — перед open.",
      },
    ],
    next: "/dialogues/airport",
  },
  dialogues: {
    intro:
      "Начни с короткой поездки на такси. Послушай обе роли, скрой слова пассажира и назови место назначения своими словами. Ниже можно выбрать другую ситуацию.",
    roles: ["Водитель", "Пассажир"],
    lines: [
      ["Where to?", "Куда едем?"],
      [
        "Could you take me to the station, please?",
        "Отвезите меня на вокзал, пожалуйста.",
      ],
      [
        "The bus station or the train station?",
        "На автовокзал или железнодорожный?",
      ],
      ["The train station. Is it far?", "На железнодорожный. Это далеко?"],
      [
        "About ten minutes. Which entrance do you need?",
        "Минут десять. К какому входу вам нужно?",
      ],
      ["The main entrance, please.", "К главному входу, пожалуйста."],
    ],
    tips: [
      ["Where to?", "Так водитель коротко спрашивает про пункт назначения."],
      [
        "The main entrance, please.",
        "Когда вопрос ясен, достаточно назвать нужное место и добавить please.",
      ],
    ],
    mistake:
      "Take me in the station означает другое направление. Чтобы указать пункт назначения, используй to the station.",
    tasks: [
      {
        label: "Такси",
        level: "A1",
        question: "Where to?",
        task: "Попроси отвезти тебя на вокзал. Начни с Could you.",
        sample: "Could you take me to the train station, please?",
        hint: "take me to — отвезти меня в …",
        check: /^could you take me to (the )?(train )?station\b/i,
        rule: "Вежливая просьба начинается с Could you take me to. Перед station обычно нужен the.",
      },
    ],
    next: "/dialogues/shop",
  },
  shop: {
    intro:
      "Тебе понравилась синяя куртка. Узнай, есть ли твой размер, спроси цену и реши, брать ли её. Если размера нет, попроси проверить другой магазин.",
    roles: ["Продавец", "Покупатель"],
    lines: [
      ["Can I help you find anything?", "Вам помочь что-нибудь найти?"],
      [
        "Do you have this jacket in a medium?",
        "У вас есть такая куртка размера M?",
      ],
      [
        "Only in blue. Would you like to try it on?",
        "Только синяя. Хотите примерить?",
      ],
      ["Yes, please. How much is it?", "Да, пожалуйста. Сколько она стоит?"],
      [
        "It's forty pounds. The fitting rooms are over there.",
        "Сорок фунтов. Примерочные вон там.",
      ],
      ["It fits perfectly. I'll take it.", "Она сидит идеально. Я её беру."],
      ["Great. You can pay at the till.", "Отлично. Оплатить можно на кассе."],
    ],
    tips: [
      ["Can I try it on?", "Перед покупкой спроси разрешения примерить вещь."],
      [
        "I'll think about it.",
        "Если цена высока, вежливо откажись — я подумаю.",
      ],
    ],
    mistake:
      "How much it costs? — порядок слов для части предложения. В отдельном вопросе скажи How much does it cost? или короче How much is it?",
    choicesTitle: "Что произошло в магазине?",
    tasks: [
      {
        label: "Нужен размер M",
        level: "A1",
        question: "Can I help you?",
        task: "Спроси, есть ли эта куртка размера M.",
        hint: "Do you have … in a medium? — Есть ли у вас … размера M?",
        sample: "Do you have this jacket in a medium?",
        check: /\bdo you have .*jacket in (a )?(medium|m)\b/i,
        rule: "Ищем Do you have и jacket in a medium. In указывает на размер или цвет.",
        reply: "Yes, here you are. Would you like to try it on?",
      },
      {
        label: "Подошла",
        level: "A1",
        question: "How does it fit?",
        task: "Куртка подошла. Спроси цену и скажи, что берёшь её, если она стоит 40 фунтов.",
        hint: "How much …? — Сколько стоит …? I'll take it — беру.",
        sample: "How much is it? If it's forty pounds, I'll take it.",
        check: /how much (is it|does it cost).*i('ll| will) take it/is,
        rule: "Тренируем How much is it? и решение в момент разговора — I'll take it.",
        reply: "It's forty pounds. You can pay over here.",
      },
      {
        label: "Размера нет",
        level: "A2",
        question: "Sorry, we're out of mediums.",
        task: "Попроси проверить наличие в другом магазине.",
        hint: "check another store — проверить другой магазин.",
        sample: "Could you check another store?",
        check: /\b(can|could) you check (in )?another (store|shop|branch)\b/i,
        rule: "После Could you идёт check, а перед существительным в единственном числе — another.",
        reply: "Our other store has one. Shall I put it on hold?",
      },
      {
        label: "Я продавец",
        level: "A2",
        reverse: true,
        question: "Do you have these shoes in a size six?",
        task: "Предложи покупателю примерить другую пару.",
        hint: "Would you like to …? — Хотите …?",
        sample: "Would you like to try another pair on?",
        check: /would you like to try .*pair/i,
        rule: "Для предложения тренируем Would you like to try и слово pair.",
        reply: "Yes, please. Could I see the black ones?",
      },
    ],
    next: "/dialogues/airport",
  },
  airport: {
    intro:
      "Ты у стойки регистрации. Потренируйся выбирать место, сдавать чемодан и уточнять выход на посадку. Если не расслышишь вопрос, попроси повторить.",
    roles: ["Сотрудник", "Пассажир"],
    lines: [
      ["May I see your passport?", "Можно ваш паспорт?"],
      [
        "Here you go. Can I check this bag?",
        "Вот, пожалуйста. Можно сдать эту сумку в багаж?",
      ],
      [
        "Yes. Put it on the scales, please. Aisle or window?",
        "Да. Поставьте её на весы. У прохода или у окна?",
      ],
      [
        "Sorry, could you say that again?",
        "Извините, не могли бы вы повторить?",
      ],
      [
        "Would you prefer an aisle seat or a window seat?",
        "Вы предпочитаете место у прохода или у окна?",
      ],
      [
        "An aisle seat, please. Which gate do I need?",
        "У прохода, пожалуйста. Какой мне нужен выход?",
      ],
      [
        "Gate fifteen. Boarding starts at two.",
        "Пятнадцатый. Посадка начинается в два.",
      ],
      ["Gate fifteen, got it. Thanks!", "Выход пятнадцать, понятно. Спасибо!"],
    ],
    tips: [
      [
        "An aisle seat, please.",
        "Если хочешь свободно вставать, попроси место у прохода. В aisle буква s не читается.",
      ],
      ["A window seat, please.", "Чтобы видеть взлёт, выбери место у окна."],
      [
        "Which gate do I need?",
        "Спроси номер выхода, прежде чем идти на посадку.",
      ],
    ],
    mistake:
      "В a aisle seat нужен артикль an, потому что aisle начинается с гласного звука. Перед window нужен a.",
    tasks: [
      {
        label: "У прохода",
        level: "A1",
        question: "Aisle or window?",
        task: "Попроси место у прохода с правильным артиклем.",
        sample: "An aisle seat, please.",
        hint: "aisle произносится как I'll.",
        check: /\ban aisle seat\b/i,
        rule: "Ищем an aisle seat. Если выберешь a window seat, сядешь у окна.",
      },
      {
        label: "У окна",
        level: "A1",
        question: "Which seat would you like?",
        task: "Ты хочешь видеть облака. Выбери место с артиклем.",
        sample: "A window seat, please.",
        hint: "окно — window.",
        check: /\ba window seat\b/i,
        rule: "Ищем a window seat. Место у прохода — an aisle seat.",
      },
      {
        label: "Не расслышал",
        level: "A2",
        question: "Have you got any bags to check in?",
        task: "Попроси повторить вопрос, используя could.",
        sample: "Sorry, could you say that again?",
        hint: "say that again — сказать это ещё раз.",
        check: /could you (say that again|repeat (that|the question))/i,
        rule: "Тренируем could you say that again или could you repeat that. После could нужен глагол без to.",
      },
    ],
    next: "/dialogues/hotel",
  },
  hotel: {
    intro:
      "В этой поездке ты Робин Рид. Бронь на две ночи есть в письме, но администратор не сразу её находит. Покажи подтверждение и договорись о тихом номере.",
    roles: ["Администратор", "Гость"],
    lines: [
      [
        "Welcome to Oak House. Checking in?",
        "Добро пожаловать в «Оук Хаус». Заселяетесь?",
      ],
      [
        "Yes, I have a reservation under Robin Reed.",
        "Да, у меня бронь на имя Робин Рид.",
      ],
      [
        "I'm afraid I can't find your booking.",
        "К сожалению, я не нахожу вашу бронь.",
      ],
      [
        "Here's my confirmation. Could you check again?",
        "Вот подтверждение. Не могли бы вы проверить ещё раз?",
      ],
      [
        "There it is! Two nights, room twelve, next to the lift.",
        "Вот она! Две ночи, номер двенадцать, рядом с лифтом.",
      ],
      [
        "Could I switch to a quieter room?",
        "Можно мне поменять номер на более тихий?",
      ],
      [
        "Room twenty is free. It faces the garden.",
        "Номер двадцать свободен. Он выходит в сад.",
      ],
      [
        "That sounds lovely. What time is check-out?",
        "Прекрасно. Во сколько выезд?",
      ],
      ["By eleven on Sunday.", "До одиннадцати в воскресенье."],
    ],
    tips: [
      [
        "Under Robin Reed.",
        "Когда спрашивают имя для поиска брони, достаточно under и имени.",
      ],
      ["It faces the garden.", "Так можно описать вид из окна."],
      ["By eleven.", "Освободи номер не позднее одиннадцати."],
    ],
    mistake:
      "Check in означает заселиться, check out — выехать. В вопросе What time is check-out? речь о времени выезда, поэтому пишем существительное через дефис.",
    tasks: [
      {
        label: "Заселение",
        level: "A1",
        question: "Do you have a reservation?",
        task: "Назови вымышленное имя из брони, используй under.",
        hint: "a reservation under … — бронь на имя …",
        sample: "I have a reservation under Robin Reed.",
        check: /\bunder (the name )?(of )?robin reed\b/i,
        rule: "Тренируем under Robin Reed. Можно сказать и under the name Robin Reed.",
      },
      {
        label: "Нет в списке",
        level: "A2",
        question: "I can't see your name here.",
        task: "Покажи подтверждение и попроси проверить ещё раз.",
        hint: "confirmation — подтверждение, again — ещё раз.",
        sample: "Here's my confirmation. Could you check again?",
        check: /confirmation.*(could|can) you check again/is,
        rule: "Ищем confirmation и вежливую просьбу с check again.",
        reply: "Thank you. I found it under your first name.",
      },
      {
        label: "Шумно",
        level: "A2",
        question: "Is everything all right with the room?",
        task: "Попроси более тихий номер.",
        hint: "quiet — тихий, quieter — тише.",
        sample: "Could I have a quieter room?",
        check: /\ba quieter room\b/i,
        rule: "Ищем a quieter room. К quiet можно добавить -er, а перед room нужен артикль.",
      },
    ],
    next: "/dialogues/restaurant",
  },
  restaurant: {
    intro:
      "Ты ужинаешь в небольшом кафе у моря. Закажи рыбу, выясни, из чего сделан соус, и замени картофель салатом. У каждого варианта своя реплика официанта.",
    roles: ["Официант", "Посетитель"],
    lines: [
      ["Are you ready to order?", "Вы готовы сделать заказ?"],
      [
        "I'd like the grilled fish. What's in the sauce?",
        "Я хочу рыбу на гриле. Что входит в соус?",
      ],
      [
        "Lemon juice, butter and herbs. The fish comes with chips.",
        "Лимонный сок, масло и зелень. Рыба подаётся с картофелем фри.",
      ],
      [
        "Could I have a salad instead of chips?",
        "Можно мне салат вместо картофеля?",
      ],
      ["Of course. Anything to drink?", "Конечно. Что-нибудь выпьете?"],
      ["Just water, thanks.", "Только воду, спасибо."],
      ["How was your meal?", "Как вам ужин?"],
      [
        "Lovely, thank you. Could we have the bill, please?",
        "Прекрасно, спасибо. Можно нам счёт?",
      ],
      ["Certainly. I'll bring it right over.", "Конечно. Сейчас принесу."],
    ],
    tips: [
      [
        "It comes with chips.",
        "Так официант называет гарнир, включённый в заказ.",
      ],
      ["Just water, thanks.", "Just даёт понять, что больше ничего не нужно."],
      [
        "Could we have the bill?",
        "Так попросят счёт в Британии. В США часто говорят check.",
      ],
    ],
    mistake:
      "I like fish — это про вкусы вообще. Для заказа здесь и сейчас используй I'd like the fish. Сокращение I'd означает I would.",
    choicesTitle: "Выбери реплику посетителя",
    tasks: [
      {
        label: "I'd like the fish.",
        level: "A1",
        question: "What would you like?",
        task: "Попроси именно рыбу на гриле.",
        sample: "I'd like the grilled fish, please.",
        hint: "grilled — приготовленный на гриле.",
        check: /i('d| would) like (the )?grilled fish/i,
        rule: "Ищем I'd like или I would like перед названием блюда.",
        reply: "Certainly. It comes with lemon sauce.",
      },
      {
        label: "What's in it?",
        level: "A2",
        question: "Would you like some sauce?",
        task: "Уточни состав соуса.",
        sample: "What's in the sauce?",
        hint: "What's in …? — Что входит в …?",
        check: /what('s| is) in the sauce/i,
        rule: "В вопросе о составе ищем what's in и название соуса.",
        reply: "Just butter, lemon juice and herbs.",
      },
      {
        label: "Salad instead?",
        level: "A2",
        question: "Is the usual side OK?",
        task: "Поменяй картофель на салат с помощью instead of.",
        sample: "Could I have a salad instead of chips?",
        hint: "Сначала назови желаемый гарнир.",
        check: /salad instead of (the )?(chips|fries)/i,
        rule: "Вместо — instead of. После of назови то, что хочешь убрать.",
        reply: "No problem. I'll ask the kitchen.",
      },
      {
        label: "The bill, please.",
        level: "A1",
        question: "Anything else?",
        task: "Попроси счёт на двоих с помощью Could we.",
        sample: "Could we have the bill, please?",
        hint: "the bill — счёт.",
        check: /could we (get|have) the (bill|check)/i,
        rule: "Ищем Could we have или Could we get и название счёта с the.",
        reply: "Of course. You can pay by card.",
      },
    ],
    next: "/dialogues/introductions",
  },
  introductions: {
    intro:
      "На первой встрече разговорного клуба познакомься с соседом. Назови вымышленное имя, расскажи об увлечении и верни вопрос, чтобы беседа продолжилась.",
    roles: ["Сосед по клубу", "Новый участник"],
    lines: [
      [
        "Hi, I'm Jamie. Is this your first time here?",
        "Привет, я Джейми. Ты здесь впервые?",
      ],
      [
        "Yes, I'm Alex. Nice to meet you!",
        "Да, я Алекс. Приятно познакомиться!",
      ],
      ["You too! What do you do for fun?", "Взаимно! Чем увлекаешься?"],
      ["I like taking photos. What about you?", "Люблю фотографировать. А ты?"],
      [
        "I'm into cycling. What do you usually photograph?",
        "Я увлекаюсь велоспортом. Что ты обычно фотографируешь?",
      ],
      [
        "Old buildings, mostly. Do you know any good spots?",
        "В основном старые здания. Знаешь хорошие места?",
      ],
      [
        "There's an old mill on my cycling route.",
        "На моём веломаршруте есть старая мельница.",
      ],
    ],
    tips: [
      ["Nice to meet you.", "Подходит при первом знакомстве."],
      ["What about you?", "Передай тот же вопрос собеседнику."],
      ["I'm into cycling.", "Разговорный способ рассказать об интересе."],
    ],
    mistake:
      "После I like не оставляй глагол в начальной форме без to. Подойдут I like taking photos и I like to take photos.",
    tasks: [
      {
        label: "Имя и хобби",
        level: "A1",
        question: "Hi! What's your name? What do you like doing?",
        task: "Представься как Алекс и назови одно увлечение.",
        sample: "I'm Alex. I like drawing.",
        hint: "drawing — рисовать, reading — читать.",
        check: /i('m| am) alex.*i like \w+ing\b/is,
        rule: "Ищем I'm Alex и I like с глаголом на -ing. Так можно рассказать о любимом занятии.",
      },
      {
        label: "Встречный вопрос",
        level: "A2",
        question: "How do you spend your weekends?",
        task: "Скажи, чем увлекаешься, и задай встречный вопрос.",
        sample: "I'm into photography. What about you?",
        hint: "I'm into … — я увлекаюсь …",
        check: /i('m| am) into .*(what|how) about you/is,
        rule: "Ищем I'm into и короткий вопрос What about you? или How about you?",
      },
    ],
    next: "/speaking/interview",
  },
  doctor: {
    intro:
      "Здесь только языковая практика. По сценарию у вымышленного Сэма со вторника болит горло. Запиши Сэма на приём и расскажи, как давно это началось. Не вводи свои медицинские данные.",
    roles: ["Сотрудник клиники", "Сэм"],
    lines: [
      ["Good morning. How can I help?", "Доброе утро. Чем могу помочь?"],
      [
        "I'd like to make an appointment, please.",
        "Я хотел бы записаться на приём.",
      ],
      ["Is Thursday at ten convenient?", "В четверг в десять удобно?"],
      ["Yes, that works for me.", "Да, мне подходит."],
      [
        "Hello, Sam. What brings you in today?",
        "Здравствуйте, Сэм. Что вас сегодня привело?",
      ],
      [
        "I've had a sore throat since Tuesday.",
        "У меня со вторника болит горло.",
      ],
      ["So, for two days?", "То есть уже два дня?"],
      [
        "That's right. It started on Tuesday morning.",
        "Верно. Всё началось во вторник утром.",
      ],
    ],
    tips: [
      ["Make an appointment.", "Записаться на приём по телефону."],
      ["That works for me.", "Подтвердить удобное время."],
      ["Since Tuesday.", "Назвать точку отсчёта."],
    ],
    mistake:
      "Since two days смешивает начало и длительность. С днём недели используй since Tuesday, с промежутком — for two days.",
    tasks: [
      {
        label: "Запись",
        level: "A2",
        question: "How can I help you?",
        task: "Попроси о записи от лица Сэма. Используй make.",
        sample: "I'd like to make an appointment.",
        hint: "appointment — назначенная встреча или приём.",
        check: /make an appointment/i,
        rule: "Ищем make an appointment. Перед appointment нужен an.",
      },
      {
        label: "Срок",
        level: "B1",
        question: "When did Sam's sore throat start?",
        task: "Перескажи историю Сэма с помощью since Tuesday.",
        sample: "Sam has had a sore throat since Tuesday.",
        hint: "has had — состояние началось раньше и продолжается сейчас.",
        check: /sam has had .*since tuesday/i,
        rule: "Ищем Sam has had и since Tuesday. С длительностью можно сказать for two days.",
      },
    ],
    next: "/dialogues/shop",
  },
};
