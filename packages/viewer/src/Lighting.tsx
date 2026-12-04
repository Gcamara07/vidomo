/**
 * Luz em tempo real (sol + céu + sombra), só para modelos que pedem: a cena do GLB leve (lida
 * primeiro: tudo já nasce com luz) ou a do de detalhes com `extras.vidomo_luz = "sol"`
 * (configuração no arquivo, nada por cliente). Sem isso, o viewer continua todo sem luz.
 *
 * - Quem recebe luz: estrutura, detalhes e terreno (MeshLambertMaterial, materials.ts) e,
 *   o acervo dos interiores (KIT_*) (sem sombra projetada; no "Ver
 *   apartamento", com um céu um pouco mais forte). Unidades, vidros, seleção, pisos tingidos,
 *   móveis assados e impostores (IMP_*) continuam sem luz: a cor de status é sempre o hex
 *   da marca.
 * - Sol direcional alto, vindo do noroeste, com sombra suave (PCF com disco de Vogel, o
 *   "soft" do three 0.187); céu (hemisfério) fraco para o lado sem sol não ficar preto.
 * - Por empreendimento (lightParams): a cena do GLB leve pode trazer, junto do vidomo_luz,
 *   `vidomo_sol_azimute` (graus, 0 = norte do modelo, sentido horário), `vidomo_sol_altura`
 *   (graus) e `vidomo_ceu` (fração da luz do teto ao sol que vem do céu, 0–1; o sol completa
 *   o resto, e o teto ao sol continua na cor da marca). Sem os campos, os valores de hoje.
 * - A câmera da sombra cobre só os objetos que projetam sombra (e onde a sombra deles cai),
 *   não o terreno inteiro: mais resolução no lote.
 * - Sombra estática: o mapa só é refeito quando muda o conjunto de objetos que projetam
 *   sombra (detalhes carregados, blocos em silhueta), não a cada quadro nem ao girar.
 * - Qualidade adaptativa ('auto'): abaixo de ~40 fps por 2 s de desenho contínuo, a sombra
 *   desliga (a luz fica) e não volta na sessão. 'on' e 'off' fixam.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Box3,
  Matrix4,
  PCFShadowMap,
  Vector3,
  type DirectionalLight,
  type Mesh,
  type Object3D,
  type Scene,
} from 'three';

export type ShadowMode = 'auto' | 'on' | 'off';

/**
 * Calibragem (unidades de π: o Lambert do three divide sol e céu por π). Luz numa face de
 * normal n: céu × mix(chão, 1, (n.y + 1) / 2) + sol × max(0, n · direção do sol).
 *  - Teto ao sol = 1 (a cor da marca): céu + sol × sen(58°) = 1.
 *  - Na tela (sRGB), a parede na sombra fica com 65 a 72 % da luminosidade da parede ao sol
 *    (de frente para o sol: 65 %; a 45° dele: 72 %): sol = 2,1 × céu.
 *  - Chão na sombra projetada: só o céu (36 % linear, ~63 % na tela).
 * faceLight() faz a conta; o teste confere as metas.
 */
const SKY_LINEAR = 1 / (1 + 2.1 * Math.sin((58 * Math.PI) / 180));

/** Sol: azimute a partir do norte, no sentido horário (315° = noroeste), e altura. */
export const SUN = {
  azimuthDeg: 315,
  elevationDeg: 58,
  color: '#FFFFFF',
  intensity: 2.1 * SKY_LINEAR * Math.PI,
} as const;

/** Luz de um empreendimento: sol (azimute e altura, graus) e fração do céu (0–1). */
export interface LightParams {
  azimuthDeg: number;
  elevationDeg: number;
  sky: number;
}

/** Os valores de hoje (sem campos no GLB). */
export const DEFAULT_LIGHT: LightParams = {
  azimuthDeg: SUN.azimuthDeg,
  elevationDeg: SUN.elevationDeg,
  sky: SKY_LINEAR,
};

function finiteNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Parâmetros da luz pelos extras da cena do GLB leve; campo ausente ou inválido fica com o
 * valor de hoje. Altura entre 5° e 89°, céu entre 0,05 e 0,95.
 */
