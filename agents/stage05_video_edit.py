"""Stage 05: Video Editor (5 agents — HyperFrames + FFmpeg)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Callable


def cut_agent(mp4_path: str) -> dict[str, Any]:
    """Agent 1: Silence-trimming filter specification for tight pacing."""
    return {"mp4_path": mp4_path, "silence_threshold_db": -35, "min_silence_sec": 0.35}


def caption_agent(script_pkg: dict[str, Any]) -> dict[str, Any]:
    """Agent 2: Word-level .vtt caption styling config."""
    return {"style": "bold_word_highlight", "safe_bottom_px": 320, "slug": script_pkg.get("slug")}


def motion_agent(script_pkg: dict[str, Any]) -> dict[str, Any]:
    """Agent 3: Ken Burns pan/zoom and card transition config."""
    return {"ken_burns_zoom": 1.08, "scene_count": len(script_pkg.get("scenes", []))}


def sound_agent() -> dict[str, Any]:
    """Agent 4: Voiceover normalization (-14 LUFS) + BGM ducking config."""
    return {"target_lufs": -14, "bgm_duck_db": -16}


def thumbnail_agent(mp4_path: str, png_path: str) -> str:
    """Agent 5: Extracts a 1080x1920 cover frame PNG via FFmpeg if file exists."""
    if Path(mp4_path).exists():
        subprocess.run(
            ["ffmpeg", "-y", "-i", mp4_path, "-ss", "00:00:01", "-vframes", "1", png_path],
            check=False,
            capture_output=True,
        )
    return png_path


def _default_render(slug: str) -> tuple[str, str]:
    subprocess.run(
        ["bun", "scripts/pipeline.mjs", "--limit=1", "--format=short", "--quality=looks"],
        check=True,
    )
    mp4 = f"renders/{slug}.mp4"
    png = f"renders/{slug}.png"
    thumbnail_agent(mp4, png)
    return mp4, png


def run_stage_05(
    script_pkg: dict[str, Any],
    queue_path: Path,
    render_fn: Callable[[str], tuple[str, str]] | None = None,
) -> dict[str, Any]:
    """Run all 5 Stage 05 Video Editor agents and return MP4 + thumbnail paths."""
    slug = script_pkg.get("slug", "finance-story")
    queue = json.loads(queue_path.read_text(encoding="utf-8"))
    items = [it for it in queue.get("items", []) if it.get("slug") != slug]
    items.append({
        "slug": slug,
        "status": "pending",
        "hook_type": script_pkg.get("hook_type", "story_open"),
        "category": script_pkg.get("category", "FINANCE STORY"),
        "hook": script_pkg.get("hook", ""),
        "subhook": script_pkg.get("subhook", ""),
        "beat_1_num": "01",
        "beat_1_title": script_pkg.get("beat_1_title", "The Trap"),
        "beat_1_body": script_pkg.get("beat_1_body", ""),
        "beat_2_num": "02",
        "beat_2_title": script_pkg.get("beat_2_title", "The Rule"),
        "beat_2_body": script_pkg.get("beat_2_body", ""),
        "beat_3_num": "03",
        "beat_3_title": script_pkg.get("beat_3_title", "The Move"),
        "beat_3_body": script_pkg.get("beat_3_body", ""),
        "cta_title": script_pkg.get("cta_title", "Follow for more"),
        "cta_body": script_pkg.get("cta_body", "Daily illustrated money rules"),
        "accent": "#38bdf8",
        "accent2": "#22c55e",
        "voice": script_pkg.get("voice_config", {}).get("voice", "en-US-AndrewNeural"),
    })
    queue["items"] = items
    queue_path.write_text(json.dumps(queue, indent=2), encoding="utf-8")

    fn = render_fn or _default_render
    mp4_path, thumb_path = fn(slug)
    return {
        "slug": slug,
        "mp4_path": mp4_path,
        "thumbnail_path": thumb_path,
        "cut": cut_agent(mp4_path),
        "captions": caption_agent(script_pkg),
        "motion": motion_agent(script_pkg),
        "sound": sound_agent(),
    }
