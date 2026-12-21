// Placeholder adapter for OpenSEO (https://github.com/every-app/open-seo).
// Uses DataForSEO or an OpenSEO MCP/REST endpoint when enabled.

export async function fetchTrendingTopics(config = {}) {
  if (!config.enabled) {
    return {
      provider: "open-seo",
      status: "skipped",
      reason: "openSeo.enabled is false in config/integrations.json",
      topics: [],
    };
  }

  const apiKey = process.env[config.apiKeyEnv || "OPENSEO_DATAFORSEO_KEY"];
  if (!apiKey) {
    return {
      provider: "open-seo",
      status: "skipped",
      reason: `Missing env var ${config.apiKeyEnv || "OPENSEO_DATAFORSEO_KEY"}`,
      topics: [],
    };
  }

  const keywords = config.seedKeywords || ["ai agents", "ai workflows"];
  const url = `${(config.baseUrl || "https://api.dataforseo.com/v3").replace(/\/$/, "")}/keywords_data/google_ads/search_volume/live`;

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${apiKey}`,
    },
    body: JSON.stringify([
      {
        keywords,
        location_name: config.targetRegion === "US" ? "United States" : config.targetRegion,
        language_code: config.language || "en",
      },
    ]),
  });

  if (!response.ok) {
    throw new Error(`OpenSEO request failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const rows = data?.tasks?.[0]?.result || [];
  return {
    provider: "open-seo",
    status: "ok",
    topics: rows.map((row) => ({
      keyword: row.keyword,
      searchVolume: row.search_volume ?? null,
      competition: row.competition ?? null,
    })),
  };
}
