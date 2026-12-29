import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKSPACE = path.resolve(ROOT, "..");
const CLI_PATH = path.join(WORKSPACE, "hyperframes", "packages", "cli", "dist", "cli.js");
const TEMPLATE_DIR = path.join(ROOT, "template-storybook");
const BUILD_DIR = path.join(ROOT, "build");
const RENDERS_DIR = path.join(ROOT, "renders");

const VARIANTS = [
  {
    id: "storybook-classic",
    bg: "#e6dac3",
    bannerBg: "#e2c99e",
    bannerFg: "#1c1917",
    capBg: "#faf7f0",
    capFg: "#141414",
    hl: "#dc2626",
    shirt: "#d97706",
    font: '"Anton", sans-serif',
  },
  {
    id: "storybook-noir",
    bg: "#1c1917",
    bannerBg: "#f59e0b",
    bannerFg: "#111827",
    capBg: "#faf5eb",
    capFg: "#18181b",
    hl: "#d97706",
    shirt: "#f59e0b",
    font: '"Bebas Neue", sans-serif',
  },
  {
    id: "editorial-sketch",
    bg: "#f5f1e8",
    bannerBg: "#1e293b",
    bannerFg: "#f8fafc",
    capBg: "#ffffff",
    capFg: "#0f172a",
    hl: "#2563eb",
    shirt: "#2563eb",
    font: '"Oswald", sans-serif',
  },
  {
    id: "high-contrast-pop",
    bg: "#0f172a",
    bannerBg: "#22c55e",
    bannerFg: "#052e16",
    capBg: "#0b1120",
    capFg: "#f8fafc",
    hl: "#facc15",
    shirt: "#22c55e",
    font: '"Montserrat", sans-serif',
  },
];

const storyPath = process.argv[2];
if (!storyPath) {
  console.error("Usage: bun scripts/render-variants.mjs <story-json-path>");
  process.exit(1);
}

const story = JSON.parse(fs.readFileSync(path.resolve(storyPath), "utf8"));
const baseSlug = story.slug || "finance-story";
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
  return words
    .map((w, idx) => {
      const clean = w.toLowerCase().replace(/[^a-z0-9$%]/g, "");
      const isMatch = hlSet.has(clean) || (!highlightedAny && idx === words.length - 1 && words.length > 1);
      if (isMatch) {
        highlightedAny = true;
        return `<span class="hl">${escapeHtml(w)}</span>`;
      }
      return escapeHtml(w);
    })
    .join(" ");
}

function buildCharacterSvg(emotion, shirtColor) {
  let mouth = '<path d="M126 118 Q150 132 174 118" fill="none" stroke="#1c1917" stroke-width="6" stroke-linecap="round"/>';
  let brow = '<path d="M110 82 L134 86 M166 86 L190 82" stroke="#1c1917" stroke-width="5" stroke-linecap="round"/>';
  if (emotion === "shocked") {
    mouth = '<ellipse cx="150" cy="122" rx="14" ry="18" fill="#1c1917"/>';
    brow = '<path d="M108 74 Q122 64 136 74 M164 74 Q178 64 192 74" fill="none" stroke="#1c1917" stroke-width="5" stroke-linecap="round"/>';
  } else if (emotion === "stressed") {
    mouth = '<path d="M126 128 Q150 112 174 128" fill="none" stroke="#1c1917" stroke-width="6" stroke-linecap="round"/>';
    brow = '<path d="M110 88 L136 78 M190 88 L164 78" stroke="#1c1917" stroke-width="5" stroke-linecap="round"/>';
  }
  return `<svg class="char-svg" width="320" height="360" viewBox="0 0 300 340">
    <path d="M70 330 C70 210 230 210 230 330 Z" fill="${shirtColor}" stroke="#1c1917" stroke-width="7"/>
    <circle cx="150" cy="105" r="68" fill="#fde68a" stroke="#1c1917" stroke-width="7"/>
    <path d="M84 95 C90 36 210 36 216 95 C190 66 110 66 84 95 Z" fill="#1c1917"/>
    <circle cx="124" cy="100" r="16" fill="none" stroke="#1c1917" stroke-width="5"/>
    <circle cx="176" cy="100" r="16" fill="none" stroke="#1c1917" stroke-width="5"/>
    <line x1="140" y1="100" x2="160" y2="100" stroke="#1c1917" stroke-width="5"/>
    <circle cx="124" cy="100" r="5" fill="#1c1917"/>
    <circle cx="176" cy="100" r="5" fill="#1c1917"/>
    ${brow}
    ${mouth}
  </svg>`;
}

