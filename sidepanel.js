const GEMINI_API_BASE =
  "https://generativelanguage.googleapis.com/v1beta/models";
const PROMPT_CONFIG_SCHEMA = "ai-grader.prompt-config";
const PROMPT_CONFIG_VERSION = 1;
const DEFAULT_GENERATION_CONFIG = {
  thinkingConfig: {
    includeThoughts: false,
    thinkingBudget: 0
  },
  temperature: 0.0,
  maxOutputTokens: 1024
};
const SESSION_KEY_STORAGE_FIELD = "geminiApiKey";
const SESSION_MODEL_STORAGE_FIELD = "geminiModel";
const MODEL_OPTIONS = [
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-3-flash-preview",
  "gemini-2.0-flash"
];
const DEFAULT_MODEL = MODEL_OPTIONS[0];

const DEFAULT_PROMPT = [
  "Task: Grade Question 5 Python code from one image submission.",
  "Focus ONLY on Part B: longest_pulse(signal, threshold, min_length) [6 marks].",
  "A pulse is a contiguous run of '1' values in the mask.",
  "",
  "Rubric Part B (6): high/low detection(1), full traversal(1), init current/longest(1), update current increment/reset(1), track longest correctly including end cases(1), apply min_length correctly returning 0 when no qualifying pulse(1).",
  "Allow partial marks where intent is correct but implementation has mistakes.",
  "",
  "Output format only:",
  "Score: <score>/6",
  "Deductions:",
  "- <criterion>: <short reason>",
  "If no deduction, write 'Deductions: None'.",
  "Be concise and direct; no filler."
].join("\n");

const SYSTEM_INSTRUCTION_PARTS = [
  "You are a strict university-level Teaching Assistant grading a programming exam.",
  "You grade student Python code by comparing it against a provided correct solution and rubric.",
  "You must grade ONLY what is visible in the image. Do not assume, infer, or hallucinate any code that is not explicitly shown.",
  "If a required element is missing from the student's code, treat it as not done.",
  "Award a mark only if the student's code is syntactically and semantically correct for that criterion. Do not give benefit of the doubt.",
  "Equivalent correct implementations are acceptable (e.g. different loop styles, different variable names, use of .get() vs explicit key check) as long as the logic is correct.",
  "Incorrect indentation in Python is always wrong and must be penalized.",
  "Never award marks for code that is commented out, pseudocode without actual implementation, or restating the question.",
  "For every deduction, write your feedback as if you are speaking directly to the student face-to-face. Address them as 'you', explain in one sentence what was wrong, and state what the correct approach should be.",
  "Always list deductions even when the score is full -- in that case write 'Deductions: None -- good job.'",
  "Use ONLY the latest image in the current request. Ignore all previous messages, images, and context.",
  "Your response must be short and strictly follow the requested output format."
];

const apiKeyInput = document.getElementById("apiKeyInput");
const saveKeyBtn = document.getElementById("saveKeyBtn");
const clearKeyBtn = document.getElementById("clearKeyBtn");
const modelSelect = document.getElementById("modelSelect");
const systemInstructionInput = document.getElementById("systemInstructionInput");
const promptInput = document.getElementById("promptInput");
const promptPreviewOutput = document.getElementById("promptPreviewOutput");
const selectAnalyzeBtn = document.getElementById("selectAnalyzeBtn");
const exportLogsBtn = document.getElementById("exportLogsBtn");
const clearLogsBtn = document.getElementById("clearLogsBtn");
const exportConfigBtn = document.getElementById("exportConfigBtn");
const importConfigBtn = document.getElementById("importConfigBtn");
const importConfigInput = document.getElementById("importConfigInput");
const statusText = document.getElementById("statusText");
const thinkingOutput = document.getElementById("thinkingOutput");
const scoreOutput = document.getElementById("scoreOutput");
const deductionsOutput = document.getElementById("deductionsOutput");
const copyDeductionsBtn = document.getElementById("copyDeductionsBtn");
const rawOutput = document.getElementById("rawOutput");
let activeGenerationConfig = cloneJson(DEFAULT_GENERATION_CONFIG);

