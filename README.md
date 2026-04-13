# TeamsAnalog MVP

Корпоративний застосунок для спілкування: групові/приватні чати, планування зустрічей, відеоконференції, демонстрація екрана, записи.

## Стек

- Frontend: React + TypeScript + Vite
- Backend: Node.js + NestJS + Socket.IO
- БД: PostgreSQL
- Кеш/сесії: Redis
- Файли: MinIO (S3-сумісне сховище)
- Відео: WebRTC + LiveKit (для production-режиму)

## Швидкий старт

1. Підняти інфраструктуру:
   - `docker compose up -d`
2. Встановити залежності:
   - `cd backend && npm install`
   - `cd ../frontend && npm install`
3. Запустити бекенд:
   - `cd ../backend && npm run start:dev`
4. Запустити фронтенд:
   - `cd ../frontend && npm run dev`

## База даних і міграції

Зараз у бекенді ввімкнено `synchronize: true` (для швидкої розробки), але для стабільного середовища краще вести SQL-міграції.

### 1) Створити БД

Якщо використовуєте `docker-compose.yml` з репозиторію:

- `docker compose up -d postgres`
- БД `teamsanalog` створиться автоматично (див. `POSTGRES_DB`).

Перевірка:

- `docker exec -it teamsanalog-postgres psql -U teamsanalog -d teamsanalog -c "SELECT current_database();"`

### 2) Застосувати поточну схему

Поточна схема лежить у `docs/schema.sql`. Застосувати її можна так:

- `docker exec -i teamsanalog-postgres psql -U teamsanalog -d teamsanalog < docs/schema.sql`

> Якщо ви міняли структуру таблиць і отримали конфлікти з `synchronize`, краще очистити схему і накотити SQL заново:
>
> - `docker exec -it teamsanalog-postgres psql -U teamsanalog -d teamsanalog -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"`
> - `docker exec -i teamsanalog-postgres psql -U teamsanalog -d teamsanalog < docs/schema.sql`

### 3) Як правильно робити міграції далі

Рекомендований workflow:

1. Вимкнути `synchronize` у `backend/src/modules/app.module.ts` (`synchronize: false`).
2. Для кожної зміни БД створювати окремий SQL-файл у `backend/migrations`:
   - наприклад: `backend/migrations/2026_04_13_add_meeting_recordings.sql`
3. Застосовувати міграції послідовно через `psql`:
   - `docker exec -i teamsanalog-postgres psql -U teamsanalog -d teamsanalog < backend/migrations/<file>.sql`
4. Зберігати SQL-міграції у git і застосовувати їх у CI/CD перед деплоєм.

## Що реалізовано (Етап 1)

- Повна базова авторизація:
  - `POST /auth/register`
  - `POST /auth/login`
  - `GET /auth/me` (Bearer JWT)
- Чати з персистентністю в PostgreSQL:
  - `POST /chat/private` (створення або отримання приватного чату)
  - `POST /chat/group` (створення групового чату)
  - `GET /chat` (список чатів користувача)
  - `GET /chat/:chatId/messages` (історія повідомлень)
  - `POST /chat/message` (надсилання повідомлення)
- Realtime чат через Socket.IO namespace `/chat` (`join-chat`, `send-message`, `new-message`).
- Обмін файлами через MinIO:
  - `POST /files/upload` (multipart/form-data, поле `file`)
  - публічний URL для попереднього перегляду файлу.
- Redis для кешування сесії при логіні.
- SQL-схема основних сутностей (`docs/schema.sql`).
- PlantUML діаграми:
  - `docs/class-diagram.puml`
  - `docs/use-case-diagram.puml`

## Що реалізовано (Етап 2)

- WebRTC signaling через Socket.IO namespace `/meetings`:
  - події `join-room`, `webrtc-offer`, `webrtc-answer`, `webrtc-ice-candidate`
  - синхронізація підключення/виходу учасників.
- Серверний ліміт на кімнату: до 30 учасників.
- Frontend WebRTC client:
  - `RTCPeerConnection` для учасників кімнати,
  - локальний/віддалені відеопотоки,
  - демонстрація екрана через `getDisplayMedia` з підміною відеотреку під час дзвінка.

## Що реалізовано (Етап 3)

- Планування зустрічей у PostgreSQL з **часовим поясом (IANA)**:
  - час початку зберігається в UTC (`timestamptz`), для відображення використовується зона організатора.
- API:
  - `POST /meetings/schedule` (JWT) — тіло: `title`, `startTimeLocal`, `timezone`, `durationMinutes`, `isRecorded`, `invitedUserIds` (до 29, разом з організатором до 30).
  - `GET /meetings` (JWT) — зустрічі, де користувач організатор або учасник.
  - `GET /meetings/invite/:token` — публічно: дані зустрічі та `roomId` для відео.
- Запрошення:
  - унікальний `invite_token`, посилання `APP_BASE_URL/join/{token}`.
  - **Email**: `nodemailer` (якщо задано `SMTP_*` у `.env`, інакше лист у лог).
  - **Push**: запис у Redis-чергу `push:queue:{userId}` (для майбутнього Web Push / мобільного клієнта).
- Фронтенд: форма планування, список зустрічей, поле токена запрошення, підстановка `roomId` для Етапу 2.

## Що реалізовано (Етап 4)

- **Ролі в кімнаті**: при `join-room` перевіряється участь у зустрічі в БД; у `room-joined` повертається ваша роль (`admin` / `moderator` / `guest`).
- **Керування мікрофоном**: подія Socket.IO `moderator-mute` (лише admin/moderator) → ціль отримує `force-mute` (локально вимикаються audio tracks).
- **Ролі учасників (REST)**: `GET /meetings/:meetingId/participants`, `PATCH /meetings/:meetingId/participants/:userId` з `{"role":"moderator"|"guest"}` (лише admin).
- **Серверний запис (демо-пайплайн)**: FFmpeg записує тестовий потік `lavfi` у файл, після `stop` файл завантажується в MinIO; таблиця `meeting_recordings`.
  - `POST /meetings/:meetingId/recording/start` — admin/moderator
  - `POST /meetings/:meetingId/recording/stop`
  - `GET /meetings/:meetingId/recordings` — будь-який учасник зустрічі
  - Змінна `FFMPEG_PATH` (див. `backend/.env.example`).
- Повна **запис реальної зустрічі** з браузерів потребує SFU + RTP/Egress; поточна реалізація демонструє FFmpeg → сховище.

## Наступні кроки

- Інтегрувати LiveKit/Mediasoup для масштабування відео та справжнього запису потоків.
- Додати unit/load/UX тести та CI/CD.
