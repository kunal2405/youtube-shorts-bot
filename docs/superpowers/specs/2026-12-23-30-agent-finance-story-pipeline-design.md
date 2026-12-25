# 30-Agent US Personal Finance Storytelling Automation — Design Specification

**Date:** 2026-12-23  
**Approach Selected:** Option A — 100% Free Cloud Hybrid (Event-Driven)  
**Target Niche & Format:** US Personal Finance + Illustrated Storytelling (`1080×1920` 9:16 Vertical Shorts/Reels)

---

## 1. Intent & Why

Build an automated, 24/7 social media content engine on top of `ClipBot(Github)` that discovers trending US personal finance pain points, crafts retention-optimized illustrated story scripts, renders polished 9:16 videos, enforces **1-tap human approval** on Telegram, and auto-publishes—all for **\$0/month** and with **zero heavy compute on the user's laptop** (AMD Ryzen 7 5800U, 8 GB RAM, no dedicated GPU).

Combining **Personal Finance** (high US RPM/CPM) with **Illustrated Storytelling** (narrative tension, character emotion, and visual scene progression like `vsbtKKkgQLw` paired with the 2D character + motion card style in `assets/Editing Style/`) makes complex money rules engaging, dramatically improves hook retention, and eliminates the need for expensive photorealistic AI talking-head avatars.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **\$0/month runtime** using free tiers (GitHub Actions, Cloudflare Workers, Turso/libSQL, Gemini/Groq APIs, Pexels/Pixabay, Edge-TTS, Telegram Bot API, YouTube/Meta/LinkedIn APIs).
- **15-minute live signal polling** without burning GitHub Actions private-repo minute limits or waking the user's laptop.
- **30 modular sub-agents across 6 stages** backed by a persistent `knowledge/` layer (30 files) and SQLite-compatible databases (`niche.db`, `trends.db`, `questions.db`, `analytics.db`).
- **1-tap Telegram approval gate** before any video is published.
- **4 automatic loop-pause safeguards** (rejection, angry comments, risky financial claims, viral post alert).

### Non-Goals
- Running local LLMs (Ollama), local voice cloning (VoiceStudio), or local GPU video/lip-sync (SadTalker/MuseTalk) on the 8 GB Windows laptop.
- Paying for DataForSEO, HeyGen paid Avatar API, ElevenLabs, or X's \$100+/mo API.
- Automated financial advice without fact-checking and clear educational framing.

### Anti-Goals
- Calling paid/rate-limited LLMs every 15 minutes when no new viral topic exists (Stages 01–02 must be deterministic math/filters).
- Publishing unverified tax/IRS/investing numbers.
- Silent pipeline failures without a Telegram notification.

---

## 3. Hardware & Cost Constraints

- **Local Machine:** Ryzen 7 5800U, 8 GB RAM (7.31 GB usable), ~101 GB free disk, integrated graphics (`Microsoft Basic Render Driver`). Used *only* for editing code/configs and approving reels on Telegram.
- **GitHub Actions Free Tier:** Public repos get unlimited minutes; private repos get 2,000 min/month. Therefore, lightweight 15-minute polling runs in a **Cloudflare Worker Cron** (100,000 free requests/day) and only dispatches GitHub Actions (`workflow_dispatch`) when a topic crosses the queue threshold or is approved for rendering.
- **Shared State:** **Turso (libSQL) Free Tier** (HTTP SQLite: 9 GB storage, 500M row reads/mo) holds `niche.db`, `trends.db`, `questions.db`, and `analytics.db` so both the Cloudflare Worker and GitHub Actions read/write the same SQLite tables.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
| :--- | :--- | :--- | :--- |
| **A. Cloud Hybrid (Event-Driven)** | Cloudflare Worker polls every 15m + Turso SQLite + Gemini/Groq Free Tier + GitHub Actions renders MP4 & uploads + Telegram 1-tap approval. | \$0/mo, 0% laptop load, 24/7 uptime; requires free-tier API/secret setup. | **Selected** |
| **B. Thin Laptop Poller + GH Renderer** | Python poller + local SQLite on Windows laptop; GH Actions renders on approval. | Simpler initial setup, ~100 MB RAM; stops polling whenever laptop sleeps/shuts down. | Rejected (not 24/7) |
| **C. Oracle Cloud Always-Free ARM VM** | All 30 agents + n8n + HyperFrames on one 24 GB RAM free ARM VM. | Single-machine simplicity; Oracle free-tier signup rejects many cards/regions. | Rejected (signup friction) |

---

## 5. System Architecture (Option A)

