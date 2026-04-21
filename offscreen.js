async function captureSingleFrameDataUrl() {
  let stream;
  const video = document.createElement("video");
  video.playsInline = true;
  video.muted = true;

  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 1, max: 3 }
      },
      audio: false
    });

    video.srcObject = stream;
    await video.play();

    if (!video.videoWidth || !video.videoHeight) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight);
    const context = canvas.getContext("2d");

    if (!context) {
      throw new Error("Could not create a canvas context.");
    }

    context.drawImage(video, 0, 0, video.videoWidth, video.videoHeight);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    const dataUrl = await blobToDataUrl(blob);

    return dataUrl;
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    }
    video.srcObject = null;
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => {
      resolve(reader.result);
    };
    reader.onerror = () => {
      reject(new Error("Failed to convert image blob to Data URL."));
    };

    reader.readAsDataURL(blob);
  });
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type !== "OFFSCREEN_CAPTURE_FRAME" || !message.requestId) {
    return false;
  }

  (async () => {
    try {
      const dataUrl = await captureSingleFrameDataUrl();
      await chrome.runtime.sendMessage({
        type: "OFFSCREEN_CAPTURE_RESULT",
        requestId: message.requestId,
        ok: true,
        dataUrl
      });
    } catch (error) {
      await chrome.runtime.sendMessage({
        type: "OFFSCREEN_CAPTURE_RESULT",
        requestId: message.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  })();

  return false;
});