export function lightParams(extras: unknown): LightParams {
  const e = (extras ?? {}) as Record<string, unknown>;
  const az = finiteNumber(e.vidomo_sol_azimute);
  const el = finiteNumber(e.vidomo_sol_altura);
  const sky = finiteNumber(e.vidomo_ceu);
  return {
    azimuthDeg: az === null ? DEFAULT_LIGHT.azimuthDeg : ((az % 360) + 360) % 360,
    elevationDeg: el === null ? DEFAULT_LIGHT.elevationDeg : Math.min(89, Math.max(5, el)),
    sky: sky === null ? DEFAULT_LIGHT.sky : Math.min(0.95, Math.max(0.05, sky)),
  };
}

function isDefaultLight(p: LightParams): boolean {
  return (
    p.azimuthDeg === DEFAULT_LIGHT.azimuthDeg &&
    p.elevationDeg === DEFAULT_LIGHT.elevationDeg &&
    p.sky === DEFAULT_LIGHT.sky
  );
}

/**
 * Intensidades (as do three) do sol e do céu: céu = fração × π; o sol completa o teto ao
 * sol até 1 (céu + sol × sen(altura) = 1). Com os valores de hoje, exatamente SUN e SKY.
 */
export function lightIntensities(p: LightParams): { sun: number; sky: number } {
  if (isDefaultLight(p)) return { sun: SUN.intensity, sky: SKY_INTENSITY };
  const sin = Math.sin((p.elevationDeg * Math.PI) / 180);
  return { sun: ((1 - p.sky) / sin) * Math.PI, sky: p.sky * Math.PI };
}

/** Céu (hemisfério): fraco, só para o lado sem sol e a sombra não ficarem pretos. */
const SKY_INTENSITY = SKY_LINEAR * Math.PI;
export const SKY = {
  sky: '#FFFFFF',
  ground: '#B8B2A6',
  intensity: SKY_INTENSITY,
} as const;

/** "Ver apartamento" com luz: céu extra (o interior não escurece), sem sombra. */
export const APARTMENT_EXTRA_SKY = 0.12 * Math.PI;

/** Luminância relativa (linear) de uma cor sRGB "#rrggbb". */
function linearLuminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = c.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

/** Luz (linear, 1 = cor da marca) numa face de normal n, sem sombra projetada. */
export function faceLight(n: Vector3, extraSky = 0, params: LightParams = DEFAULT_LIGHT): number {
  const g = linearLuminance(SKY.ground);
  const it = lightIntensities(params);
  const sky = ((it.sky + extraSky) / Math.PI) * (g + (1 - g) * (0.5 * n.y + 0.5));
  const dir = sunDirection(params.azimuthDeg, params.elevationDeg);
  return sky + (it.sun / Math.PI) * Math.max(0, n.dot(dir));
}

/**
 * Modelos com luz, pela URL do GLB de detalhes (o DetailLayer marca ao ler). O "Ver
 * apartamento" (outro canvas) segue o prédio: acende quando o detalhes já disse que tem luz.
 */
const litModels = new Set<string>();
const litListeners = new Set<() => void>();
/**
 * Só para testes, sem mexer no GLB nem no Storage: globalThis.__VIDOMO_LUZ__ = 'sol' antes
 * de montar liga a luz como se o GLB leve tivesse extras.vidomo_luz = "sol". Um objeto com
 * os campos dos extras ({ vidomo_sol_azimute, vidomo_sol_altura, vidomo_ceu }) também liga
 * e substitui esses campos.
 */
function testLight(): unknown {
  return (globalThis as { __VIDOMO_LUZ__?: unknown }).__VIDOMO_LUZ__;
}
export function testForcedLight(): boolean {
  const t = testLight();
  return t === 'sol' || (typeof t === 'object' && t !== null);
}

/** Parâmetros da luz do GLB leve (extras da cena), com o switch de teste por cima. */
export function modelLightParams(sceneExtras: unknown): LightParams {
  const t = testLight();
  const over = typeof t === 'object' && t !== null ? t : {};
  return lightParams({ ...(sceneExtras as object | undefined), ...over });
}