function buildPropSvg(propType, accent) {
  if (propType === "chart_rise" || propType === "rocket_goal") {
    return `<svg class="prop-svg" width="560" height="400" viewBox="0 0 560 400">
      <rect x="20" y="20" width="520" height="360" rx="28" fill="#faf7f0" stroke="#1c1917" stroke-width="8"/>
      <path class="chart-line" d="M70 310 L190 250 L300 265 L475 95" fill="none" stroke="${accent}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="460"/>
      <circle cx="475" cy="95" r="18" fill="${accent}"/>
    </svg>`;
  }
  if (propType === "phone_alert" || propType === "card_swipe") {
    return `<svg class="prop-svg" width="380" height="440" viewBox="0 0 380 440">
      <rect x="55" y="20" width="270" height="400" rx="34" fill="#1e293b" stroke="#1c1917" stroke-width="8"/>
      <rect x="75" y="55" width="230" height="320" rx="18" fill="#faf7f0"/>
      <rect x="95" y="105" width="190" height="74" rx="14" fill="${accent}"/>
      <text x="190" y="154" text-anchor="middle" font-size="38" font-weight="900" fill="#ffffff">ALERT $$$</text>
      <rect x="95" y="205" width="190" height="22" rx="10" fill="#cbd5e1"/>
      <rect x="95" y="245" width="140" height="22" rx="10" fill="#cbd5e1"/>
    </svg>`;
  }
  return `<svg class="prop-svg" width="460" height="380" viewBox="0 0 460 380">
    <rect x="30" y="50" width="400" height="280" rx="26" fill="#faf7f0" stroke="#1c1917" stroke-width="8"/>
    <circle cx="230" cy="190" r="88" fill="${accent}" opacity="0.22"/>
    <text x="230" y="218" text-anchor="middle" font-size="96" font-weight="900" fill="${accent}">$$$</text>
  </svg>`;
}

// Generate narration ONCE for all 4 variants
const sharedDir = path.join(BUILD_DIR, `${baseSlug}_shared`);
fs.mkdirSync(sharedDir, { recursive: true });
const fullNarration = scenes.map((s) => s.narration || "").filter(Boolean).join(" ") || story.hook || "Money story.";
const sharedAudio = path.join(sharedDir, "voiceover.mp3");
const sharedVtt = path.join(sharedDir, "voiceover.vtt");

let ttsOk = false;
for (const v of [voice, "en-US-GuyNeural", "en-US-AriaNeural", "en-US-JennyNeural"]) {
  try {
    execFileSync(
      "edge-tts",
      ["--voice", v, "--text", fullNarration, "--write-media", sharedAudio, "--write-subtitles", sharedVtt],
      { stdio: "inherit" },
    );
    ttsOk = true;
    break;
  } catch {
    console.warn(`[variants] edge-tts failed for ${v}`);
  }
}

if (!ttsOk) {
  const piperModel = process.env.PIPER_MODEL_PATH;
  if (piperModel && fs.existsSync(piperModel)) {
    console.log("[variants] Using Piper neural TTS fallback");
    const wavPath = path.join(sharedDir, "voiceover.wav");
    execFileSync("piper", ["--model", piperModel, "--output_file", wavPath], { input: fullNarration, stdio: ["pipe", "inherit", "inherit"] });
    execFileSync("ffmpeg", ["-y", "-i", wavPath, "-b:a", "192k", sharedAudio], { stdio: "inherit" });
    ttsOk = true;
  }
}

if (!ttsOk) {
  console.warn("[variants] Falling back to gTTS");
  execFileSync("gtts-cli", [fullNarration, "--lang", "en", "--output", sharedAudio], { stdio: "inherit" });
}

function computeWordTimeline(cues, fallbackDur) {
  const words = [];
  for (const c of cues) {
    const tokens = c.text.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const step = Math.max(0.05, (c.end - c.start) / tokens.length);
    tokens.forEach((t, i) => {
      words.push({
        word: t,
        start: c.start + i * step,
        end: i === tokens.length - 1 ? c.end : c.start + (i + 1) * step,
      });
    });
  }
  if (words.length === 0) {
    words.push({ word: "story", start: 0, end: fallbackDur });
  }
  return words;
}

function alignScenesToWords(scenes, wordTimeline, totalDur) {
  const count = Math.max(1, scenes.length);
  const totalWords = wordTimeline.length;
  let cursor = 0;
  return scenes.map((s, idx) => {
    const nWords = Math.max(1, String(s.narration || "").trim().split(/\s+/).filter(Boolean).length);
    const startIdx = Math.min(cursor, totalWords - 1);
    const endIdx = idx === count - 1 ? totalWords - 1 : Math.min(cursor + nWords - 1, totalWords - 1);
    const start = idx === 0 ? 0 : Number(wordTimeline[startIdx].start.toFixed(2));
    const end = idx === count - 1 ? Number(totalDur.toFixed(2)) : Number(wordTimeline[endIdx].end.toFixed(2));
    cursor = Math.min(endIdx + 1, totalWords - 1);
    return { ...s, start, end: Math.max(start + 0.5, end) };
  });
}

