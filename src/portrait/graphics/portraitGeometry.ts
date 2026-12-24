import * as THREE from 'three';
import portraitPayload from '../data/portraitPoints.json';
import type { PhraseAtlasEntry } from './textAtlas';

export const PORTRAIT_INSTANCES = portraitPayload.points.length;
export const SNOW_INSTANCES = 1791;
export const TOTAL_INSTANCES = PORTRAIT_INSTANCES + SNOW_INSTANCES;

export const PART_PORTRAIT = 0.0;
export const PART_SNOW = 1.0;

export interface PortraitInstanceMetadata {
  languageIndex: number;
  partType: number;
  bloomPos: THREE.Vector3;
  faceWeight: number;
}

export interface PackedAttributeBuffers {
  count: number;
  uvRect: Float32Array;           // vec4: u0, v0, u1, v1
  scatterPosScale: Float32Array;  // vec4: scatterPos.xyz, quadScale
  budPosAspect: Float32Array;     // vec4: silhouettePos.xyz, aspect
  budRot: Float32Array;           // vec4: quaternion (x,y,z,w)
  bloomPosLayer: Float32Array;    // vec4: portraitPos.xyz, faceWeight/layer
  bloomRot: Float32Array;         // vec4: quaternion (x,y,z,w)
  colorPart: Float32Array;        // vec4: final RGB color, partType
  budColorSeed: Float32Array;     // vec4: silhouette crimson/gold RGB, seed
  timing: Float32Array;           // vec2: gatherDelay, revealDelay
}

export interface PortraitGeometryData {
  snow: PackedAttributeBuffers;
  portrait: PackedAttributeBuffers;
  metadata: PortraitInstanceMetadata[];
}

function createBufferSet(count: number): PackedAttributeBuffers {
  return {
    count,
    uvRect: new Float32Array(count * 4),
    scatterPosScale: new Float32Array(count * 4),
    budPosAspect: new Float32Array(count * 4),
    budRot: new Float32Array(count * 4),
    bloomPosLayer: new Float32Array(count * 4),
    bloomRot: new Float32Array(count * 4),
    colorPart: new Float32Array(count * 4),
    budColorSeed: new Float32Array(count * 4),
    timing: new Float32Array(count * 2),
  };
}

