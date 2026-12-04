/** Enquadramento e limites da câmera orbital. Módulo puro (testável sem WebGL). */
import type { CameraPreset, Vec3 } from './types';

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface Framing {
  position: Vec3;
  target: Vec3;
  minDistance: number;
  maxDistance: number;
  /** Ângulo polar mínimo (rad): não fica exatamente a pino. */
  minPolarAngle: number;
  /** Ângulo polar máximo (rad): a câmera nunca desce abaixo do horizonte do alvo. */
  maxPolarAngle: number;
  /** Região onde o alvo da órbita pode ficar (o pan não "perde" o prédio). */
  targetBounds: Bounds;
  /**
   * Plano near da câmera (m). Sem valor: minDistance / 20. No modo andar é maior, para sobrar
   * precisão de profundidade entre pisos a poucos milímetros (maquete sobre a laje) em GPUs
   * de celular.
   */
  near?: number;
}

/** Direção da vista inicial: frente-direita, um pouco acima. */
const VIEW_DIR: Vec3 = [0.75, 0.42, 1.2];

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

/** Ângulo horizontal (rad) da câmera em volta do alvo: 0 = olhando de +Z. */
export function azimuthOf(position: Vec3, target: Vec3): number {
  return Math.atan2(position[0] - target[0], position[2] - target[2]);
}

/** Direção da câmera com o azimute dado e a elevação da vista inicial. */
function viewDir(azimuth?: number): Vec3 {
  if (azimuth === undefined) return VIEW_DIR;
  const h = Math.hypot(VIEW_DIR[0], VIEW_DIR[2]);
  return [Math.sin(azimuth) * h, VIEW_DIR[1], Math.cos(azimuth) * h];
}

function fitDistanceFor(radius: number, fovDeg: number, aspect: number) {
  const vFov = (fovDeg * Math.PI) / 180;
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(aspect, 0.1));
  return (radius / Math.sin(Math.min(vFov, hFov) / 2)) * 1.02;
}

export function computeFraming(
  bounds: Bounds,
  fovDeg: number,
  aspect: number,
  preset?: CameraPreset,
  /** Mantém o ângulo horizontal atual (transição suave entre modos). */
  azimuth?: number,
  /**
   * Terreno (modo edifício): o alvo anda por ele todo (trava nas bordas), a distância máxima
   * enquadra o terreno inteiro e a câmera pode ficar quase a pino. Sem terreno, o alvo fica
   * preso à projeção do prédio (modo bloco).
   */
  site?: Bounds,
): Framing {
  const size = sub(bounds.max, bounds.min);
  const center: Vec3 = [
    (bounds.min[0] + bounds.max[0]) / 2,
    (bounds.min[1] + bounds.max[1]) / 2,
    (bounds.min[2] + bounds.max[2]) / 2,
  ];
  const radius = Math.max(len(size) / 2, 1);

  const fitDistance = fitDistanceFor(radius, fovDeg, aspect);

  const dir = viewDir(azimuth);
  const d = len(dir);
  const position: Vec3 = preset?.position ?? [
    center[0] + (dir[0] / d) * fitDistance,
    center[1] + (dir[1] / d) * fitDistance,
    center[2] + (dir[2] / d) * fitDistance,
  ];
  const target: Vec3 = preset?.target ?? center;
  const startDistance = len(sub(position, target));
  const maxDistance = Math.max(startDistance, fitDistance) * 1.8;

  if (site) {
    const siteView = computeAreaView(site, fovDeg, aspect, SITE_VIEW_ELEVATION);
    return {
      position,
      target,
      minDistance: radius * 0.35,
      maxDistance: Math.max(maxDistance, len(sub(siteView.position, siteView.target)) * 1.25),
      minPolarAngle: SITE_MIN_POLAR,
      maxPolarAngle: Math.PI / 2 - 0.04,
      targetBounds: {
        // O terreno todo em planta; em altura, do chão ao topo do prédio.
        min: [site.min[0], Math.max(bounds.min[1], 0), site.min[2]],
        max: [site.max[0], bounds.max[1], site.max[2]],
      },
    };
  }

  return {
    position,
    target,
    minDistance: radius * 0.35,
    maxDistance,
    minPolarAngle: 0.12,
    maxPolarAngle: Math.PI / 2 - 0.04,
    targetBounds: {
      // Alvo nunca abaixo do chão nem fora da projeção do prédio.
      min: [bounds.min[0], Math.max(bounds.min[1], 0), bounds.min[2]],
      max: bounds.max,
    },
  };
}

/** Ângulo polar mínimo no modo edifício com terreno (rad, ~3°): vista quase a pino. */
export const SITE_MIN_POLAR = 0.05;
/** Margem (m) em volta do modelo leve que define o terreno. */
export const SITE_MARGIN_M = 6;
/** Elevação da vista "geral" (o terreno todo, de cima e em diagonal). */
export const SITE_VIEW_ELEVATION = (55 * Math.PI) / 180;
/** Elevação da vista "lazer". */
export const LEISURE_VIEW_ELEVATION = (40 * Math.PI) / 180;
/** Meia-largura mínima (m) da área da vista "lazer" (uma piscina sozinha ganha contexto). */
export const LEISURE_MIN_HALF_M = 14;
/** Altura máxima (m) de uma área comum "plana" (piscina, quadra, parquinho; não o salão). */
export const LEISURE_MAX_HEIGHT_M = 1;
/** Altura (m) considerada no enquadramento da vista "lazer" (brinquedos, alambrado). */
const LEISURE_VIEW_HEIGHT_M = 3;

/**
 * Terreno pela caixa do modelo leve (prédios e áreas comuns) com uma margem: a região onde
 * o alvo da órbita pode andar no modo edifício.
 */
