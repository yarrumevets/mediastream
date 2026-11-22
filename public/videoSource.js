// Plays a video natively when the browser can, falling back to HLS streaming when it can't.
(() => {
  const MODE_INFO = {
    native: { icon: "\u{1F7E2}", label: "Native" },
    hls: { icon: "\u{1F535}", label: "HLS" },
  };
  // Attaches the HLS stream (hls.js, or the browser's own HLS support). Returns the hls.js instance, if any.
  const attachHls = (videoPlayer, streamUrl) => {
    if (window.Hls?.isSupported()) {
      const hls = new Hls();
      hls.on(Hls.Events.ERROR, (_, data) => {
        console.error("HLS error:", data);
      });
      hls.loadSource(streamUrl);
      hls.attachMedia(videoPlayer);
      return hls;
    }
    if (videoPlayer.canPlayType("application/vnd.apple.mpegurl")) {
      videoPlayer.src = streamUrl;
    }
    return null;
  };
  // restoreState(position, paused) re-applies playback after a source swap; onModeChange(mode) updates the UI.
  const create = ({
    videoPlayer,
    fileUrl,
    streamUrl,
    initialMode,
    restoreState,
    onModeChange,
  }) => {
    let mode = null;
    let hls = null;
    let autoFallback = initialMode === "native"; // Off once HLS is in use or a mode is chosen manually.
    const detach = () => {
      hls?.destroy();
      hls = null;
      videoPlayer.removeAttribute("src");
    };
    const load = (nextMode) => {
      detach();
      mode = nextMode;
      if (mode === "hls") hls = attachHls(videoPlayer, streamUrl);
      else videoPlayer.src = fileUrl;
      onModeChange(mode);
    };
    // Swaps sources mid-playback, keeping position and play / pause.
    const switchTo = (nextMode) => {
      if (nextMode === mode) return;
      const { currentTime, paused } = videoPlayer;
      videoPlayer.addEventListener(
        "loadedmetadata",
        () => restoreState(currentTime, paused),
        { once: true },
      );

      load(nextMode);
    };

    const fallBackToHls = () => {
      if (!autoFallback || mode !== "native") return;
      autoFallback = false;
      console.warn("Native playback unsupported; switching to HLS.");
      switchTo("hls");
    };
    videoPlayer.addEventListener("error", fallBackToHls);
    // Audio plays but the video codec is unsupported (no picture).
    videoPlayer.addEventListener("loadedmetadata", () => {
      if (videoPlayer.videoWidth === 0) fallBackToHls();
    });
    load(initialMode);
    return {
      getMode: () => mode,
      toggle: () => {
        autoFallback = false;
        switchTo(mode === "native" ? "hls" : "native");
      },
    };
  };
  window.VideoSource = { MODE_INFO, create };
})();
