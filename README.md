# 3D-Альбом

Веб-приложение (PWA) для оцифровки, каталогизации и интерактивного просмотра памятных вещей с локальным сервером фотограмметрии под 1 GPU.

## Архитектура проекта

- **Frontend (`src/`)**: React + TypeScript + Vite + Tailwind CSS + Three.js (`GLTFLoader` + `WebXR`).
  - **Автономный локальный режим (IndexedDB + 2.5D-витрина)**: работает без запущенного сервера (включая статический хостинг на Vercel и офлайн-режим PWA).
  - **Режимы добавления объекта (IDEF3)**: пошаговая съёмка по экранным подсказкам (9 ракурсов), загрузка готового видео (`MP4`/`MOV`/`WebM`) или серии фотографий с клиентской оценкой резкости и замечаниями к съёмке.
  - **Просмотрщик**: переключение **2.5D / 3D (`.glb`)**, поддержка **WebXR / VR** и гироскопа, редактирование названия, описания и оттенка подиума.
  - **Поддержка (IDEF0 A6)**: форма отправки обращений и просмотр статуса заявок.
- **Backend (`backend/`)**: FastAPI + SQLite (или PostgreSQL) + локальное файловое хранилище + строго **однопоточная FIFO-очередь** (`SingleGpuWorker`) для запуска 1 задачи реконструкции в момент времени.
  - `A1` (`frame_extractor.py`) — извлечение кадров через FFmpeg (с fallback на OpenCV) и проверка присутствия объекта.
  - `A2` (`quality_filter.py`) — фильтрация смазанных кадров (дисперсия Лапласиана в OpenCV), нормализация и генерация `dataset_passport.json`.
  - `A3` (`photogrammetry.py`) — запуск Docker-контейнера `alicevision/meshroom` на GPU (или встроенный proxy-режим для проверки без GPU).
  - `A4` (`blender_optimizer.py` + `scripts/blender_optimize.py`) — headless-оптимизация сетки и экспорт `.glb` в Blender (или генерация валидного `.glb` через `glb_builder.py` при отсутствии Blender).

---

## Быстрый запуск (Docker Compose)

Подходит для домашнего или локального сервера средней мощности (1 GPU):

```bash
docker compose up --build -d
```

- Фронтенд (через Nginx proxy к API): `http://localhost:8080`
- FastAPI Backend и Swagger UI: `http://localhost:8000/docs`

Для использования PostgreSQL вместо встроенной SQLite:

```bash
DATABASE_URL="postgresql://album:album_password@postgres:5432/album3d" docker compose --profile postgres up --build -d
```

---

## Локальный запуск для разработки

### 1. Бэкенд (Python 3.12+)

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate | Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Запуск тестов бэкенда:

```bash
cd backend
pytest
```

### 2. Фронтенд (Node.js 20+ / 22+)

```bash
npm install
npm run dev
```

Проверка типов и продакшен-сборка:

```bash
npm run lint
npm run build
```

В `vite.config.ts` уже настроен dev-прокси `/api` и `/storage` на `http://localhost:8000`. Если бэкенд запущен на другом адресе в локальной сети, укажите его в `.env` (`VITE_API_URL=http://192.168.1.50:8000`) или прямо в UI через кнопку статуса сервера в шапке приложения.
