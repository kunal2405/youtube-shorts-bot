import type { Env } from "./index";

export async function handleTelegramWebhook(
  request: Request,
  env: Env,
  tursoExec: (env: Env, sql: string, args?: unknown[]) => Promise<unknown[]>,
  dispatchWorkflow: (env: Env, workflowFile: string, inputs?: Record<string, string>) => Promise<void>,
): Promise<Response> {
  const update = (await request.json()) as {
    callback_query?: { id: string; data?: string };
    message?: { text?: string };
  };

  if (update.message?.text?.trim() === "/resume") {
    await tursoExec(env, "UPDATE pipeline_state SET paused = 0, reason = NULL, updated_at = ? WHERE id = 1", [
      { type: "text", value: new Date().toISOString() },
    ]);
    return new Response("resumed", { status: 200 });
  }

  const data = update.callback_query?.data;
  if (!data || !data.includes(":")) return new Response("ok", { status: 200 });

  const [action, renderId] = data.split(":");
  if (action === "approve") {
    await tursoExec(
      env,
      "UPDATE renders SET status = 'approved', updated_at = ? WHERE render_id = ? AND status = 'pending_approval'",
      [{ type: "text", value: new Date().toISOString() }, { type: "text", value: renderId }],
    );
    await dispatchWorkflow(env, "publish-approved.yml", { render_id: renderId });
  } else if (action === "reject") {
    await tursoExec(
      env,
      "UPDATE renders SET status = 'rejected', updated_at = ? WHERE render_id = ? AND status = 'pending_approval'",
      [{ type: "text", value: new Date().toISOString() }, { type: "text", value: renderId }],
    );
    await tursoExec(env, "UPDATE pipeline_state SET paused = 1, reason = 'rejected', updated_at = ? WHERE id = 1", [
      { type: "text", value: new Date().toISOString() },
    ]);
  }
  return new Response("ok", { status: 200 });
}
