const TEASES = [
  "nice try 😉",
  "nope, wrong button!",
  "only yes works here ❤️",
  "you really thought you could click no? 😂",
  "it's Christmas, Aagi — click yes! ✨",
  "still running away… 🏃‍♀️",
  "okay fine, just tap yes already 🎁",
];

function startAmbientFx(canvas) {
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0, dpr = 1;
  let raf = 0;
  let stopped = false;

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener("resize", resize);

  const flakes = Array.from({ length: 68 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.0 + Math.random() * 2.4,
    vx: (Math.random() - 0.5) * 0.35,
    vy: 0.35 + Math.random() * 0.75,
    a: 0.25 + Math.random() * 0.55,
    gold: Math.random() < 0.28,
    phase: Math.random() * Math.PI * 2,
  }));

  const bursts = [];

  const drawHeart = (x, y, size, color, alpha, rot) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(size, size);
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0.3);
    ctx.bezierCurveTo(0, 0, -0.55, -0.1, -0.55, -0.42);
    ctx.bezierCurveTo(-0.55, -0.78, -0.1, -0.82, 0, -0.46);
    ctx.bezierCurveTo(0.1, -0.82, 0.55, -0.78, 0.55, -0.42);
    ctx.bezierCurveTo(0.55, -0.1, 0, 0, 0, 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  let last = performance.now();
  const tick = (now) => {
    if (stopped) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, w, h);

    for (const f of flakes) {
      f.phase += dt * 1.4;
      f.x += f.vx + Math.sin(f.phase) * 0.25;
      f.y += f.vy;
      if (f.y > h + 10) { f.y = -10; f.x = Math.random() * w; }
      if (f.x < -10) f.x = w + 10;
      if (f.x > w + 10) f.x = -10;
      ctx.globalAlpha = f.a * (0.7 + 0.3 * Math.sin(f.phase * 1.3));
      ctx.fillStyle = f.gold ? "#f4d07c" : "#fff7ee";
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = bursts.length - 1; i >= 0; i--) {
      const p = bursts[i];
      p.life -= dt;
      if (p.life <= 0) { bursts.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
      p.rot += p.vr * dt;
      const alpha = Math.min(1, p.life / p.maxLife);
      if (p.heart) {
        drawHeart(p.x, p.y, p.size, p.color, alpha, p.rot);
      } else {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.25, -p.size * 0.14, p.size * 0.5, p.size * 0.28);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);

  return {
    burst(cx, cy) {
      const palette = ["#e02446", "#f5cb70", "#fff4df", "#2d936c", "#ff758f"];
      for (let i = 0; i < 64; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 130 + Math.random() * 340;
        const maxLife = 0.9 + Math.random() * 0.7;
        bursts.push({
          x: cx,
          y: cy,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 120,
          rot: (Math.random() - 0.5) * Math.PI,
          vr: (Math.random() - 0.5) * 6,
          size: 10 + Math.random() * 14,
          color: palette[i % palette.length],
          heart: Math.random() < 0.58,
          life: maxLife,
          maxLife,
        });
      }
    },
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    },
    resume() {
      if (!stopped) return;
      stopped = false;
      window.addEventListener("resize", resize);
      last = performance.now();
      raf = requestAnimationFrame(tick);
    },
  };
}

