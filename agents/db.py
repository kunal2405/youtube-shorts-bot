"""SQLite and Turso libSQL persistence + global context loader."""

from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class DatabaseClient:
    """Unified SQLite (local) and Turso libSQL (HTTP) database client."""

    def __init__(
        self,
        url: str | None = None,
        auth_token: str | None = None,
        local_path: str | None = None,
    ) -> None:
        self.url = url or os.environ.get("TURSO_DATABASE_URL")
        self.auth_token = auth_token or os.environ.get("TURSO_AUTH_TOKEN")
        self.local_path = local_path or os.environ.get("LOCAL_DB_PATH", ":memory:")
        self._conn: sqlite3.Connection | None = None
        if not self.url:
            self._conn = sqlite3.connect(self.local_path, check_same_thread=False)
            self._conn.row_factory = sqlite3.Row

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        """Execute a SQL statement against local SQLite or Turso HTTP API."""
        if self._conn is not None:
            cur = self._conn.execute(sql, params)
            self._conn.commit()
            if cur.description is None:
                return []
            cols = [d[0] for d in cur.description]
            return [dict(zip(cols, row)) for row in cur.fetchall()]

        assert self.url is not None
        http_url = self.url.replace("libsql://", "https://").rstrip("/") + "/v2/pipeline"
        args = [_to_turso_arg(p) for p in params]
        payload = {
            "requests": [
                {"type": "execute", "stmt": {"sql": sql, "args": args}},
                {"type": "close"},
            ]
        }
        headers = {"Content-Type": "application/json"}
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"
        resp = httpx.post(http_url, json=payload, headers=headers, timeout=15.0)
        resp.raise_for_status()
        data = resp.json()
        result = data["results"][0]["response"]["result"]
        cols = [c["name"] for c in result.get("cols", [])]
        rows: list[dict[str, Any]] = []
        for raw_row in result.get("rows", []):
            vals = [cell.get("value") for cell in raw_row]
            rows.append(dict(zip(cols, vals)))
        return rows

    def init_schemas(self) -> None:
        """Create niche, trends, questions, analytics, renders, and pipeline_state tables."""
        statements = [
            """CREATE TABLE IF NOT EXISTS niche_topics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                topic TEXT UNIQUE NOT NULL,
                source TEXT NOT NULL,
                score REAL NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS trends (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                topic TEXT UNIQUE NOT NULL,
                spike_ratio REAL NOT NULL DEFAULT 1.0,
                source TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS questions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question TEXT UNIQUE NOT NULL,
                subreddit TEXT,
                upvotes INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS analytics (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                render_id TEXT NOT NULL,
                platform TEXT NOT NULL,
                views INTEGER NOT NULL DEFAULT 0,
                median_views INTEGER NOT NULL DEFAULT 0,
                hook_type TEXT,
                recorded_at TEXT NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS renders (
                render_id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                status TEXT NOT NULL,
                mp4_path TEXT,
                thumbnail_path TEXT,
                fact_risk TEXT,
                feedback TEXT,
                updated_at TEXT NOT NULL
            )""",
            """CREATE TABLE IF NOT EXISTS pipeline_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                paused INTEGER NOT NULL DEFAULT 0,
                reason TEXT,
                updated_at TEXT NOT NULL
            )""",
        ]
        for stmt in statements:
            self.execute(stmt)
        self.execute(
            "INSERT OR IGNORE INTO pipeline_state (id, paused, reason, updated_at) VALUES (1, 0, NULL, ?)",
            (_utc_now(),),
        )

    def get_pause_state(self) -> dict[str, Any]:
        """Return current loop pause status."""
        rows = self.execute("SELECT paused, reason, updated_at FROM pipeline_state WHERE id = 1")
        if not rows:
            return {"paused": False, "reason": None, "updated_at": _utc_now()}
        row = rows[0]
        return {
            "paused": bool(int(row["paused"])),
            "reason": row["reason"],
            "updated_at": row["updated_at"],
        }

    def set_pause_state(self, paused: bool, reason: str | None = None) -> None:
        """Update loop pause flag and reason."""
        self.execute(
            "UPDATE pipeline_state SET paused = ?, reason = ?, updated_at = ? WHERE id = 1",
            (1 if paused else 0, reason, _utc_now()),
        )

    def transition_render_status(
        self,
        render_id: str,
        expected_status: str,
        new_status: str,
        feedback: str | None = None,
    ) -> bool:
        """Atomically transition render status if it matches expected_status."""
        rows = self.execute(
            "SELECT status FROM renders WHERE render_id = ?",
            (render_id,),
        )
        if not rows or rows[0]["status"] != expected_status:
            return False
        self.execute(
            "UPDATE renders SET status = ?, feedback = COALESCE(?, feedback), updated_at = ? WHERE render_id = ? AND status = ?",
            (new_status, feedback, _utc_now(), render_id, expected_status),
        )
        return True


def _to_turso_arg(value: Any) -> dict[str, Any]:
    if value is None:
        return {"type": "null"}
    if isinstance(value, bool):
        return {"type": "integer", "value": "1" if value else "0"}
    if isinstance(value, int):
        return {"type": "integer", "value": str(value)}
    if isinstance(value, float):
        return {"type": "float", "value": value}
    return {"type": "text", "value": str(value)}


def load_global_context(root: Path) -> dict[str, Any]:
    """Load business_info, voice_profile, competitors, and all 30 knowledge/ files."""
    business_info = json.loads((root / "config" / "business_info.json").read_text(encoding="utf-8"))
    voice_profile = json.loads((root / "config" / "voice_profile.json").read_text(encoding="utf-8"))
    competitors_path = root / "config" / "competitors.json"
    competitors = (
        json.loads(competitors_path.read_text(encoding="utf-8"))
        if competitors_path.exists()
        else {"channels": []}
    )
    knowledge_dir = root / "knowledge"
    knowledge_files: dict[str, str] = {}
    if knowledge_dir.exists():
        for file_path in sorted(knowledge_dir.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(knowledge_dir).as_posix()
                knowledge_files[rel] = file_path.read_text(encoding="utf-8")

    return {
        "business_info": business_info,
        "voice_profile": voice_profile,
        "competitors": competitors,
        "knowledge_files": knowledge_files,
    }
