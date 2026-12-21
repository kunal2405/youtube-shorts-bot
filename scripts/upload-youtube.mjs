import fs from "node:fs";
import path from "node:path";

// Zero-dependency YouTube Data API v3 uploader for GitHub Actions / CLI.
// Required env vars: YT_CLIENT_ID, YT_CLIENT_SECRET, YT_REFRESH_TOKEN
// Optional env vars: YT_PRIVACY_STATUS (default: "private"), YT_CATEGORY_ID (default: "28")

const ROOT = path.resolve(import.meta.dirname, "..");
const QUEUE_PATH = path.join(ROOT, "queue", "topics.json");

const clientId = process.env.YT_CLIENT_ID;
const clientSecret = process.env.YT_CLIENT_SECRET;
const refreshToken = process.env.YT_REFRESH_TOKEN;
const privacyStatus = process.env.YT_PRIVACY_STATUS || "private";
const categoryId = process.env.YT_CATEGORY_ID || "28";

if (!clientId || !clientSecret || !refreshToken) {
  console.log("[youtube-upload] Skipping upload: set YT_CLIENT_ID, YT_CLIENT_SECRET, and YT_REFRESH_TOKEN.");
  process.exit(0);
}

function getLatestRendered() {
  const queue = JSON.parse(fs.readFileSync(QUEUE_PATH, "utf8"));
  const rendered = queue.items
    .filter((item) => item.status === "rendered" && item.output_file)
    .sort((a, b) => new Date(b.rendered_at || 0) - new Date(a.rendered_at || 0));
  if (rendered.length === 0) {
    throw new Error("No rendered videos found in queue/topics.json.");
  }
  return rendered[0];
}

async function getAccessToken() {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    throw new Error(`OAuth token exchange failed: ${res.status} ${await res.text()}`);
  }
  const data = await res.json();
  return data.access_token;
}

async function uploadVideo() {
  const item = getLatestRendered();
  const videoPath = path.join(ROOT, item.output_file);
  if (!fs.existsSync(videoPath)) {
    throw new Error(`Video file not found: ${videoPath}`);
  }

  const accessToken = await getAccessToken();
  const title = `${item.hook} #shorts`.slice(0, 100);
  const description = [
    item.subhook,
    "",
    `1. ${item.beat_1_title}: ${item.beat_1_body}`,
    `2. ${item.beat_2_title}: ${item.beat_2_body}`,
    `3. ${item.beat_3_title}: ${item.beat_3_body}`,
    "",
    `${item.cta_title} - ${item.cta_body}`,
  ]
    .filter((line) => line !== undefined)
    .join("\n");

  const metadata = {
    snippet: {
      title,
      description,
      categoryId,
      tags: ["shorts", "ai", "automation"],
    },
    status: {
      privacyStatus,
      selfDeclaredMadeForKids: false,
    },
  };

  // Start resumable upload session
  const initRes = await fetch(
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
      },
      body: JSON.stringify(metadata),
    },
  );

  if (!initRes.ok) {
    throw new Error(`YouTube upload init failed: ${initRes.status} ${await initRes.text()}`);
  }

  const uploadUrl = initRes.headers.get("location");
  if (!uploadUrl) {
    throw new Error("Missing resumable upload URL from YouTube API.");
  }

  const videoBytes = fs.readFileSync(videoPath);
  const putRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(videoBytes.length),
    },
    body: videoBytes,
  });

  if (!putRes.ok) {
    throw new Error(`YouTube video upload failed: ${putRes.status} ${await putRes.text()}`);
  }

  const result = await putRes.json();
  console.log(`[youtube-upload] Uploaded "${title}" -> https://youtube.com/shorts/${result.id} (${privacyStatus})`);
}

uploadVideo().catch((err) => {
  console.error("[youtube-upload] Error:", err);
  process.exit(1);
});