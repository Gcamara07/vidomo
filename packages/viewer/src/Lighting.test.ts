import { Box3, Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIGHT,
  faceLight,
  fitShadowFrustum,
  lightIntensities,
  lightParams,
  SKY,
  SUN,
  sunDirection,
} from './Lighting';

describe('sunDirection', () => {
  it('noroeste e alto: oeste (−X), norte (−Z), acima do horizonte', () => {
    const d = sunDirection(315, 58);
    expect(d.length()).toBeCloseTo(1, 6);
    expect(d.x).toBeLessThan(0);
    expect(d.z).toBeLessThan(0);
    expect(d.y).toBeCloseTo(Math.sin((58 * Math.PI) / 180), 6);
  });
});

describe('fitShadowFrustum', () => {
  // Lote de ~120 × 84 m com prédios de 12 m.
  const casters = new Box3(new Vector3(-60, 0, -42), new Vector3(60, 12, 42));
  const dir = sunDirection();
  const f = fitShadowFrustum(casters, dir);
  const view = new Matrix4().lookAt(f.position, f.target, new Vector3(0, 1, 0));
  view.setPosition(f.position);
  const inv = view.invert();
  const inside = (p: Vector3) => {
    const q = p.clone().applyMatrix4(inv);
    return (
      q.x >= f.left &&
      q.x <= f.right &&
      q.y >= f.bottom &&
      q.y <= f.top &&
      -q.z >= f.near &&
      -q.z <= f.far
    );
  };

  it('cobre os cantos da caixa e a sombra do topo no chão', () => {
    for (const x of [-60, 60])
      for (const z of [-42, 42]) {
        expect(inside(new Vector3(x, 0, z))).toBe(true);
        expect(inside(new Vector3(x, 12, z))).toBe(true);
        const ground = new Vector3(x, 12, z).addScaledVector(dir, -12 / dir.y);
        expect(ground.y).toBeCloseTo(0, 6);
        expect(inside(ground)).toBe(true);
      }
  });

  it('justa: largura menor que a diagonal do lote + sombra + folga', () => {
    expect(f.right - f.left).toBeLessThan(170);
    expect(f.near).toBeGreaterThan(0);
  });
});

describe('calibragem do sol e do céu', () => {
  /** Linear → tela (sRGB). */
  const srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  const sun = sunDirection();
  const horiz = new Vector3(sun.x, 0, sun.z).normalize();

  it('teto ao sol na cor da marca', () => {
    expect(faceLight(new Vector3(0, 1, 0))).toBeCloseTo(1, 3);
  });

  it('parede na sombra com 65 a 75 % da parede ao sol, na tela', () => {
    const shade = faceLight(horiz.clone().negate());
    const facing = faceLight(horiz);
    const at45 = faceLight(horiz.clone().applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 4));
    for (const lit of [facing, at45]) {
      const r = srgb(shade) / srgb(lit);
      expect(r).toBeGreaterThanOrEqual(0.65);
      expect(r).toBeLessThanOrEqual(0.75);
    }
  });

  it('sombra projetada no chão mais escura que antes (~63 % na tela)', () => {
    const shadowed = faceLight(new Vector3(0, 1, 0)) - (SUN.intensity / Math.PI) * sun.y;
    expect(srgb(shadowed)).toBeLessThan(0.66);
    expect(srgb(shadowed)).toBeGreaterThan(0.55);
  });
});

describe('luz por empreendimento (extras do GLB leve)', () => {
  it('sem campos: os valores de hoje, com as mesmas intensidades', () => {
    expect(lightParams({ vidomo_luz: 'sol' })).toEqual(DEFAULT_LIGHT);
    expect(lightParams(undefined)).toEqual(DEFAULT_LIGHT);
    expect(lightIntensities(DEFAULT_LIGHT)).toEqual({ sun: SUN.intensity, sky: SKY.intensity });
  });

  it('lê azimute, altura e céu; campo inválido fica com o padrão', () => {
    expect(
      lightParams({ vidomo_sol_azimute: 165, vidomo_sol_altura: 40, vidomo_ceu: 0.55 }),
    ).toEqual({ azimuthDeg: 165, elevationDeg: 40, sky: 0.55 });
    const p = lightParams({ vidomo_sol_azimute: '165', vidomo_sol_altura: 120, vidomo_ceu: 2 });
    expect(p.azimuthDeg).toBe(DEFAULT_LIGHT.azimuthDeg);
    expect(p.elevationDeg).toBe(89);
    expect(p.sky).toBe(0.95);
    expect(lightParams({ vidomo_sol_azimute: -30 }).azimuthDeg).toBe(330);
  });

  it('teto ao sol continua na cor da marca com outro sol e céu', () => {
    const p = { azimuthDeg: 165, elevationDeg: 40, sky: 0.55 };
    expect(faceLight(new Vector3(0, 1, 0), 0, p)).toBeCloseTo(1, 6);
    const it = lightIntensities(p);
    expect(it.sky / Math.PI).toBeCloseTo(0.55, 9);
  });

  it('sol vindo do sul ilumina a face sul mais que a norte', () => {
    const p = { azimuthDeg: 165, elevationDeg: 40, sky: 0.55 };
    expect(faceLight(new Vector3(0, 0, 1), 0, p)).toBeGreaterThan(
      faceLight(new Vector3(0, 0, -1), 0, p),
    );
  });
});
