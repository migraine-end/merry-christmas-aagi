import * as THREE from 'three';
import { LANGUAGES, type LanguageEntry } from '../data/languages';

export interface PhraseAtlasEntry {
  index: number;
  language: LanguageEntry;
  /** Normalized UV bounds in the atlas: [u0, v0, u1, v1] (Three.js bottom-left V origin) */
  uvRect: [number, number, number, number];
  /** Physical width / height ratio of the phrase quad */
  aspect: number;
}

export interface TextAtlasResult {
  texture: THREE.CanvasTexture;
  entries: PhraseAtlasEntry[];
  dispose: () => void;
}

async function ensureFontsLoaded(languages: LanguageEntry[]): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) return;

  const loadPromises: Promise<unknown>[] = [];
  const seen = new Set<string>();

  for (const lang of languages) {
    const primary = lang.fontFamily.split(',')[0].trim();
    const key = `${primary}|${lang.phrase.slice(0, 6)}`;
    if (!seen.has(key)) {
      seen.add(key);
      loadPromises.push(
        document.fonts.load(`600 48px ${primary}`, lang.phrase).catch(() => undefined)
      );
    }
  }

  loadPromises.push(
    document.fonts.load('italic 500 32px "Cormorant Garamond"', 'Merry Christmas Aagi').catch(() => undefined),
    document.fonts.load('400 16px "JetBrains Mono"', '0123456789 gather snow reveal read merry').catch(() => undefined)
  );

  const timeout = new Promise<void>((resolve) => setTimeout(resolve, 4500));
  await Promise.race([
    Promise.allSettled(loadPromises).then(() => document.fonts.ready),
    timeout,
  ]);
}

export async function createLanguageTextAtlas(
  renderer: THREE.WebGLRenderer
): Promise<TextAtlasResult> {
  await ensureFontsLoaded(LANGUAGES);

  const maxTex = renderer.capabilities.maxTextureSize || 4096;
  const atlasSize = Math.min(4096, maxTex);
  const scale = atlasSize / 4096;

  const canvas = document.createElement('canvas');
  canvas.width = atlasSize;
  canvas.height = atlasSize;

  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D context for language atlas');
  }

  ctx.clearRect(0, 0, atlasSize, atlasSize);

  // Tuned for longer "Merry Christmas Aagi" phrases so all 117 pack cleanly into 4096×4096
  const fontSize = Math.round(62 * scale);
  const padX = Math.round(18 * scale);
  const padY = Math.round(20 * scale);
  const cellGap = Math.round(14 * scale);
  const rowHeight = Math.round(118 * scale);

  interface MeasuredItem {
    index: number;
    lang: LanguageEntry;
    drawWidth: number;
    cellWidth: number;
    cellHeight: number;
  }

  const measured: MeasuredItem[] = [];
  for (let i = 0; i < LANGUAGES.length; i++) {
    const lang = LANGUAGES[i];
    ctx.font = `600 ${fontSize}px ${lang.fontFamily}`;
    const metrics = ctx.measureText(lang.phrase);
    const leftB = metrics.actualBoundingBoxLeft ?? 0;
    const rightB = metrics.actualBoundingBoxRight ?? metrics.width;
    const textWidth = Math.max(metrics.width, leftB + rightB);

    const cellWidth = Math.min(atlasSize - cellGap * 2, Math.ceil(textWidth + padX * 2));
    measured.push({
      index: i,
      lang,
      drawWidth: textWidth,
      cellWidth,
      cellHeight: rowHeight,
    });
  }

  // Sort tallest/widest rows efficiently? Keep index order for deterministic debugging while shelf-packing
  let cursorX = cellGap;
  let cursorY = cellGap;
  const entries: PhraseAtlasEntry[] = [];

  for (const item of measured) {
    if (cursorX + item.cellWidth + cellGap > atlasSize) {
      cursorX = cellGap;
      cursorY += rowHeight + cellGap;
    }

    if (cursorY + item.cellHeight + cellGap > atlasSize) {
      console.warn('Language atlas overflow at item', item.index, item.lang.name);
      break;
    }

    const x0 = cursorX;
    const y0 = cursorY;
    const w = item.cellWidth;
    const h = item.cellHeight;

    ctx.save();
    ctx.font = `600 ${fontSize}px ${item.lang.fontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.direction = item.lang.rtl ? 'rtl' : 'ltr';
    // Soft crisp white fill + subtle micro-stroke so tiny portrait quads stay lush and vibrant
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(1, 2.2 * scale);
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#ffffff';
    const centerX = x0 + w * 0.5;
    const centerY = y0 + h * 0.52;
    ctx.strokeText(item.lang.phrase, centerX, centerY);
    ctx.fillText(item.lang.phrase, centerX, centerY);
    ctx.restore();

    const insetX = padX * 0.4;
    const insetY = padY * 0.3;
    const u0 = (x0 + insetX) / atlasSize;
    const u1 = (x0 + w - insetX) / atlasSize;
    const vTop = 1.0 - (y0 + insetY) / atlasSize;
    const vBottom = 1.0 - (y0 + h - insetY) / atlasSize;

    const effectiveW = w - insetX * 2;
    const effectiveH = h - insetY * 2;
    // Clamp aspect so long phrases stay readable and compact inside the portrait mosaic
    const aspect = Math.max(1.2, Math.min(5.2, effectiveW / effectiveH));

    entries.push({
      index: item.index,
      language: item.lang,
      uvRect: [u0, vBottom, u1, vTop],
      aspect,
    });

    cursorX += w + cellGap;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = true;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  return {
    texture,
    entries,
    dispose: () => {
      texture.dispose();
    },
  };
}