```mermaid
flowchart LR
    CW["Cloudflare Worker<br/>(15-min Cron + Telegram Webhook)"] <--> DB["Turso libSQL<br/>(niche, trends, questions, analytics)"]
    CW -->|"Spike passes threshold"| GHA_GEN["GitHub Actions: Stages 02-05<br/>(Competitor + Script + Render MP4)"]
    GHA_GEN -->|"Send MP4 + Inline Buttons"| TG["Telegram Approval Desk"]
    TG -->|"1-Tap Approve"| CW
    TG -->|"1-Tap Reject + Reason"| CW
    CW -->|"Approved"| GHA_PUB["GitHub Actions: Stage 06<br/>(Schedule + Multi-Platform Upload)"]
    CW -->|"Rejected / Risky / Viral / Angry"| PAUSE["Loop Paused + Alert User"]
```

### 5.1 Global Context & Memory Layer
1. **`config/business_info.json`:** Defines `niche` (US Personal Finance Storytelling), `audience` (US earners aged 20–40), `offer` (educational CTA / newsletter / channel follow), and `tone` (simple, vivid, story-first, non-preachy).
2. **`config/voice_profile.json`:** Stores Edge-TTS voice (`en-US-AndrewNeural` or storytelling preset), rate, pitch, and dramatic pause rules.
3. **`knowledge/` (30 files across 8 folders):**
   - `/brand-voice` (4 files), `/offers` (3 files), `/hooks` (4 files), `/outcomes` (4 files), `/scripts` (4 files), `/metrics` (4 files), `/approvals` (4 files), `/rules` (3 files).

### 5.2 Live Signal Ingestion (Every 15 Minutes)
Polled by the Cloudflare Worker (or fast scheduled runner) into Turso:
- **Free Sources:**
  - **Reddit public `.json` / RSS:** `r/personalfinance`, `r/financialindependence`, `r/CreditCards`, `r/povertyfinance`, `r/frugal` (extracts pain points & top questions into `questions.db` and `niche.db`).
  - **Google Trends US RSS:** Rising finance/economy queries into `trends.db`.
  - **YouTube Data API v3:** Free 10,000 units/day for US finance Shorts velocity & competitor channels.
  - **Google Autocomplete:** High-intent search phrases into `niche.db`.
- *Note on X, Instagram, TikTok, LinkedIn:* Official real-time polling on X costs \$100+/mo and IG/TikTok lack free 15-min trend APIs. These platforms are **not** polled every 15 minutes; instead, competitor/analytics snapshots run on a daily/6-hour cadence via official free APIs (YouTube/Meta) or public RSS where available.

### 5.3 The 6-Stage Pipeline (30 Sub-Agents)

#### Stage 01: Researcher (5 Deterministic Agents — \$0, No LLM)
1. **Trend Spotter:** Queries `trends.db` for velocity spikes (>2σ above 7-day baseline).
2. **Reddit Miner:** Extracts top upvoted questions/stories from `questions.db`.
3. **YouTube Scout:** Checks YouTube Data API v3 for rising US finance Shorts.
4. **Keyword Finder:** Queries Google Autocomplete for high-intent US money keywords.
5. **Topic Ranker:** Scores ideas against `business_info.json` + `knowledge/rules/` and queues the top candidate.

#### Stage 02: Competitor Researcher (5 Agents)
1. **Profile Tracker:** Tracks 8 configured US finance/storytelling YouTube channels in `config/competitors.json`.
2. **24h Video Watcher:** Fetches uploads from the last 24h via YouTube Data API v3.
3. **View Counter:** Logs views, likes, comments, and views-per-hour velocity.
4. **Viral Picker:** Selects the highest-performing outlier video (views/subscriber ratio).
5. **Format Decoder:** Uses Gemini 2.5 Flash (free tier) to extract hook structure, pacing, story arc, and visual cues.

