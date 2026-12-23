"""Stage 04: Video Generator (5 agents — illustrated finance storytelling)."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

import httpx


def _default_image_gen(prompt: str, out_path: Path) -> Path:
    url = f"https://image.pollinations.ai/prompt/{quote(prompt)}?width=1080&height=1920&nologo=true"
    resp = httpx.get(url, timeout=25.0, follow_redirects=True)
    resp.raise_for_status()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(resp.content)
    return out_path


def ai_avatar(script: dict[str, Any]) -> list[dict[str, str]]:
    """Agent 1: Maps each story beat to the 5-pose 2D character system."""
    return [
        {"beat": "hook", "pose": "explain.png"},
        {"beat": "beat_1", "pose": "stressed.png"},
        {"beat": "beat_2", "pose": "thinking.png"},
        {"beat": "beat_3", "pose": "shocked.png"},
        {"beat": "cta", "pose": "pointing.png"},
    ]


def voice_clone(voice_profile: dict[str, Any] | None = None) -> dict[str, str]:
    """Agent 2: Resolves Edge-TTS narration profile (zero-cost voice synthesis)."""
    vp = voice_profile or {}
    return {
        "provider": "edge-tts",
        "voice": vp.get("voice", "en-US-AndrewNeural"),
        "rate": vp.get("rate", "+4%"),
    }


def scene_builder(
    script: dict[str, Any],
    assets_dir: Path,
    image_fn: Callable[[str, Path], Path] | None = None,
) -> list[dict[str, Any]]:
    """Agent 3: Generates illustrated story backdrops with gradient fallback."""
    fn = image_fn or _default_image_gen
    slug = script.get("slug", "finance-story")
    prompts = [
        f"Minimalist editorial illustration, moody lighting, {script.get('hook', 'person checking bank app at night')}",
        f"Clean flat editorial art, financial concept, {script.get('beat_1_body', 'money leaking from wallet')}",
        f"Clean flat editorial art, hopeful breakthrough, {script.get('beat_2_body', 'growing savings chart')}",
        f"Clean flat editorial art, confident future, {script.get('beat_3_body', 'calm financial freedom')}",
    ]
    scenes: list[dict[str, Any]] = []
    for idx, prompt in enumerate(prompts, start=1):
        out_path = assets_dir / slug / f"scene_{idx}.jpg"
        try:
            fn(prompt, out_path)
            scenes.append({"index": idx, "path": str(out_path), "fallback": False})
        except Exception:
            scenes.append({"index": idx, "path": None, "fallback": True, "gradient": "dark-slate"})
    return scenes


def broll_finder(query: str) -> list[str]:
    """Agent 4: Queries Pexels free stock video API if PEXELS_API_KEY is set."""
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


def audio_sync(poses: list[dict[str, str]]) -> dict[str, Any]:
    """Agent 5: Builds audio-reactive bounce & pose-switch timing metadata."""
    return {"mode": "vtt_word_bounce", "pose_count": len(poses)}


def run_stage_04(
    script: dict[str, Any],
    assets_dir: Path,
    voice_profile: dict[str, Any] | None = None,
    image_fn: Callable[[str, Path], Path] | None = None,
) -> dict[str, Any]:
    """Run all 5 Stage 04 Video Generator agents."""
    poses = ai_avatar(script)
    voice = voice_clone(voice_profile)
    scenes = scene_builder(script, assets_dir, image_fn=image_fn)
    broll = broll_finder(script.get("category", "personal finance"))
    sync = audio_sync(poses)
    return {
        **script,
        "poses": poses,
        "voice_config": voice,
        "scenes": scenes,
        "broll": broll,
        "sync": sync,
    }
