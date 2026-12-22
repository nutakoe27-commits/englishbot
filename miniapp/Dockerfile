# ─── Stage 1: Build ──────────────────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app

# Build-args → ENV для Vite. Vite впечатывает значения import.meta.env.VITE_*
# в бандл на этапе build, поэтому их нужно передавать именно здесь.
ARG VITE_BOT_USERNAME=kmo_ai_english_bot
ENV VITE_BOT_USERNAME=$VITE_BOT_USERNAME

# Базовый URL backend API. Дефолт = прод, чтобы старые билды (без явного
# build-arg) продолжали работать. Staging пересобирается с
# VITE_API_BASE=https://api-english-test.krichigindocs.ru.
ARG VITE_API_BASE=https://api-english.krichigindocs.ru
ENV VITE_API_BASE=$VITE_API_BASE

# ID счётчика VK MyTracker (web). Пусто — MyTracker в бандл не подключается.
ARG VITE_MYTRACKER_ID=
ENV VITE_MYTRACKER_ID=$VITE_MYTRACKER_ID

# Устанавливаем зависимости
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Копируем исходники и собираем
COPY . .
RUN npm run build

# ─── Stage 2: Serve ──────────────────────────────────────────────────────────
FROM nginx:alpine

# Копируем собранную статику
COPY --from=builder /app/dist /usr/share/nginx/html

# Встроенный nginx.conf с отдельными HTML для страниц, приложения и ошибки 404
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
