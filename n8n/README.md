# n8n + Optional Integrations Setup

## 1. Import the workflow into n8n
1. Open your self-hosted or local **n8n** instance.
2. Go to **Workflows → Import from File** and select `hyperframes-reel-pipeline.workflow.json`.
3. Open the **Pipeline Config** node and update `automationRoot` to the real path of your `content-automation` folder on that machine.

## 2. Enable optional tools
1. Copy `../config/integrations.example.json` to `../config/integrations.json`.
2. Copy `../.env.example` to `../.env` and set keys only for the services you turn on:
   - `OPENSEO_DATAFORSEO_KEY` for **OpenSEO** (`every-app/open-seo`)
   - `VOICESTUDIO_API_KEY` (optional) for local **VoiceStudio** (`debpalash/VoiceStudio`)
   - `HIGGSFIELD_API_KEY` (`id:secret`) for **OpenHiggsfield** (`wide-trace/open-higgsfield`)
   - `N8N_WEBHOOK_URL` (optional) if you want `pipeline.mjs` to post render completion events back to n8n
3. Flip `"enabled": true` for each integration you want active, and enable the corresponding optional HTTP node inside n8n.

## 3. Test from the CLI
- Check integration wiring safely (no API calls while disabled):
  `bun scripts/pipeline.mjs --check-integrations`
- Dry run with hooks attached:
  `bun scripts/pipeline.mjs --limit=1 --dry-run --with-integrations`
