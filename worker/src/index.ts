import { handleTelegramWebhook } from "./telegram";

export interface Env {
  TURSO_DATABASE_URL: string;
  TURSO_AUTH_TOKEN: string;
  GITHUB_TOKEN: string;
  GITHUB_REPO: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
}

async function tursoExec(env: Env, sql: string, args: unknown[] = []): Promise<unknown[]> {
  const url = env.TURSO_DATABASE_URL.replace("libsql://", "https://").replace(/\/$/, "") + "/v2/pipeline";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.TURSO_AUTH_TOKEN}`,
    },
    body: JSON.stringify({
      requests: [{ type: "execute", stmt: { sql, args } }, { type: "close" }],
    }),
  });
  if (!res.ok) throw new Error(`Turso error: ${res.status}`);
  const data = (await res.json()) as { results: Array<{ response: { result: { rows: unknown[] } } }> };
  return data.results?.[0]?.response?.result?.rows ?? [];
}

async function dispatchWorkflow(env: Env, workflowFile: string, inputs: Record<string, string> = {}): Promise<void> {
  const res = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${workflowFile}/dispatches`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "clipbot-poller",
      },
      body: JSON.stringify({ ref: "main", inputs }),
    },
  );
  if (!res.ok) throw new Error(`GitHub dispatch failed: ${res.status}`);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "POST") {
      return handleTelegramWebhook(request, env, tursoExec, dispatchWorkflow);
    }
    return new Response("ClipBot Poller OK", { status: 200 });
  },

  async scheduled(_event: ScheduledEvent, env: Env, _ctx: ExecutionContext): Promise<void> {
    const stateRows = (await tursoExec(env, "SELECT paused FROM pipeline_state WHERE id = 1")) as Array<
      Array<{ value: string }>
    >;
    const paused = stateRows?.[0]?.[0]?.value === "1";
    if (paused) return;

    let spikeDetected = false;
    try {
      const reddit = await fetch("https://www.reddit.com/r/personalfinance/hot.json?limit=5", {
        headers: { "User-Agent": "ClipBotPoller/1.0" },
      });
      if (reddit.ok) {
        const json = (await reddit.json()) as {
          data?: { children?: Array<{ data?: { title?: string; ups?: number } }> };
        };
        for (const child of json.data?.children ?? []) {
          const ups = child.data?.ups ?? 0;
          const title = child.data?.title ?? "";
          if (title && ups >= 500) {
            spikeDetected = true;
            await tursoExec(
              env,
              "INSERT OR IGNORE INTO questions (question, subreddit, upvotes, created_at) VALUES (?, ?, ?, ?)",
              [
                { type: "text", value: title },
                { type: "text", value: "personalfinance" },
                { type: "integer", value: String(ups) },
                { type: "text", value: new Date().toISOString() },
              ],
            );
          }
        }
      }
    } catch {
      // Resilient to transient rate limits
    }

    if (spikeDetected) {
      await dispatchWorkflow(env, "generate-and-review.yml");
    }
  },
};
