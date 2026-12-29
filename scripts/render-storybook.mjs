import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKSPACE = path.resolve(ROOT, "..");
const CLI_PATH = path.join(WORKSPACE, "hyperframes", "packages", "cli", "dist", "cli.js");
const TEMPLATE_DIR = path.join(ROOT, "template-storybook");
const BUILD_DIR = path.join(ROOT, "build");
const RENDERS_DIR = path.join(ROOT, "renders");

const storyPath = process.argv[2];
if (!storyPath) {
  console.error("Usage: bun scripts/render-storybook.mjs <story-json-path>");
  process.exit(1);
}

const story = JSON.parse(fs.readFileSync(path.resolve(storyPath), "utf8"));
const slug = story.slug || "finance-story";
const scenes = Array.isArray(story.scenes) ? story.scenes : [];
const voice = story.voice_config?.voice || "en-US-AndrewNeural";

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function parseVttTime(ts) {
  const parts = ts.trim().replace(",", ".").split(":");
  if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
  return Number(parts[0]) || 0;
}

function chunkCue(cue, maxWords = 3) {
  const words = cue.text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [cue];
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  const totalDur = Math.max(0.35, cue.end - cue.start);
  const totalChars = chunks.reduce((s, c) => s + c.length, 0) || 1;
  let cursor = cue.start;
  return chunks.map((text, idx) => {
    const share = (text.length / totalChars) * totalDur;
    const start = cursor;
    const end = idx === chunks.length - 1 ? cue.end : Math.min(cue.end, start + share);
    cursor = end;
    return { start: Number(start.toFixed(2)), end: Number(end.toFixed(2)), text };
  });
}

function parseVtt(vttText) {
  const blocks = vttText.replace(/\r/g, "").split(/\n\n+/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;
    const [rawStart, rawEnd] = lines[timeIdx].split("-->").map((s) => s.trim().split(" ")[0]);
    const text = lines.slice(timeIdx + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    cues.push(...chunkCue({ start: parseVttTime(rawStart), end: parseVttTime(rawEnd), text }));
  }
  return cues;
}

function probeDuration(audioPath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath],
    { encoding: "utf8" },
  );
  const val = Number.parseFloat(out.trim());
  return Number.isFinite(val) ? val : 30;
}

function formatCaptionHtml(text, highlightWords) {
  const words = text.split(/\s+/).filter(Boolean);
  const hlSet = new Set(highlightWords.map((w) => w.toLowerCase().replace(/[^a-z0-9$%]/g, "")));
  let highlightedAny = false;
  const rendered = words.map((w, idx) => {
    const clean = w.toLowerCase().replace(/[^a-z0-9$%]/g, "");
    const isMatch = hlSet.has(clean) || (!highlightedAny && idx === words.length - 1 && words.length > 1);
    if (isMatch) {
      highlightedAny = true;
      return `<span class="hl">${escapeHtml(w)}</span>`;
    }
    return escapeHtml(w);
  });
  return rendered.join(" ");
}

const projectDir = path.join(BUILD_DIR, slug);
fs.rmSync(projectDir, { recursive: true, force: true });
fs.cpSync(TEMPLATE_DIR, projectDir, { recursive: true });

const assetsDir = path.join(projectDir, "assets");
fs.mkdirSync(assetsDir, { recursive: true });

// 1. Generate narration audio + .vtt subtitles (with multi-voice retry + gTTS fallback)
const fullNarration = scenes.map((s) => s.narration || "").filter(Boolean).join(" ") || story.hook || "Money story.";
const audioPath = path.join(assetsDir, "voiceover.mp3");
const vttPath = path.join(assetsDir, "voiceover.vtt");

const voicesToTry = [voice, "en-US-GuyNeural", "en-US-AriaNeural", "en-US-JennyNeural"];
let ttsOk = false;
for (const v of voicesToTry) {
  try {
    execFileSync(
      "edge-tts",
      ["--voice", v, "--text", fullNarration, "--write-media", audioPath, "--write-subtitles", vttPath],
      { stdio: "inherit" },
    );
    ttsOk = true;
    break;
  } catch {
    console.warn(`[storybook-render] edge-tts failed for voice ${v}, trying next fallback...`);
  }
}