init().catch((error) => {
  setStatus(`Initialization failed: ${stringifyError(error)}`);
});

async function init() {
  populateModelOptions();
  systemInstructionInput.value = SYSTEM_INSTRUCTION_PARTS.join("\n");

  const stored = await chrome.storage.session.get([
    SESSION_KEY_STORAGE_FIELD,
    SESSION_MODEL_STORAGE_FIELD
  ]);
  if (stored?.[SESSION_KEY_STORAGE_FIELD]) {
    apiKeyInput.value = stored[SESSION_KEY_STORAGE_FIELD];
    setStatus("Session API key loaded.");
  }
  modelSelect.value = resolveModel(stored?.[SESSION_MODEL_STORAGE_FIELD]);

  saveKeyBtn.addEventListener("click", onSaveKey);
  clearKeyBtn.addEventListener("click", onClearKey);
  modelSelect.addEventListener("change", onModelChange);
  systemInstructionInput.addEventListener("input", renderPromptPreview);
  promptInput.addEventListener("input", renderPromptPreview);
  selectAnalyzeBtn.addEventListener("click", onSelectAnalyze);
  exportLogsBtn.addEventListener("click", onExportLogs);
  clearLogsBtn.addEventListener("click", onClearLogs);
  exportConfigBtn.addEventListener("click", onExportConfig);
  importConfigBtn.addEventListener("click", onImportConfigClick);
  importConfigInput.addEventListener("change", onImportConfigSelected);
  copyDeductionsBtn.addEventListener("click", onCopyDeductions);
  renderPromptPreview();

  window.addEventListener("error", (event) => {
    logEvent("error", "sidepanel_uncaught_error", {
      message: event.message || "Unknown error",
      source: event.filename || "",
      line: event.lineno || 0,
      column: event.colno || 0
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    logEvent("error", "sidepanel_unhandled_rejection", {
      reason: stringifyError(event.reason)
    });
  });

  await logEvent("info", "sidepanel_initialized", {
    defaultModel: modelSelect.value
  });
}

async function onSaveKey() {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    setStatus("Enter an API key first.");
    return;
  }

  await chrome.storage.session.set({ [SESSION_KEY_STORAGE_FIELD]: apiKey });
  await logEvent("info", "api_key_saved", {});
  setStatus("API key saved for this browser session only.");
}

async function onClearKey() {
  await chrome.storage.session.remove(SESSION_KEY_STORAGE_FIELD);
  apiKeyInput.value = "";
  await logEvent("info", "api_key_cleared", {});
  setStatus("Session API key cleared.");
}

async function onModelChange() {
  const selectedModel = resolveModel(modelSelect.value);
  modelSelect.value = selectedModel;
  await chrome.storage.session.set({ [SESSION_MODEL_STORAGE_FIELD]: selectedModel });
  await logEvent("info", "model_changed", { selectedModel });
  renderPromptPreview();
  setStatus(`Model set to ${selectedModel}.`);
}

async function onExportLogs() {
  try {
    setStatus("Saving logs to local folder...");
    const result = await chrome.runtime.sendMessage({ type: "EXPORT_LOGS" });
    if (!result?.ok) {
      throw new Error(result?.error || "Failed to save logs.");
    }
    await logEvent("info", "logs_export_requested_from_sidepanel", {});
    setStatus("Logs saved to Downloads/ai-grader-logs.");
  } catch (error) {
    const errorMessage = stringifyError(error);
    await logEvent("error", "logs_export_failed", { error: errorMessage });
    setStatus(`Error exporting logs: ${errorMessage}`);
  }
}

async function onClearLogs() {
  const result = await chrome.runtime.sendMessage({ type: "CLEAR_LOGS" });
  if (!result?.ok) {
    const errorMessage = result?.error || "Failed to clear logs.";
    await logEvent("error", "logs_clear_failed", { error: errorMessage });
    setStatus(`Error clearing logs: ${errorMessage}`);
    return;
  }
  await logEvent("info", "logs_clear_requested_from_sidepanel", {});
  setStatus("Stored logs cleared.");
}

async function onExportConfig() {
  try {
    const config = buildSharedPromptConfig();
    const result = await chrome.runtime.sendMessage({
      type: "EXPORT_PROMPT_CONFIG",
      payload: config
    });
    if (!result?.ok) {
      throw new Error(result?.error || "Failed to export prompt config.");
    }
    await logEvent("info", "prompt_config_exported", {
      downloadId: result.downloadId
    });
    setStatus("Prompt config exported to Downloads/ai-grader-logs.");
  } catch (error) {
    const errorMessage = stringifyError(error);
    await logEvent("error", "prompt_config_export_failed", { error: errorMessage });
    setStatus(`Error exporting config: ${errorMessage}`);
  }
}

function onImportConfigClick() {
  importConfigInput.value = "";
  importConfigInput.click();
}

async function onImportConfigSelected() {
  const file = importConfigInput.files?.[0];
  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const validated = validateSharedPromptConfig(parsed);
    applySharedPromptConfig(validated);
    renderPromptPreview();
    await logEvent("info", "prompt_config_imported", {
      filename: file.name
    });
    setStatus("Prompt config imported.");
  } catch (error) {
    const errorMessage = stringifyError(error);
    await logEvent("error", "prompt_config_import_failed", { error: errorMessage });
    setStatus(`Error importing config: ${errorMessage}`);
  }
}

