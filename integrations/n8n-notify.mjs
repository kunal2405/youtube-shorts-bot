// Optional webhook callback for n8n (https://github.com/n8n-io/n8n).

export async function notifyN8n(eventPayload, config = {}) {
  if (!config.enabled || !config.notifyOnRender) {
    return {
      provider: "n8n",
      status: "skipped",
      reason: "n8n.enabled or notifyOnRender is false in config/integrations.json",
    };
  }

  const webhookUrl = process.env[config.webhookUrlEnv || "N8N_WEBHOOK_URL"];
  if (!webhookUrl) {
    return {
      provider: "n8n",
      status: "skipped",
      reason: `Missing env var ${config.webhookUrlEnv || "N8N_WEBHOOK_URL"}`,
    };
  }

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(eventPayload),
  });

  if (!response.ok) {
    throw new Error(`n8n webhook failed: ${response.status} ${response.statusText}`);
  }

  return {
    provider: "n8n",
    status: "ok",
    httpStatus: response.status,
  };
}
