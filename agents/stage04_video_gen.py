"""Stage 04: Video Generator (5 agents — Storybook Watercolor/Paper Illustration Style)."""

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


def _write_svg_fallback(out_path: Path, scene_idx: int, visual_prompt: str) -> Path:
    """Create a warm illustrated SVG scene card so no scene is ever blank."""
    svg_path = out_path.with_suffix(".svg")
    svg_path.parent.mkdir(parents=True, exist_ok=True)
    palettes = [
        ("#f3e7cf", "#d97706", "#1e293b"),
        ("#efe1c6", "#dc2626", "#1c1917"),
        ("#e8dec8", "#2563eb", "#0f172a"),
        ("#f5ebd6", "#16a34a", "#1c1917"),
    ]
    bg, accent, ink = palettes[(scene_idx - 1) % len(palettes)]
    label = (visual_prompt[:42] + "...") if len(visual_prompt) > 42 else visual_prompt
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <rect width="1080" height="1920" fill="{bg}"/>
  <circle cx="540" cy="760" r="320" fill="{accent}" opacity="0.14"/>
  <rect x="190" y="520" width="700" height="520" rx="36" fill="#faf6ed" stroke="{ink}" stroke-width="8"/>
  <circle cx="540" cy="700" r="95" fill="#fde68a" stroke="{ink}" stroke-width="7"/>
  <path d="M400 940 C400 830 680 830 680 940" fill="{accent}" stroke="{ink}" stroke-width="7"/>
  <circle cx="505" cy="685" r="10" fill="{ink}"/>
  <circle cx="575" cy="685" r="10" fill="{ink}"/>
  <path d="M510 735 Q540 755 570 735" fill="none" stroke="{ink}" stroke-width="6" stroke-linecap="round"/>
  <text x="540" y="1140" text-anchor="middle" font-family="sans-serif" font-size="34" fill="{ink}" opacity="0.55">Scene {scene_idx}: {label.replace('&', '&amp;').replace('<', '&lt;')}</text>
</svg>"""
    svg_path.write_text(svg, encoding="utf-8")
    return svg_path


def _default_image_gen(prompt: str, out_path: Path, seed: int = 1) -> Path:
    url = f"https://image.pollinations.ai/prompt/{quote(prompt)}?width=1080&height=1920&nologo=true&seed={seed}"
    last_err: Exception | None = None
    for attempt in range(2):
        try:
            resp = httpx.get(url, timeout=40.0, follow_redirects=True)
            resp.raise_for_status()
            if len(resp.content) < 5000:
                raise ValueError("Empty image response")
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(resp.content)
            return out_path
        except Exception as exc:
            last_err = exc
            time.sleep(1.0 + attempt)
    raise RuntimeError(f"Pollinations failed: {last_err}")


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
    """Agent 3: Generates consistent hand-drawn storybook illustrations for every scene."""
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
        try:
            if image_fn is not None:
                saved = image_fn(prompt, out_path)
            else:
                saved = _default_image_gen(prompt, out_path, seed=idx * 17)
            built.append({**scene, "index": idx, "path": str(saved), "fallback": False})
        except Exception:
            svg_fallback = _write_svg_fallback(out_path, idx, vis) if image_fn is None else None
            built.append(
                {
                    **scene,
                    "index": idx,
                    "path": str(svg_fallback) if svg_fallback else None,
                    "fallback": True,
                }
            )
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
