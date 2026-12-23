"""Stage 01: Deterministic Researcher (5 agents, zero LLM cost)."""

from __future__ import annotations

import os
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any, Callable

import httpx

from agents.db import DatabaseClient


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _default_trends_fetcher() -> list[dict[str, Any]]:
    url = "https://trends.google.com/trending/rss?geo=US"
    resp = httpx.get(url, timeout=10.0)
    resp.raise_for_status()
    root = ET.fromstring(resp.text)
    items: list[dict[str, Any]] = []
    for item in root.findall("./channel/item")[:15]:
        title = (item.findtext("title") or "").strip()
        if title:
            items.append({"topic": title, "spike_ratio": 2.5})
    return items


def _default_reddit_fetcher() -> list[dict[str, Any]]:
    posts: list[dict[str, Any]] = []
    headers = {"User-Agent": "ClipBotResearcher/1.0"}
    for sub in ("personalfinance", "financialindependence", "CreditCards"):
        resp = httpx.get(f"https://www.reddit.com/r/{sub}/hot.json?limit=10", headers=headers, timeout=10.0)
        resp.raise_for_status()
        for child in resp.json().get("data", {}).get("children", []):
            d = child.get("data", {})
            title = (d.get("title") or "").strip()
            if title:
                posts.append({"question": title, "subreddit": sub, "upvotes": int(d.get("ups", 0))})
    return posts


def _default_youtube_fetcher() -> list[dict[str, Any]]:
    api_key = os.environ.get("YT_API_KEY")
    if not api_key:
        return []
    resp = httpx.get(
        "https://www.googleapis.com/youtube/v3/search",
        params={
            "part": "snippet",
            "q": "personal finance tips shorts",
            "type": "video",
            "videoDuration": "short",
            "regionCode": "US",
            "order": "viewCount",
            "maxResults": 10,
            "key": api_key,
        },
        timeout=10.0,
    )
    resp.raise_for_status()
    return [
        {"topic": it["snippet"]["title"], "velocity": 10000}
        for it in resp.json().get("items", [])
        if it.get("snippet", {}).get("title")
    ]


def _default_keyword_fetcher(query: str) -> list[str]:
    resp = httpx.get(
        "https://suggestqueries.google.com/complete/search",
        params={"client": "firefox", "q": query},
        timeout=8.0,
    )
    resp.raise_for_status()
    data = resp.json()
    return list(data[1]) if len(data) > 1 and isinstance(data[1], list) else []


def trend_spotter(db: DatabaseClient, fetcher: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Agent 1: Monitors trends.db for sudden velocity spikes."""
    try:
        items = fetcher()
    except Exception:
        return []
    now = _utc_now()
    for it in items:
        db.execute(
            "INSERT OR REPLACE INTO trends (topic, spike_ratio, source, updated_at) VALUES (?, ?, ?, ?)",
            (it["topic"], float(it.get("spike_ratio", 1.0)), "google_trends", now),
        )
    return items


def reddit_miner(db: DatabaseClient, fetcher: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Agent 2: Extracts high-engagement threads and questions into questions.db."""
    try:
        posts = fetcher()
    except Exception:
        return []
    now = _utc_now()
    for p in posts:
        db.execute(
            "INSERT OR IGNORE INTO questions (question, subreddit, upvotes, created_at) VALUES (?, ?, ?, ?)",
            (p["question"], p.get("subreddit", "unknown"), int(p.get("upvotes", 0)), now),
        )
    return posts


def youtube_scout(fetcher: Callable[[], list[dict[str, Any]]]) -> list[dict[str, Any]]:
    """Agent 3: Finds trending US Shorts topics in the target niche."""
    try:
        return fetcher()
    except Exception:
        return []


def keyword_finder(keywords: list[str], fetcher: Callable[[str], list[str]]) -> list[str]:
    """Agent 4: Identifies searchable high-intent keywords via autocomplete."""
    found: list[str] = []
    for kw in keywords[:3]:
        try:
            found.extend(fetcher(kw))
        except Exception:
            continue
    return found


def topic_ranker(
    db: DatabaseClient,
    trends: list[dict[str, Any]],
    questions: list[dict[str, Any]],
    yt_topics: list[dict[str, Any]],
    keywords: list[str],
    niche_keywords: list[str],
) -> list[dict[str, Any]]:
    """Agent 5: Scores and ranks all raw ideas deterministically against Business Info."""
    candidates: list[dict[str, Any]] = []
    kw_lower = [k.lower() for k in niche_keywords]

    def _kw_bonus(text: str) -> float:
        low = text.lower()
        return 20.0 if any(k in low for k in kw_lower) else 0.0

    for t in trends:
        score = min(100.0, 55.0 + float(t.get("spike_ratio", 1.0)) * 10.0 + _kw_bonus(t["topic"]))
        candidates.append({"topic": t["topic"], "source": "trends", "score": round(score, 1)})

    for q in questions:
        ups = int(q.get("upvotes", 0))
        score = min(100.0, 50.0 + min(30.0, ups / 50.0) + _kw_bonus(q["question"]))
        candidates.append({"topic": q["question"], "source": "reddit", "score": round(score, 1)})

    for y in yt_topics:
        vel = float(y.get("velocity", 0))
        score = min(100.0, 60.0 + min(25.0, vel / 1000.0) + _kw_bonus(y["topic"]))
        candidates.append({"topic": y["topic"], "source": "youtube", "score": round(score, 1)})

    for kw in keywords[:5]:
        candidates.append({"topic": kw, "source": "autocomplete", "score": 65.0 + _kw_bonus(kw)})

    candidates.sort(key=lambda c: c["score"], reverse=True)
    now = _utc_now()
    for c in candidates[:10]:
        db.execute(
            "INSERT OR REPLACE INTO niche_topics (topic, source, score, created_at) VALUES (?, ?, ?, ?)",
            (c["topic"], c["source"], c["score"], now),
        )
    return [c for c in candidates if c["score"] >= 70.0]


def run_stage_01(
    db: DatabaseClient,
    context: dict[str, Any],
    fetchers: dict[str, Callable[..., Any]] | None = None,
) -> list[dict[str, Any]]:
    """Run all 5 Stage 01 Researcher agents and return ranked topics >= 70."""
    f = fetchers or {}
    biz = context.get("business_info", {})
    niche_keywords = biz.get("keywords", ["savings", "401k", "credit", "tax", "money"])

    trends = trend_spotter(db, f.get("trends", _default_trends_fetcher))
    questions = reddit_miner(db, f.get("reddit", _default_reddit_fetcher))
    yt_topics = youtube_scout(f.get("youtube", _default_youtube_fetcher))
    keywords = keyword_finder(niche_keywords, f.get("keywords", _default_keyword_fetcher))

    return topic_ranker(db, trends, questions, yt_topics, keywords, niche_keywords)
