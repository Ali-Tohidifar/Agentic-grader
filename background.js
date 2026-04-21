const LOG_STORAGE_KEY = "debugLogs";
const LOG_MAX_ENTRIES = 1000;

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

async function configureSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    await writeLog("info", "sidepanel_behavior_configured", {
      openPanelOnActionClick: true
    });
  } catch (error) {
    console.warn("Could not configure side panel behavior:", error);
    await writeLog("error", "sidepanel_behavior_failed", {
      error: stringifyError(error)
    });
  }
}

async function captureVisibleWindow() {
  const [activeTab] = await chrome.tabs.query({
    active: true,
    currentWindow: true
  });

  if (!activeTab) {
    throw new Error("No active tab found for screenshot.");
  }

  const dataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, {
    format: "png"
  });

  await writeLog("info", "capture_visible_tab_success", {
    tabId: activeTab.id,
    windowId: activeTab.windowId,
    url: activeTab.url || "",
    dataLength: dataUrl.length
  });

  return { dataUrl };
}

async function getLogs() {
  const stored = await chrome.storage.local.get(LOG_STORAGE_KEY);
  return Array.isArray(stored?.[LOG_STORAGE_KEY]) ? stored[LOG_STORAGE_KEY] : [];
}

async function writeLog(level, event, details = {}) {
  const logs = await getLogs();
  logs.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    level,
    event,
    details: sanitizeDetails(details)
  });

  while (logs.length > LOG_MAX_ENTRIES) {
    logs.shift();
  }

  await chrome.storage.local.set({ [LOG_STORAGE_KEY]: logs });
}

function sanitizeDetails(details) {
  if (!details || typeof details !== "object") {
    return details;
  }

  const clone = JSON.parse(JSON.stringify(details));
  if (clone.apiKey) {
    clone.apiKey = "[REDACTED]";
  }
  if (clone.base64DataLength) {
    clone.base64DataLength = Number(clone.base64DataLength);
  }
  if (clone.dataUrl && typeof clone.dataUrl === "string") {
    clone.dataUrl = `[omitted:${clone.dataUrl.length}]`;
  }

  return clone;
}

async function exportLogsToLocalFolder() {
  const logs = await getLogs();
  const payload = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      extensionVersion: chrome.runtime.getManifest().version,
      logs
    },
    null,
    2
  );
  const fileStamp = new Date().toISOString().replace(/[:.]/g, "-");
  const downloadUrl =
    "data:application/json;charset=utf-8," + encodeURIComponent(payload);

  const downloadId = await chrome.downloads.download({
    url: downloadUrl,
    filename: `ai-grader-logs/debug-log-${fileStamp}.json`,
    saveAs: false
  });
  await writeLog("info", "logs_exported", {
    downloadId,
    entries: logs.length
  });
  return downloadId;
}

async function exportJsonToLocalFolder(filenamePrefix, payloadObject) {
  const payload = JSON.stringify(payloadObject, null, 2);
  const fileStamp = new Date().toISOString().replace(/[:.]/g, "-");
  const downloadUrl =
    "data:application/json;charset=utf-8," + encodeURIComponent(payload);

  return chrome.downloads.download({
    url: downloadUrl,
    filename: `ai-grader-logs/${filenamePrefix}-${fileStamp}.json`,
    saveAs: false
  });
}

function stringifyError(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "CAPTURE_FRAME") {
    (async () => {
      try {
        await writeLog("info", "capture_requested", {
          senderContext: sender?.id || "unknown"
        });
        const captureResult = await captureVisibleWindow();
        sendResponse({ ok: true, ...captureResult });
      } catch (error) {
        await writeLog("error", "capture_failed", {
          error: stringifyError(error)
        });
        sendResponse({
          ok: false,
          error: stringifyError(error)
        });
      }
    })();

    return true;
  }

  if (message?.type === "LOG_EVENT") {
    writeLog(
      message.level || "info",
      message.event || "unknown_event",
      message.details || {}
    );
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "EXPORT_LOGS") {
    (async () => {
      try {
        const downloadId = await exportLogsToLocalFolder();
        sendResponse({ ok: true, downloadId });
      } catch (error) {
        sendResponse({ ok: false, error: stringifyError(error) });
      }
    })();
    return true;
  }

  if (message?.type === "CLEAR_LOGS") {
    (async () => {
      await chrome.storage.local.remove(LOG_STORAGE_KEY);
      await writeLog("info", "logs_cleared", {});
      sendResponse({ ok: true });
    })();
    return true;
  }

  if (message?.type === "EXPORT_PROMPT_CONFIG") {
    (async () => {
      try {
        if (!message.payload || typeof message.payload !== "object") {
          throw new Error("Missing config payload.");
        }
        const downloadId = await exportJsonToLocalFolder(
          "prompt-config",
          message.payload
        );
        await writeLog("info", "prompt_config_exported", { downloadId });
        sendResponse({ ok: true, downloadId });
      } catch (error) {
        await writeLog("error", "prompt_config_export_failed", {
          error: stringifyError(error)
        });
        sendResponse({ ok: false, error: stringifyError(error) });
      }
    })();
    return true;
  }

  return false;
});
