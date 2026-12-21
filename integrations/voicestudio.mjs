import fs from "node:fs";
import path from "node:path";

// Placeholder adapter for local/self-hosted VoiceStudio
// (https://github.com/debpalash/VoiceStudio).
// Expects a running VoiceStudio HTTP server when enabled.

export async function generateVoiceover({ text, outputPath, config = {} }) {
  if (!config.enabled) {
    return {
      provider: "voicestudio",
      status: "skipped",
      reason: "voiceStudio.enabled is false in config/integrations.json",
    };
  }

  const baseUrl = (config.baseUrl || "http://localhost:8000").replace(/\/$/, "");
  const apiKey = process.env[config.apiKeyEnv || "VOICESTUDIO_API_KEY"];
  const headers = { "Content-Type": "application/json" };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const response = await fetch(`${baseUrl}/api/tts`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      text,
      voice: config.voicePreset || "us_male_crisp",
      format: config.outputFormat || "wav",
      sample_rate: config.sampleRate || 48000,
    }),
  });

  if (!response.ok) {
    throw new Error(`VoiceStudio TTS failed: ${response.status} ${response.statusText}`);
  }

  const audioBuffer = Buffer.from(await response.arrayBuffer());
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, audioBuffer);

  return {
    provider: "voicestudio",
    status: "ok",
    outputPath,
    bytes: audioBuffer.length,
  };
}