if (!ttsOk) {
  console.warn("[storybook-render] All edge-tts voices failed; falling back to gTTS.");
  execFileSync("gtts-cli", [fullNarration, "--lang", "en", "--output", audioPath], { stdio: "inherit" });
}

const audioDur = probeDuration(audioPath);
const totalDur = Number((audioDur + 0.6).toFixed(2));
let cues = fs.existsSync(vttPath) ? parseVtt(fs.readFileSync(vttPath, "utf8")) : [];
if (cues.length === 0) {
  cues = chunkCue({ start: 0.1, end: Number(audioDur.toFixed(2)), text: fullNarration }, 3);
}

// 2. Copy scene illustrations into project assets and assign even time windows
const sceneCount = Math.max(1, scenes.length);
const sceneStep = totalDur / sceneCount;
const scenesHtml = scenes
  .map((s, idx) => {
    const start = (idx * sceneStep).toFixed(2);
    const end = idx === sceneCount - 1 ? totalDur.toFixed(2) : ((idx + 1) * sceneStep).toFixed(2);
    const cam = s.camera || (idx % 2 === 0 ? "zoom-in" : "pan-left");
    let inner = '<div class="scene-fallback"></div>';
    if (s.path && fs.existsSync(s.path)) {
      const destName = `scene_${idx + 1}${path.extname(s.path) || ".jpg"}`;
      fs.copyFileSync(s.path, path.join(assetsDir, destName));
      inner = `<img class="scene-img" src="assets/${destName}" alt="scene ${idx + 1}" />`;
    }
    return `<div id="scene-${idx + 1}" class="scene-layer" data-scene-start="${start}" data-scene-end="${end}" data-camera="${escapeHtml(cam)}">${inner}</div>`;
  })
  .join("\n      ");

// 3. Build ripped-paper captions with red keyword highlights
const highlightWords = scenes.flatMap((s) => String(s.highlight_word || "").split(/\s+/)).filter(Boolean);
const captionsHtml = cues
  .map((c, idx) => {
    const inner = formatCaptionHtml(c.text, highlightWords);
    return `<span id="cap-${idx + 1}" class="caption-line" data-cap-start="${c.start}" data-cap-end="${c.end}">${inner}</span>`;
  })
  .join("\n        ");

const indexPath = path.join(projectDir, "index.html");
let indexHtml = fs.readFileSync(indexPath, "utf8");
indexHtml = indexHtml
  .replaceAll("{{DURATION}}", String(totalDur))
  .replaceAll("{{AUDIO_DURATION}}", String(Number(audioDur.toFixed(2))));
fs.writeFileSync(indexPath, indexHtml);

const compPath = path.join(projectDir, "compositions", "storybook.html");
let compHtml = fs.readFileSync(compPath, "utf8");
compHtml = compHtml
  .replaceAll("{{DURATION}}", String(totalDur))
  .replaceAll("{{TITLE_BANNER}}", escapeHtml(story.title_banner || story.hook || "MONEY RULE"))
  .replaceAll("{{SCENES_HTML}}", scenesHtml)
  .replaceAll("{{CAPTIONS_HTML}}", captionsHtml)
  .replaceAll("{{BG_COLOR}}", "#e6dac3")
  .replaceAll("{{BANNER_BG}}", "#e2c99e")
  .replaceAll("{{BANNER_FG}}", "#1c1917")
  .replaceAll("{{CAP_BG}}", "#faf7f0")
  .replaceAll("{{CAP_FG}}", "#141414")
  .replaceAll("{{HL_COLOR}}", "#dc2626")
  .replaceAll("{{FONT_FAMILY}}", '"Anton", sans-serif');
fs.writeFileSync(compPath, compHtml);

// 4. Lint and render with HyperFrames
fs.mkdirSync(RENDERS_DIR, { recursive: true });
const outMp4 = path.join(RENDERS_DIR, `${slug}.mp4`);

execFileSync("bun", [CLI_PATH, "lint", projectDir], { stdio: "inherit" });
execFileSync("bun", [CLI_PATH, "render", projectDir, "--output", outMp4, "--quality", "looks"], {
  stdio: "inherit",
});
console.log(`[storybook-render] Rendered ${outMp4}`);
