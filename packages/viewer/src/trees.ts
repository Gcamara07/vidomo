/**
 * Árvores e arbustos em impostor (materiais IMP_*) na frente da câmera: somem com um fade
 * curto quando estão a menos de ~12 m da câmera ou na linha entre a câmera e o alvo da
 * órbita, e voltam quando deixam de tapar a vista. Vale também para a sombra deles.
 *
 * - Critério (CPU, por árvore, só quando a câmera mexe): caixa da árvore × câmera e × o
 *   segmento câmera → alvo. O fim do segmento para alguns metros antes do alvo: a árvore
 *   que está no próprio alvo (o que se quer ver) não some. Vista de cima (câmera alta), só a
 *   distância vale: a linha passaria por árvores perto do centro e abriria buracos.
 * - Desenho: a opacidade de cada árvore vai numa textura de 1 linha (um texel por árvore);
 *   o shader descarta pixels com um padrão pontilhado ("screen-door"), sem transparência
 *   nem ordenação, no material e na sombra (customDepthMaterial).
 * - Sombra: o mapa é estático (Lighting.tsx); é refeito quando a câmera para.
 *
 * Módulo sem React (testável sem WebGL, menos o patch de shader).
 */
import {
  DataTexture,
  MeshDepthMaterial,
  NearestFilter,
  RGBADepthPacking,
  RGBAFormat,
  UnsignedByteType,
  type Material,
  type Texture,
} from 'three';
import type { Vec3 } from './types';

export interface TreeBox {
  min: Vec3;
  max: Vec3;
}

/** Distância (m) da câmera abaixo da qual a árvore some. */
export const TREE_NEAR_M = 12;
/** O segmento câmera → alvo para esta distância (m) antes do alvo. */
export const TREE_TARGET_MARGIN_M = 3;
/** Folga (m) em volta da caixa da árvore no teste da linha. */
const TREE_PAD_M = 0.3;
/** Acima desta elevação da câmera (rad), só o critério da distância vale. */
export const TREE_LINE_MAX_ELEVATION = (55 * Math.PI) / 180;
/** Duração do fade (ms). */
export const TREE_FADE_MS = 200;

/** Impostor de árvore ou arbusto (material do GLB). */
export const isTreeImpostor = (m: Material | null | undefined) => !!m && /^IMP_/.test(m.name);

/** Caixa de uma árvore pelos vértices (coordenadas de mundo). */
export function treeBox(positions: ArrayLike<number>): TreeBox {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k]!;
      if (v < min[k]!) min[k] = v;
      if (v > max[k]!) max[k] = v;
    }
  }
  return { min, max };
}

/** Elevação (rad) da câmera vista do alvo: 0 = no horizonte, π/2 = a pino. */
export function cameraElevation(cam: Vec3, target: Vec3): number {
  return Math.atan2(cam[1] - target[1], Math.hypot(cam[0] - target[0], cam[2] - target[2]));
}

/** Distância do ponto à caixa (0 dentro dela). */
function distanceToBox(p: Vec3, b: TreeBox): number {
  let s = 0;
  for (let k = 0; k < 3; k++) {
    const d = Math.max(b.min[k]! - p[k]!, 0, p[k]! - b.max[k]!);
    s += d * d;
  }
  return Math.sqrt(s);
}