export function initEnvelope({ onOpen, onAccept, startHidden = false }) {
  const overlay = document.getElementById("envOverlay");
  const envelope = document.getElementById("envelope");
  const seal = document.getElementById("waxSeal");
  const btnYes = document.getElementById("btnYes");
  const btnNo = document.getElementById("btnNo");
  const teaseEl = document.getElementById("letterTease");
  const fxCanvas = document.getElementById("envFx");
  const fx = startAmbientFx(fxCanvas);

  let state = startHidden ? "hidden" : "sealed"; // sealed | opening | prompt | accepted | hidden
  let dodges = 0;

  if (startHidden) {
    overlay.classList.add("is-hidden", "is-gone");
    fx.stop();
  }

  function openEnvelope() {
    if (state !== "sealed") return;
    state = "opening";
    onOpen?.();
    overlay.classList.add("is-opening");
    setTimeout(() => {
      if (state !== "opening") return;
      state = "prompt";
      overlay.classList.add("is-open");
      btnYes.focus({ preventScroll: true });
    }, 640);
  }

  function moveNoButton() {
    if (state !== "prompt") return;
    dodges++;
    // Reparent to overlay body once fleeing so CSS transform on .env-letter doesn't offset position: fixed
    if (!btnNo.classList.contains("is-running")) {
      const rect = btnNo.getBoundingClientRect();
      overlay.appendChild(btnNo);
      btnNo.classList.add("is-running");
      btnNo.style.left = `${rect.left}px`;
      btnNo.style.top = `${rect.top}px`;
      // Force layout before animating to target
      void btnNo.offsetWidth;
    }

    const pad = 22;
    const bw = btnNo.offsetWidth || 88;
    const bh = btnNo.offsetHeight || 42;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const letterEl = document.getElementById("envLetter");
    const letterRect = letterEl ? letterEl.getBoundingClientRect() : btnYes.getBoundingClientRect();
    const yesRect = btnYes.getBoundingClientRect();
    const curX = parseFloat(btnNo.style.left) || vw / 2;
    const curY = parseFloat(btnNo.style.top) || vh / 2;

    const overlaps = (cx, cy, r, margin) =>
      cx < r.right + margin &&
      cx + bw > r.left - margin &&
      cy < r.bottom + margin &&
      cy + bh > r.top - margin;

    let bestX = pad;
    let bestY = pad;
    let bestScore = -1;

    // Prefer spots completely outside the letter card so text & Yes button stay spotless
    for (let attempt = 0; attempt < 48; attempt++) {
      const cx = pad + Math.random() * Math.max(20, vw - bw - pad * 2);
      const cy = pad + Math.random() * Math.max(20, vh - bh - pad * 2);
      const strict = attempt < 36;
      if (strict ? overlaps(cx, cy, letterRect, 20) : overlaps(cx, cy, yesRect, 36)) continue;
      const distFromCur = Math.hypot(cx - curX, cy - curY);
      if (distFromCur > bestScore && distFromCur > 95) {
        bestScore = distFromCur;
        bestX = cx;
        bestY = cy;
        if (distFromCur > 210) break;
      }
    }

    btnNo.style.left = `${Math.round(bestX)}px`;
    btnNo.style.top = `${Math.round(bestY)}px`;

    // Slight shrink tease capped nicely so it stays visible and funny
    const shrink = Math.max(0.84, 1 - dodges * 0.02);
    btnNo.style.transform = `scale(${shrink.toFixed(2)}) rotate(${((Math.random() - 0.5) * 14).toFixed(1)}deg)`;

    teaseEl.textContent = TEASES[(dodges - 1) % TEASES.length];
    teaseEl.classList.add("is-show");
  }

  function resetNoButton() {
    const actions = document.querySelector(".letter-actions");
    btnNo.classList.remove("is-running");
    btnNo.style.left = "";
    btnNo.style.top = "";
    btnNo.style.transform = "";
    if (actions && btnNo.parentElement !== actions) {
      actions.appendChild(btnNo);
    }
    dodges = 0;
    teaseEl.textContent = "";
    teaseEl.classList.remove("is-show");
  }

  function accept() {
    if (state !== "prompt") return;
    state = "accepted";
    const r = btnYes.getBoundingClientRect();
    fx.burst(r.left + r.width / 2, r.top + r.height / 2);
    btnNo.style.opacity = "0";
    btnNo.style.pointerEvents = "none";

    // Start the 3D portrait immediately as the overlay gracefully dissolves
    onAccept?.();

    setTimeout(() => {
      overlay.classList.add("is-hidden");
      setTimeout(() => {
        state = "hidden";
        overlay.classList.add("is-gone");
        btnNo.style.opacity = "";
        btnNo.style.pointerEvents = "";
        fx.stop();
      }, 860);
    }, 360);
  }

  function show() {
    resetNoButton();
    state = "sealed";
    overlay.classList.remove("is-gone", "is-hidden", "is-opening", "is-open");
    fx.resume();
  }

  // Open triggers
  seal.addEventListener("click", (e) => {
    e.stopPropagation();
    openEnvelope();
  });
  envelope.addEventListener("click", () => {
    if (state === "sealed") openEnvelope();
  });

  // Runaway "No" button — desktop hover, proximity, touchstart, pointerdown, click, keyboard focus!
  const blockAndRun = (e) => {
    e.preventDefault();
    e.stopPropagation();
    moveNoButton();
  };
  btnNo.addEventListener("mouseenter", moveNoButton);
  btnNo.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "touch") moveNoButton();
  });
  btnNo.addEventListener("pointerdown", blockAndRun);
  btnNo.addEventListener("touchstart", blockAndRun, { passive: false });
  btnNo.addEventListener("click", blockAndRun);
  btnNo.addEventListener("focus", () => {
    if (state === "prompt") {
      moveNoButton();
      btnYes.focus({ preventScroll: true });
    }
  });

  // Also dodge when mouse glides close to "No" on desktop so it feels impossible to catch
  overlay.addEventListener("pointermove", (e) => {
    if (state !== "prompt" || e.pointerType === "touch") return;
    const r = btnNo.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    if (Math.hypot(e.clientX - cx, e.clientY - cy) < 62) {
      moveNoButton();
    }
  });

  btnYes.addEventListener("click", accept);

  return {
    show,
    isActive: () => state !== "hidden",
  };
}
