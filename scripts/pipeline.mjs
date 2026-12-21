import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fetchTrendingTopics } from "../integrations/open-seo.mjs";
import { generateVoiceover } from "../integrations/voicestudio.mjs";
import { generateBroll } from "../integrations/open-higgsfield.mjs";
import { notifyN8n } from "../integrations/n8n-notify.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const WORKSPACE = path.resolve(ROOT, "..");
const CLI_PATH = path.join(WORKSPACE, "hyperframes", "packages", "cli", "dist", "cli.js");
const TEMPLATE_DIR = path.join(ROOT, "template");
const QUEUE_PATH = path.join(ROOT, "queue", "topics.json");
const FEEDBACK_PATH = path.join(ROOT, "queue", "feedback.json");
const BUILD_DIR = path.join(ROOT, "build");
const RENDERS_DIR = path.join(ROOT, "renders");
const TRACKER_PATH = path.join(ROOT, "tracker.csv");
const CONFIG_PATH = path.join(ROOT, "config", "integrations.json");
const EXAMPLE_CONFIG_PATH = path.join(ROOT, "config", "integrations.example.json");

const args = process.argv.slice(2);
const limitArg = args.find((a) => a.startsWith("--limit="));
const limit = limitArg ? Number.parseInt(limitArg.split("=")[1], 10) : 1;
const dryRun = args.includes("--dry-run");
const withIntegrations = args.includes("--with-integrations");
const checkIntegrations = args.includes("--check-integrations");
const formatArg = args.find((a) => a.startsWith("--format="));
const targetFormat = formatArg ? formatArg.split("=")[1] : "all";
const qualityArg = args.find((a) => a.startsWith("--quality="));
const quality = qualityArg ? qualityArg.split("=")[1] : "looks";

