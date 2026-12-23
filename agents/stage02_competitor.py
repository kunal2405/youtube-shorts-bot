"""Stage 02: Competitor Researcher (5 agents)."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import httpx

from agents.db import DatabaseClient
from agents.llm_client import generate_json


def _default_yt_fetcher(channel_id: str) -> list[dict[str, Any]]:
    api_key = os.environ.get("YT_API_KEY")
    if not api_key or channel_id.startswith("UC_placeholder"):
        return []
    published_after = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    search_resp = httpx.get(
        "https://www.googleapis.com/youtube/v3/search",
        params={
            "part": "snippet",
            "channelId": channel_id,
            "publishedAfter": published_after,
            "type": "video",
            "maxResults": 5,
            "key": api_key,
        },
        timeout=10.0,
    )
    search_resp.raise_for_status()
    ids = [it["id"]["videoId"] for it in search_resp.json().get("items", []) if it.get("id", {}).get("videoId")]
    if not ids:
        return []
    stats_resp = httpx.get(
        "https://www.googleapis.com/youtube/v3/videos",
        params={"part": "snippet,statistics", "id": ",".join(ids), "key": api_key},
        timeout=10.0,
    )
    stats_resp.raise_for_status()
    videos: list[dict[str, Any]] = []
    for v in stats_resp.json().get("items", []):
        videos.append({
            "id": v["id"],
            "title": v["snippet"]["title"],
            "views": int(v.get("statistics", {}).get("viewCount", 0)),
            "subs": 100000,
        })
    return videos


def profile_tracker(competitors: list[str]) -> list[str]:
    """Agent 1: Validates and caps tracked competitor profiles (up to 8)."""
    return [c for c in competitors if c][:8]


def video_watcher_24h(
    channel_ids: list[str],
    yt_fetcher: Callable[[str], list[dict[str, Any]]],
) -> list[dict[str, Any]]:
    """Agent 2: Fetches videos uploaded in the last 24h across tracked profiles."""
    batch: list[dict[str, Any]] = []
    for cid in channel_ids:
        try:
            batch.extend(yt_fetcher(cid))
        except Exception:
            continue
    return batch


def view_counter(videos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Agent 3: Computes outlier velocity score (views / max(subs, 1))."""
    scored: list[dict[str, Any]] = []
    for v in videos:
        views = int(v.get("views", 0))
        subs = max(1, int(v.get("subs", 1)))
        scored.append({**v, "outlier_ratio": round(views / subs, 3)})
    return scored


def viral_picker(scored_videos: list[dict[str, Any]]) -> dict[str, Any]:
    """Agent 4: Selects the single highest-performing outlier video."""
    if not scored_videos:
        return {"id": "fallback", "title": "Why 0.01% checking costs you $600/yr", "views": 0, "outlier_ratio": 1.0}
    return max(scored_videos, key=lambda v: v.get("outlier_ratio", 0.0))


def format_decoder(
    winner: dict[str, Any],
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Agent 5: Breaks down the winning video's hook style, pacing, and beat structure."""
    fn = llm_fn or generate_json
    schema = {"hook_style": "str", "beats": "int", "pacing": "str", "visual_style": "str"}
    prompt = f"Decode the viral short-form structure of this US finance video title: {winner.get('title')}"
    try:
        return fn(prompt, schema)
    except Exception:
        return {"hook_style": "story_twist", "beats": 3, "pacing": "fast", "visual_style": "illustrated_cards"}


def run_stage_02(
    db: DatabaseClient,
    competitors: list[str],
    yt_fetcher: Callable[[str], list[dict[str, Any]]] | None = None,
    llm_fn: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run all 5 Stage 02 Competitor Researcher agents."""
    del db  # Available for future competitor history logging
    profiles = profile_tracker(competitors)
    videos = video_watcher_24h(profiles, yt_fetcher or _default_yt_fetcher)
    counted = view_counter(videos)
    winner = viral_picker(counted)
    decoded = format_decoder(winner, llm_fn=llm_fn)
    return {"winner": winner, "decoded_format": decoded, "scanned_count": len(counted)}
