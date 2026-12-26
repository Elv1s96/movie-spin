# 🚀 Розгортання Spin на VPS (Docker)

Увесь застосунок піднімається однією командою: **Postgres + бекенд (з авто-міграціями) + nginx** (роздає фронт і проксіює `/api` та `/uploads`). Усе за одним доменом, тож CORS не потрібен.

---

## 1. Що треба на сервері

- VPS з публічним IP. Мінімум, якого вистачає: **1 ядро / 2 ГБ RAM / 20 ГБ диска**.
- ОС — **Ubuntu 24.04 LTS** (перевірена, підтримка до 2029, Docker ставиться без танців).
  Debian 13 теж підходить і їсть менше RAM у спокої.
- Встановлені **Docker** і **Docker Compose plugin**:
  ```bash
  curl -fsSL https://get.docker.com | sh
  ```
  (плагін `docker compose` ставиться разом із Docker).

### 1.1. Swap — обовʼязково на 2 ГБ RAM

Збірка фронту (`vite build`) і бекенду (`nest build`) — процеси Node, кожен може взяти
500–800 МБ. Без swap на 2 ГБ збірка ризикує впасти з `Killed` (OOM). Робимо один раз:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab   # щоб лишився після ребуту
```
Перевірити: `free -h` — має зʼявитися рядок `Swap: 2.0Gi`.

## 2. Забрати код на сервер

```bash
git clone <URL-твого-репозиторію> spin
cd spin
```
(або скопіювати папку через `scp`/`rsync`).

## 3. Налаштувати змінні

```bash
cp .env.prod.example .env
nano .env
```
Обовʼязково зміни:
- `POSTGRES_PASSWORD` — сильний пароль БД;
- `JWT_SECRET` — довгий випадковий рядок (`openssl rand -hex 32`);
- `CORS_ORIGIN` — твій домен (або лиши `*`);
- за потреби `WEB_PORT` (за замовчуванням `80`).

Файл `.env` **не** потрапляє в git (він у `.gitignore`).

### 3.1. Discord-логін гостей (необовʼязково)

Потрібен лише для сесій **«голосування через Discord»** — коли за один фільм
мають голосувати кілька людей. Без цих ключів застосунок працює як раніше,
просто режим голосування не пропонується.

1. Відкрий <https://discord.com/developers/applications> → **New Application**.
2. У розділі **OAuth2** скопіюй **Client ID** і **Client Secret** (кнопка *Reset
   Secret*, якщо секрет ще не показували).
3. Там же в **Redirects** додай рівно таку адресу (свій домен, з `https://`):
   `https://your-domain.com/api/public/guest/discord/callback`
4. Впиши в `.env`:
   ```
   DISCORD_CLIENT_ID=...
   DISCORD_CLIENT_SECRET=...
   APP_URL=https://your-domain.com
   ```
   `APP_URL` — адреса сайту: з неї будується Redirect і на неї повертається
   гість після входу. Вона має збігатися з тим, що вписано в Discord.
5. `docker compose -f docker-compose.prod.yml up -d --build backend`.

Права просимо мінімальні (scope `identify`): id, нік і аватарка. Ні пошти, ні
серверів, ні друзів застосунок не бачить.

### 3.1a. Головний адмін і доступ до модулів

Ролей три: головний адмін (один), адміни та звичайні юзери. Адмінка — `/admin`:
там створюють, блокують і видаляють юзерів, міняють паролі та вмикають модулі
(«Кіно», «Субтитри», «Картки», «Бінго»). Давати й забирати адмінку може лише
головний адмін; його самого змінити чи видалити не можна.

Головного адміна створює консольна команда — один раз, після першого запуску
(пароль команда спитає сама, щоб він не лишився в історії шелу):

```bash
docker compose -f docker-compose.prod.yml exec backend node dist/cli/create-admin.js you@example.com
```

Якщо головний адмін уже є або такий e-mail зайнятий, команда відмовить і нічого
не змінить. Забутий пароль головного адміна скидає та сама команда з
`--reset-password you@example.com` перед e-mail. Локально те саме: `cd backend && npm run admin:create -- you@example.com`.

Новий юзер (реєстрація відкрита) отримує лише «Кіно». Юзери, що були до цього
оновлення, зберігають «Кіно» й «Картки»; «Субтитри» їм треба ввімкнути в адмінці.

### 3.2. Переклад субтитрів через Gemini (необовʼязково)

Потрібен лише для розділу **«Субтитри»**. Без ключа розділ відкривається, але
переклад недоступний; решта застосунку працює як раніше.

1. Створи ключ у Google AI Studio: <https://aistudio.google.com/apikey>
   (підписка Gemini Pro доступу до API не дає — ключ окремий, безкоштовний).
