"""Central Social Media Management Agent orchestrating Stages 01-06."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from agents.db import DatabaseClient, load_global_context
from agents.stage01_researcher import run_stage_01
from agents.stage02_competitor import run_stage_02
from agents.stage03_script import run_stage_03
from agents.stage04_video_gen import run_stage_04
from agents.stage05_video_edit import run_stage_05
from agents.stage06_analytics import run_analytics_loop
from agents.stage06_approval import send_for_approval
from agents.stage06_publish import run_publish


def run_pipeline(
    mode: str,
    db: DatabaseClient,
    root: Path = Path("."),
    render_id: str | None = None,
) -> dict[str, Any]:
    """Run 'generate', 'publish', or 'analytics' mode with pause-safeguard enforcement."""
    pause = db.get_pause_state()
    if pause["paused"] and mode in {"generate", "publish"}:
        return {"status": "paused", "reason": pause["reason"]}

    context = load_global_context(root)

    if mode == "generate":
        ranked = run_stage_01(db, context)
        if not ranked:
            return {"status": "no_topics"}
        competitor_ids = [c["channel_id"] for c in context["competitors"].get("channels", [])]
        comp = run_stage_02(db, competitor_ids)
        script_res = run_stage_03(db, ranked[0], comp["decoded_format"], context)
        if not script_res["approved_for_render"]:
            return {"status": "paused", "reason": "risky_claim", "fact_check": script_res["fact_check"]}
        vid_pkg = run_stage_04(script_res["script"], root / "assets" / "scenes", context.get("voice_profile"))
        edit_res = run_stage_05(vid_pkg, root / "queue" / "topics.json")
        rid = edit_res["slug"]
        approval = send_for_approval(db, {**edit_res, "render_id": rid, "fact_check": script_res["fact_check"]})
        return {"status": "pending_approval", "render_id": rid, "approval": approval}

    if mode == "publish":
        rows = db.execute("SELECT * FROM renders WHERE render_id = ? AND status = 'approved'", (render_id,))
        if not rows:
            return {"status": "not_approved"}
        pub = run_publish(db, rows[0])
        db.transition_render_status(str(render_id), "approved", "published")
        return {"status": "published", "results": pub}

    if mode == "analytics":
        out = run_analytics_loop(db, [], [], root / "queue" / "feedback.json")
        return {"status": "ok", "analytics": out}

    raise ValueError(f"Unknown mode: {mode}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="30-Agent Social Media Orchestrator")
    parser.add_argument("--mode", choices=["generate", "publish", "analytics"], required=True)
    parser.add_argument("--render-id", default=None)
    args = parser.parse_args(argv)

    db = DatabaseClient()
    db.init_schemas()
    result = run_pipeline(args.mode, db, render_id=args.render_id)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
