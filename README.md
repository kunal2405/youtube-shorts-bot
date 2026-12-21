# US Viral Content Automation Setup (HyperFrames)

End-to-end looping pipeline inspired by the `research -> hook -> script -> batch render -> feedback` workflow:

- `research/niches.json` — 10 researched US short-form niches with growth signals, monetization notes, and the selected winner (`AI Tools & Tutorials`).
- `queue/topics.json` — Structured queue of 9:16 vertical Reel scripts (`hook`, `beat_1..3`, `cta`, accent palette, duration).
- `queue/feedback.json` — Hook-type weights (`contrarian`, `mistake`, `listicle`) and render history. Adjust weights based on real performance to prioritize winning hooks in future runs.
- `template/` — Reusable **1080×1920 (9:16)** HyperFrames project template (`index.html` + `compositions/reel.html`).
- `scripts/pipeline.mjs` — Automates scoring, project generation, `hyperframes lint`, `hyperframes render`, and CSV/JSON tracking.
- `renders/` — Output MP4 files ready for Instagram Reels, YouTube Shorts, or TikTok.
- `tracker.csv` — Log of rendered Reels.

## Usage

```bash
# Dry run: generate & lint without rendering
bun scripts/pipeline.mjs --limit=3 --dry-run

# Render the highest-weighted pending Reel
bun scripts/pipeline.mjs --limit=1

# Render all pending Reels in draft quality
bun scripts/pipeline.mjs --limit=3 --quality=draft
```
