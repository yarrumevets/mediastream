// Plays a video natively when the browser can, falling back to HLS streaming when it can't.
(() => {
  const DEFAULT_QUALITY = "480p";
  const MODE_INFO = {
    native: { icon: "\u{1F7E2}", label: "Native" },
    hls: { icon: "\u{1F535}", label: "HLS" },
  };
  // Attaches the HLS stream (hls.js, or the browser's own HLS support). Returns the hls.js instance, if any.
  const attachHls = (videoPlayer, streamUrl, startPosition = -1) => {
    if (window.Hls?.isSupported()) {
      const hls = new Hls({ startPosition }); // Avoids transcoding from the start when resuming.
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
    let quality = DEFAULT_QUALITY; // Never stored, so every page load starts at the default.
    let pendingResume = null; // { position, paused } while a swapped source is loading.
    const detach = () => {
      hls?.destroy();
      hls = null;
      videoPlayer.removeAttribute("src");
    };
    const load = (nextMode) => {
      detach();
      mode = nextMode;
      if (mode === "hls") {
        const qualityUrl = `${streamUrl}&quality=${quality}`;
        hls = attachHls(videoPlayer, qualityUrl, pendingResume?.position);
      } else {
        videoPlayer.src = fileUrl;
      }
      onModeChange(mode, pendingResume !== null);
    };

    // Reloads the source mid-playback, keeping position and play / pause.
    const reload = (nextMode) => {
      pendingResume = {
        position: videoPlayer.currentTime,
        paused: videoPlayer.paused,
      };
      load(nextMode);
    };

    const switchTo = (nextMode) => {
      if (nextMode !== mode) reload(nextMode);
    };

    const setQuality = (nextQuality) => {
      if (nextQuality === quality) return;
      quality = nextQuality;
      if (mode === "hls") reload(mode);
    };

    videoPlayer.addEventListener("loadedmetadata", () => {
      if (!pendingResume) return;
      const { position, paused } = pendingResume;
      pendingResume = null;
      restoreState(position, paused);
      onModeChange(mode, false);
    });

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
      setQuality,
      isSwitching: () => pendingResume !== null,
    };
  };
  window.VideoSource = { MODE_INFO, DEFAULT_QUALITY, create };
})();