/** O segmento a → b cruza a caixa crescida `pad`? (método das placas) */
function segmentHitsBox(a: Vec3, b: Vec3, box: TreeBox, pad: number): boolean {
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = b[k]! - a[k]!;
    const lo = box.min[k]! - pad;
    const hi = box.max[k]! + pad;
    if (Math.abs(d) < 1e-9) {
      if (a[k]! < lo || a[k]! > hi) return false;
      continue;
    }
    let ta = (lo - a[k]!) / d;
    let tb = (hi - a[k]!) / d;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * A árvore deve sumir? Perto da câmera, ou (com `line`) entre a câmera e o alvo, sem contar
 * os últimos metros antes do alvo.
 */
export function treeHidden(box: TreeBox, cam: Vec3, target: Vec3, line: boolean): boolean {
  if (distanceToBox(cam, box) < TREE_NEAR_M) return true;
  if (!line) return false;
  const d: Vec3 = [cam[0] - target[0], cam[1] - target[1], cam[2] - target[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len <= TREE_TARGET_MARGIN_M) return false;
  const k = TREE_TARGET_MARGIN_M / len;
  const end: Vec3 = [target[0] + d[0] * k, target[1] + d[1] * k, target[2] + d[2] * k];
  return segmentHitsBox(cam, end, box, TREE_PAD_M);
}

/** Usa o critério da linha nesta vista? (não na vista de cima) */
export const lineCriterionApplies = (cam: Vec3, target: Vec3) =>
  cameraElevation(cam, target) < TREE_LINE_MAX_ELEVATION;

export interface TreeFadeStep {
  /** Algum fade em andamento: desenhar de novo. */
  animating: boolean;
  /** A textura mudou (subir para a GPU). */
  changed: boolean;
  /** O conjunto de árvores ocultas mudou (a sombra fica para ser refeita). */
  hiddenChanged: boolean;
}

/** Opacidade de cada árvore, animada, numa textura de 1 linha (um texel por árvore). */
export class TreeFade {
  readonly texture: DataTexture;
  readonly count: number;
  private readonly opacity: Float32Array;
  private readonly hidden: Uint8Array;
  private readonly data: Uint8Array;
  private first = true;

  constructor(readonly boxes: readonly TreeBox[]) {
    this.count = Math.max(boxes.length, 1);
    this.opacity = new Float32Array(this.count).fill(1);
    this.hidden = new Uint8Array(this.count);
    this.data = new Uint8Array(this.count * 4).fill(255);
    this.texture = new DataTexture(this.data, this.count, 1, RGBAFormat, UnsignedByteType);
    this.texture.minFilter = NearestFilter;
    this.texture.magFilter = NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  /** Avança o fade (dtMs desde o último quadro) com a câmera atual. */
  update(cam: Vec3, target: Vec3, dtMs: number): TreeFadeStep {
    const line = lineCriterionApplies(cam, target);
    const step = this.first ? 1 : Math.min(Math.max(dtMs, 0) / TREE_FADE_MS, 1);
    this.first = false;
    let animating = false;
    let changed = false;
    let hiddenChanged = false;
    for (let i = 0; i < this.boxes.length; i++) {
      const h = treeHidden(this.boxes[i]!, cam, target, line) ? 1 : 0;
      if (h !== this.hidden[i]) {
        this.hidden[i] = h;
        hiddenChanged = true;
      }
      const goal = h ? 0 : 1;
      const o = this.opacity[i]!;
      if (o === goal) continue;
      const next = goal > o ? Math.min(o + step, 1) : Math.max(o - step, 0);
      this.opacity[i] = next;
      const byte = Math.round(next * 255);
      if (this.data[i * 4] !== byte) {
        this.data[i * 4] = byte;
        changed = true;
      }
      if (next !== goal) animating = true;
    }
    if (changed) this.texture.needsUpdate = true;
    return { animating, changed, hiddenChanged };
  }

  /** Opacidade atual (0 a 1) da árvore i. */
  opacityOf(i: number): number {
    return this.opacity[i] ?? 1;
  }

  dispose() {
    this.texture.dispose();
  }
}

/**
 * Patch de shader: o atributo `aTree` (índice da árvore no vértice) lê a opacidade na
 * textura; o fragmento descarta num padrão pontilhado (ruído de gradiente intercalado).
 * Serve para o material da árvore e para o da sombra.
 */
export function applyTreeFade(material: Material, texture: Texture, count: number) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTreeFade = { value: texture };
    shader.uniforms.uTreeCount = { value: count };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aTree;\nuniform sampler2D uTreeFade;\nuniform float uTreeCount;\nvarying float vTreeFade;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvTreeFade = texture2D(uTreeFade, vec2((aTree + 0.5) / uTreeCount, 0.5)).r;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTreeFade;')
      .replace(
        'void main() {',
        'void main() {\n\tif (vTreeFade < 0.999) {\n\t\tfloat treeNoise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));\n\t\tif (treeNoise >= vTreeFade) discard;\n\t}',
      );
  };
  material.customProgramCacheKey = () => 'vidomo-tree-fade';
  material.needsUpdate = true;
}

/** Material da sombra de uma árvore: o recorte da textura e o mesmo fade. */
export function treeDepthMaterial(src: Material, texture: Texture, count: number) {
  const s = src as Material & { map?: Texture | null };
  const m = new MeshDepthMaterial({
    depthPacking: RGBADepthPacking,
    map: s.map ?? null,
    alphaTest: src.alphaTest || 0.4,
  });
  m.clippingPlanes = src.clippingPlanes;
  applyTreeFade(m, texture, count);
  return m;
}