function loadIntegrationsConfig() {
  const file = fs.existsSync(CONFIG_PATH) ? CONFIG_PATH : EXAMPLE_CONFIG_PATH;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function buildVoiceScript(item) {
  return [
    item.hook,
    item.subhook,
    `${item.beat_1_title}. ${item.beat_1_body}`,
    `${item.beat_2_title}. ${item.beat_2_body}`,
    `${item.beat_3_title}. ${item.loop_expect ? `${item.loop_expect} ` : ""}${item.beat_3_body}`,
    `${item.cta_title}. ${item.cta_body}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function parseVttTime(ts) {
  const parts = ts.trim().replace(",", ".").split(":");
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(parts[0]) || 0;
}

function splitCaptionCue(cue, maxWords = 7) {
  const words = cue.text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [cue];
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  const totalDur = Math.max(0.4, cue.end - cue.start);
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
    const timeLineIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeLineIdx === -1) continue;
    const [rawStart, rawEnd] = lines[timeLineIdx].split("-->").map((s) => s.trim().split(" ")[0]);
    const text = lines.slice(timeLineIdx + 1).join(" ").replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    const start = parseVttTime(rawStart);
    const end = parseVttTime(rawEnd);
    cues.push(...splitCaptionCue({ start, end, text }));
  }
  return cues;
}

function buildFallbackCaptions(item, duration) {
  const lines = [
    item.hook,
    item.subhook,
    `${item.beat_1_title}: ${item.beat_1_body}`,
    `${item.beat_2_title}: ${item.beat_2_body}`,
    `${item.beat_3_title}: ${item.beat_3_body}`,
    `${item.cta_title} — ${item.cta_body}`,
  ].filter(Boolean);
  const step = Math.max(1.2, (duration - 0.6) / Math.max(1, lines.length));
  return lines.map((text, i) => ({
    start: Number((0.2 + i * step).toFixed(2)),
    end: Number(Math.min(duration - 0.2, 0.2 + (i + 1) * step - 0.1).toFixed(2)),
    text,
  }));
}

function probeAudioDuration(audioPath) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", audioPath],
    { encoding: "utf8" },
  );
  const val = Number.parseFloat(out.trim());
  return Number.isFinite(val) ? val : 12;
}

function generateEdgeTtsFromText(script, item, projectDir, filePrefix = "voiceover") {
  const audioPath = path.join(projectDir, "assets", `${filePrefix}.mp3`);
  const vttPath = path.join(projectDir, "assets", `${filePrefix}.vtt`);
  fs.mkdirSync(path.dirname(audioPath), { recursive: true });
  const voices = [
    item.voice || process.env.EDGE_TTS_VOICE || "en-US-AndrewNeural",
    "en-US-GuyNeural",
    "en-US-AriaNeural",
  ];
  let lastErr = null;
  for (const voice of voices) {
    try {
      execFileSync(
        "edge-tts",
        ["--voice", voice, "--text", script, "--write-media", audioPath, "--write-subtitles", vttPath],
        { stdio: "inherit" },
      );
      const audioDuration = probeAudioDuration(audioPath);
      const captions = fs.existsSync(vttPath) ? parseVtt(fs.readFileSync(vttPath, "utf8")) : [];
      return { audioPath, audioDuration, captions };
    } catch (err) {
      lastErr = err;
    }
  }
  try {
    console.warn("[pipeline] Edge-TTS failed on all voices; falling back to gTTS...");
    execFileSync("gtts-cli", [script, "--lang", "en", "--output", audioPath], { stdio: "inherit" });
    const audioDuration = probeAudioDuration(audioPath);
    return { audioPath, audioDuration, captions: [] };
  } catch {
    throw lastErr;
  }
}

function generateEdgeTts(item, projectDir) {
  return generateEdgeTtsFromText(buildVoiceScript(item), item, projectDir, "voiceover");
}

function muxAudioAndMusic({ videoPath, audioPath, outputPath, duration }) {
  const fadeOutStart = Math.max(0.5, duration - 2.0).toFixed(2);
  // Warm ambient chord pad (C2 + G2 + D3 + E3) low-passed and mixed at 14% under voiceover
  const bgmExpr =
    "0.28*sin(2*PI*130.81*t)+0.24*sin(2*PI*196.00*t)+0.22*sin(2*PI*293.66*t)+0.18*sin(2*PI*329.63*t)";
  const filter = audioPath
    ? `[1:a]aresample=48000,apad=whole_dur=${duration.toFixed(2)}[vo];` +
      `aevalsrc='${bgmExpr}':s=48000:d=${duration.toFixed(2)},lowpass=f=750,volume=0.14,` +
      `afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart}:d=2.0[bgm];` +
      `[vo][bgm]amix=inputs=2:duration=first:dropout_transition=2,alimiter=limit=0.95[aout]`
    : `aevalsrc='${bgmExpr}':s=48000:d=${duration.toFixed(2)},lowpass=f=750,volume=0.22,` +
      `afade=t=in:st=0:d=0.5,afade=t=out:st=${fadeOutStart}:d=2.0[aout]`;

  const inputs = audioPath ? ["-i", videoPath, "-i", audioPath] : ["-i", videoPath];
  execFileSync(
    "ffmpeg",
    [
      "-y",
      ...inputs,
      "-filter_complex",
      filter,
      "-map",
      "0:v:0",
      "-map",
      "[aout]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-shortest",
      outputPath,
    ],
    { stdio: "inherit" },
  );
}

function loadCharacterAssets(projectDir) {
  const charSrcDir = path.join(ROOT, "assets", "character");
  const poseNames = ["explain", "stressed", "thinking", "shocked", "pointing"];
  const poses = {};
  if (fs.existsSync(charSrcDir)) {
    for (const name of poseNames) {
      const file = path.join(charSrcDir, `${name}.png`);
      if (fs.existsSync(file)) {
        const destDir = path.join(projectDir, "assets", "character");
        fs.mkdirSync(destDir, { recursive: true });
        fs.copyFileSync(file, path.join(destDir, `${name}.png`));
        poses[name] = `assets/character/${name}.png`;
      }
    }
  }
  return {
    mode: Object.keys(poses).length > 0 ? "png" : "svg",
    poses,
  };
}

function fillTemplate(raw, item, duration, captions, character = { mode: "svg", poses: {} }) {
  const metricStart = Number(item.metric_start ?? 0);
  const metricEnd = Number(item.metric_end ?? 10000);
  const metricPrefix = item.metric_prefix ?? "$";
  const metricSuffix = item.metric_suffix ?? "";
  const map = {
    "{{DURATION}}": String(duration ?? item.duration ?? 12),
    "{{CAPTIONS_JSON}}": JSON.stringify(captions || []),
    "{{CHARACTER_MODE}}": character.mode || "svg",
    "{{CHARACTER_POSES_JSON}}": JSON.stringify(character.poses || {}),
    "{{ACCENT}}": item.accent || "#22c55e",
    "{{ACCENT_2}}": item.accent2 || "#38bdf8",
    "{{CATEGORY}}": escapeHtml(item.category),
    "{{HOOK}}": escapeHtml(item.hook),
    "{{SUBHOOK}}": escapeHtml(item.subhook),
    "{{METRIC_LABEL}}": escapeHtml(item.metric_label || "PROJECTED VALUE"),
    "{{METRIC_START}}": String(metricStart),
    "{{METRIC_END}}": String(metricEnd),
    "{{METRIC_PREFIX}}": escapeHtml(metricPrefix),
    "{{METRIC_SUFFIX}}": escapeHtml(metricSuffix),
    "{{METRIC_START_TEXT}}": escapeHtml(`${metricPrefix}${metricStart.toLocaleString("en-US")}${metricSuffix}`),
    "{{BEAT_1_NUM}}": escapeHtml(item.beat_1_num),
    "{{BEAT_1_TITLE}}": escapeHtml(item.beat_1_title),
    "{{BEAT_1_BODY}}": escapeHtml(item.beat_1_body),
    "{{BEAT_2_NUM}}": escapeHtml(item.beat_2_num),
    "{{BEAT_2_TITLE}}": escapeHtml(item.beat_2_title),
    "{{BEAT_2_BODY}}": escapeHtml(item.beat_2_body),
    "{{BEAT_3_NUM}}": escapeHtml(item.beat_3_num),
    "{{BEAT_3_TITLE}}": escapeHtml(item.beat_3_title),
    "{{BEAT_3_BODY}}": escapeHtml(item.beat_3_body),
    "{{LOOP_EXPECT}}": escapeHtml(item.loop_expect || "Most people assume the obvious answer."),
    "{{CTA_TITLE}}": escapeHtml(item.cta_title),
    "{{CTA_BODY}}": escapeHtml(item.cta_body),
    "{{SCENE_LABEL}}": escapeHtml(item.scene_label || item.category || "CHAPTER"),
    "{{SCENE_TITLE}}": escapeHtml(item.scene_title || item.hook || ""),
    "{{SCENE_SUBTITLE}}": escapeHtml(item.scene_subtitle || item.subhook || ""),
    "{{POINT_1}}": escapeHtml(item.point_1 || ""),
    "{{POINT_2}}": escapeHtml(item.point_2 || ""),
    "{{POINT_3}}": escapeHtml(item.point_3 || ""),
  };
  let out = raw;
  for (const [key, val] of Object.entries(map)) {
    out = out.replaceAll(key, val);
  }
  return out;
}

function ensureTrackerHeader() {
  if (!fs.existsSync(TRACKER_PATH)) {
    fs.writeFileSync(
      TRACKER_PATH,
      "timestamp,slug,hook_type,category,duration_s,status,output_file\n",
      "utf8",
    );
  }
}

async function runIntegrationChecks() {
  const cfg = loadIntegrationsConfig();
  const checks = {
    openSeo: await fetchTrendingTopics(cfg.openSeo),
    voiceStudio: await generateVoiceover({
      text: "Pipeline health check.",
      outputPath: path.join(BUILD_DIR, "_check", "voiceover.wav"),
      config: cfg.voiceStudio,
    }),
    openHiggsfield: await generateBroll({
      prompt: "Minimal dark tech workspace lighting, vertical 9:16",
      type: "image",
      config: cfg.openHiggsfield,
    }),
    n8n: await notifyN8n({ event: "health_check" }, cfg.n8n),
  };
  console.log(JSON.stringify(checks, null, 2));
}

async function main() {
  if (checkIntegrations) {
    await runIntegrationChecks();
    return;
  }

  const integrations = withIntegrations ? loadIntegrationsConfig() : null;
  if (integrations) {
    const seoResult = await fetchTrendingTopics(integrations.openSeo);
    console.log(`[integration:open-seo] status=${seoResult.status}${seoResult.reason ? ` (${seoResult.reason})` : ""}`);
  }

  const queue = JSON.parse(fs.readFileSync(QUEUE_PATH, "utf8"));
  const feedback = JSON.parse(fs.readFileSync(FEEDBACK_PATH, "utf8"));
  const weights = feedback.hook_type_weights || {};

  const pending = queue.items
    .filter((item) => {
      if (item.status !== "pending") return false;
      const fmt = item.format || "short";
      return targetFormat === "all" || fmt === targetFormat;
    })
    .sort((a, b) => (weights[b.hook_type] ?? 1) - (weights[a.hook_type] ?? 1));

  if (pending.length === 0) {
    console.log(`No pending topics left for format="${targetFormat}" in queue/topics.json.`);
    return;
  }

  const batch = pending.slice(0, limit);
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(RENDERS_DIR, { recursive: true });
  ensureTrackerHeader();

  for (const item of batch) {
    const itemFormat = item.format || "short";
    const score = weights[item.hook_type] ?? 1;
    console.log(`\n[pipeline] Processing "${item.slug}" (format=${itemFormat}, hook_type=${item.hook_type}, weight=${score})`);

    if (itemFormat === "long") {
      const longTplDir = path.join(ROOT, "template-finance-long");
      const longIndexTpl = fs.readFileSync(path.join(longTplDir, "index.html"), "utf8");
      const longSceneTpl = fs.readFileSync(path.join(longTplDir, "compositions", "scene.html"), "utf8");
      const longHfConfig = fs.readFileSync(path.join(longTplDir, "hyperframes.json"), "utf8");
      const chapters = Array.isArray(item.chapters) && item.chapters.length > 0 ? item.chapters : [];
      if (chapters.length === 0) {
        throw new Error(`Long-form item "${item.slug}" has no chapters.`);
      }

      const chapterFiles = [];
      let totalDuration = 0;
      let anyVo = false;
      let anyCaptions = false;

      for (let idx = 0; idx < chapters.length; idx++) {
        const ch = chapters[idx];
        const chDir = path.join(BUILD_DIR, `${item.slug}-ch${idx + 1}`);
        fs.mkdirSync(path.join(chDir, "compositions"), { recursive: true });
        fs.writeFileSync(path.join(chDir, "hyperframes.json"), longHfConfig, "utf8");
        fs.writeFileSync(
          path.join(chDir, "meta.json"),
          JSON.stringify({ id: `${item.slug}-ch${idx + 1}`, createdAt: new Date().toISOString() }, null, 2),
          "utf8",
        );

        let chAudio = null;
        let chDur = Number(ch.duration || 12);
        let chCaptions = [];
        const chScript = ch.narration || [ch.scene_title, ch.scene_subtitle, ch.point_1, ch.point_2, ch.point_3].filter(Boolean).join(". ");
        try {
          const tts = generateEdgeTtsFromText(chScript, item, chDir, "voiceover");
          chAudio = tts.audioPath;
          chDur = Math.max(8, Math.ceil((tts.audioDuration + 0.8) * 10) / 10);
          chCaptions = tts.captions;
          anyVo = true;
          if (chCaptions.length > 0) anyCaptions = true;
        } catch (err) {
          console.warn(`[pipeline] Edge-TTS unavailable for chapter ${idx + 1} (${err.message}); using fallback.`);
        }
        if (chCaptions.length === 0) {
          chCaptions = [{ start: 0.3, end: Math.max(1.5, chDur - 0.3), text: ch.scene_title || chScript.slice(0, 80) }];
          anyCaptions = true;
        }

        const merged = { ...item, ...ch };
        fs.writeFileSync(path.join(chDir, "index.html"), fillTemplate(longIndexTpl, merged, chDur, chCaptions), "utf8");
        fs.writeFileSync(path.join(chDir, "compositions", "scene.html"), fillTemplate(longSceneTpl, merged, chDur, chCaptions), "utf8");

        execFileSync("bun", [CLI_PATH, "lint", chDir], { stdio: "inherit" });
        if (!dryRun) {
          const rawCh = path.join(RENDERS_DIR, `${item.slug}.ch${idx + 1}.video.mp4`);
          const muxCh = path.join(RENDERS_DIR, `${item.slug}.ch${idx + 1}.mp4`);
          execFileSync(
            "bun",
            [CLI_PATH, "render", chDir, "--output", rawCh, "--fps", "30", "--quality", quality, "--workers", "1"],
            { stdio: "inherit" },
          );
          muxAudioAndMusic({ videoPath: rawCh, audioPath: chAudio, outputPath: muxCh, duration: chDur });
          if (fs.existsSync(rawCh)) fs.unlinkSync(rawCh);
          chapterFiles.push(muxCh);
        }
        totalDuration += chDur;
      }

      if (dryRun) {
        console.log(`[pipeline] Dry run enabled — skipping render/stitch for long-form ${item.slug}`);
        continue;
      }

      const outputFile = path.join(RENDERS_DIR, `${item.slug}.mp4`);
      const concatListPath = path.join(BUILD_DIR, `${item.slug}-concat.txt`);
      fs.writeFileSync(
        concatListPath,
        chapterFiles.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n") + "\n",
        "utf8",
      );
      execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", concatListPath, "-c", "copy", outputFile], {
        stdio: "inherit",
      });
      for (const f of chapterFiles) {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      }

      const ts = new Date().toISOString();
      item.status = "rendered";
      item.duration = Number(totalDuration.toFixed(1));
      item.has_voiceover = anyVo;
      item.has_captions = anyCaptions;
      item.rendered_at = ts;
      item.output_file = path.relative(ROOT, outputFile);
      feedback.history.push({
        timestamp: ts,
        slug: item.slug,
        hook_type: item.hook_type,
        category: item.category,
        duration_s: item.duration,
        output_file: item.output_file,
      });
      fs.appendFileSync(
        TRACKER_PATH,
        `${ts},${item.slug},${item.hook_type},"${item.category}",${item.duration},rendered,${item.output_file}\n`,
        "utf8",
      );
      continue;
    }

    const tplDir = item.template === "finance-short" ? path.join(ROOT, "template-finance-short") : TEMPLATE_DIR;
    const indexTpl = fs.readFileSync(path.join(tplDir, "index.html"), "utf8");
    const reelTpl = fs.readFileSync(path.join(tplDir, "compositions", "reel.html"), "utf8");
    const hfConfig = fs.readFileSync(path.join(tplDir, "hyperframes.json"), "utf8");

    const projectDir = path.join(BUILD_DIR, item.slug);
    fs.mkdirSync(path.join(projectDir, "compositions"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, "hyperframes.json"), hfConfig, "utf8");
    fs.writeFileSync(
      path.join(projectDir, "meta.json"),
      JSON.stringify({ id: item.slug, name: item.slug, createdAt: new Date().toISOString() }, null, 2),
      "utf8",
    );
    let audioPath = null;
    let duration = Number(item.duration || 12);
    let captions = [];

    if (integrations && integrations.voiceStudio && integrations.voiceStudio.enabled) {
      const voResult = await generateVoiceover({
        text: buildVoiceScript(item),
        outputPath: path.join(projectDir, "assets", "voiceover.wav"),
        config: integrations.voiceStudio,
      });
      console.log(`[integration:voicestudio] status=${voResult.status}${voResult.reason ? ` (${voResult.reason})` : ""}`);
      if (voResult.status === "ok" && fs.existsSync(voResult.outputPath)) {
        audioPath = voResult.outputPath;
        duration = Math.max(duration, Math.ceil((probeAudioDuration(audioPath) + 0.8) * 10) / 10);
      }
    }

    if (!audioPath) {
      try {
        console.log(`[pipeline] Generating free Edge-TTS voiceover & captions for ${item.slug}...`);
        const tts = generateEdgeTts(item, projectDir);
        audioPath = tts.audioPath;
        duration = Math.max(12, Math.ceil((tts.audioDuration + 0.8) * 10) / 10);
        captions = tts.captions;
        console.log(`[pipeline] Voiceover duration=${tts.audioDuration.toFixed(2)}s, video duration=${duration}s, cues=${captions.length}`);
      } catch (err) {
        console.warn(`[pipeline] Edge-TTS unavailable (${err.message}); using fallback captions + ambient music.`);
      }
    }

    if (captions.length === 0) {
      captions = buildFallbackCaptions(item, duration);
    }

    const character = loadCharacterAssets(projectDir);
    fs.writeFileSync(path.join(projectDir, "index.html"), fillTemplate(indexTpl, item, duration, captions, character), "utf8");
    fs.writeFileSync(path.join(projectDir, "compositions", "reel.html"), fillTemplate(reelTpl, item, duration, captions, character), "utf8");

    if (integrations) {
      const brollResult = await generateBroll({
        prompt: `${item.category}: ${item.hook}. Sleek dark tech aesthetic, vertical 9:16.`,
        type: "image",
        config: integrations.openHiggsfield,
      });
      console.log(`[integration:open-higgsfield] status=${brollResult.status}${brollResult.reason ? ` (${brollResult.reason})` : ""}`);
    }

    console.log(`[pipeline] Linting ${item.slug}...`);
    execFileSync("bun", [CLI_PATH, "lint", projectDir], { stdio: "inherit" });

    const outputFile = path.join(RENDERS_DIR, `${item.slug}.mp4`);
    const rawVideoFile = path.join(RENDERS_DIR, `${item.slug}.video.mp4`);
    if (dryRun) {
      console.log(`[pipeline] Dry run enabled — skipping render for ${item.slug}`);
      continue;
    }

    console.log(`[pipeline] Rendering ${item.slug} -> ${path.relative(ROOT, rawVideoFile)}`);
    execFileSync(
      "bun",
      [CLI_PATH, "render", projectDir, "--output", rawVideoFile, "--fps", "30", "--quality", quality, "--workers", "1"],
      { stdio: "inherit" },
    );

    console.log(`[pipeline] Mixing voiceover + background music -> ${path.relative(ROOT, outputFile)}`);
    muxAudioAndMusic({ videoPath: rawVideoFile, audioPath, outputPath: outputFile, duration });
    if (fs.existsSync(rawVideoFile)) {
      fs.unlinkSync(rawVideoFile);
    }

    const ts = new Date().toISOString();
    item.status = "rendered";
    item.duration = duration;
    item.has_voiceover = Boolean(audioPath);
    item.has_captions = captions.length > 0;
    item.rendered_at = ts;
    item.output_file = path.relative(ROOT, outputFile);

    feedback.history.push({
      timestamp: ts,
      slug: item.slug,
      hook_type: item.hook_type,
      category: item.category,
      duration_s: item.duration,
      output_file: item.output_file,
    });

    fs.appendFileSync(
      TRACKER_PATH,
      `${ts},${item.slug},${item.hook_type},"${item.category}",${item.duration},rendered,${item.output_file}\n`,
      "utf8",
    );

    if (integrations) {
      const notifyResult = await notifyN8n(
        {
          event: "render_completed",
          timestamp: ts,
          slug: item.slug,
          hook_type: item.hook_type,
          category: item.category,
          output_file: item.output_file,
        },
        integrations.n8n,
      );
      console.log(`[integration:n8n] status=${notifyResult.status}${notifyResult.reason ? ` (${notifyResult.reason})` : ""}`);
    }
  }

  if (!dryRun) {
    fs.writeFileSync(QUEUE_PATH, JSON.stringify(queue, null, 2) + "\n", "utf8");
    fs.writeFileSync(FEEDBACK_PATH, JSON.stringify(feedback, null, 2) + "\n", "utf8");
  }

  console.log("\n[pipeline] Done.");
}

main().catch((err) => {
  console.error("[pipeline] Error:", err);
  process.exit(1);
});
