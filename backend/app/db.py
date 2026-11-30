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
                CREATE TABLE IF NOT EXISTS album_items (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    accent_hex TEXT NOT NULL DEFAULT '#D96B43',
                    source TEXT NOT NULL DEFAULT 'camera',
                    status TEXT NOT NULL DEFAULT 'processing',
                    glb_url TEXT,
                    cover_url TEXT,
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
                    item_id TEXT NOT NULL,
                    stage TEXT NOT NULL,
                    progress INTEGER NOT NULL DEFAULT 0,
                    queue_position INTEGER NOT NULL DEFAULT 0,
                    stage_label TEXT NOT NULL DEFAULT '',
                    glb_url TEXT,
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

    def upsert_item(
        self,
        *,
        item_id: str,
        title: str,
        note: str,
        accent_hex: str,
        source: str,
        status: str,
        glb_url: str | None = None,
        cover_url: str | None = None,
        job_id: str | None = None,
        quality_issues: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        issues_json = json.dumps(quality_issues or [], ensure_ascii=False)
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"SELECT id, created_at FROM album_items WHERE id = {ph}", (item_id,))
            existing = cur.fetchone()
            if existing:
                cur.execute(
                    f"""
                    UPDATE album_items
                    SET title = {ph}, note = {ph}, accent_hex = {ph}, source = {ph},
                        status = {ph}, glb_url = COALESCE({ph}, glb_url),
                        cover_url = COALESCE({ph}, cover_url),
                        job_id = COALESCE({ph}, job_id),
                        quality_issues_json = {ph}, updated_at = {ph}
                    WHERE id = {ph}
                    """,
                    (
                        title,
                        note,
                        accent_hex,
                        source,
                        status,
                        glb_url,
                        cover_url,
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
                    (id, title, note, accent_hex, source, status, glb_url, cover_url, job_id, quality_issues_json, created_at, updated_at)
                    VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
                    """,
                    (
                        item_id,
                        title,
                        note,
                        accent_hex,
                        source,
                        status,
                        glb_url,
                        cover_url,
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

    def list_items(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute("SELECT * FROM album_items ORDER BY created_at DESC")
            return [self._row_to_item(dict(r)) for r in cur.fetchall()]

    def update_item_metadata(
        self,
        item_id: str,
        *,
        title: str | None = None,
        note: str | None = None,
        accent_hex: str | None = None,
    ) -> dict[str, Any] | None:
        existing = self.get_item(item_id)
        if not existing:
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
        quality_issues: list[dict[str, Any]] | None = None,
    ) -> None:
        ph = self._ph()
        now = utc_now_iso()
        issues_json = json.dumps(quality_issues or [], ensure_ascii=False)
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                UPDATE album_items
                SET status = {ph}, glb_url = COALESCE({ph}, glb_url),
                    quality_issues_json = {ph}, updated_at = {ph}
                WHERE id = {ph}
                """,
                (status, glb_url, issues_json, now, item_id),
            )

    def delete_item(self, item_id: str) -> bool:
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(f"DELETE FROM album_items WHERE id = {ph}", (item_id,))
            return cur.rowcount > 0

    def create_job(self, *, job_id: str, item_id: str, work_dir: str, queue_position: int) -> dict[str, Any]:
        now = utc_now_iso()
        ph = self._ph()
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute(
                f"""
                INSERT INTO reconstruction_jobs
                (id, item_id, stage, progress, queue_position, stage_label, glb_url, issues_json, error_message, work_dir, created_at, updated_at)
                VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, NULL, '[]', NULL, {ph}, {ph}, {ph})
                """,
                (
                    job_id,
                    item_id,
                    "queued",
                    5,
                    queue_position,
                    "Задание в однопоточной очереди (1 GPU)...",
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
        issues: list[dict[str, Any]] | None = None,
        error_message: str | None = None,
    ) -> None:
        now = utc_now_iso()
        ph = self._ph()
        issues_json = json.dumps(issues or [], ensure_ascii=False)
        with self._connect() as conn:
            cur = conn.cursor()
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

    def create_support_ticket(
        self,
        *,
        ticket_id: str,
        subject: str,
        category: str,
        message: str,
        item_id: str | None,
        item_title: str | None,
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
                (id, subject, category, message, item_id, item_title, status, response, created_at, updated_at)
                VALUES ({ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph}, {ph})
                """,
                (
                    ticket_id,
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

    def list_support_tickets(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            cur = conn.cursor()
            cur.execute("SELECT * FROM support_tickets ORDER BY created_at DESC")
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
    def _row_to_item(row: dict[str, Any]) -> dict[str, Any]:
        row["quality_issues"] = json.loads(row.pop("quality_issues_json", "[]") or "[]")
        return row

    @staticmethod
    def _row_to_job(row: dict[str, Any]) -> dict[str, Any]:
        row["issues"] = json.loads(row.pop("issues_json", "[]") or "[]")
        return row
