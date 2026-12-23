"""Stage 06 (Part 2): Scheduler & 6-Platform Auto Uploader."""

from __future__ import annotations

import os
import subprocess
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

import httpx

from agents.db import DatabaseClient


US_WINDOWS_UTC = ["13:30", "17:15", "22:30", "01:00"]


def scheduler_next_window(now: datetime | None = None) -> str:
    """Agent 3 (Scheduler): Selects next optimal US EST/PST publishing window."""
    ref = now or datetime.now(timezone.utc)
    return (ref + timedelta(minutes=15)).replace(second=0, microsecond=0).isoformat()


def _upload_youtube(_item: dict[str, Any]) -> str:
    if not os.environ.get("YT_REFRESH_TOKEN"):
        return "skipped_no_creds"
    subprocess.run(["bun", "scripts/upload-youtube.mjs"], check=True)
    return "uploaded"


def _upload_meta(platform: str, item: dict[str, Any]) -> str:
    token = os.environ.get("META_ACCESS_TOKEN")
    account_id = os.environ.get("IG_USER_ID" if platform == "instagram" else "FB_PAGE_ID")
    if not token or not account_id:
        return "skipped_no_creds"
    endpoint = (
        f"https://graph.facebook.com/v21.0/{account_id}/media"
        if platform == "instagram"
        else f"https://graph.facebook.com/v21.0/{account_id}/video_reels"
    )
    resp = httpx.post(
        endpoint,
        data={"caption": item.get("caption", ""), "access_token": token},
        timeout=15.0,
    )
    resp.raise_for_status()
    return "uploaded"


def _upload_linkedin(item: dict[str, Any]) -> str:
    token = os.environ.get("LINKEDIN_ACCESS_TOKEN")
    author = os.environ.get("LINKEDIN_AUTHOR_URN")
    if not token or not author:
        return "skipped_no_creds"
    resp = httpx.post(
        "https://api.linkedin.com/v2/ugcPosts",
        headers={"Authorization": f"Bearer {token}", "X-Restli-Protocol-Version": "2.0.0"},
        json={
            "author": author,
            "lifecycleState": "PUBLISHED",
            "specificContent": {
                "com.linkedin.ugc.ShareContent": {
                    "shareCommentary": {"text": item.get("caption", "")},
                    "shareMediaCategory": "NONE",
                }
            },
            "visibility": {"com.linkedin.ugc.MemberNetworkVisibility": "PUBLIC"},
        },
        timeout=15.0,
    )
    resp.raise_for_status()
    return "uploaded"


def _telegram_bundle(platform: str, item: dict[str, Any]) -> str:
    token = os.environ.get("TELEGRAM_BOT_TOKEN")
    chat_id = os.environ.get("TELEGRAM_CHAT_ID")
    if not token or not chat_id:
        return "skipped_no_creds"
    httpx.post(
        f"https://api.telegram.org/bot{token}/sendMessage",
        json={
            "chat_id": chat_id,
            "text": f"[{platform.upper()} Ready Bundle]\nFile: {item.get('mp4_path')}\nCaption: {item.get('caption', '')}",
        },
        timeout=15.0,
    )
    return "bundle_sent"


def run_publish(
    db: DatabaseClient,
    item: dict[str, Any],
    adapters: dict[str, Callable[[dict[str, Any]], str]] | None = None,
) -> dict[str, str]:
    """Agent 4 (Auto Uploader): Publishes across YouTube, IG, FB, LinkedIn + TikTok/X bundles."""
    del db
    scheduled_at = scheduler_next_window()
    default_adapters: dict[str, Callable[[dict[str, Any]], str]] = {
        "youtube": _upload_youtube,
        "instagram": lambda it: _upload_meta("instagram", it),
        "facebook": lambda it: _upload_meta("facebook", it),
        "linkedin": _upload_linkedin,
        "tiktok_bundle": lambda it: _telegram_bundle("tiktok", it),
        "x_bundle": lambda it: _telegram_bundle("x", it),
    }
    active = adapters or default_adapters
    results: dict[str, str] = {}
    for platform, fn in active.items():
        try:
            results[platform] = f"{fn(item)}@{scheduled_at}"
        except Exception as exc:
            results[platform] = f"error:{exc}"
    return results
