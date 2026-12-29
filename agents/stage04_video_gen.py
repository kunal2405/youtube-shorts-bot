"""Stage 04: Video Generator (5 agents — Storybook Watercolor/Paper Illustration Style)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

import httpx

STORYBOOK_STYLE_PREFIX = (
    "Hand-drawn 2D anime storybook illustration, warm colored-pencil and watercolor wash, "
    "textured cream paper background, clean expressive ink outlines, emotional lighting, vertical 9:16 framing, no text, "
)


def _default_image_gen(prompt: str, out_path: Path) -> Path:
    url = f"https://image.pollinations.ai/prompt/{quote(prompt)}?width=1080&height=1920&nologo=true"
    resp = httpx.get(url, timeout=30.0, follow_redirects=True)
    resp.raise_for_status()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(resp.content)
    return out_path


def ai_avatar(script: dict[str, Any]) -> dict[str, str]:
    """Agent 1: Locks consistent character description across all storybook scenes."""
    return {
        "mode": "in_scene_storybook_character",
        "character_desc": script.get(
            "character_desc",
            "young adult in casual mustard sweater and round glasses, expressive 2D storybook character",
        ),
    }


def voice_clone(voice_profile: dict[str, Any] | None = None) -> dict[str, str]:
    """Agent 2: Resolves Edge-TTS narration profile (zero-cost storytelling voice)."""
    vp = voice_profile or {}
    return {
        "provider": "edge-tts",
        "voice": vp.get("voice", "en-US-AndrewNeural"),
        "rate": vp.get("rate", "+0%"),
    }


def scene_builder(
    script: dict[str, Any],
    assets_dir: Path,
    image_fn: Callable[[str, Path], Path] | None = None,
) -> list[dict[str, Any]]:
    """Agent 3: Generates consistent hand-drawn storybook illustrations for every scene."""
    fn = image_fn or _default_image_gen
    slug = script.get("slug", "finance-story")
    char_desc = script.get("character_desc", "young adult in casual sweater")
    raw_scenes = script.get("scenes") or [
        {
            "narration": script.get("hook", "She checked her bank app at 2 AM."),
            "visual_prompt": "sitting at desk at night looking shocked at phone",
            "highlight_word": "2 AM",
            "camera": "zoom-in",
        }
    ]

    built: list[dict[str, Any]] = []
    for idx, scene in enumerate(raw_scenes, start=1):
        out_path = assets_dir / slug / f"scene_{idx}.jpg"
        prompt = f"{STORYBOOK_STYLE_PREFIX}{char_desc}, {scene.get('visual_prompt', 'counting money at table')}"
        try:
            fn(prompt, out_path)
            built.append({**scene, "index": idx, "path": str(out_path), "fallback": False})
        except Exception:
            built.append({**scene, "index": idx, "path": None, "fallback": True})
    return built


def broll_finder(query: str) -> list[str]:
    """Agent 4: Queries Pexels free stock API as optional secondary visual reference."""
    api_key = os.environ.get("PEXELS_API_KEY")
    if not api_key:
        return []
    try:
        resp = httpx.get(
            "https://api.pexels.com/videos/search",
            headers={"Authorization": api_key},
            params={"query": query, "orientation": "portrait", "per_page": 3},
            timeout=10.0,
        )
        resp.raise_for_status()
        return [v["url"] for v in resp.json().get("videos", []) if v.get("url")]
    except Exception:
        return []


def audio_sync(scenes: list[dict[str, Any]]) -> dict[str, Any]:
    """Agent 5: Builds scene-to-caption sync and animation-picker motion metadata."""
    return {
        "mode": "ripped_paper_vtt_sync",
        "scene_count": len(scenes),
        "animation_kit": {
            "skill": "animation-picker",
            "video_engine": "hyperframes-gsap",
            "caption_motion": "spring_pop",
            "scene_motion": "ken_burns_pan_zoom",
        },
    }


def run_stage_04(
    script: dict[str, Any],
    assets_dir: Path,
    voice_profile: dict[str, Any] | None = None,
    image_fn: Callable[[str, Path], Path] | None = None,
) -> dict[str, Any]:
    """Run all 5 Stage 04 Video Generator agents."""
    avatar = ai_avatar(script)
    voice = voice_clone(voice_profile)
    scenes = scene_builder(script, assets_dir, image_fn=image_fn)
    broll = broll_finder(script.get("category", "personal finance"))
    sync = audio_sync(scenes)
    return {
        **script,
        "avatar": avatar,
        "voice_config": voice,
        "scenes": scenes,
        "broll": broll,
        "sync": sync,
    }
