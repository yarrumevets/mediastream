// Skip Intro button and end-of-episode countdown, for videos with detected intro / outro segments.
(() => {
  const BOUNDARY_LEAD_SECONDS = 1.5; // Skip to / trigger just shy of a segment boundary.
  const COUNTDOWN_SECONDS = 10;
  // Returns { intro, outro } (either may be null).
  const fetchSegments = async (mediaId) => {
    try {
      const res = await fetch(`/segments?${new URLSearchParams({ mediaId })}`);
      return await res.json();
    } catch (err) {
      console.error("Segments Error: ", err);
      return { intro: null, outro: null };
    }
  };
  // Shows the Skip Intro button while inside the intro.
  const setupIntroSkip = ({ videoPlayer, skipIntroButton }, intro) => {
    const skipTo = intro.end - BOUNDARY_LEAD_SECONDS;
    skipIntroButton.addEventListener("click", () => {
      videoPlayer.currentTime = skipTo;
    });
    videoPlayer.addEventListener("timeupdate", () => {
      const { currentTime } = videoPlayer;
      skipIntroButton.hidden =
        currentTime < intro.start || currentTime >= skipTo;
    });
  };
  // Past the outro start (with auto advance on), Next counts down then advances, unless Watch Credits is chosen.
  const setupOutroCountdown = (
    {
      videoPlayer,
      nextButton,
      watchCreditsButton,
      autoAdvanceToggle,
      onAdvance,
    },
    outro,
  ) => {
    const triggerAt = outro.start + BOUNDARY_LEAD_SECONDS;
    const nextLabel = nextButton.textContent;
    let timer = null;
    let remaining = 0;
    let dismissed = false; // Watch Credits chosen, or the video is done.
    const render = () => {
      const counting = timer !== null;
      nextButton.textContent = counting
        ? `Next in ${remaining}s ⏭`
        : nextLabel;
      watchCreditsButton.hidden = !counting;
    };
    const stop = () => {
      clearInterval(timer);
      timer = null;
      render();
    };
    const dismiss = () => {
      dismissed = true;
      stop();
    };
    const tick = () => {
      if (videoPlayer.paused) return;
      remaining -= 1;
      if (remaining > 0) {
        render();
      } else {
        dismiss();
        onAdvance();
      }
    };
    const start = () => {
      remaining = COUNTDOWN_SECONDS;
      timer = setInterval(tick, 1000);
      render();
    };
    const update = () => {
      const shouldCount =
        autoAdvanceToggle.checked &&
        !dismissed &&
        videoPlayer.currentTime >= triggerAt;
      if (shouldCount && timer === null) start();
      if (!shouldCount && timer !== null) stop();
    };
    watchCreditsButton.addEventListener("click", dismiss);
    videoPlayer.addEventListener("ended", dismiss); // The page's own auto advance handles the end.
    videoPlayer.addEventListener("timeupdate", update);
    autoAdvanceToggle.addEventListener("change", update);
  };
  const attach = async (options) => {
    if (!options.mediaId) return;
    const { intro, outro } = await fetchSegments(options.mediaId);
    if (intro) setupIntroSkip(options, intro);
    if (outro) setupOutroCountdown(options, outro);
  };
  window.SkipSegments = { attach };
})();
