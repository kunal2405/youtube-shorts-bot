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
    `${item.beat_3_title}. ${item.beat_3_body}`,
    `${item.cta_title}. ${item.cta_body}`,
  ]
    .filter(Boolean)
    .join(" ");
}

function fillTemplate(raw, item) {
  const map = {
    "{{DURATION}}": String(item.duration ?? 12),
    "{{ACCENT}}": item.accent || "#38bdf8",
    "{{ACCENT_2}}": item.accent2 || "#818cf8",
    "{{CATEGORY}}": escapeHtml(item.category),
    "{{HOOK}}": escapeHtml(item.hook),
    "{{SUBHOOK}}": escapeHtml(item.subhook),
    "{{BEAT_1_NUM}}": escapeHtml(item.beat_1_num),
    "{{BEAT_1_TITLE}}": escapeHtml(item.beat_1_title),
    "{{BEAT_1_BODY}}": escapeHtml(item.beat_1_body),
    "{{BEAT_2_NUM}}": escapeHtml(item.beat_2_num),
    "{{BEAT_2_TITLE}}": escapeHtml(item.beat_2_title),
    "{{BEAT_2_BODY}}": escapeHtml(item.beat_2_body),
    "{{BEAT_3_NUM}}": escapeHtml(item.beat_3_num),
    "{{BEAT_3_TITLE}}": escapeHtml(item.beat_3_title),
    "{{BEAT_3_BODY}}": escapeHtml(item.beat_3_body),
    "{{CTA_TITLE}}": escapeHtml(item.cta_title),
    "{{CTA_BODY}}": escapeHtml(item.cta_body),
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
    .filter((item) => item.status === "pending")
    .sort((a, b) => (weights[b.hook_type] ?? 1) - (weights[a.hook_type] ?? 1));

  if (pending.length === 0) {
    console.log("No pending topics left in queue/topics.json.");
    return;
  }

  const batch = pending.slice(0, limit);
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(RENDERS_DIR, { recursive: true });
  ensureTrackerHeader();

  const indexTpl = fs.readFileSync(path.join(TEMPLATE_DIR, "index.html"), "utf8");
  const reelTpl = fs.readFileSync(path.join(TEMPLATE_DIR, "compositions", "reel.html"), "utf8");
  const hfConfig = fs.readFileSync(path.join(TEMPLATE_DIR, "hyperframes.json"), "utf8");

  for (const item of batch) {
    const score = weights[item.hook_type] ?? 1;
    console.log(`\n[pipeline] Processing "${item.slug}" (hook_type=${item.hook_type}, weight=${score})`);

    const projectDir = path.join(BUILD_DIR, item.slug);
    fs.mkdirSync(path.join(projectDir, "compositions"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, "hyperframes.json"), hfConfig, "utf8");
    fs.writeFileSync(
      path.join(projectDir, "meta.json"),
      JSON.stringify({ id: item.slug, name: item.slug, createdAt: new Date().toISOString() }, null, 2),
      "utf8",
    );
    fs.writeFileSync(path.join(projectDir, "index.html"), fillTemplate(indexTpl, item), "utf8");
    fs.writeFileSync(path.join(projectDir, "compositions", "reel.html"), fillTemplate(reelTpl, item), "utf8");

    if (integrations) {
      const voResult = await generateVoiceover({
        text: buildVoiceScript(item),
        outputPath: path.join(projectDir, "assets", "voiceover.wav"),
        config: integrations.voiceStudio,
      });
      console.log(`[integration:voicestudio] status=${voResult.status}${voResult.reason ? ` (${voResult.reason})` : ""}`);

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
    if (dryRun) {
      console.log(`[pipeline] Dry run enabled — skipping render for ${item.slug}`);
      continue;
    }

    console.log(`[pipeline] Rendering ${item.slug} -> ${path.relative(ROOT, outputFile)}`);
    execFileSync(
      "bun",
      [CLI_PATH, "render", projectDir, "--output", outputFile, "--fps", "30", "--quality", quality, "--workers", "1"],
      { stdio: "inherit" },
    );

    const ts = new Date().toISOString();
    item.status = "rendered";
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
