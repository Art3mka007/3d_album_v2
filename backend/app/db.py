from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    """Lightweight thread-safe database repository supporting SQLite and PostgreSQL."""

    def __init__(self, database_url: str) -> None:
        self.database_url = database_url
        self.is_postgres = database_url.startswith("postgresql")
        if not self.is_postgres:
            raw_path = database_url.replace("sqlite:///", "", 1)
            self.sqlite_path = Path(raw_path).resolve()
            self.sqlite_path.parent.mkdir(parents=True, exist_ok=True)
        else:
            self.sqlite_path = None
        self.init_schema()

    @contextmanager
    def _connect(self) -> Iterator[Any]:
        if self.is_postgres:
            import psycopg
            from psycopg.rows import dict_row

            conn = psycopg.connect(self.database_url, row_factory=dict_row)
            try:
                yield conn
                conn.commit()
            finally:
                conn.close()
        else:
            assert self.sqlite_path is not None
            conn = sqlite3.connect(str(self.sqlite_path), timeout=15.0, check_same_thread=False)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            try:
                yield conn
                conn.commit()
            finally:
                conn.close()

    def _ph(self) -> str:
        return "%s" if self.is_postgres else "?"

    def init_schema(self) -> None:
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT UNIQUE NOT NULL,
                    name TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'user',
                    consent_152fz INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS album_items (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    title TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    accent_hex TEXT NOT NULL DEFAULT '#D96B43',
                    source TEXT NOT NULL DEFAULT 'camera',
                    status TEXT NOT NULL DEFAULT 'processing',
                    glb_url TEXT,
                    cover_url TEXT,
                    views_json TEXT NOT NULL DEFAULT '[]',
                    job_id TEXT,
                    quality_issues_json TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS reconstruction_jobs (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    item_id TEXT NOT NULL,
                    stage TEXT NOT NULL,
                    progress INTEGER NOT NULL DEFAULT 0,
                    queue_position INTEGER NOT NULL DEFAULT 0,
                    stage_label TEXT NOT NULL DEFAULT '',
                    quality_preset TEXT NOT NULL DEFAULT 'standard',
                    glb_url TEXT,
                    cutout_urls_json TEXT NOT NULL DEFAULT '[]',
                    issues_json TEXT NOT NULL DEFAULT '[]',
                    error_message TEXT,
                    work_dir TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS support_tickets (
                    id TEXT PRIMARY KEY,
                    user_id TEXT,
                    user_email TEXT,
                    user_name TEXT,
                    subject TEXT NOT NULL,
                    category TEXT NOT NULL,
                    message TEXT NOT NULL,
                    item_id TEXT,
                    item_title TEXT,
                    status TEXT NOT NULL DEFAULT 'open',
                    response TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            self._ensure_migrations(cur)

    def _ensure_migrations(self, cur: Any) -> None:
        if self.is_postgres:
            return
        alter_stmts = [
            ("album_items", "user_id", "ALTER TABLE album_items ADD COLUMN user_id TEXT"),
            ("album_items", "views_json", "ALTER TABLE album_items ADD COLUMN views_json TEXT NOT NULL DEFAULT '[]'"),
            ("reconstruction_jobs", "user_id", "ALTER TABLE reconstruction_jobs ADD COLUMN user_id TEXT"),
            ("reconstruction_jobs", "cutout_urls_json", "ALTER TABLE reconstruction_jobs ADD COLUMN cutout_urls_json TEXT NOT NULL DEFAULT '[]'"),
            ("reconstruction_jobs", "quality_preset", "ALTER TABLE reconstruction_jobs ADD COLUMN quality_preset TEXT NOT NULL DEFAULT 'standard'"),
            ("support_tickets", "user_id", "ALTER TABLE support_tickets ADD COLUMN user_id TEXT"),
            ("support_tickets", "user_email", "ALTER TABLE support_tickets ADD COLUMN user_email TEXT"),
            ("support_tickets", "user_name", "ALTER TABLE support_tickets ADD COLUMN user_name TEXT"),
        ]
        for table, col, sql in alter_stmts:
            cur.execute(f"PRAGMA table_info({table})")
            cols = {row[1] for row in cur.fetchall()}
            if col not in cols:
                cur.execute(sql)

    # --- Users ---
    def create_user(
        self,
        *,
        user_id: str,
        email: str,
        name: str,
        password_hash: str,
        role: str = "user",
        consent_152fz: bool = True,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                INSERT INTO users (id, email, name, password_hash, role, consent_152fz, created_at)
                VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
                """,
                (user_id, email.lower(), name, password_hash, role, 1 if consent_152fz else 0, now),
            )
        return self.get_user_by_id(user_id)  # type: ignore[return-value]

    def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT * FROM users WHERE email = {ph}", (email.lower(),))
            row = cur.fetchone()
            return self._row_to_user(dict(row)) if row else None

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT * FROM users WHERE id = {ph}", (user_id,))
            row = cur.fetchone()
            return self._row_to_user(dict(row)) if row else None

    def delete_user_account_data(self, user_id: str) -> tuple[list[str], list[str]]:
        """Deletes all user data per 152-FZ and returns (item_ids, job_work_dirs) for file cleanup."""
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT id FROM album_items WHERE user_id = {ph}", (user_id,))
            item_ids = [str(r[0]) for r in cur.fetchall()]

            cur.execute(f"SELECT work_dir FROM reconstruction_jobs WHERE user_id = {ph}", (user_id,))
            work_dirs = [str(r[0]) for r in cur.fetchall()]

            cur.execute(f"DELETE FROM support_tickets WHERE user_id = {ph}", (user_id,))
            cur.execute(f"DELETE FROM reconstruction_jobs WHERE user_id = {ph}", (user_id,))
            cur.execute(f"DELETE FROM album_items WHERE user_id = {ph}", (user_id,))
            cur.execute(f"DELETE FROM users WHERE id = {ph}", (user_id,))
        return item_ids, work_dirs

    # --- Album Items ---
    def upsert_item(
        self,
        *,
        item_id: str,
        user_id: str | None = None,
        title: str,
        note: str,
        accent_hex: str,
        source: str,
        status: str,
        glb_url: str | None = None,
        cover_url: str | None = None,
        views: list[dict[str, Any]] | None = None,
        job_id: str | None = None,
        quality_issues: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        issues_json = json.dumps(quality_issues or [], ensure_ascii=False)
        views_json = json.dumps(views or [], ensure_ascii=False)
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT id FROM album_items WHERE id = {ph}", (item_id,))
            existing = cur.fetchone()
            if existing:
                cur.execute(
                    f"""
                    UPDATE album_items
                    SET user_id = COALESCE({ph}, user_id),
                        title = {ph}, note = {ph}, accent_hex = {ph}, source = {ph},
                        status = {ph}, glb_url = COALESCE({ph}, glb_url),
                        cover_url = COALESCE({ph}, cover_url),
                        views_json = CASE WHEN {ph} != '[]' THEN {ph} ELSE views_json END,
                        job_id = COALESCE({ph}, job_id),
                        quality_issues_json = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (
                        user_id,
                        title,
                        note,
                        accent_hex,
                        source,
                        status,
                        glb_url,
                        cover_url,
                        views_json,
                        views_json,
                        job_id,
                        issues_json,
                        now,
                        item_id,
                    ),
                )
            else:
                cur.execute(
                    f"""
                    INSERT INTO album_items
                    (id, user_id, title, note, accent_hex, source, status, glb_url, cover_url, views_json, job_id, quality_issues_json, created_at, updated_at)
                    VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
                    """,
                    (
                        item_id,
                        user_id,
                        title,
                        note,
                        accent_hex,
                        source,
                        status,
                        glb_url,
                        cover_url,
                        views_json,
                        job_id,
                        issues_json,
                        now,
                        now,
                    ),
                )
        return self.get_item(item_id)  # type: ignore[return-value]

    def get_item(self, item_id: str) -> dict[str, Any] | None:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT * FROM album_items WHERE id = {ph}", (item_id,))
            row = cur.fetchone()
            return self._row_to_item(dict(row)) if row else None

    def list_items(self, user_id: str | None = None) -> list[dict[str, Any]]:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            if user_id:
                cur.execute(
                    f"SELECT * FROM album_items WHERE user_id = {ph} ORDER BY created_at DESC",
                    (user_id,),
                )
            else:
                cur.execute("SELECT * FROM album_items WHERE user_id IS NULL ORDER BY created_at DESC")
            return [self._row_to_item(dict(r)) for r in cur.fetchall()]

    def update_item_metadata(
        self,
        item_id: str,
        *,
        title: str | None = None,
        note: str | None = None,
        accent_hex: str | None = None,
        user_id: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self.get_item(item_id)
        if not existing:
            return None
        if existing.get("user_id") and user_id and existing["user_id"] != user_id:
            return None
        ph = self._ph()
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                UPDATE album_items
                SET title = {ph}, note = {ph}, accent_hex = {ph}, updated_at = {ph}
                WHERE id = {ph}
                """,
                (
                    title if title is not None else existing["title"],
                    note if note is not None else existing["note"],
                    accent_hex if accent_hex is not None else existing["accent_hex"],
                    now,
                    item_id,
                ),
            )
        return self.get_item(item_id)

    def update_item_pipeline_result(
        self,
        item_id: str,
        *,
        status: str,
        glb_url: str | None = None,
        cover_url: str | None = None,
        views: list[dict[str, Any]] | None = None,
        quality_issues: list[dict[str, Any]] | None = None,
    ) -> None:
        ph = self._ph()
        now = utc_now_iso()
        issues_json = json.dumps(quality_issues or [], ensure_ascii=False)
        views_json = json.dumps(views, ensure_ascii=False) if views is not None else None
        with self._connect() as conn:
            cur = conn.cursor()
            if views_json is not None:
                cur.execute(
                    f"""
                    UPDATE album_items
                    SET status = {ph}, glb_url = COALESCE({ph}, glb_url),
                        cover_url = COALESCE({ph}, cover_url),
                        views_json = {ph},
                        quality_issues_json = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (status, glb_url, cover_url, views_json, issues_json, now, item_id),
                )
            else:
                cur.execute(
                    f"""
                    UPDATE album_items
                    SET status = {ph}, glb_url = COALESCE({ph}, glb_url),
                        cover_url = COALESCE({ph}, cover_url),
                        quality_issues_json = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (status, glb_url, cover_url, issues_json, now, item_id),
                )

    def delete_item(self, item_id: str, user_id: str | None = None) -> bool:
        existing = self.get_item(item_id)
        if not existing:
            return False
        if existing.get("user_id") and user_id and existing["user_id"] != user_id:
            return False
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"DELETE FROM album_items WHERE id = {ph}", (item_id,))
            return cur.rowcount > 0

    # --- Jobs ---
    def create_job(
        self,
        *,
        job_id: str,
        item_id: str,
        work_dir: str,
        queue_position: int,
        user_id: str | None = None,
        quality_preset: str = "standard",
    ) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                INSERT INTO reconstruction_jobs
                (id, user_id, item_id, stage, progress, queue_position, stage_label, quality_preset, glb_url, cutout_urls_json, issues_json, error_message, work_dir, created_at, updated_at)
                VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, NULL, '[]', '[]', NULL, {ph}, {ph}, {ph})
                """,
                (
                    job_id,
                    user_id,
                    item_id,
                    "queued",
                    5,
                    queue_position,
                    "Задание в однопоточной очереди (1 GPU)...",
                    quality_preset,
                    work_dir,
                    now,
                    now,
                ),
            )
        return self.get_job(job_id)  # type: ignore[return-value]

    def update_job(
        self,
        job_id: str,
        *,
        stage: str,
        progress: int,
        stage_label: str,
        queue_position: int = 0,
        glb_url: str | None = None,
        cutout_urls: list[str] | None = None,
        issues: list[dict[str, Any]] | None = None,
        error_message: str | None = None,
    ) -> None:
        now = utc_now_iso()
        ph = self._ph()
        issues_json = json.dumps(issues or [], ensure_ascii=False)
        cutouts_json = json.dumps(cutout_urls, ensure_ascii=False) if cutout_urls is not None else None
        with self._connect() as conn:
            cur = conn.cursor()
            if cutouts_json is not None:
                cur.execute(
                    f"""
                    UPDATE reconstruction_jobs
                    SET stage = {ph}, progress = {ph}, queue_position = {ph}, stage_label = {ph},
                        glb_url = COALESCE({ph}, glb_url), cutout_urls_json = {ph},
                        issues_json = {ph}, error_message = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (
                        stage,
                        progress,
                        queue_position,
                        stage_label,
                        glb_url,
                        cutouts_json,
                        issues_json,
                        error_message,
                        now,
                        job_id,
                    ),
                )
            else:
                cur.execute(
                    f"""
                    UPDATE reconstruction_jobs
                    SET stage = {ph}, progress = {ph}, queue_position = {ph}, stage_label = {ph},
                        glb_url = COALESCE({ph}, glb_url), issues_json = {ph},
                        error_message = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (
                        stage,
                        progress,
                        queue_position,
                        stage_label,
                        glb_url,
                        issues_json,
                        error_message,
                        now,
                        job_id,
                    ),
                )

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT * FROM reconstruction_jobs WHERE id = {ph}", (job_id,))
            row = cur.fetchone()
            return self._row_to_job(dict(row)) if row else None

    def list_unfinished_jobs(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT * FROM reconstruction_jobs
                WHERE stage IN ('queued', 'extracting_frames', 'filtering_quality', 'reconstructing', 'optimizing_glb')
                ORDER BY created_at ASC
                """
            )
            return [self._row_to_job(dict(r)) for r in cur.fetchall()]

    # --- Support Tickets ---
    def create_support_ticket(
        self,
        *,
        ticket_id: str,
        subject: str,
        category: str,
        message: str,
        item_id: str | None,
        item_title: str | None,
        user_id: str | None = None,
        user_email: str | None = None,
        user_name: str | None = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        auto_response = (
            "Обращение зарегистрировано системой «3D-Альбом» (IDEF0 A6) и передано специалисту технической поддержки."
        )
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                INSERT INTO support_tickets
                (id, user_id, user_email, user_name, subject, category, message, item_id, item_title, status, response, created_at, updated_at)
                VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
                """,
                (
                    ticket_id,
                    user_id,
                    user_email,
                    user_name,
                    subject,
                    category,
                    message,
                    item_id,
                    item_title,
                    "open",
                    auto_response,
                    now,
                    now,
                ),
            )
        return self.get_support_ticket(ticket_id)  # type: ignore[return-value]

    def get_support_ticket(self, ticket_id: str) -> dict[str, Any] | None:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT * FROM support_tickets WHERE id = {ph}", (ticket_id,))
            row = cur.fetchone()
            return dict(row) if row else None

    def list_support_tickets(
        self,
        *,
        user_id: str | None = None,
        include_all: bool = False,
    ) -> list[dict[str, Any]]:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            if include_all:
                cur.execute("SELECT * FROM support_tickets ORDER BY created_at DESC")
            elif user_id:
                cur.execute(
                    f"SELECT * FROM support_tickets WHERE user_id = {ph} ORDER BY created_at DESC",
                    (user_id,),
                )
            else:
                cur.execute("SELECT * FROM support_tickets WHERE user_id IS NULL ORDER BY created_at DESC")
            return [dict(r) for r in cur.fetchall()]

    def update_support_ticket(
        self,
        ticket_id: str,
        *,
        status: str | None = None,
        response: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self.get_support_ticket(ticket_id)
        if not existing:
            return None
        ph = self._ph()
        now = utc_now_iso()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                UPDATE support_tickets
                SET status = {ph}, response = {ph}, updated_at = {ph}
                WHERE id = {ph}
                """,
                (
                    status if status is not None else existing["status"],
                    response if response is not None else existing["response"],
                    now,
                    ticket_id,
                ),
            )
        return self.get_support_ticket(ticket_id)

    @staticmethod
    def _row_to_user(row: dict[str, Any]) -> dict[str, Any]:
        row["consent_152fz"] = bool(row.get("consent_152fz", 1))
        return row

    @staticmethod
    def _row_to_item(row: dict[str, Any]) -> dict[str, Any]:
        row["quality_issues"] = json.loads(row.pop("quality_issues_json", "[]") or "[]")
        row["views"] = json.loads(row.pop("views_json", "[]") or "[]")
        return row

    @staticmethod
    def _row_to_job(row: dict[str, Any]) -> dict[str, Any]:
        row["issues"] = json.loads(row.pop("issues_json", "[]") or "[]")
        row["cutout_urls"] = json.loads(row.pop("cutout_urls_json", "[]") or "[]")
        return row
