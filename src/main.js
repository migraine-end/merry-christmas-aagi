import "@fontsource/space-grotesk/500.css";
import "@fontsource/space-grotesk/600.css";
import "@fontsource/space-grotesk/700.css";
import "./envelope.css";
import "./style.css";

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import { LANGUAGES } from "./portrait/data/languages";
import { createLanguageTextAtlas } from "./portrait/graphics/textAtlas";
import { buildPortraitGeometryBuffers, PART_PORTRAIT } from "./portrait/graphics/portraitGeometry";
import { createPortraitMaterial } from "./portrait/graphics/portraitShaders";
import { evaluateTimeline, sampleCameraCurve } from "./portrait/graphics/timeline";
import { initEnvelope } from "./envelope.js";
import { createSongController } from "./audio.js";
import { updateUI, buildLog } from "./ui.js";

// ---------------------------------------------------------------- timeline
// 0 → 20s    gather, snow halo, full-color reveal, macro glide & 3/4 depth orbit
// 20 → 29.7  "read": camera zooms onto featured languages directly on her portrait
// 29.7 → 35  pull back to full hero portrait, quote fades in
// live page  explore mode: tilt, zoom, search any of the 117 languages
const SPOT_LANGS = ["Tamil", "Hindi", "Korean", "Arabic", "French"];
const SPOT_START = 20.2;
const SPOT_DUR = 1.9;
const SPOT_END = SPOT_START + SPOT_LANGS.length * SPOT_DUR;
const PORTRAIT_END = 20.0;
const DURATION = 35.0;