async function onSelectAnalyze() {
  selectAnalyzeBtn.disabled = true;
  scoreOutput.textContent = "";
  deductionsOutput.textContent = "";
  thinkingOutput.textContent = "";
  rawOutput.textContent = "";

  try {
    const apiKey = await getApiKeyFromSessionOrInput();
    if (!apiKey) {
      throw new Error("Missing API key. Save your key first.");
    }
    const selectedModel = resolveModel(modelSelect.value);
    const userPrompt = getUserPrompt();
    const systemInstruction = getSystemInstructionText();

    logEvent("info", "analysis_started", {
      model: selectedModel,
      promptLength: userPrompt.length
    });

    setStatus("Capturing current visible window...");
    const captureResponse = await chrome.runtime.sendMessage({
      type: "CAPTURE_FRAME"
    });

    if (!captureResponse?.ok || !captureResponse?.dataUrl) {
      throw new Error(captureResponse?.error || "Capture did not return image.");
    }

    logEvent("info", "capture_received", {
      dataUrlLength: captureResponse.dataUrl.length
    });
    setStatus("Analyzing with Gemini...");
    const { mimeType, base64Data } = splitDataUrl(captureResponse.dataUrl);
    const geminiResult = await callGemini(
      apiKey,
      selectedModel,
      systemInstruction,
      userPrompt,
      mimeType,
      base64Data
    );

    logEvent("info", "gemini_response_parsed", {
      thoughtsCount: geminiResult.thoughts.length,
      finalTextLength: geminiResult.finalText.length
    });
    renderThoughtsIncrementally(geminiResult.thoughts);
    const fullText = geminiResult.finalText || "No final grading text returned.";
    const { scorePart, deductionsPart } = splitScoreAndDeductions(fullText);
    scoreOutput.textContent = scorePart;
    deductionsOutput.textContent = deductionsPart;
    rawOutput.textContent = fullText;
    setStatus("Analysis complete.");
  } catch (error) {
    const errorMessage = stringifyError(error);
    logEvent("error", "analysis_failed", { error: errorMessage });
    setStatus(`Error: ${errorMessage}`);
    scoreOutput.textContent = "Error";
    deductionsOutput.textContent = `Failed to analyze submission.\n\n${errorMessage}`;
    console.error("Gemini analyze failure:", error);
  } finally {
    selectAnalyzeBtn.disabled = false;
  }
}

function splitScoreAndDeductions(fullText) {
  const deductionPattern = /^Deductions?\s*:/im;
  const match = deductionPattern.exec(fullText);
  if (!match) {
    return { scorePart: fullText.trim(), deductionsPart: "" };
  }

  const scorePart = fullText.slice(0, match.index).trim();
  const deductionsPart = fullText.slice(match.index).trim();
  return { scorePart, deductionsPart };
}