const audioDur = probeDuration(sharedAudio);
const totalDur = Number((audioDur + 0.6).toFixed(2));
let cues = fs.existsSync(sharedVtt) ? parseVtt(fs.readFileSync(sharedVtt, "utf8")) : [];
if (cues.length === 0) {
  cues = chunkCue({ start: 0.1, end: Number(audioDur.toFixed(2)), text: fullNarration }, 3);
}

const wordTimeline = computeWordTimeline(cues, audioDur);
const alignedScenes = alignScenesToWords(scenes, wordTimeline, totalDur);

const highlightWords = scenes.flatMap((s) => String(s.highlight_word || "").split(/\s+/)).filter(Boolean);
const captionsHtml = cues
  .map((c, idx) => `<span id="cap-${idx + 1}" class="caption-line" data-cap-start="${c.start}" data-cap-end="${c.end}">${formatCaptionHtml(c.text, highlightWords)}</span>`)
  .join("\n        ");

fs.mkdirSync(RENDERS_DIR, { recursive: true });
const rendered = [];

for (const v of VARIANTS) {
  const slug = `${baseSlug}_${v.id}`;
  const projectDir = path.join(BUILD_DIR, slug);
  fs.rmSync(projectDir, { recursive: true, force: true });
  fs.cpSync(TEMPLATE_DIR, projectDir, { recursive: true });

  const assetsDir = path.join(projectDir, "assets");
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.copyFileSync(sharedAudio, path.join(assetsDir, "voiceover.mp3"));

  const scenesHtml = alignedScenes
    .map((s, idx) => {
      const start = s.start.toFixed(2);
      const end = s.end.toFixed(2);
      const cam = s.camera || (idx % 2 === 0 ? "zoom-in" : "zoom-out");
      let bgHtml = '<div class="scene-illustrated-bg"></div>';
      if (s.path && fs.existsSync(s.path)) {
        const destName = `scene_${idx + 1}${path.extname(s.path) || ".jpg"}`;
        fs.copyFileSync(s.path, path.join(assetsDir, destName));
        bgHtml = `<img class="scene-img" src="assets/${destName}" alt="scene ${idx + 1}" />`;
      }
      const propHtml = buildPropSvg(s.prop_type || "coin_stack", v.hl);
      const charHtml = buildCharacterSvg(s.emotion || "explain", v.shirt);
      const badgeText = s.highlight_word ? `<div class="callout-badge">${escapeHtml(s.highlight_word)}</div>` : "";
      return `<div id="scene-${idx + 1}" class="scene-layer" data-scene-start="${start}" data-scene-end="${end}" data-camera="${escapeHtml(cam)}">
        <div class="scene-bg-art">${bgHtml}</div>
        <div class="stage-floor"></div>
        <div class="prop-stage">${propHtml}</div>
        ${badgeText}
        <div class="character-stage">${charHtml}</div>
      </div>`;
    })
    .join("\n      ");

  const indexPath = path.join(projectDir, "index.html");
  fs.writeFileSync(
    indexPath,
    fs.readFileSync(indexPath, "utf8")
      .replaceAll("{{DURATION}}", String(totalDur))
      .replaceAll("{{AUDIO_DURATION}}", String(Number(audioDur.toFixed(2)))),
  );

  const compPath = path.join(projectDir, "compositions", "storybook.html");
  fs.writeFileSync(
    compPath,
    fs.readFileSync(compPath, "utf8")
      .replaceAll("{{DURATION}}", String(totalDur))
      .replaceAll("{{TITLE_BANNER}}", escapeHtml(story.title_banner || story.hook || "MONEY RULE"))
      .replaceAll("{{SCENES_HTML}}", scenesHtml)
      .replaceAll("{{CAPTIONS_HTML}}", captionsHtml)
      .replaceAll("{{BG_COLOR}}", v.bg)
      .replaceAll("{{BANNER_BG}}", v.bannerBg)
      .replaceAll("{{BANNER_FG}}", v.bannerFg)
      .replaceAll("{{CAP_BG}}", v.capBg)
      .replaceAll("{{CAP_FG}}", v.capFg)
      .replaceAll("{{HL_COLOR}}", v.hl)
      .replaceAll("{{FONT_FAMILY}}", v.font),
  );

  const outMp4 = path.join(RENDERS_DIR, `${slug}.mp4`);
  execFileSync("bun", [CLI_PATH, "lint", projectDir], { stdio: "inherit" });
  execFileSync("bun", [CLI_PATH, "render", projectDir, "--output", outMp4, "--quality", "looks"], {
    stdio: "inherit",
  });
  rendered.push({ id: v.id, mp4: outMp4 });
}

console.log("[variants] Rendered:", JSON.stringify(rendered, null, 2));