2. Впиши в `.env`:
   ```
   GEMINI_API_KEY=...
   ```
   Хто може перекладати, вирішує адмін у `/admin` (модуль «Субтитри»): новим
   юзерам він вимкнений, тож квоту ключа не витратить будь-хто, хто
   зареєструвався. Те саме з модулем «Картки» (автозаповнення через Gemini).
3. За бажання `GEMINI_MODEL` — моделі через кому в порядку переваги. Порожньо =
   `gemini-helium,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite`:
   коли перша вичерпає денний ліміт, черга переходить на наступну.
4. `docker compose -f docker-compose.prod.yml up -d --build backend`.

Переклад іде у фоновій черзі бекенду, прогрес лежить у БД — перезапуск
контейнера його не губить, черга продовжить сама.

## 4. Запуск

**На сервері з 1 ядром / 2 ГБ RAM** збирай послідовно — `up --build` будує обидва образи
паралельно, і два процеси Node одночасно можуть не влізти в памʼять:

```bash
docker compose -f docker-compose.prod.yml build backend
docker compose -f docker-compose.prod.yml build web
docker compose -f docker-compose.prod.yml up -d
```

На сервері з 4+ ГБ RAM можна однією командою:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

Що станеться:
1. підніметься Postgres (з томом `db_data`);
2. збереться й стартує бекенд — **автоматично накотить міграції** (`prisma migrate deploy`);
3. збереться фронт і nginx почне роздавати сайт на порту `WEB_PORT`.

Перша збірка на слабкому VPS триває 5–10 хвилин (ставляться node_modules: ~510 МБ бекенд,
~92 МБ фронт). Наступні — швидше завдяки кешу шарів.

Відкрий у браузері: `http://<IP-сервера>` (або свій домен). Зареєструйся — і користуйся.

## 5. Оновлення після змін у коді

```bash
git pull
docker compose -f docker-compose.prod.yml build backend
docker compose -f docker-compose.prod.yml build web
docker compose -f docker-compose.prod.yml up -d
```
Нові міграції накотяться самі на старті бекенду.

---

## Корисні команди

```bash
docker compose -f docker-compose.prod.yml ps          # статус
docker compose -f docker-compose.prod.yml logs -f      # логи всіх сервісів
docker compose -f docker-compose.prod.yml logs -f backend
docker compose -f docker-compose.prod.yml down         # зупинити (дані лишаються)
docker compose -f docker-compose.prod.yml down -v      # зупинити + СТЕРТИ дані (том БД і постери)

free -h                                                # памʼять і swap
docker stats --no-stream                               # скільки їсть кожен контейнер
```

### Чистка диска

Після кількох деплоїв старі образи й build-кеш накопичуються і можуть зʼїсти 20 ГБ.
Раз на кілька оновлень:

```bash
docker system prune -af          # старі образи + зупинені контейнери + build-кеш
docker system df                 # скільки що займає
```
`prune -af` **не чіпає томи** (`db_data`, `uploads_data`) — дані в безпеці.
Не додавай прапорець `--volumes`, інакше зітреш базу.

## Дані та бекапи

- **БД** — том `db_data`, **постери** — том `uploads_data`. Переживають перезапуск/оновлення; стираються лише `down -v`.
- Бекап бази:
  ```bash
  docker compose -f docker-compose.prod.yml exec db \
    pg_dump -U spin spin > backup_$(date +%F).sql
  ```

---

## HTTPS (домен + сертифікат)

Стек віддає HTTP на порт `80`. Для HTTPS найпростіше поставити **reverse-proxy** попереду:

- **Caddy** — автоматичний Let's Encrypt: постав `WEB_PORT=8080`, а Caddy на 80/443 проксіює на `localhost:8080` (Caddyfile: `your-domain.com { reverse_proxy localhost:8080 }`).
- **Cloudflare** — постав домен за Cloudflare (proxy) і ввімкни Flexible/Full SSL — сертифікат на їхньому боці.
- **certbot + nginx** на хості — класичний варіант.

Після HTTPS онови `CORS_ORIGIN` на `https://your-domain.com`.

---

## Як це влаштовано (коротко)

| Сервіс | Образ / збірка | Роль |
|---|---|---|
| `db` | `postgres:16-alpine` | база даних (том `db_data`) |
| `backend` | `backend/Dockerfile` (Node 22) | NestJS API, міграції на старті, постери в томі `uploads_data` |
| `web` | `frontend/Dockerfile` (Vite → nginx) | статика фронту + проксі `/api` і `/uploads` на `backend:3000` |

Фронт звертається до API за відносним `/api`, тож усе працює з одного домену без додаткових налаштувань.