export function markLitModel(url: string) {
  if (litModels.has(url)) return;
  litModels.add(url);
  for (const l of litListeners) l();
}
function subscribeLitModels(listener: () => void) {
  litListeners.add(listener);
  return () => litListeners.delete(listener);
}
export function useLitModel(url: string | undefined): boolean {
  return useSyncExternalStore(
    subscribeLitModels,
    () => !!url && litModels.has(url),
    () => false,
  );
}

/** Abaixo disso (fps), por FPS_WINDOW_S de desenho contínuo, a sombra desliga ('auto'). */
export const MIN_FPS = 40;
const FPS_WINDOW_S = 2;
/** Intervalo maior que isso entre quadros = parado (frameloop sob demanda), não lentidão. */
const GAP_S = 0.25;

/** Direção (unitária) do ponto para o sol. Norte = −Z (Blender +Y), leste = +X. */
export function sunDirection(
  azimuthDeg: number = SUN.azimuthDeg,
  elevationDeg: number = SUN.elevationDeg,
) {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

/** Mapa de sombra: 1024 no celular (tela pequena e toque), 2048 no resto. */
export function shadowMapSize(): number {
  if (typeof window === 'undefined') return 2048;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const small = Math.min(window.screen?.width ?? 1e4, window.screen?.height ?? 1e4) < 900;
  return coarse && small ? 1024 : 2048;
}

export interface ShadowFrustum {
  /** Posição do sol (centro + direção × distância) e alvo. */
  position: Vector3;
  target: Vector3;
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
}

/**
 * Câmera ortográfica da sombra: cobre a caixa dos objetos que projetam sombra e a projeção
 * dela no chão (base da caixa), vistas do sol. Folga de 2 m.
 */
export function fitShadowFrustum(casters: Box3, dir: Vector3): ShadowFrustum {
  const center = casters.getCenter(new Vector3());
  const height = casters.max.y - casters.min.y;
  const reach = casters.getSize(new Vector3()).length() + 10;
  const position = center.clone().addScaledVector(dir, reach);
  const view = new Matrix4().lookAt(position, center, new Vector3(0, 1, 0));
  view.setPosition(position);
  const inv = view.clone().invert();
  // Cantos da caixa e a sombra deles no chão (base): o topo projetado ao longo do sol.
  const pts: Vector3[] = [];
  const shift = dir.y > 1e-3 ? height / dir.y : 0;
  for (const x of [casters.min.x, casters.max.x])
    for (const z of [casters.min.z, casters.max.z]) {
      pts.push(new Vector3(x, casters.min.y, z));
      pts.push(new Vector3(x, casters.max.y, z));
      // Onde a sombra do canto de cima cai no chão.
      pts.push(new Vector3(x, casters.max.y, z).addScaledVector(dir, -shift));
    }
  const box = new Box3();
  for (const p of pts) box.expandByPoint(p.applyMatrix4(inv));
  const pad = 2;
  return {
    position,
    target: center,
    left: box.min.x - pad,
    right: box.max.x + pad,
    bottom: box.min.y - pad,
    top: box.max.y + pad,
    // Câmera olha para −Z: distâncias são −z.
    near: Math.max(0.1, -box.max.z - pad),
    far: -box.min.z + pad,
  };
}

/** Soma de ids dos objetos visíveis que projetam sombra: muda → refaz o mapa. */
function casterSignature(scene: Scene): number {
  let sig = 0;
  let count = 0;
  scene.traverseVisible((o: Object3D) => {
    const m = o as Mesh;
    if (m.isMesh && m.castShadow) {
      sig = (sig * 31 + m.id + m.geometry.id * 7) % 2147483647;
      count++;
    }
  });
  return sig * 1000 + count;
}

export interface SunLightProps {
  /** Caixa dos objetos que projetam sombra (mundo). */
  casters: Box3;
  /** Sol e céu do empreendimento (lightParams); padrão: os de hoje. */
  params?: LightParams;
  shadows: ShadowMode;
  /** A sombra desligou sozinha (qualidade adaptativa). */
  onShadowsOff?: () => void;
}

export function SunLight({
  casters,
  params = DEFAULT_LIGHT,
  shadows,
  onShadowsOff,
}: SunLightProps) {
  const { azimuthDeg, elevationDeg } = params;
  const intensity = lightIntensities(params);
  const get = useThree((s) => s.get);
  const invalidate = useThree((s) => s.invalidate);
  const sunRef = useRef<DirectionalLight>(null);
  const [adaptiveOff, setAdaptiveOff] = useState(false);
  const castShadow = shadows === 'on' || (shadows === 'auto' && !adaptiveOff);

  useLayoutEffect(() => {
    const { gl } = get();
    gl.shadowMap.enabled = true;
    gl.shadowMap.type = PCFShadowMap;
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
  }, [get]);

  useLayoutEffect(() => {
    const sun = sunRef.current;
    if (!sun) return;
    const f = fitShadowFrustum(casters, sunDirection(azimuthDeg, elevationDeg));
    sun.position.copy(f.position);
    sun.target.position.copy(f.target);
    sun.target.updateMatrixWorld();
    const cam = sun.shadow.camera;
    cam.left = f.left;
    cam.right = f.right;
    cam.top = f.top;
    cam.bottom = f.bottom;
    cam.near = f.near;
    cam.far = f.far;
    cam.updateProjectionMatrix();
    const size = shadowMapSize();
    sun.shadow.mapSize.set(size, size);
    // Texel em centímetros (o lote cabe no mapa): viés pequeno, normalBias em metros.
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.06;
    sun.shadow.radius = 3;
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [casters, azimuthDeg, elevationDeg, get, invalidate]);

  useLayoutEffect(() => {
    const sun = sunRef.current;
    if (!sun) return;
    sun.castShadow = castShadow;
    get().gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [castShadow, get, invalidate]);

  const lastSig = useRef(-1);
  const frames = useRef<number[]>([]);
  const offRef = useRef(onShadowsOff);
  useLayoutEffect(() => {
    offRef.current = onShadowsOff;
  });
  useFrame((state) => {
    if (castShadow) {
      const sig = casterSignature(state.scene);
      if (sig !== lastSig.current) {
        lastSig.current = sig;
        state.gl.shadowMap.needsUpdate = true;
      }
    }
    if (shadows !== 'auto' || adaptiveOff) return;
    // Janela de desenho contínuo: um intervalo grande (parado) recomeça a contagem.
    const t = state.clock.elapsedTime;
    const last = frames.current[frames.current.length - 1];
    if (last !== undefined && t - last > GAP_S) frames.current = [];
    frames.current.push(t);
    while (frames.current.length > 1 && t - frames.current[0]! > FPS_WINDOW_S) {
      frames.current.shift();
    }
    const span = t - frames.current[0]!;
    if (span >= FPS_WINDOW_S * 0.95 && (frames.current.length - 1) / span < MIN_FPS) {
      setAdaptiveOff(true);
      performance.mark('vidomo:shadows-off');
      offRef.current?.();
    }
  });

  return (
    <>
      <directionalLight
        ref={sunRef}
        name="vidomo_sol"
        color={SUN.color}
        intensity={intensity.sun}
      />
      <hemisphereLight name="vidomo_ceu" args={[SKY.sky, SKY.ground, intensity.sky]} />
    </>
  );
}

/** Luz do "Ver apartamento": o mesmo sol e céu do condomínio, céu um pouco mais forte, sem sombra. */
export function ApartmentLights({ params = DEFAULT_LIGHT }: { params?: LightParams }) {
  const { azimuthDeg, elevationDeg } = params;
  const sun = useMemo(
    () => sunDirection(azimuthDeg, elevationDeg).multiplyScalar(50),
    [azimuthDeg, elevationDeg],
  );
  const intensity = lightIntensities(params);
  return (
    <>
      <directionalLight
        name="vidomo_sol"
        position={sun}
        color={SUN.color}
        intensity={intensity.sun}
      />
      <hemisphereLight
        name="vidomo_ceu"
        args={[SKY.sky, SKY.ground, intensity.sky + APARTMENT_EXTRA_SKY]}
      />
    </>
  );
}
