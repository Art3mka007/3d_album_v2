# 3D-Альбом

Веб-приложение (PWA) для оцифровки, каталогизации и интерактивного просмотра памятных вещей с локальным сервером фотограмметрии под 1 GPU.

## Ключевые возможности

- **Регистрация и серверный профиль (152-ФЗ)**: регистрация/вход по email и паролю (JWT), изоляция личных карточек и обращений в поддержку, роль специалиста поддержки (`SUPPORT_INVITE_CODE`) и автономный гостевой fallback на `IndexedDB`.
- **Режимы добавления объекта (IDEF3)**: пошаговая съёмка по экранным подсказкам (9 ракурсов), загрузка видео (`MP4`/`MOV`/`WebM`) или серии фотографий с оценкой резкости и замечаниями к съёмке.
- **Серверная сегментация фона и 3D-реконструкция (IDEF0 A1–A4)**:
  - `A1`: извлечение кадров через FFmpeg (с fallback на OpenCV) и проверка присутствия объекта.
  - `A2`: фильтрация по резкости OpenCV + **серверная обрезка фона** (`OpenCV GrabCut` или нейросетевой `rembg`, если установлен) + `dataset_passport.json`.
  - `A3`: запуск Docker-контейнера `alicevision/meshroom` на NVIDIA GPU **или** объёмная 3D-реконструкция **Visual Hull (Shape-from-Silhouette)** по многоракурсным силуэтам с проекционным запеканием цветов.
  - `A4`: headless-оптимизация в Blender (очистка, децимация, проверка размера) или экспорт гладкого объёмного меша в `.glb` (`glTF 2.0`).
- **Просмотрщик**: переключение **2.5D-витрина / 3D `.glb`**, поддержка **WebXR / VR**, гироскоп и редактирование названия/описания/подиума карточки.
- **Поддержка (IDEF0 A6)**: форма отправки обращений, кабинет специалиста поддержки в UI и опциональная отправка уведомлений на Email (SMTP) и в Telegram через `.env`.

---

## Вариант 1. Быстрый запуск в Docker (без GPU, работает из коробки)

Поднимает фронтенд (Nginx) и FastAPI-бэкенд (OpenCV GrabCut + Visual Hull 3D `.glb` + SQLite):

```bash
git clone https://github.com/Art3mka007/3d_album_v2.git
cd 3d_album_v2
# При необходимости задайте секреты и уведомления в .env в корне репозитория:
# cp backend/.env.example .env
docker compose up --build -d
```

- Фронтенд: `http://localhost:8080`
- FastAPI Backend и Swagger UI: `http://localhost:8000/docs`

С PostgreSQL вместо SQLite:

```bash
DATABASE_URL="postgresql://album:album_password@postgres:5432/album3d" docker compose --profile postgres up --build -d
```

> **Важно про доступ с телефона:** мобильные браузеры (Chrome / Safari) блокируют доступ к камере по обычному `http://<IP>:8080`. Для съёмки с камеры телефона разместите фронтенд за **HTTPS** (например, Nginx/Caddy с доменом или Cloudflare/Vercel). По `http://` работают галерея, загрузка видео/фото, просмотр и поддержка.

---

## Вариант 2. Боевой сервер с NVIDIA GPU (Meshroom + Blender + rembg)

В Docker-контейнере бэкенда не включены тяжёлые образы Blender и Docker CLI, поэтому для запуска реальной GPU-фотограмметрии проще всего запускать `backend` напрямую на сервере с Ubuntu/Linux:

1. **Подготовьте хост (1 GPU):**
   - Установите драйвер NVIDIA, Docker + `nvidia-container-toolkit`, `ffmpeg` и `blender`.
   - Загрузите образ фотограмметрии:
     ```bash
     docker pull alicevision/meshroom:2023.3.0-av3.2.0-centos7-cuda11.3.1
     ```

2. **Настройте и запустите `backend`:**
   ```bash
   cd backend
   python3 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   # Опционально (нейросетевое вырезание фона U2-Net / IS-Net — заметно точнее OpenCV):
   pip install rembg onnxruntime

   cp .env.example .env
   # Отредактируйте backend/.env: задайте JWT_SECRET, SUPPORT_INVITE_CODE,
   # при желании PIPELINE_MODE=meshroom_docker и SMTP_* / TELEGRAM_* для уведомлений.

   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

3. **Соберите и раздайте `frontend`:**
   ```bash
   cd ..
   npm install
   npm run build
   ```
   Раздавайте папку `dist/` через Nginx/Caddy с HTTPS и проксированием `/api/` и `/storage/` на `http://127.0.0.1:8000` (пример маршрутизации есть в `nginx.conf`).

---

## Локальная разработка и тесты

```bash
# Тесты бэкенда
cd backend
pytest -v

# Проверка типов и сборка фронтенда (Node.js 20+ / 22+)
cd ..
npm install
npm run lint
npm run build
```