export function siteBounds(model: Bounds, margin = SITE_MARGIN_M): Bounds {
  return {
    min: [model.min[0] - margin, Math.max(model.min[1], 0), model.min[2] - margin],
    max: [model.max[0] + margin, model.max[1], model.max[2] + margin],
  };
}

/**
 * Área da vista "lazer": as áreas comuns planas (AMENITY__ com até 1 m de altura), em
 * planta, com uma meia-largura mínima. null se não houver nenhuma (o botão some).
 */
export function leisureBounds(amenities: Bounds[]): Bounds | null {
  const flat = amenities.filter((b) => b.max[1] - b.min[1] <= LEISURE_MAX_HEIGHT_M);
  if (!flat.length) return null;
  const min: Vec3 = [Infinity, 0, Infinity];
  const max: Vec3 = [-Infinity, LEISURE_VIEW_HEIGHT_M, -Infinity];
  for (const b of flat) {
    min[0] = Math.min(min[0], b.min[0]);
    min[2] = Math.min(min[2], b.min[2]);
    max[0] = Math.max(max[0], b.max[0]);
    max[2] = Math.max(max[2], b.max[2]);
  }
  for (const k of [0, 2] as const) {
    const c = (min[k] + max[k]) / 2;
    const h = Math.max((max[k] - min[k]) / 2, LEISURE_MIN_HALF_M);
    min[k] = c - h;
    max[k] = c + h;
  }
  return { min, max };
}

/** Ângulo horizontal das vistas prontas: o mesmo da vista inicial (frente-direita). */
export const VISTA_AZIMUTH = Math.atan2(VIEW_DIR[0], VIEW_DIR[2]);

/**
 * Câmera que enquadra a caixa inteira (os 8 cantos dentro do campo de visão) com a
 * elevação e o ângulo horizontal dados, mirando o centro dela.
 */
export function computeAreaView(
  area: Bounds,
  fovDeg: number,
  aspect: number,
  elevation: number,
  azimuth = VISTA_AZIMUTH,
): CameraPreset {
  const target: Vec3 = [
    (area.min[0] + area.max[0]) / 2,
    (area.min[1] + area.max[1]) / 2,
    (area.min[2] + area.max[2]) / 2,
  ];
  // Eixos da câmera: d (do alvo para a câmera), r (direita), u (cima).
  const ce = Math.cos(elevation);
  const d: Vec3 = [Math.sin(azimuth) * ce, Math.sin(elevation), Math.cos(azimuth) * ce];
  const r: Vec3 = [Math.cos(azimuth), 0, -Math.sin(azimuth)];
  const u: Vec3 = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]];
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  const tanH = tanV * Math.max(aspect, 0.1);
  let dist = 1;
  for (const x of [area.min[0], area.max[0]])
    for (const y of [area.min[1], area.max[1]])
      for (const z of [area.min[2], area.max[2]]) {
        const p: Vec3 = [x - target[0], y - target[1], z - target[2]];
        const along = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
        const px = Math.abs(p[0] * r[0] + p[1] * r[1] + p[2] * r[2]);
        const py = Math.abs(p[0] * u[0] + p[1] * u[1] + p[2] * u[2]);
        dist = Math.max(dist, along + px / tanH, along + py / tanV);
      }
  dist *= 1.05;
  return {
    position: [target[0] + d[0] * dist, target[1] + d[1] * dist, target[2] + d[2] * dist],
    target,
  };
}

export function clampToBounds(p: Vec3, b: Bounds): Vec3 {
  return [
    Math.min(Math.max(p[0], b.min[0]), b.max[0]),
    Math.min(Math.max(p[1], b.min[1]), b.max[1]),
    Math.min(Math.max(p[2], b.min[2]), b.max[2]),
  ];
}

/** Elevação da vista do andar: oblíqua, de cima (50° acima do horizonte). */
const FLOOR_ELEVATION = (50 * Math.PI) / 180;

/**
 * Enquadramento do modo andar: vista oblíqua de cima, laje inteira na tela, mantendo o
 * ângulo horizontal atual da câmera.
 */
export function computeFloorFraming(
  floor: { base: number; top: number; slab: Bounds },
  fovDeg: number,
  aspect: number,
  azimuth: number,
): Framing {
  const { slab, base, top } = floor;
  const min: Vec3 = [slab.min[0], base, slab.min[2]];
  const max: Vec3 = [slab.max[0], top, slab.max[2]];
  const center: Vec3 = [(min[0] + max[0]) / 2, base + 1.2, (min[2] + max[2]) / 2];
  const radius = Math.max(len(sub(max, min)) / 2, 1);
  const fit = fitDistanceFor(radius, fovDeg, aspect);
  const horizontal = Math.cos(FLOOR_ELEVATION) * fit;
  return {
    position: [
      center[0] + Math.sin(azimuth) * horizontal,
      center[1] + Math.sin(FLOOR_ELEVATION) * fit,
      center[2] + Math.cos(azimuth) * horizontal,
    ],
    target: center,
    minDistance: radius * 0.5,
    maxDistance: fit * 1.6,
    // A câmera fica a pelo menos radius × 0,5 do alvo e olha de cima: nada útil fica a menos
    // de radius × 0,1 dela.
    near: radius * 0.1,
    minPolarAngle: 0.12,
    // Continua "de cima": não deixa olhar o andar de lado.
    maxPolarAngle: (72 * Math.PI) / 180,
    targetBounds: { min, max },
  };
}

/** Duração da transição de câmera (0 com prefers-reduced-motion). */
export function transitionMs(reducedMotion: boolean): number {
  return reducedMotion ? 0 : 500;
}

export function easeInOutCubic(t: number): number {
  const x = Math.min(Math.max(t, 0), 1);
  return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
