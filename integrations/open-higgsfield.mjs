// Placeholder adapter for OpenHiggsfield (https://github.com/wide-trace/open-higgsfield).
// Matches its { model, prompt, media, settings } contract with Authorization: Key <api_key>.

export async function generateBroll({ prompt, type = "image", config = {} }) {
  const model = type === "video" ? config.videoModel || "kling-v1.6" : config.imageModel || "flux-schnell";
  const payload = {
    model,
    prompt,
    media: [],
    settings: {
      aspect_ratio: config.aspectRatio || "9:16",
    },
  };

  if (!config.enabled) {
    return {
      provider: "open-higgsfield",
      status: "skipped",
      reason: "openHiggsfield.enabled is false in config/integrations.json",
      payload,
    };
  }

  const apiKey = process.env[config.apiKeyEnv || "HIGGSFIELD_API_KEY"];
  if (!apiKey) {
    return {
      provider: "open-higgsfield",
      status: "skipped",
      reason: `Missing env var ${config.apiKeyEnv || "HIGGSFIELD_API_KEY"}`,
      payload,
    };
  }

  const baseUrl = (config.baseUrl || "https://openhiggsfield.ai/api").replace(/\/$/, "");
  const response = await fetch(`${baseUrl}/${model}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Key ${apiKey}`,
    },
    body: JSON.stringify({
      prompt: payload.prompt,
      aspect_ratio: payload.settings.aspect_ratio,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenHiggsfield request failed: ${response.status} ${response.statusText}`);
  }

  const result = await response.json();
  return {
    provider: "open-higgsfield",
    status: "submitted",
    requestId: result.request_id || result.id || null,
    statusUrl: result.request_id ? `${baseUrl}/requests/${result.request_id}/status` : null,
    result,
  };
}
