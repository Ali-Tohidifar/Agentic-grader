# AI Grading Assistant (MV3 Side Panel)

Manifest V3 Chrome Extension that captures the current visible browser window, then sends one image frame to Gemini for grading.

## Features

- Persistent Side Panel UI using `chrome.sidePanel`
- `Select & Analyze` capture flow using `chrome.tabs.captureVisibleTab`
- Gemini REST API call with:
  - strict system instruction
  - image passed as Base64 (`inline_data`)
  - thinking enabled (`thinkingConfig`)
- Separate UI sections for:
  - Thinking Process (muted/collapsible)
  - Final Output
- Session-only API key storage (`chrome.storage.session`)
- Clear API key action from the side panel
- Gemini model selection from a dropdown
- Custom user prompt input that is sent with the image
- Versioned prompt config export/import (JSON) shared with Python helper
- Debug logger that stores events in `chrome.storage.local`
- Log export to local folder: `Downloads/ai-grader-logs/`

## File Structure

- `manifest.json`
- `background.js`
- `sidepanel.html`
- `sidepanel.css`
- `sidepanel.js`
- `gemini_llm_call.py` (standalone LLM request debugger)

## Setup

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Click the extension action icon to open the Side Panel.
5. Paste your Gemini API key and click **Save**.
   - Key is stored only for the current browser session.
6. Pick the Gemini model from the **Gemini Model** dropdown.
   - Default is `gemini-2.5-flash-lite` for fastest grading latency.
7. Optionally edit system instruction and prompt parts.
8. Click **Analyze** to capture the currently visible browser window.
9. Optional sync controls inside **Gemini Settings**:
   - **Export Prompt Config** (writes JSON to `Downloads/ai-grader-logs/`)
   - **Import Prompt Config** (loads JSON into the panel fields)
10. To save debug logs to disk, click **Save Logs Locally**.

## Usage

1. Open the page containing the student work.
2. Open the extension Side Panel.
3. Save API key (or click **Clear** to remove it from session storage).
4. Choose a Gemini model.
5. Write or adjust your prompt.
6. Click **Analyze** (no screen-share picker is shown).
7. Wait for:
   - Thinking Process to populate
   - Final Output to show concise grade/feedback
8. Optional debug controls:
   - **Save Logs Locally** downloads `debug-log-*.json` to `Downloads/ai-grader-logs/`
   - **Clear Logs** resets stored logs

## Standalone Python LLM Call Debugger

Use `gemini_llm_call.py` when you want to inspect/analyze the exact Gemini payload outside Chrome.

Robust sync workflow:

1. In side panel, tune model/system instruction/prompt parts.
2. Click **Export Prompt Config**.
3. In Python helper, pass that exported JSON using `--config`.
4. Optionally override individual fields via CLI flags.

Precedence is:
`defaults < --config values < CLI overrides`.

Example:

```bash
python3 gemini_llm_call.py \
  --api-key "YOUR_API_KEY" \
  --image-path "/absolute/path/to/screenshot.png" \
  --config "/Users/<you>/Downloads/ai-grader-logs/prompt-config-<timestamp>.json" \
  --model "gemini-3-flash-preview" \
  --print-payload
```

Optional prompt overrides:

```bash
python3 gemini_llm_call.py \
  --api-key "YOUR_API_KEY" \
  --image-path "/absolute/path/to/screenshot.png" \
  --config "/Users/<you>/Downloads/ai-grader-logs/prompt-config-<timestamp>.json" \
  --prompt-part-1 "Grade this submission." \
  --prompt-part-2 "Only use the latest image." \
  --prompt-part-3 "Be concise." \
  --temperature 0.05 \
  --max-output-tokens 500 \
  --thinking-budget 16000 \
  --include-thoughts true
```

## Run / Reload During Development

1. Make code changes in this folder.
2. Go to `chrome://extensions`.
3. Find **AI Grading Assistant Side Panel**.
4. Click **Reload** on the extension card.
5. Re-open the side panel and test again.
6. For debugging:
   - Service worker logs: click **service worker** link in the extension card.
   - Side panel logs: right click inside side panel -> **Inspect**.
   - Export structured logs from the panel with **Save Logs Locally**.

## Notes on Security

- Client-side extensions cannot fully protect API keys from local compromise.
- Session-only storage reduces persistence risk versus local storage.
- For stronger protection, move Gemini calls to a backend relay and keep API keys server-side.

## Manual Verification Checklist

- Side panel opens on extension action click.
- API key saves and loads within current browser session only.
- Capture flow returns a screenshot of the currently visible browser window.
- Gemini request succeeds and returns thought + final text sections.
- Errors are handled for:
  - missing API key
  - missing active tab / capture failure
  - API/network failure
