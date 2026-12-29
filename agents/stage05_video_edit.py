"""Stage 05: Video Editor (5 agents — Storybook HyperFrames + FFmpeg)."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Callable


def cut_agent(mp4_path: str) -> dict[str, Any]:
    """Agent 1: Scene-cut pacing specification."""
    return {"mp4_path": mp4_path, "scene_pacing": "2.5s-5s"}


def caption_agent(script_pkg: dict[str, Any]) -> dict[str, Any]:
    """Agent 2: Ripped-paper lower-third caption spec with red keyword highlight."""
    return {"style": "ripped_paper_anton_red_highlight", "slug": script_pkg.get("slug")}


def motion_agent(script_pkg: dict[str, Any]) -> dict[str, Any]:
    """Agent 3: Ken Burns pan/zoom, spring caption pop, and paper-grain overlay config."""
    return {
        "ken_burns_zoom": 1.09,
        "paper_grain": True,
        "caption_spring_pop": True,
        "animation_skill": "animation-picker",
        "scene_count": len(script_pkg.get("scenes", [])),
    }


def sound_agent() -> dict[str, Any]:
    """Agent 4: Voiceover normalization (-14 LUFS) config."""
    return {"target_lufs": -14}


def thumbnail_agent(mp4_path: str, png_path: str) -> str:
    """Agent 5: Extracts a 1080x1920 cover frame PNG via FFmpeg if MP4 exists."""
    if Path(mp4_path).exists():
        subprocess.run(
            ["ffmpeg", "-y", "-i", mp4_path, "-ss", "00:00:01", "-vframes", "1", png_path],
            check=False,
            capture_output=True,
        )
    return png_path


def _default_render(story_json_path: Path, slug: str) -> tuple[str, str]:
    subprocess.run(
        ["bun", "scripts/render-storybook.mjs", str(story_json_path)],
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
    """Run all 5 Stage 05 Video Editor agents and render the storybook MP4."""
    slug = script_pkg.get("slug", "finance-story")
    story_json = queue_path.parent / f"{slug}_story.json"
    story_json.write_text(json.dumps(script_pkg, indent=2), encoding="utf-8")

    queue = json.loads(queue_path.read_text(encoding="utf-8"))
    items = [it for it in queue.get("items", []) if it.get("slug") != slug]
    items.append({
        "slug": slug,
        "status": "rendered",
        "hook_type": script_pkg.get("hook_type", "story_open"),
        "category": script_pkg.get("category", "FINANCE STORY"),
        "hook": script_pkg.get("hook", ""),
        "output_file": f"renders/{slug}.mp4",
    })
    queue["items"] = items
    queue_path.write_text(json.dumps(queue, indent=2), encoding="utf-8")

    if render_fn is not None:
        mp4_path, thumb_path = render_fn(slug)
    else:
        mp4_path, thumb_path = _default_render(story_json, slug)

    return {
        "slug": slug,
        "mp4_path": mp4_path,
        "thumbnail_path": thumb_path,
        "cut": cut_agent(mp4_path),
        "captions": caption_agent(script_pkg),
        "motion": motion_agent(script_pkg),
        "sound": sound_agent(),
    }
