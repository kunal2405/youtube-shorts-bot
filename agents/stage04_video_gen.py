"""Stage 04: Video Generator (5 agents — Animated Storybook Style)."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

import httpx

STORYBOOK_STYLE_PREFIX = (
    "Hand-drawn 2D anime storybook illustration, warm colored-pencil and watercolor wash, "
    "textured cream paper background, clean expressive ink outlines, emotional lighting, vertical 9:16 framing, no text, "
)

SCENE_PROPS = [
    "phone_alert",
    "bank_leak",
    "clock_tick",
    "lightbulb",
    "chart_rise",
    "coin_stack",
    "card_swipe",
    "rocket_goal",
]

SCENE_EMOTIONS = ["shocked", "stressed", "thinking", "explain", "pointing", "happy", "explain", "pointing"]


def _default_image_gen(prompt: str, out_path: Path, seed: int = 1) -> Path:
    url = f"https://image.pollinations.ai/prompt/{quote(prompt)}?width=1080&height=1920&nologo=true&seed={seed}"
    last_err: Exception | None = None
    for attempt in range(2):
        try:
            resp = httpx.get(url, timeout=25.0, follow_redirects=True)
            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "")
            if len(resp.content) < 5000 or "image" not in ctype:
                raise ValueError("Non-image or empty response")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(resp.content)
            return out_path
        except Exception as exc:
            last_err = exc
            time.sleep(0.6 + attempt)
    raise RuntimeError(f"Pollinations failed: {last_err}")


def ai_avatar(script: dict[str, Any]) -> dict[str, str]:
    """Agent 1: Locks consistent animated storybook character profile."""
    return {
        "mode": "animated_svg_storybook_character",
        "character_desc": script.get(
            "character_desc",
            "young adult in casual mustard sweater and round glasses, expressive 2D storybook character",
        ),
    }


def voice_clone(voice_profile: dict[str, Any] | None = None) -> dict[str, str]:
    """Agent 2: Resolves Edge-TTS / Piper narration profile."""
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
    """Agent 3: Builds animated storybook scene specs + optional backdrop art."""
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
        vis = str(scene.get("visual_prompt", "counting money at table"))
        prompt = f"{STORYBOOK_STYLE_PREFIX}{char_desc}, {vis}"
        prop_type = scene.get("prop_type") or SCENE_PROPS[(idx - 1) % len(SCENE_PROPS)]
        emotion = scene.get("emotion") or SCENE_EMOTIONS[(idx - 1) % len(SCENE_EMOTIONS)]
        try:
            if image_fn is not None:
                saved = image_fn(prompt, out_path)
            else:
                saved = _default_image_gen(prompt, out_path, seed=idx * 17)
            built.append({
                **scene,
                "index": idx,
                "path": str(saved),
                "prop_type": prop_type,
                "emotion": emotion,
                "fallback": False,
            })
        except Exception:
            built.append({
                **scene,
                "index": idx,
                "path": None,
                "prop_type": prop_type,
                "emotion": emotion,
                "fallback": True,
            })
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
            "scene_motion": "animated_svg_character_and_props",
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
