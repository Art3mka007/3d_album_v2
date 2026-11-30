# 3D-Альбом

Веб-приложение (PWA) для оцифровки, каталогизации и интерактивного просмотра памятных вещей с локальным сервером фотограмметрии под 1 GPU.

## Ключевые возможности

- **Регистрация и серверный профиль (152-ФЗ)**: регистрация/вход по email и паролю (JWT), изоляция личных карточек и обращений в поддержку, роль специалиста поддержки (`SUPPORT_INVITE_CODE`) и автономный гостевой fallback на `IndexedDB`.
- **Режимы добавления объекта (IDEF3)**: пошаговая съёмка по экранным подсказкам (9 ракурсов), загрузка видео (`MP4`/`MOV`/`WebM`) или серии фотографий с оценкой резкости и замечаниями к съёмке.
- **Серверная сегментация фона и 3D-реконструкция (IDEF0 A1–A4)**:
  - `A1`: извлечение кадров через FFmpeg (с fallback на OpenCV) и проверка присутствия объекта.
  - `A2`: фильтрация по резкости OpenCV + **серверная обрезка фона** (`OpenCV GrabCut` с CIE Lab и краевой/центральной сегментацией, либо нейросетевой `rembg`, если установлен) + `dataset_passport.json`.
  - `A3`: запуск Docker-контейнера `alicevision/meshroom` на NVIDIA GPU **или** объёмная 3D-реконструкция **Visual Hull (Shape-from-Silhouette)** по многоракурсным силуэтам с проекционным запеканием цветов.
  - `A4`: headless-оптимизация в Blender (очистка, децимация, проверка размера) или экспорт гладкого объёмного меша в `.glb` (`glTF 2.0`).
- **Просмотрщик**: переключение **2.5D-витрина / 3D `.glb`**, поддержка **WebXR / VR**, гироскоп и редактирование названия/описания/подиума карточки.
- **Поддержка (IDEF0 A6)**: форма отправки обращений, кабинет специалиста поддержки в UI и опциональная отправка уведомлений на Email (SMTP) и в Telegram через `.env`.

---

## Быстрый запуск (Docker Compose)

```bash
docker compose up --build -d
```

- Фронтенд: `http://localhost:8080`
- FastAPI Backend и Swagger UI: `http://localhost:8000/docs`

С PostgreSQL вместо встроенной SQLite:

```bash
DATABASE_URL="postgresql://album:album_password@postgres:5432/album3d" docker compose --profile postgres up --build -d
```

---

## Локальный запуск для разработки

### 1. Бэкенд (Python 3.12+)

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Настройка уведомлений поддержки (опционально) — скопируйте `backend/.env.example` в `backend/.env` и заполните `SMTP_*` / `SUPPORT_NOTIFY_EMAIL` или `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`.

Тесты бэкенда:

```bash
cd backend
pytest -v
```

### 2. Фронтенд (Node.js 20+ / 22+)

```bash
npm install
npm run lint
npm run build
npm run dev
```