function createRng(seed = 20261225) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function buildPortraitGeometryBuffers(
  atlasEntries: PhraseAtlasEntry[]
): PortraitGeometryData {
  const rand = createRng(20261225);
  const portrait = createBufferSet(PORTRAIT_INSTANCES);
  const snow = createBufferSet(SNOW_INSTANCES);
  const metadata: PortraitInstanceMetadata[] = [];

  const qIdentity = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion();
  const euler = new THREE.Euler();

  const pts = portraitPayload.points as number[][];
  const entryCount = atlasEntries.length;

  const colCrimson = new THREE.Color('#a8122e');
  const colGold = new THREE.Color('#e8b552');
  const colIvory = new THREE.Color('#f7e8cf');
  const tmpBud = new THREE.Color();
  const tmpCol = new THREE.Color();

  for (let i = 0; i < PORTRAIT_INSTANCES; i++) {
    const p = pts[i];
    // [wx, wy, wz, r, g, b, scale, maskAlpha, faceWeight]
    const wx = p[0];
    const wy = p[1];
    let wz = p[2];
    const sr = p[3] / 255;
    const sg = p[4] / 255;
    const sb = p[5] / 255;
    const baseScale = p[6];
    const faceWeight = p[8];

    const langIdx = Math.floor(rand() * entryCount);
    const entry = atlasEntries[langIdx];
    const lum = 0.299 * sr + 0.587 * sg + 0.114 * sb;

    // Convert sRGB photo colors → linear space so Three.js OutputPass renders true rich tones (no washed-out haze!)
    tmpCol.setRGB(sr, sg, sb, THREE.SRGBColorSpace);
    const r = tmpCol.r;
    const g = tmpCol.g;
    const b = tmpCol.b;

    // Keep face/eye quads horizontally compact so bright sclera never smears across dark pupils/bindi/brows
    const compactAspect = clamp(entry.aspect * (faceWeight > 0.55 ? 0.44 : 0.54), 1.15, 2.35);

    // Subtle z-priority for crisp dark features (pupils, eyeliner, eyebrows, bindi, chin dot) inside face zone
    if (faceWeight > 0.45 && lum < 0.28) {
      wz += 0.022;
    }

    // Scatter position: wide cosmic sphere drifting gracefully around the viewer
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const rad = 3.8 + rand() * 5.8;
    const sx = Math.sin(phi) * Math.cos(theta) * rad;
    const sy = Math.cos(phi) * rad * 0.85 + 0.3;
    const sz = Math.sin(phi) * Math.sin(theta) * rad - 0.5;

    // Bud/silhouette state: slightly tighter, floating curved mosaic before full color reveal
    const budX = wx * 0.94 + (rand() - 0.5) * 0.06;
    const budY = wy * 0.94 + (rand() - 0.5) * 0.06;
    const budZ = wz * 1.12 - 0.12 + (rand() - 0.5) * 0.08;

    // Gentle dome-normal orientation tilt so orbiting left/right catches sculptural depth
    euler.set(
      clamp((wy - 0.22) * -0.055, -0.16, 0.16),
      clamp(wx * 0.13, -0.26, 0.26),
      (rand() - 0.5) * 0.035
    );
    qTilt.setFromEuler(euler);

    const budAngle = (rand() - 0.5) * 0.22;
    euler.set((rand() - 0.5) * 0.14, (rand() - 0.5) * 0.22, budAngle);
    qIdentity.setFromEuler(euler);

    // Rich crimson-gold monochrome silhouette shading (linear space!)
    if (lum < 0.45) {
      tmpBud.copy(colCrimson).lerp(colGold, lum / 0.45);
      tmpBud.multiplyScalar(0.32 + 0.68 * (lum / 0.45));
    } else {
      tmpBud.copy(colGold).lerp(colIvory, (lum - 0.45) / 0.55);
    }

    const distNorm = clamp(Math.hypot(wx / 1.85, (wy - 0.35) / 2.35), 0, 1);
    const gatherDelay = clamp(distNorm * 0.55 + rand() * 0.25, 0, 0.78);
    const revealDelay = clamp((1.0 - faceWeight) * 0.48 + distNorm * 0.26 + rand() * 0.14, 0, 0.78);

    const i4 = i * 4;
    const i2 = i * 2;

    portrait.uvRect[i4] = entry.uvRect[0];
    portrait.uvRect[i4 + 1] = entry.uvRect[1];
    portrait.uvRect[i4 + 2] = entry.uvRect[2];
    portrait.uvRect[i4 + 3] = entry.uvRect[3];

    portrait.scatterPosScale[i4] = sx;
    portrait.scatterPosScale[i4 + 1] = sy;
    portrait.scatterPosScale[i4 + 2] = sz;
    // Crisper quad height so facial features remain razor sharp while hair & saree stay lush
    portrait.scatterPosScale[i4 + 3] = baseScale * (faceWeight > 0.6 ? 1.06 : 1.24);

    portrait.budPosAspect[i4] = budX;
    portrait.budPosAspect[i4 + 1] = budY;
    portrait.budPosAspect[i4 + 2] = budZ;
    portrait.budPosAspect[i4 + 3] = compactAspect;

    portrait.budRot[i4] = qIdentity.x;
    portrait.budRot[i4 + 1] = qIdentity.y;
    portrait.budRot[i4 + 2] = qIdentity.z;
    portrait.budRot[i4 + 3] = qIdentity.w;

    portrait.bloomPosLayer[i4] = wx;
    portrait.bloomPosLayer[i4 + 1] = wy;
    portrait.bloomPosLayer[i4 + 2] = wz;
    portrait.bloomPosLayer[i4 + 3] = faceWeight;

    portrait.bloomRot[i4] = qTilt.x;
    portrait.bloomRot[i4 + 1] = qTilt.y;
    portrait.bloomRot[i4 + 2] = qTilt.z;
    portrait.bloomRot[i4 + 3] = qTilt.w;

    portrait.colorPart[i4] = r;
    portrait.colorPart[i4 + 1] = g;
    portrait.colorPart[i4 + 2] = b;
    portrait.colorPart[i4 + 3] = PART_PORTRAIT;

    portrait.budColorSeed[i4] = tmpBud.r;
    portrait.budColorSeed[i4 + 1] = tmpBud.g;
    portrait.budColorSeed[i4 + 2] = tmpBud.b;
    portrait.budColorSeed[i4 + 3] = rand();

    portrait.timing[i2] = gatherDelay;
    portrait.timing[i2 + 1] = revealDelay;

    metadata.push({
      languageIndex: entry.index,
      partType: PART_PORTRAIT,
      bloomPos: new THREE.Vector3(wx, wy, wz),
      faceWeight,
    });
  }

  // Ambient festive layer: falling snow/gold/pine phrases forming a glowing halo wreath around her
  const snowPalette = [
    new THREE.Color('#fff7eb'), // soft snow ivory
    new THREE.Color('#f7d07a'), // warm champagne gold
    new THREE.Color('#e03e52'), // Christmas crimson glint
    new THREE.Color('#3ca374'), // evergreen holly shimmer
  ];

  for (let i = 0; i < SNOW_INSTANCES; i++) {
    const langIdx = Math.floor(rand() * entryCount);
    const entry = atlasEntries[langIdx];
    const isHalo = i < Math.floor(SNOW_INSTANCES * 0.42);

    let bx: number, by: number, bz: number;
    if (isHalo) {
      // Soft glowing elliptical wreath orbiting behind/around the portrait
      const ang = rand() * Math.PI * 2;
      const rx = 2.0 + rand() * 1.45;
      const ry = 2.6 + rand() * 1.25;
      bx = Math.cos(ang) * rx;
      by = Math.sin(ang) * ry + 0.2;
      bz = -0.55 - rand() * 1.4 + Math.cos(ang * 2.0) * 0.25;
    } else {
      // Wide gentle snowfall phrases drifting through foreground & background 3D space
      bx = (rand() - 0.5) * 10.5;
      by = (rand() - 0.5) * 8.5 + 0.4;
      bz = (rand() - 0.5) * 7.5 - 0.4;
      // Keep direct sightline in front of her eyes unobstructed
      if (Math.hypot(bx, by - 0.22) < 2.0 && bz > -0.2 && bz < 2.8) {
        bz -= 2.8;
      }
    }

    const col = snowPalette[
      isHalo
        ? (rand() < 0.52 ? 1 : rand() < 0.72 ? 2 : 3)
        : (rand() < 0.65 ? 0 : 1)
    ];

    const sTheta = rand() * Math.PI * 2;
    const sRad = 5.0 + rand() * 5.0;
    const i4 = i * 4;
    const i2 = i * 2;

    snow.uvRect[i4] = entry.uvRect[0];
    snow.uvRect[i4 + 1] = entry.uvRect[1];
    snow.uvRect[i4 + 2] = entry.uvRect[2];
    snow.uvRect[i4 + 3] = entry.uvRect[3];

    snow.scatterPosScale[i4] = Math.cos(sTheta) * sRad;
    snow.scatterPosScale[i4 + 1] = (rand() - 0.5) * 8.0;
    snow.scatterPosScale[i4 + 2] = Math.sin(sTheta) * sRad;
    snow.scatterPosScale[i4 + 3] = isHalo ? 0.045 + rand() * 0.04 : 0.032 + rand() * 0.042;

    snow.budPosAspect[i4] = bx;
    snow.budPosAspect[i4 + 1] = by;
    snow.budPosAspect[i4 + 2] = bz;
    snow.budPosAspect[i4 + 3] = clamp(entry.aspect * 0.85, 1.8, 4.4);

    euler.set(0, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.3);
    qTilt.setFromEuler(euler);

    snow.budRot[i4] = qTilt.x;
    snow.budRot[i4 + 1] = qTilt.y;
    snow.budRot[i4 + 2] = qTilt.z;
    snow.budRot[i4 + 3] = qTilt.w;

    snow.bloomPosLayer[i4] = bx;
    snow.bloomPosLayer[i4 + 1] = by;
    snow.bloomPosLayer[i4 + 2] = bz;
    snow.bloomPosLayer[i4 + 3] = isHalo ? 1.0 : 0.0;

    snow.bloomRot[i4] = qTilt.x;
    snow.bloomRot[i4 + 1] = qTilt.y;
    snow.bloomRot[i4 + 2] = qTilt.z;
    snow.bloomRot[i4 + 3] = qTilt.w;

    snow.colorPart[i4] = col.r;
    snow.colorPart[i4 + 1] = col.g;
    snow.colorPart[i4 + 2] = col.b;
    snow.colorPart[i4 + 3] = PART_SNOW;

    snow.budColorSeed[i4] = col.r;
    snow.budColorSeed[i4 + 1] = col.g;
    snow.budColorSeed[i4 + 2] = col.b;
    snow.budColorSeed[i4 + 3] = rand();

    snow.timing[i2] = clamp(0.15 + rand() * 0.65, 0, 0.85);
    snow.timing[i2 + 1] = rand();
  }

  return { snow, portrait, metadata };
}
