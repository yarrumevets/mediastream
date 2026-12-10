// Plays a title's preview clip over its cover while the title is hovered.
const HoverPreview = (() => {
  const previewUrl = (treePath) =>
    `/preview?path=${encodeURIComponent(treePath)}`;

  // Muted, looping, no controls. CSS makes it ignore the pointer, so clicks reach the folder link.
  const createPreviewVideo = (src) => {
    const elVideo = document.createElement("video");
    elVideo.classList.add("hoverPreview");
    elVideo.src = src;
    elVideo.muted = true;
    elVideo.loop = true;
    elVideo.playsInline = true;
    elVideo.disablePictureInPicture = true;
    elVideo.disableRemotePlayback = true;
    // Stays invisible until there is a frame to show.
    elVideo.addEventListener(
      "playing",
      () => {
        elVideo.classList.add("isPlaying");
        elVideo.dispatchEvent(new Event("previewchange", { bubbles: true }));
      },
      { once: true },
    );
    return elVideo;
  };

  // elTrigger: the hovered element. elContainer: the (positioned) element the clip covers.
  const attach = (elTrigger, elContainer, treePath) => {
    let elVideo = null;
    const show = () => {
      if (elVideo) return;
      elVideo = createPreviewVideo(previewUrl(treePath));
      elContainer.append(elVideo);
      elVideo.play().catch(() => {}); // Rejects if the hover ends before playback starts.
    };
    const hide = () => {
      if (!elVideo) return;
      elVideo.remove();
      elVideo.removeAttribute("src");
      elVideo.load(); // Stops any download still in progress.
      elVideo = null;
      elContainer.dispatchEvent(new Event("previewchange"));
    };
    elTrigger.addEventListener("mouseenter", show);
    elTrigger.addEventListener("mouseleave", hide);
  };

  return { attach };
})();
