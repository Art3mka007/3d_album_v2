from __future__ import annotations

import json
import smtplib
import threading
import urllib.request
from email.message import EmailMessage
from typing import Any

from .config import Settings


def dispatch_support_notifications(ticket: dict[str, Any], settings: Settings) -> None:
    """
    Sends non-blocking email (SMTP) and/or Telegram notification when a support ticket arrives.
    Does nothing if notification credentials are not configured in `.env`.
    """
    has_email = bool(settings.smtp_host and settings.smtp_user and settings.smtp_password and settings.support_notify_email)
    has_tg = bool(settings.telegram_bot_token and settings.telegram_chat_id)
    if not has_email and not has_tg:
        return

    def _send() -> None:
        if has_email:
            try:
                _send_smtp_email(ticket, settings)
            except Exception:
                pass
        if has_tg:
            try:
                _send_telegram_message(ticket, settings)
            except Exception:
                pass

    threading.Thread(target=_send, name="support-notifier", daemon=True).start()


def _send_smtp_email(ticket: dict[str, Any], settings: Settings) -> None:
    msg = EmailMessage()
    msg["Subject"] = f"[3D-Альбом Поддержка] {ticket.get('subject', 'Новое обращение')}"
    msg["From"] = settings.smtp_user
    msg["To"] = settings.support_notify_email

    body_lines = [
        f"Обращение #{ticket.get('id')}",
        f"Категория: {ticket.get('category')}",
        f"Пользователь: {ticket.get('user_name') or 'Гость'} ({ticket.get('user_email') or 'без email'})",
        f"Объект: {ticket.get('item_title') or 'не указан'}",
        "",
        "Текст обращения:",
        str(ticket.get("message", "")),
    ]
    msg.set_content("\n".join(body_lines))

    if settings.smtp_port == 465:
        with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=10) as srv:
            srv.login(settings.smtp_user, settings.smtp_password)
            srv.send_message(msg)
    else:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as srv:
            srv.starttls()
            srv.login(settings.smtp_user, settings.smtp_password)
            srv.send_message(msg)


def _send_telegram_message(ticket: dict[str, Any], settings: Settings) -> None:
    text = (
        f"📩 Новое обращение в поддержку 3D-Альбома\n"
        f"ID: {ticket.get('id')}\n"
        f"Тема: {ticket.get('subject')}\n"
        f"Категория: {ticket.get('category')}\n"
        f"От: {ticket.get('user_name') or 'Гость'} ({ticket.get('user_email') or '-'})\n"
        f"Объект: {ticket.get('item_title') or 'не указан'}\n\n"
        f"{ticket.get('message')}"
    )
    url = f"https://api.telegram.org/bot{settings.telegram_bot_token}/sendMessage"
    payload = json.dumps({"chat_id": settings.telegram_chat_id, "text": text}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8):
        pass
