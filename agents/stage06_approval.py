"""Stage 06 (Part 1): Telegram Approval Desk & Feedback Fixer."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import httpx

from agents.db import DatabaseClient


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _default_telegram_send(payload: dict[str, Any], mp4_path: str = "") -> dict[str, Any]:
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat_id = os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        return {"ok": False, "skipped": True, "reason": "Missing Telegram credentials"}
    video_file = Path(mp4_path) if mp4_path else None
    if video_file and video_file.exists():
        with video_file.open("rb") as fh:
            resp = httpx.post(
                f"https://api.telegram.org/bot{token}/sendVideo",
                data={
                    "chat_id": chat_id,
                    "caption": payload["text"],
                    "reply_markup": json.dumps(payload["reply_markup"]),
                },
                files={"video": (video_file.name, fh, "video/mp4")},
                timeout=60.0,
            )
        resp.raise_for_status()
        return resp.json()
    resp = httpx.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        json={"chat_id": chat_id, **payload},
        timeout=15.0,
    )
    resp.raise_for_status()
    return resp.json()


def send_for_approval(
    db: DatabaseClient,
    render_pkg: dict[str, Any],
    telegram_fn: Callable[[dict[str, Any]], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Agent 1 (Approval Desk): Persists pending_approval and sends 1-tap Telegram controls."""
    render_id = render_pkg["render_id"]
    slug = render_pkg.get("slug", render_id)
    mp4_path = render_pkg.get("mp4_path", "")
    thumb_path = render_pkg.get("thumbnail_path", "")
    risk = render_pkg.get("fact_check", {}).get("risk_level", "low")

    db.execute(
        """INSERT OR REPLACE INTO renders
           (render_id, slug, status, mp4_path, thumbnail_path, fact_risk, feedback, updated_at)
           VALUES (?, ?, 'pending_approval', ?, ?, ?, NULL, ?)""",
        (render_id, slug, mp4_path, thumb_path, risk, _utc_now()),
    )

    payload = {
        "text": f"New Reel ready: {slug}\nFact-Check Risk: {risk}\nFile: {mp4_path}",
        "reply_markup": {
            "inline_keyboard": [
                [
                    {"text": "Approve", "callback_data": f"approve:{render_id}"},
                    {"text": "Reject", "callback_data": f"reject:{render_id}"},
                ]
            ]
        },
    }
    fn = telegram_fn or (lambda p: _default_telegram_send(p, mp4_path))
    return {"render_id": render_id, "telegram": fn(payload)}


def handle_approval_action(
    db: DatabaseClient,
    render_id: str,
    action: str,
    feedback: str | None = None,
    knowledge_dir: Path | None = None,
) -> dict[str, Any]:
    """Agent 2 (Feedback Fixer): Idempotently handles Approve/Reject and Safeguard #1 pause."""
    act = action.lower().strip()
    if act == "approve":
        transitioned = db.transition_render_status(render_id, "pending_approval", "approved")
        return {"render_id": render_id, "action": "approve", "transitioned": transitioned}

    if act == "reject":
        transitioned = db.transition_render_status(
            render_id, "pending_approval", "rejected", feedback=feedback or "No reason given"
        )
        if transitioned:
            db.set_pause_state(True, "rejected")
            if knowledge_dir is not None:
                log_file = knowledge_dir / "approvals" / "02-rejection-log.md"
                log_file.parent.mkdir(parents=True, exist_ok=True)
                existing = log_file.read_text(encoding="utf-8") if log_file.exists() else ""
                log_file.write_text(
                    existing + f"\n- [{_utc_now()}] {render_id}: {feedback or 'Rejected'}\n",
                    encoding="utf-8",
                )
        return {
            "render_id": render_id,
            "action": "reject",
            "transitioned": transitioned,
            "reroute_stage": "stage03",
        }

    raise ValueError(f"Unsupported approval action: {action}")