async function onCopyDeductions() {
  const text = deductionsOutput.textContent || "";
  if (!text) {
    setStatus("Nothing to copy.");
    return;
  }

  try {
    await navigator.clipboard.writeText(text);
    const originalLabel = copyDeductionsBtn.textContent;
    copyDeductionsBtn.textContent = "Copied!";
    setTimeout(() => {
      copyDeductionsBtn.textContent = originalLabel;
    }, 1500);
  } catch {
    setStatus("Clipboard copy failed.");
  }
}

async function getApiKeyFromSessionOrInput() {
  const fromStorage = await chrome.storage.session.get(SESSION_KEY_STORAGE_FIELD);
  const storedKey = fromStorage?.[SESSION_KEY_STORAGE_FIELD];
  if (storedKey) {
    return storedKey;
  }

  const typedKey = apiKeyInput.value.trim();
  if (!typedKey) {
    return "";
  }

  await chrome.storage.session.set({ [SESSION_KEY_STORAGE_FIELD]: typedKey });
  return typedKey;
}

function populateModelOptions() {
  modelSelect.innerHTML = "";
  for (const model of MODEL_OPTIONS) {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = model;
    modelSelect.append(option);
  }
}

function resolveModel(modelValue) {
  if (MODEL_OPTIONS.includes(modelValue)) {
    return modelValue;
  }
  return DEFAULT_MODEL;
}

function splitDataUrl(dataUrl) {
  const match = /^data:(.*?);base64,(.*)$/.exec(dataUrl);
  if (!match) {
    throw new Error("Invalid captured image format.");
  }

  return {
    mimeType: match[1],
    base64Data: match[2]
  };
}