#### Stage 03: Script Writer & Hooks (5 LLM Agents — Gemini 2.5 Flash / Groq Free Tier, JSON Output)
1. **Style Learner:** Reads `knowledge/scripts/` + `knowledge/approvals/` to update `tone.style`, `words.style`, and `hook.style`.
2. **Script Writer:** Drafts a 35–55s illustrated finance story: *Hook → Relatable Character/Dilemma → Hidden Money Rule/Twist → 3 Clear Beats → CTA*.
3. **Hook Generator:** Produces 5 opening hook variations (curiosity gap, contrarian, mistake, story-open, number shock).
4. **Hook Scorer:** Ranks hooks using `queue/feedback.json` weights and selects the winner.
5. **Fact Checker:** Verifies tax brackets, APY/APR math, IRS/401(k)/Roth rules, and flags unverified or risky financial advice claims (triggers **Safeguard #3** if flagged).

#### Stage 04: Video Generator (5 Cloud Agents — GitHub Actions)
1. **AI Avatar:** Maps each beat to the 5-pose 2D character system in `assets/character/` (`explain`, `stressed`, `thinking`, `shocked`, `pointing`) so the character reacts emotionally to the story.
2. **Voice Clone / Narration:** Synthesizes narration + word-level `.vtt` timestamps via `edge-tts` using `config/voice_profile.json` (extends `scripts/pipeline.mjs`).
3. **Scene Builder:** Generates 4–6 illustrated story backdrops per script via free image APIs (**Cloudflare Workers AI Flux** / **Pollinations.ai** / **Gemini free tier**) and injects them into `template-finance-short/` HyperFrames HTML compositions.
4. **B-Roll Finder:** Pulls fallback/supplemental stock clips via free **Pexels / Pixabay APIs** when needed.
5. **Audio-Reactive Sync:** Syncs character pose transitions and subtle speaking bounce directly to `.vtt` timestamps (no GPU lip-sync model required).

#### Stage 05: Video Editor (5 Cloud Agents — HyperFrames + FFmpeg in GitHub Actions)
1. **Cut Agent:** Trims dead air/silence via FFmpeg `silenceremove` for tight pacing.
2. **Caption Agent:** Renders dynamic word-highlighted captions from `.vtt` inside HyperFrames.
3. **Motion Agent:** Applies Ken Burns pan/zoom on illustrated scenes, animated finance callout cards, and GSAP transitions.
4. **Sound Agent:** Mixes voiceover, royalty-free background music (`assets/music/`), and subtle whoosh/pop SFX with FFmpeg sidechain/volume ducking.
5. **Thumbnail Agent:** Exports a high-contrast `1080×1920` cover frame PNG alongside the MP4.

#### Stage 06: Approval Taker (5 Agents)
1. **Approval Desk:** Sends the rendered MP4, cover frame, script, and Fact Checker badge to **Telegram** with 1-tap `Approve` and `Reject` inline buttons.
2. **Feedback Fixer:** On `Reject`, Cloudflare Worker pauses the loop (**Safeguard #1**), asks for a short reply on Telegram, saves it to `knowledge/approvals/`, and re-queues Stage 03–05.
3. **Scheduler:** Assigns the next optimal US EST/PST publishing window.
4. **Auto Uploader:**
   - **Direct Free APIs:** **YouTube** (`scripts/upload-youtube.mjs`), **Instagram Reels & Facebook Reels** (Meta Graph API for Business/Creator accounts), **LinkedIn** (LinkedIn Share API).
   - **Restricted Free APIs (TikTok & X):** Official free write APIs are restricted/paid; Auto Uploader sends a ready-to-post **Telegram media + caption bundle** (or triggers a free-tier scheduler webhook if configured) so all 6 handles are covered for \$0.
5. **Analytics Loop:** Fetches 24h/72h performance and recent comments into `analytics.db`, updates `queue/feedback.json` and `knowledge/metrics/`, and checks **Safeguards #2 & #4**.

---

## 6. Safeguards: Automatic Loop-Pause Triggers

State is stored in Turso (`pipeline_state.paused = true/false`, `pause_reason`). While paused, no new renders or uploads run until the user clears it via Telegram `/resume`:
1. **Reel Rejected:** Triggered immediately on Telegram `Reject` tap; waits for feedback before re-running.
2. **Angry Comment Detected:** Analytics Loop runs lightweight sentiment check on new comments; if hostility/scam accusation spikes, pauses auto-uploads/replies and alerts user.
3. **Risky Claim Flagged:** Fact Checker outputs `risk_level: "high"` or unverified claim → halts before Stage 04 rendering and sends the claim to Telegram.
4. **Post Goes Viral:** Analytics Loop detects views >3× channel 30-day median within 24h → sends high-priority Telegram alert so user can pin a comment or queue a Part 2.

---

## 7. What's Left to the Builder

- Create the free accounts/keys (`GEMINI_API_KEY` or `GROQ_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN`, `YOUTUBE_*`, `META_*`, `LINKEDIN_*`, `PEXELS_API_KEY`).
- Choose the initial 8 US finance/storytelling competitor YouTube channel IDs.
- Seed the initial 30 `knowledge/` files and `template-finance-short/` illustrated storytelling layout.
- Deploy the Cloudflare Worker and update `.github/workflows/` + Python/Node pipeline modules.
