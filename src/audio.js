const TARGET_VOLUME = 0.72;
const FADE_MS = 1800;

export function createSongController(src = "./song.mp3") {
  const audio = new Audio(src);
  audio.loop = true;
  audio.preload = "auto";
  audio.volume = 0;
  audio.playsInline = true;

  let muted = false;
  let started = false;
  let fadeRaf = 0;
  const listeners = new Set();

  function emit() {
    for (const fn of listeners) fn({ muted, started, playing: !audio.paused });
  }

  function cancelFade() {
    if (fadeRaf) {
      cancelAnimationFrame(fadeRaf);
      fadeRaf = 0;
    }
  }

  function fadeTo(target, durationMs = FADE_MS) {
    cancelFade();
    const from = audio.volume;
    const t0 = performance.now();
    const step = (now) => {
      const k = Math.min(1, (now - t0) / Math.max(1, durationMs));
      const eased = 1 - Math.pow(1 - k, 3);
      audio.volume = Math.max(0, Math.min(1, from + (target - from) * eased));
      if (k < 1) {
        fadeRaf = requestAnimationFrame(step);
      } else {
        fadeRaf = 0;
      }
    };
    fadeRaf = requestAnimationFrame(step);
  }

  function play() {
    if (muted) return;
    if (started && !audio.paused) return;
    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        started = true;
        fadeTo(TARGET_VOLUME, FADE_MS);
        emit();
      }).catch(() => {
        // Autoplay blocked or file missing — will retry on next user tap
        emit();
      });
    } else {
      started = true;
      fadeTo(TARGET_VOLUME, FADE_MS);
      emit();
    }
  }

  function toggleMute() {
    muted = !muted;
    if (muted) {
      audio.muted = true;
      cancelFade();
      audio.volume = 0;
    } else {
      audio.muted = false;
      if (!started || audio.paused) {
        play();
      } else {
        fadeTo(TARGET_VOLUME, 500);
      }
    }
    emit();
  }

  function bindButton(btn) {
    if (!btn) return;
    const render = () => {
      btn.textContent = muted ? "🔇 muted" : "🔊 music";
      btn.setAttribute("aria-pressed", String(muted));
      btn.setAttribute("title", muted ? "Unmute music (M)" : "Mute music (M)");
      btn.classList.toggle("is-muted", muted);
    };
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMute();
    });
    listeners.add(render);
    render();
  }

  return {
    play,
    toggleMute,
    bindButton,
    isMuted: () => muted,
  };
}
