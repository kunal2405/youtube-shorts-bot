# 30-Agent US Personal Finance Storytelling Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a \$0/month, 24/7 cloud-hybrid 30-agent automation pipeline for US Personal Finance + Illustrated Storytelling 9:16 Reels on top of `ClipBot(Github)`.

**Architecture:** A Cloudflare Worker runs the 15-minute live signal polling cron and Telegram approval webhook, persisting state in Turso (libSQL). When a topic crosses the Stage 01–02 score threshold or is approved, the Worker dispatches GitHub Actions (`ubuntu-latest`) to run the Python 30-agent orchestrator, Gemini/Groq free-tier LLMs, HyperFrames + Edge-TTS + FFmpeg rendering, and multi-platform publishing.

**Tech Stack:** Python 3.11+ (`pytest`, `httpx`), TypeScript/ESM (`wrangler` for Cloudflare Worker), Bun + HyperFrames + FFmpeg + `edge-tts` (existing repo), Turso libSQL HTTP API, Gemini 2.5 Flash / Groq Free Tier, Telegram Bot API.

**Spec:** [2026-12-23-30-agent-finance-story-pipeline-design.md](file:///e:/Yt/ClipBot(Github)/docs/superpowers/specs/2026-12-23-30-agent-finance-story-pipeline-design.md)

## Global Constraints

- Total recurring infrastructure and API cost must be **\$0/month** (no paid DataForSEO, HeyGen paid Avatar API, ElevenLabs, or X \$100+/mo API).
- **Zero heavy compute on local laptop** (8 GB RAM, no dedicated GPU); all rendering and 24/7 polling run in Cloudflare Workers + GitHub Actions.
- Stages 01 and 02 must filter/score deterministically **without** calling LLMs every 15 minutes.
- Every video must pass **1-tap Telegram approval** before publishing.
- Output format is **`1080×1920` (9:16)** vertical MP4 + cover PNG.
- All 4 loop-pause safeguards (`rejected`, `angry_comment`, `risky_claim`, `viral_post`) must halt automated publishing/rendering until `/resume`.

## Review Focus

- **Empty or rate-limited external feeds:** Reddit `.json` or Google Trends RSS returning HTTP 429/503 or empty items must log and continue with remaining sources rather than crashing the 15-min poll.
- **LLM malformed JSON or free-tier quota exhaustion:** Stage 02/03 LLM client must validate JSON schema and automatically fall back from Gemini 2.5 Flash to Groq Llama 3.3 70B before failing cleanly.
- **Risky financial claim false negatives/misses:** Fact Checker returning `risk_level: "high"` or empty/invalid verification must always trigger `paused = True` (`risky_claim`) and block Stage 04 rendering.
- **Duplicate Telegram taps / race conditions:** Double-tapping `Approve` or `Reject` on Telegram must be idempotent (`status` transition checked atomically in Turso) so a video is never published twice.
- **Missing free image/B-roll asset:** If free scene image generation times out, Stage 04 Scene Builder must fall back to Pexels/local gradient cards so the render never produces blank frames.

---

### Task 1: Global Context, Knowledge Base (30 Files) & Turso/SQLite Schema

**Files:**
- Create: `config/business_info.json`
- Create: `config/voice_profile.json`
- Create: `config/competitors.json`
- Create: `knowledge/` (30 seed markdown/JSON files across `/brand-voice`, `/offers`, `/hooks`, `/outcomes`, `/scripts`, `/metrics`, `/approvals`, `/rules`)
- Create: `agents/db.py`
- Test: `tests/test_db.py`

**Interfaces:**
- Produces:
  - `agents.db.DatabaseClient(url: str | None = None, auth_token: str | None = None)` — supports local SQLite file fallback (`:memory:` or path) for tests and Turso HTTP API in production.
  - `DatabaseClient.init_schemas() -> None` — creates tables in `niche`, `trends`, `questions`, `analytics`, and `pipeline_state`.
  - `DatabaseClient.get_pause_state() -> dict[str, Any]` (`{"paused": bool, "reason": str | None, "updated_at": str}`)
  - `DatabaseClient.set_pause_state(paused: bool, reason: str | None = None) -> None`
  - `agents.db.load_global_context(root: Path) -> dict[str, Any]` — loads `business_info.json`, `voice_profile.json`, and all 30 `knowledge/` files.

- [ ] **Step 1: Write the failing test**

```python
from pathlib import Path
from agents.db import DatabaseClient, load_global_context

def test_db_schemas_and_pause_state(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "test.db"))
    db.init_schemas()
    state = db.get_pause_state()
    assert state["paused"] is False
    db.set_pause_state(True, "risky_claim")
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "risky_claim"

def test_load_global_context_counts_30_knowledge_files():
    ctx = load_global_context(Path("."))
    assert ctx["business_info"]["niche"]
    assert ctx["voice_profile"]["voice"]
    assert len(ctx["knowledge_files"]) == 30
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_db.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'agents'`

- [ ] **Step 3: Create config files, 30 `knowledge/` seed files, and implement `agents/db.py`**

Create `config/business_info.json` (US Personal Finance Storytelling), `config/voice_profile.json` (`en-US-AndrewNeural`), `config/competitors.json` (8 placeholder US finance storyteller channel IDs), the 30 markdown/JSON files across the 8 `knowledge/` subfolders, and `agents/db.py` with `DatabaseClient` (SQLite + Turso HTTP) and `load_global_context`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_db.py -v`
Expected: PASS (2 passed)

- [ ] **Step 5: Commit**

```bash
git add config/business_info.json config/voice_profile.json config/competitors.json knowledge/ agents/db.py tests/test_db.py
git commit -m "feat: add global context, 30-file knowledge base, and db client"
```

---

### Task 2: Stage 01 — Deterministic Researcher (5 Agents) + Live Signal Ingestion

**Files:**
- Create: `agents/stage01_researcher.py`
- Create: `worker/wrangler.toml`
- Create: `worker/src/index.ts`
- Test: `tests/test_stage01_researcher.py`

**Interfaces:**
- Consumes: `agents.db.DatabaseClient`, `agents.db.load_global_context`
- Produces:
  - `agents.stage01_researcher.run_stage_01(db: DatabaseClient, context: dict[str, Any], fetchers: dict | None = None) -> list[dict[str, Any]]` (runs Trend Spotter, Reddit Miner, YouTube Scout, Keyword Finder, Topic Ranker and returns top ranked topics with `score >= 70`).

- [ ] **Step 1: Write the failing test**

```python
from agents.db import DatabaseClient
from agents.stage01_researcher import run_stage_01

def test_stage01_ranks_topics_and_survives_failed_feed(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s1.db"))
    db.init_schemas()
    def failing_reddit():
        raise RuntimeError("HTTP 429")
    mock_fetchers = {
        "reddit": failing_reddit,
        "trends": lambda: [{"topic": "High Yield Savings 2026", "spike_ratio": 3.4}],
        "youtube": lambda: [{"topic": "Why 401k Fees Eat 30%", "velocity": 12000}],
        "keywords": lambda q: ["high yield savings account rules"],
    }
    ctx = {"business_info": {"niche": "personal finance", "keywords": ["savings", "401k"]}}
    ranked = run_stage_01(db, ctx, fetchers=mock_fetchers)
    assert len(ranked) >= 1
    assert ranked[0]["score"] >= 70
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage01_researcher.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'agents.stage01_researcher'`

- [ ] **Step 3: Implement `agents/stage01_researcher.py` and `worker/` 15-min Cron**

Implement the 5 deterministic Stage 01 functions (`trend_spotter`, `reddit_miner`, `youtube_scout`, `keyword_finder`, `topic_ranker`) with per-source try/except resilience, and create `worker/wrangler.toml` (`crons = ["*/15 * * * *"]`) + `worker/src/index.ts` that polls Reddit/Google Trends RSS into Turso and dispatches GitHub Actions when a spike exceeds threshold.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage01_researcher.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/stage01_researcher.py worker/ tests/test_stage01_researcher.py
git commit -m "feat: add Stage 01 deterministic researcher and 15m cloudflare poller"
```

---

### Task 3: Stage 02 — Competitor Researcher (5 Agents) + Free LLM Client

**Files:**
- Create: `agents/llm_client.py`
- Create: `agents/stage02_competitor.py`
- Test: `tests/test_stage02_competitor.py`

**Interfaces:**
- Produces:
  - `agents.llm_client.generate_json(prompt: str, schema_hint: dict[str, Any], providers: list | None = None) -> dict[str, Any]` (Gemini 2.5 Flash primary, Groq Llama 3.3 70B automatic fallback).
  - `agents.stage02_competitor.run_stage_02(db: DatabaseClient, competitors: list[str], yt_fetcher=None, llm_fn=None) -> dict[str, Any]` (runs Profile Tracker, 24h Video Watcher, View Counter, Viral Picker, Format Decoder).

- [ ] **Step 1: Write the failing test**

```python
from agents.llm_client import generate_json
from agents.stage02_competitor import run_stage_02
from agents.db import DatabaseClient

def test_llm_client_falls_back_on_primary_failure():
    def bad_gemini(p): raise RuntimeError("429 quota")
    def good_groq(p): return '{"hook_style": "story_twist"}'
    out = generate_json("decode", {"hook_style": "str"}, providers=[bad_gemini, good_groq])
    assert out["hook_style"] == "story_twist"

def test_stage02_picks_highest_outlier_and_decodes_format(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s2.db"))
    db.init_schemas()
    videos = [
        {"id": "v1", "title": "Normal tip", "views": 1000, "subs": 50000},
        {"id": "v2", "title": "He lost $40k in 1 day", "views": 180000, "subs": 50000},
    ]
    res = run_stage02(db, ["UC1"], yt_fetcher=lambda c: videos, llm_fn=lambda p, s: {"hook_style": "loss_story", "beats": 3})
    assert res["winner"]["id"] == "v2"
    assert res["decoded_format"]["hook_style"] == "loss_story"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage02_competitor.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `agents/llm_client.py` and `agents/stage02_competitor.py`**

Implement `generate_json` with strict JSON parsing + Gemini→Groq fallback, and the 5 Stage 02 functions (`profile_tracker`, `video_watcher_24h`, `view_counter`, `viral_picker`, `format_decoder`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage02_competitor.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/llm_client.py agents/stage02_competitor.py tests/test_stage02_competitor.py
git commit -m "feat: add free-tier LLM fallback client and Stage 02 competitor decoder"
```

---

### Task 4: Stage 03 — Script Writer, Hooks & Fact-Check Safeguard (5 Agents)

**Files:**
- Create: `agents/stage03_script.py`
- Test: `tests/test_stage03_script.py`

**Interfaces:**
- Consumes: `agents.db.DatabaseClient`, `agents.llm_client.generate_json`
- Produces:
  - `agents.stage03_script.run_stage_03(db: DatabaseClient, topic: dict, decoded_format: dict, context: dict, llm_fn=None) -> dict[str, Any]` (returns `{"approved_for_render": bool, "script": dict, "winning_hook": str, "fact_check": dict}`).

- [ ] **Step 1: Write the failing test**

```python
from agents.db import DatabaseClient
from agents.stage03_script import run_stage_03

def test_stage03_pauses_loop_on_high_risk_claim(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s3.db"))
    db.init_schemas()
    def mock_llm(prompt, schema):
        if "risk_level" in schema:
            return {"risk_level": "high", "flagged_claims": ["Guaranteed 40% return"]}
        if "hooks" in schema:
            return {"hooks": ["Hook A", "Hook B"], "best_index": 0}
        return {"hook": "Hook A", "subhook": "Story", "beat_1_title": "B1", "beat_1_body": "X",
                "beat_2_title": "B2", "beat_2_body": "Y", "beat_3_title": "B3", "beat_3_body": "Z",
                "cta_title": "Follow", "cta_body": "More"}
    res = run_stage03(db, {"topic": "Crypto"}, {"hook_style": "story"}, {"knowledge_files": {}}, llm_fn=mock_llm)
    assert res["approved_for_render"] is False
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "risky_claim"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage03_script.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `agents/stage03_script.py`**

Implement `style_learner`, `script_writer` (story-first US personal finance schema matching `queue/topics.json`), `hook_generator`, `hook_scorer`, and `fact_checker` (which sets `db.set_pause_state(True, "risky_claim")` if `risk_level == "high"` or verification fails).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage03_script.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/stage03_script.py tests/test_stage03_script.py
git commit -m "feat: add Stage 03 script, hook scoring, and fact-check safeguard"
```

---

### Task 5: Stages 04 & 05 — Illustrated Storytelling Video Generator & Editor (10 Agents)

**Files:**
- Create: `agents/stage04_video_gen.py`
- Create: `agents/stage05_video_edit.py`
- Create: `template-finance-short/compositions/story-reel.html`
- Modify: `scripts/pipeline.mjs:1-150` (support `story-reel` template, scene image injection, and cover PNG export)
- Test: `tests/test_stage04_05_render.py`

**Interfaces:**
- Produces:
  - `agents.stage04_video_gen.run_stage_04(script: dict, assets_dir: Path, image_fn=None) -> dict[str, Any]` (AI Avatar pose map, Voice Profile selection, Scene Builder with fallback, B-Roll Finder, Audio-Reactive Sync metadata).
  - `agents.stage05_video_edit.run_stage_05(script_pkg: dict, queue_path: Path, render_fn=None) -> dict[str, Any]` (updates `queue/topics.json`, invokes `pipeline.mjs` / FFmpeg Cut, Caption, Motion, Sound, Thumbnail agents; returns `{"mp4_path": str, "thumbnail_path": str}`).

- [ ] **Step 1: Write the failing test**

```python
from pathlib import Path
from agents.stage04_video_gen import run_stage_04
from agents.stage05_video_edit import run_stage_05

def test_stage04_falls_back_when_image_gen_fails(tmp_path):
    def fail_img(prompt, out_path): raise TimeoutError("flux timeout")
    pkg = run_stage_04({"slug": "test-story", "hook": "H", "beat_1_body": "B1"}, tmp_path, image_fn=fail_img)
    assert len(pkg["scenes"]) >= 3
    assert all(s["fallback"] is True for s in pkg["scenes"])

def test_stage05_produces_mp4_and_thumbnail_paths(tmp_path):
    q = tmp_path / "topics.json"
    q.write_text('{"items": []}')
    out = run_stage_05({"slug": "test-story", "hook": "H", "scenes": []}, q, render_fn=lambda slug: (str(tmp_path / f"{slug}.mp4"), str(tmp_path / f"{slug}.png")))
    assert out["mp4_path"].endswith(".mp4")
    assert out["thumbnail_path"].endswith(".png")
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage04_05_render.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `stage04_video_gen.py`, `stage05_video_edit.py`, `story-reel.html`, and update `scripts/pipeline.mjs`**

Implement the 5 Stage 04 agents (pose mapping to `assets/character/`, Pollinations/CF Workers AI scene generation with gradient/Pexels fallback) and 5 Stage 05 agents (FFmpeg silence trim, `.vtt` word captions, Ken Burns motion in `story-reel.html`, BGM ducking, and cover frame PNG export).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage04_05_render.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/stage04_video_gen.py agents/stage05_video_edit.py template-finance-short/compositions/story-reel.html scripts/pipeline.mjs tests/test_stage04_05_render.py
git commit -m "feat: add Stage 04-05 illustrated finance story generator and editor"
```

---

### Task 6: Stage 06 — Telegram Approval Desk, Feedback Fixer & Pause Safeguards

**Files:**
- Create: `agents/stage06_approval.py`
- Create: `worker/src/telegram.ts`
- Modify: `worker/src/index.ts` (route Telegram webhook updates to `telegram.ts`)
- Test: `tests/test_stage06_approval.py`

**Interfaces:**
- Consumes: `agents.db.DatabaseClient`
- Produces:
  - `agents.stage06_approval.send_for_approval(db: DatabaseClient, render_pkg: dict, telegram_fn=None) -> dict[str, Any]`
  - `agents.stage06_approval.handle_approval_action(db: DatabaseClient, render_id: str, action: str, feedback: str | None = None, knowledge_dir: Path | None = None) -> dict[str, Any]`

- [ ] **Step 1: Write the failing test**

```python
from agents.db import DatabaseClient
from agents.stage06_approval import send_for_approval, handle_approval_action

def test_approval_idempotency_and_rejection_pauses_loop(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "s6.db"))
    db.init_schemas()
    send_for_approval(db, {"render_id": "r1", "mp4_path": "a.mp4", "fact_check": {"risk_level": "low"}}, telegram_fn=lambda p: {"ok": True})
    first = handle_approval_action(db, "r1", "approve")
    second = handle_approval_action(db, "r1", "approve")
    assert first["transitioned"] is True
    assert second["transitioned"] is False

    send_for_approval(db, {"render_id": "r2", "mp4_path": "b.mp4", "fact_check": {"risk_level": "low"}}, telegram_fn=lambda p: {"ok": True})
    rej = handle_approval_action(db, "r2", "reject", feedback="Hook too slow", knowledge_dir=tmp_path)
    assert rej["reroute_stage"] == "stage03"
    assert db.get_pause_state()["paused"] is True
    assert db.get_pause_state()["reason"] == "rejected"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage06_approval.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `agents/stage06_approval.py` and `worker/src/telegram.ts`**

Implement atomic `pending_approval -> approved | rejected` transitions in `DatabaseClient`, Telegram inline keyboard payload (`Approve` / `Reject`), Feedback Fixer writing to `knowledge/approvals/`, and `/resume` handler in `worker/src/telegram.ts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage06_approval.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/stage06_approval.py worker/src/telegram.ts worker/src/index.ts tests/test_stage06_approval.py
git commit -m "feat: add Telegram 1-tap approval desk, feedback fixer, and pause gate"
```

---

### Task 7: Stage 06 — Scheduler, 6-Platform Auto Uploader & Analytics Loop

**Files:**
- Create: `agents/stage06_publish.py`
- Create: `agents/stage06_analytics.py`
- Test: `tests/test_stage06_publish.py`

**Interfaces:**
- Consumes: `agents.db.DatabaseClient`, `scripts/upload-youtube.mjs`
- Produces:
  - `agents.stage06_publish.run_publish(db: DatabaseClient, item: dict, adapters: dict | None = None) -> dict[str, str]` (Scheduler + Auto Uploader across YouTube, Instagram, Facebook, LinkedIn, plus Telegram ready-to-post bundle for TikTok & X).
  - `agents.stage06_analytics.run_analytics_loop(db: DatabaseClient, metrics: list[dict], comments: list[str], feedback_path: Path) -> dict[str, Any]` (updates `analytics.db` + `queue/feedback.json` and checks Safeguards #2 angry comment & #4 viral >3× median).

- [ ] **Step 1: Write the failing test**

```python
from agents.db import DatabaseClient
from agents.stage06_publish import run_publish
from agents.stage06_analytics import run_analytics_loop

def test_publish_covers_all_6_platforms_and_analytics_triggers_viral_pause(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "pub.db"))
    db.init_schemas()
    adapters = {p: (lambda item, p=p: "ok") for p in ["youtube", "instagram", "facebook", "linkedin", "tiktok_bundle", "x_bundle"]}
    res = run_publish(db, {"render_id": "r1", "mp4_path": "a.mp4", "caption": "Test"}, adapters=adapters)
    assert len(res) == 6

    fb = tmp_path / "feedback.json"
    fb.write_text('{"hook_weights": {"contrarian": 1.0}}')
    out = run_analytics_loop(db, [{"views": 50000, "median_views": 5000, "hook_type": "contrarian"}], ["Great tip!"], fb)
    assert out["viral_alert"] is True
    assert db.get_pause_state()["reason"] == "viral_post"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_stage06_publish.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `agents/stage06_publish.py` and `agents/stage06_analytics.py`**

Implement US EST/PST optimal window Scheduler, 6-platform Auto Uploader (YouTube/Meta/LinkedIn APIs + Telegram bundle for TikTok/X), and Analytics Loop updating `queue/feedback.json` + triggering Safeguards #2 (`angry_comment`) and #4 (`viral_post`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pytest tests/test_stage06_publish.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add agents/stage06_publish.py agents/stage06_analytics.py tests/test_stage06_publish.py
git commit -m "feat: add 6-platform auto uploader and analytics loop safeguards"
```

---

### Task 8: Orchestrator Entrypoint & Event-Driven GitHub Actions Workflows

**Files:**
- Create: `agents/orchestrator.py`
- Create: `.github/workflows/generate-and-review.yml`
- Create: `.github/workflows/publish-approved.yml`
- Create: `.github/workflows/analytics-loop.yml`
- Test: `tests/test_orchestrator.py`

**Interfaces:**
- Consumes: Stages 01–06 modules and `agents.db.DatabaseClient`
- Produces: `agents.orchestrator.run_pipeline(mode: str, db: DatabaseClient) -> dict[str, Any]` (`mode` in `{"generate", "publish", "analytics"}`; aborts immediately if `db.get_pause_state()["paused"]` is `True`).

- [ ] **Step 1: Write the failing test**

```python
from agents.db import DatabaseClient
from agents.orchestrator import run_pipeline

def test_orchestrator_blocks_when_paused(tmp_path):
    db = DatabaseClient(local_path=str(tmp_path / "orch.db"))
    db.init_schemas()
    db.set_pause_state(True, "rejected")
    res = run_pipeline("generate", db)
    assert res["status"] == "paused"
    assert res["reason"] == "rejected"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pytest tests/test_orchestrator.py -v`
Expected: FAIL with `ModuleNotFoundError`

- [ ] **Step 3: Implement `agents/orchestrator.py` and the 3 GitHub Actions workflows**

Implement CLI + `run_pipeline` entrypoint in `agents/orchestrator.py` and wire `.github/workflows/generate-and-review.yml`, `publish-approved.yml`, and `analytics-loop.yml` (including `pytest` CI check).

- [ ] **Step 4: Run full test suite to verify everything passes**

Run: `pytest tests/ -v`
Expected: PASS (all tests across Tasks 1–8)

- [ ] **Step 5: Commit**

```bash
git add agents/orchestrator.py .github/workflows/generate-and-review.yml .github/workflows/publish-approved.yml .github/workflows/analytics-loop.yml tests/test_orchestrator.py
git commit -m "feat: add orchestrator entrypoint and event-driven GitHub Actions workflows"
```
