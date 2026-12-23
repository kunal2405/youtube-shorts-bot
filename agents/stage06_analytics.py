"""Stage 06 (Part 3): Analytics Loop & Safeguards #2 / #4."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from agents.db import DatabaseClient


ANGRY_KEYWORDS = ("scam", "fraud", "fake", "liar", "terrible", "misleading", "report")


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def run_analytics_loop(
    db: DatabaseClient,
    metrics: list[dict[str, Any]],
    comments: list[str],
    feedback_path: Path,
) -> dict[str, Any]:
    """Agent 5 (Analytics Loop): Logs performance, updates hook weights, checks Safeguards #2 & #4."""
    viral_alert = False
    angry_alert = False

    feedback = json.loads(feedback_path.read_text(encoding="utf-8")) if feedback_path.exists() else {}
    weights = feedback.setdefault("hook_weights", {})

    for m in metrics:
        views = int(m.get("views", 0))
        median = max(1, int(m.get("median_views", 1)))
        hook_type = str(m.get("hook_type", "story_open"))
        db.execute(
            "INSERT INTO analytics (render_id, platform, views, median_views, hook_type, recorded_at) VALUES (?, ?, ?, ?, ?, ?)",
            (m.get("render_id", "unknown"), m.get("platform", "youtube"), views, median, hook_type, _utc_now()),
        )
        if views >= 3 * median:
            viral_alert = True
            weights[hook_type] = round(float(weights.get(hook_type, 1.0)) + 0.15, 2)

    angry_hits = [c for c in comments if any(k in c.lower() for k in ANGRY_KEYWORDS)]
    if angry_hits:
        angry_alert = True
        db.set_pause_state(True, "angry_comment")
    elif viral_alert:
        db.set_pause_state(True, "viral_post")

    feedback_path.write_text(json.dumps(feedback, indent=2), encoding="utf-8")
    return {"viral_alert": viral_alert, "angry_alert": angry_alert, "hook_weights": weights}