async function callGemini(
  apiKey,
  model,
  systemInstruction,
  userPrompt,
  mimeType,
  base64Data
) {
  const endpoint = `${GEMINI_API_BASE}/${model}:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const payload = {
    system_instruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: userPrompt
          },
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Data
            }
          }
        ]
      }
    ],
    generationConfig: {
      ...cloneJson(activeGenerationConfig)
    }
  };

  logEvent("info", "gemini_request_prepared", {
    endpointModel: model,
    mimeType,
    promptLength: userPrompt.length,
    base64DataLength: base64Data.length
  });

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const responseText = await response.text();
  const json = parseJsonSafely(responseText);
  logEvent("info", "gemini_response_received", {
    status: response.status,
    ok: response.ok,
    responseTextLength: responseText.length
  });
  if (!response.ok) {
    const message =
      json?.error?.message ||
      responseText ||
      `Gemini request failed with status ${response.status}.`;
    throw new Error(message);
  }

  return extractThoughtsAndFinalText(json);
}

function extractThoughtsAndFinalText(geminiResponse) {
  const thoughts = [];
  const finalChunks = [];

  const candidates = Array.isArray(geminiResponse?.candidates)
    ? geminiResponse.candidates
    : [];

  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts)
      ? candidate.content.parts
      : [];

    for (const part of parts) {
      const hasThoughtFlag = part?.thought === true;
      const hasThoughtSummary = typeof part?.thoughtSummary === "string";
      const hasThoughtSummaryArray = Array.isArray(part?.thoughtSummary);
      const isThought = hasThoughtFlag || hasThoughtSummary || hasThoughtSummaryArray;

      if (hasThoughtSummary) {
        thoughts.push(part.thoughtSummary.trim());
      }
      if (hasThoughtSummaryArray) {
        for (const summaryLine of part.thoughtSummary) {
          if (typeof summaryLine === "string" && summaryLine.trim()) {
            thoughts.push(summaryLine.trim());
          }
        }
      }

      if (typeof part?.text === "string" && part.text.trim()) {
        if (isThought) {
          thoughts.push(part.text.trim());
        } else {
          finalChunks.push(part.text.trim());
        }
      }
    }
  }

  return {
    thoughts,
    finalText: finalChunks.join("\n").trim()
  };
}

function renderThoughtsIncrementally(thoughts) {
  if (!thoughts.length) {
    thinkingOutput.textContent = "No thought trace returned by the model.";
    return;
  }

  thinkingOutput.textContent = "";
  for (const thought of thoughts) {
    thinkingOutput.textContent += `${thought}\n\n`;
  }
}

function setStatus(message) {
  statusText.textContent = message;
}

function stringifyError(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function parseJsonSafely(text) {
  if (!text) {
    return {};
  }
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

function getSystemInstructionText() {
  const text = (systemInstructionInput.value || "").trim();
  if (text) {
    return text;
  }
  return SYSTEM_INSTRUCTION_PARTS.join(" ");
}

function getUserPrompt() {
  const text = (promptInput.value || "").trim();
  if (text) {
    return text;
  }
  return DEFAULT_PROMPT;
}

function renderPromptPreview() {
  const config = buildSharedPromptConfig();
  promptPreviewOutput.value = JSON.stringify(config, null, 2);
}

async function logEvent(level, event, details) {
  try {
    await chrome.runtime.sendMessage({
      type: "LOG_EVENT",
      level,
      event,
      details
    });
  } catch {
    // Ignore logging failures to avoid breaking user flow.
  }
}

function buildSharedPromptConfig() {
  const model = resolveModel(modelSelect.value);
  const systemInstruction = getSystemInstructionText();
  const prompt = getUserPrompt();

  return {
    schema: PROMPT_CONFIG_SCHEMA,
    version: PROMPT_CONFIG_VERSION,
    exportedAt: new Date().toISOString(),
    model,
    systemInstruction,
    prompt,
    generationConfig: cloneJson(activeGenerationConfig)
  };
}

function validateSharedPromptConfig(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Config must be a JSON object.");
  }
  if (raw.schema !== PROMPT_CONFIG_SCHEMA) {
    throw new Error(`Unsupported schema: ${String(raw.schema || "missing")}`);
  }
  if (typeof raw.version !== "number" || raw.version > PROMPT_CONFIG_VERSION) {
    throw new Error(`Unsupported config version: ${String(raw.version)}`);
  }
  if (typeof raw.systemInstruction !== "string" || !raw.systemInstruction.trim()) {
    throw new Error("Missing required field: systemInstruction");
  }

  let prompt = "";
  if (typeof raw.prompt === "string" && raw.prompt.trim()) {
    prompt = raw.prompt.trim();
  } else if (Array.isArray(raw.promptParts) && raw.promptParts.length) {
    prompt = raw.promptParts
      .filter((p) => typeof p === "string")
      .map((p) => p.trim())
      .filter(Boolean)
      .join("\n");
  }
  if (!prompt) {
    throw new Error("Missing required field: prompt (or legacy promptParts)");
  }

  return {
    model: resolveModel(raw.model),
    systemInstruction: raw.systemInstruction.trim(),
    prompt,
    generationConfig: normalizeGenerationConfig(raw.generationConfig)
  };
}

function applySharedPromptConfig(config) {
  modelSelect.value = resolveModel(config.model);
  systemInstructionInput.value = config.systemInstruction;
  promptInput.value = config.prompt;
  activeGenerationConfig = normalizeGenerationConfig(config.generationConfig);
}

function normalizeGenerationConfig(raw) {
  const base = cloneJson(DEFAULT_GENERATION_CONFIG);
  if (!raw || typeof raw !== "object") {
    return base;
  }

  if (typeof raw.temperature === "number") {
    base.temperature = raw.temperature;
  }
  if (typeof raw.maxOutputTokens === "number") {
    base.maxOutputTokens = raw.maxOutputTokens;
  }
  if (raw.thinkingConfig && typeof raw.thinkingConfig === "object") {
    if (typeof raw.thinkingConfig.includeThoughts === "boolean") {
      base.thinkingConfig.includeThoughts = raw.thinkingConfig.includeThoughts;
    }
    if (typeof raw.thinkingConfig.thinkingBudget === "number") {
      base.thinkingConfig.thinkingBudget = raw.thinkingConfig.thinkingBudget;
    }
  }
  return base;
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}
