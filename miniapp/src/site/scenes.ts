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
        rule: "После Could you идёт check, а перед единственным числом — another.",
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
    next: "/speaking/travel",
  },
};