const QS = new URLSearchParams(location.search);
const RENDER_MODE = QS.has("render");
const SKIP_ENV = RENDER_MODE || QS.has("skip-envelope");
const FULL = !RENDER_MODE && !QS.has("reel");
if (RENDER_MODE) document.body.classList.add("render");
if (FULL) document.body.classList.add("full");

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// ---------------------------------------------------------------- spotlight phrases
function phraseTexture(lang) {
  const fs = 136;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  ctx.font = `600 ${fs}px ${lang.fontFamily}`;
  const textW = Math.ceil(ctx.measureText(lang.phrase).width);
  const padX = 240, H = Math.round(fs * 2.9);
  c.width = textW + padX * 2;
  c.height = H;
  ctx.filter = "blur(44px)";
  ctx.fillStyle = "rgba(8, 2, 5, 0.92)";
  ctx.fillRect(padX * 0.55, H * 0.2, c.width - padX * 1.1, H * 0.6);
  ctx.filter = "none";
  ctx.font = `600 ${fs}px ${lang.fontFamily}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.direction = lang.rtl ? "rtl" : "ltr";
  ctx.shadowColor = "rgba(244, 190, 92, 0.95)";
  ctx.shadowBlur = 32;
  ctx.fillStyle = "#fff7e8";
  ctx.fillText(lang.phrase, c.width / 2, H * 0.53);
  ctx.shadowBlur = 0;
  ctx.fillText(lang.phrase, c.width / 2, H * 0.53);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return { tex, aspect: c.width / H, textFrac: textW / c.width, textH: (fs * 1.2) / H };
}

// Pick a real instance of `langIndex` located cleanly on the portrait facing the viewer
function makeSpot(metadata, portraitGroup, langIndex, targetX = 0, targetY = 0.25) {
  const lang = LANGUAGES[langIndex];
  let best = null;
  let bestScore = -Infinity;
  for (const m of metadata) {
    if (m.languageIndex !== langIndex || m.partType !== PART_PORTRAIT) continue;
    const p = m.bloomPos;
    const dist = Math.hypot(p.x - targetX, p.y - targetY);
    const score = p.z * 0.8 + m.faceWeight * 0.2 - dist * 0.65;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  const chosen = best || new THREE.Vector3(targetX, targetY, 0.25);
  const normal = new THREE.Vector3(chosen.x * 0.16, chosen.y * 0.08, 1.0).normalize();
  const { tex, aspect, textFrac, textH } = phraseTexture(lang);
  let tw = 0.82;
  const th = (tw / textFrac / aspect) * textH;
  if (th > 0.19) tw *= 0.19 / th;
  const w = tw / textFrac;
  const h = w / aspect;
  const frame = tw / 0.48;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      color: new THREE.Color("#fff1d6"),
      opacity: 0,
    })
  );
  mesh.position.copy(chosen).addScaledVector(normal, 0.08);
  mesh.lookAt(mesh.position.clone().add(normal));
  mesh.renderOrder = 10;
  mesh.visible = false;
  portraitGroup.add(mesh);
  return { lang, langIndex, mesh, normal, frame };
}

// ---------------------------------------------------------------- scene
async function init() {
  // Mount envelope immediately so Aagi sees the wax-sealed heart while 3D atlas preloads behind it!
  let started = false;
  let startClock = () => {};
  let pauseClock = () => {};

  const song = createSongController("./song.mp3");
  song.bindButton(document.getElementById("envMute"));
  song.bindButton(document.getElementById("mute"));

  const env = initEnvelope({
    startHidden: SKIP_ENV,
    onOpen: () => {
      song.play();
    },
    onAccept: () => {
      song.play();
      started = true;
      startClock();
    },
  });

  const vp = document.getElementById("viewport");
  const size = () => [vp.clientWidth || window.innerWidth, vp.clientHeight || window.innerHeight];
  let [W, H] = size();
  const canvas = document.getElementById("gl");

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#040205");
  const camera = new THREE.PerspectiveCamera(42, W / H, 0.02, 80);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: RENDER_MODE,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(W, H, false);
  renderer.setClearColor(new THREE.Color("#040205"), 1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(W, H), 0.14, 0.35, 0.82);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  const portraitGroup = new THREE.Group();
  scene.add(portraitGroup);

  const atlas = await createLanguageTextAtlas(renderer);
  const data = buildPortraitGeometryBuffers(atlas.entries);
  const plane = new THREE.PlaneGeometry(1, 1);

  const mkGeom = (buf) => {
    const g = new THREE.InstancedBufferGeometry();
    g.index = plane.index;
    g.setAttribute("position", plane.getAttribute("position"));
    g.setAttribute("uv", plane.getAttribute("uv"));
    g.instanceCount = buf.count;
    const set = (n, a, k) => g.setAttribute(n, new THREE.InstancedBufferAttribute(a, k));
    set("aUvRect", buf.uvRect, 4);
    set("aScatterPosScale", buf.scatterPosScale, 4);
    set("aBudPosAspect", buf.budPosAspect, 4);
    set("aBudRot", buf.budRot, 4);
    set("aBloomPosLayer", buf.bloomPosLayer, 4);
    set("aBloomRot", buf.bloomRot, 4);
    set("aColorPart", buf.colorPart, 4);
    set("aBudColorSeed", buf.budColorSeed, 4);
    set("aTiming", buf.timing, 2);
    return g;
  };

  const material = createPortraitMaterial(atlas.texture);
  const snowMesh = new THREE.Mesh(mkGeom(data.snow), material);
  const portraitMesh = new THREE.Mesh(mkGeom(data.portrait), material);
  snowMesh.frustumCulled = portraitMesh.frustumCulled = false;
  snowMesh.renderOrder = 0;
  portraitMesh.renderOrder = 1;
  portraitGroup.add(snowMesh, portraitMesh);

  // Spread the 5 featured language spotlights gracefully across her portrait
  const spotAnchors = [
    [-0.75, 0.65],  // Tamil
    [0.55, 0.95],   // Hindi
    [0.72, -0.45],  // Korean (saree)
    [-0.55, -0.65], // Arabic
    [0.10, 0.05],   // French (center)
  ];
  const spots = SPOT_LANGS.map((name, i) => {
    const idx = Math.max(0, LANGUAGES.findIndex((l) => l.name === name));
    const [ax, ay] = spotAnchors[i % spotAnchors.length];
    const s = makeSpot(data.metadata, portraitGroup, idx, ax, ay);
    s.start = SPOT_START + i * SPOT_DUR;
    return s;
  });
  buildLog(spots.map((s) => s.lang), SPOT_START, SPOT_DUR, SPOT_END + 0.3);

  const desiredPos = new THREE.Vector3();
  const desiredTarget = new THREE.Vector3();
  const lookAt = new THREE.Vector3();
  const wp = new THREE.Vector3();
  const wn = new THREE.Vector3();
  let lastT = null;

  const setFov = (fov) => {
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  };
  const fovAt = (t) => 36 + 6 * smooth(5.5, 9.0, t) - 4 * smooth(SPOT_END, SPOT_END + 2.5, t) + (FULL ? 2 : 0);
  // Subtle alive sway so the portrait breathes gently without turning backward
  const rotAt = (t) => Math.sin(t * 0.28) * 0.05;

  function setUniforms(t, snap) {
    const u = material.uniforms;
    u.uTime.value = t;
    u.uGatherProgress.value = snap.gatherProgress;
    u.uSnowProgress.value = snap.snowProgress;
    u.uRevealProgress.value = snap.revealProgress;
    u.uMacroDim.value = snap.macroDim;
  }

  function renderAt(t) {
    const snap = evaluateTimeline(Math.min(t, PORTRAIT_END));
    setUniforms(t, snap);
    portraitGroup.rotation.y = rotAt(t);
    portraitGroup.updateMatrixWorld(true);

    let follow = 5.2;
    let spotInfo = null;
    if (t < PORTRAIT_END) {
      sampleCameraCurve(t, desiredPos, desiredTarget);
    } else if (t < SPOT_END) {
      const i = Math.min(spots.length - 1, Math.floor((t - SPOT_START) / SPOT_DUR));
      const s = spots[Math.max(0, i)];
      const local = clamp01((t - s.start) / SPOT_DUR);
      s.mesh.getWorldPosition(wp);
      wn.copy(s.normal).transformDirection(portraitGroup.matrixWorld);
      const dist = s.frame * (1.16 - 0.18 * smooth(0, 1, local));
      desiredPos.copy(wp).addScaledVector(wn, dist).add(new THREE.Vector3(0, 0.03, 0));
      desiredTarget.copy(wp);
      follow = 3.8;
    } else {
      sampleCameraCurve(PORTRAIT_END, desiredPos, desiredTarget);
      follow = 1.9;
    }

    for (const s of spots) {
      const a = smooth(s.start - 0.15, s.start + 0.42, t) * (1 - smooth(s.start + SPOT_DUR - 0.35, s.start + SPOT_DUR + 0.05, t));
      s.mesh.visible = a > 0.001;
      s.mesh.material.opacity = a;
      s.mesh.scale.setScalar(0.88 + 0.12 * a);
      if (a > 0.001 && (!spotInfo || a > spotInfo.alpha)) spotInfo = { ...s.lang, alpha: a };
    }

    const dt = lastT === null ? -1 : t - lastT;
    if (dt <= 0 || dt > 0.25) {
      camera.position.copy(desiredPos);
      lookAt.copy(desiredTarget);
    } else {
      const k = 1.0 - Math.exp(-dt * follow);
      camera.position.lerp(desiredPos, k);
      lookAt.lerp(desiredTarget, k);
    }
    lastT = t;
    setFov(fovAt(t));
    camera.lookAt(lookAt);

    composer.render();
    updateUI(t, snap, DURATION, {
      spot: spotInfo,
      quote: smooth(SPOT_END + 0.8, SPOT_END + 2.2, t),
    });
  }

  window.renderAt = renderAt;
  window.DURATION = DURATION;

  if (RENDER_MODE) {
    renderAt(0);
    window.__ready = true;
    return;
  }

  // ---------------------------------------------------------------- live page
  const fit = () => {
    if (FULL) {
      [W, H] = size();
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
      renderer.setSize(W, H, false);
      composer.setSize(W, H);
      bloomPass.setSize(W, H);
    } else {
      const s = Math.min(window.innerWidth / 720, window.innerHeight / 1280);
      document.getElementById("stage").style.transform = `scale(${s})`;
    }
  };
  fit();
  window.addEventListener("resize", fit);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.minDistance = 0.5;
  controls.maxDistance = 14;
  // Gentle tilt bounds so the portrait stays richly 3D and always recognizable
  controls.minAzimuthAngle = -Math.PI * 0.42;
  controls.maxAzimuthAngle = Math.PI * 0.42;
  controls.minPolarAngle = Math.PI * 0.22;
  controls.maxPolarAngle = Math.PI * 0.78;
  controls.enabled = false;

  let mode = SKIP_ENV ? "intro" : "waiting"; // waiting | intro | explore
  let start = performance.now();
  let quoteFade = 1;
  const settledSnap = evaluateTimeline(PORTRAIT_END);
  let focus = null;
  let flying = false;
  const flyPos = new THREE.Vector3();
  const flyTarget = new THREE.Vector3();
  const searchCache = new Map();

  const ui = {
    skip: document.getElementById("skip"),
    replay: document.getElementById("replay"),
    openEnv: document.getElementById("openEnv"),
    fs: document.getElementById("fs"),
    overview: document.getElementById("overview"),
    q: document.getElementById("q"),
    results: document.getElementById("results"),
  };

  startClock = () => {
    mode = "intro";
    flying = false;
    controls.enabled = false;
    document.body.classList.remove("exploring");
    start = performance.now();
    lastT = null;
    quoteFade = 1;
  };

  pauseClock = () => {
    mode = "waiting";
    controls.enabled = false;
    document.body.classList.remove("exploring");
  };

  if (SKIP_ENV) {
    started = true;
    startClock();
  } else {
    // Render one calm initial frame behind the envelope
    renderAt(0);
  }

  function enterExplore() {
    if (mode === "explore") return;
    mode = "explore";
    const p0 = camera.position.clone();
    const l0 = lookAt.clone();
    renderAt(DURATION);
    for (const s of spots) s.mesh.visible = false;
    camera.position.copy(p0);
    controls.target.copy(l0);
    camera.lookAt(l0);
    sampleCameraCurve(PORTRAIT_END, desiredPos, desiredTarget);
    flyTo(desiredPos, desiredTarget);
    document.body.classList.add("exploring");
    ui.q.focus({ preventScroll: true });
  }

  function replay() {
    if (focus) {
      focus.mesh.visible = false;
      focus = null;
    }
    started = true;
    startClock();
  }

  function flyTo(pos, target) {
    flyPos.copy(pos);
    flyTarget.copy(target);
    flying = true;
    controls.enabled = false;
  }

  function overview() {
    if (focus) focus.mesh.visible = false;
    focus = null;
    sampleCameraCurve(PORTRAIT_END, desiredPos, desiredTarget);
    flyTo(desiredPos, desiredTarget);
  }

  function focusLanguage(langIndex) {
    if (mode !== "explore") enterExplore();
    if (focus) focus.mesh.visible = false;
    let s = searchCache.get(langIndex);
    if (!s) {
      s = makeSpot(data.metadata, portraitGroup, langIndex, 0, 0.25);
      searchCache.set(langIndex, s);
    }
    focus = s;
    s.mesh.visible = true;
    s.mesh.material.opacity = 0;
    s.mesh.getWorldPosition(wp);
    wn.copy(s.normal).transformDirection(portraitGroup.matrixWorld);
    flyTo(wp.clone().addScaledVector(wn, s.frame * 1.1).add(new THREE.Vector3(0, 0.03, 0)), wp.clone());
    ui.results.innerHTML = "";
    ui.q.value = s.lang.name;
    ui.q.blur();
  }

  // ---- search
  let active = 0;
  function renderResults() {
    const q = fold(ui.q.value.trim());
    if (!q) {
      ui.results.innerHTML = "";
      return;
    }
    const hits = LANGUAGES.map((l, i) => ({ l, i }))
      .filter(({ l }) => fold(l.name).includes(q) || fold(l.phrase).includes(q))
      .sort((a, b) => fold(a.l.name).indexOf(q) - fold(b.l.name).indexOf(q))
      .slice(0, 7);
    active = Math.min(active, Math.max(0, hits.length - 1));
    ui.results.innerHTML = hits.length
      ? hits.map(({ l, i }, k) => `<button data-i="${i}" class="${k === active ? "act" : ""}"><span>${l.name}</span><em style="font-family:${l.fontFamily.replace(/"/g, "'")}" dir="${l.rtl ? "rtl" : "ltr"}">${l.phrase}</em></button>`).join("")
      : `<div class="none">no language found</div>`;
  }
  ui.q.addEventListener("input", () => { active = 0; renderResults(); });
  ui.q.addEventListener("focus", renderResults);
  ui.q.addEventListener("keydown", (e) => {
    const btns = [...ui.results.querySelectorAll("button")];
    if (e.key === "ArrowDown") { active = Math.min(btns.length - 1, active + 1); renderResults(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(0, active - 1); renderResults(); e.preventDefault(); }
    else if (e.key === "Enter" && btns[active]) focusLanguage(+btns[active].dataset.i);
    else if (e.key === "Escape") { ui.q.value = ""; ui.results.innerHTML = ""; ui.q.blur(); overview(); }
    e.stopPropagation();
  });
  ui.results.addEventListener("mousedown", (e) => {
    const b = e.target.closest("button");
    if (b) { e.preventDefault(); focusLanguage(+b.dataset.i); }
  });

  ui.skip.addEventListener("click", enterExplore);
  ui.replay.addEventListener("click", replay);
  ui.overview.addEventListener("click", overview);
  ui.openEnv.addEventListener("click", () => {
    pauseClock();
    env.show();
  });
  ui.fs.addEventListener("click", () =>
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  );

  window.addEventListener("keydown", (e) => {
    if (e.key === "m" || e.key === "M") {
      if (e.target !== ui.q) song.toggleMute();
      return;
    }
    if (env.isActive() || e.target === ui.q) return;
    if (e.code === "Space") { e.preventDefault(); replay(); }
    else if (e.key === "f" || e.key === "F") ui.fs.click();
    else if (e.key === "Escape") overview();
    else if (e.key === "/" || (mode === "explore" && e.key.length === 1 && /\p{L}/u.test(e.key))) {
      if (mode !== "explore") enterExplore();
      ui.q.focus();
      if (e.key === "/") e.preventDefault();
    }
  });

  // ---- frame loop
  let prev = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    if (started && mode === "intro") {
      const t = (now - start) / 1000;
      if (t >= DURATION) enterExplore();
      else renderAt(t);
    } else if (mode === "explore") {
      const t = DURATION + (now - start) / 1000;
      setUniforms(t, settledSnap);
      portraitGroup.rotation.y = rotAt(t) * 0.6;
      portraitGroup.updateMatrixWorld(true);
      if (flying) {
        const k = 1 - Math.exp(-dt * 3.2);
        camera.position.lerp(flyPos, k);
        controls.target.lerp(flyTarget, k);
        camera.lookAt(controls.target);
        if (camera.position.distanceTo(flyPos) < 0.01 && controls.target.distanceTo(flyTarget) < 0.01) {
          flying = false;
          controls.enabled = true;
        }
      } else {
        controls.update();
      }
      if (focus) focus.mesh.material.opacity = Math.min(1, focus.mesh.material.opacity + dt * 2.5);
      quoteFade = Math.max(0, quoteFade - dt * 0.8);
      setFov(fovAt(DURATION));
      composer.render();
      updateUI(DURATION, settledSnap, DURATION, {
        spot: focus ? { ...focus.lang, alpha: focus.mesh.material.opacity } : null,
        quote: focus ? 0 : quoteFade,
      });
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

init();
