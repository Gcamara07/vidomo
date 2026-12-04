import { describe, expect, it } from 'vitest';
import {
  azimuthOf,
  clampToBounds,
  computeAreaView,
  computeFloorFraming,
  computeFraming,
  easeInOutCubic,
  leisureBounds,
  lerpVec3,
  SITE_MIN_POLAR,
  siteBounds,
  transitionMs,
  type Bounds,
} from './camera';

describe('computeFloorFraming', () => {
  const floor = { base: 25, top: 28, slab: { min: [-9.5, 25, -8.5], max: [9.5, 25.2, 8.5] } } as {
    base: number;
    top: number;
    slab: { min: [number, number, number]; max: [number, number, number] };
  };

  it('vista oblíqua de cima, mirando o meio da laje, no ângulo horizontal atual', () => {
    const f = computeFloorFraming(floor, 40, 9 / 19.5, 0.8);
    expect(f.target).toEqual([0, 26.2, 0]);
    const d = f.position.map((v, i) => v - f.target[i]!);
    const elevation = Math.atan2(d[1]!, Math.hypot(d[0]!, d[2]!));
    expect(elevation).toBeCloseTo((50 * Math.PI) / 180);
    expect(azimuthOf(f.position, f.target)).toBeCloseTo(0.8);
    // A laje inteira cabe: a distância cobre o raio da caixa do andar.
    expect(Math.hypot(...d)).toBeGreaterThan(Math.hypot(19, 3, 17) / 2);
    expect(f.maxPolarAngle).toBeLessThan(Math.PI / 2 - 0.2);
    expect(f.targetBounds).toEqual({ min: [-9.5, 25, -8.5], max: [9.5, 28, 8.5] });
  });

  it('near maior que o padrão (precisão de profundidade), mas a frente da distância mínima', () => {
    const f = computeFloorFraming(floor, 40, 9 / 19.5, 0.8);
    expect(f.near).toBeGreaterThan(f.minDistance / 20);
    expect(f.near).toBeLessThan(f.minDistance / 3);
    // Profundidade: a 40 m, com 24 bits, a menor diferença distinguível fica bem abaixo dos
    // 2 mm entre o piso da maquete e a laje.
    const step = (40 * 40) / (f.near! * 2 ** 24);
    expect(step).toBeLessThan(0.0002);
  });
});

describe('transição', () => {
  it('easing começa e termina parado e respeita prefers-reduced-motion', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
    expect(easeInOutCubic(2)).toBe(1);
    expect(lerpVec3([0, 0, 0], [10, 20, 30], 0.5)).toEqual([5, 10, 15]);
    expect(transitionMs(true)).toBe(0);
    expect(transitionMs(false)).toBeLessThanOrEqual(600);
  });
});

const building = { min: [-12.5, 0, -7.5], max: [12.5, 33.4, 7.5] } as {
  min: [number, number, number];
  max: [number, number, number];
};

describe('computeFraming', () => {
  it('mira o centro do prédio e começa acima do chão', () => {
    const f = computeFraming(building, 40, 16 / 9);
    expect(f.target).toEqual([0, 16.7, 0]);
    expect(f.position[1]).toBeGreaterThan(f.target[1]);
    expect(f.maxPolarAngle).toBeLessThan(Math.PI / 2);
  });

  it('afasta mais a câmera em tela retrato (celular)', () => {
    const wide = computeFraming(building, 40, 16 / 9);
    const tall = computeFraming(building, 40, 9 / 19.5);
    const dist = (f: typeof wide) => Math.hypot(...f.position.map((v, i) => v - f.target[i]!));
    expect(dist(tall)).toBeGreaterThan(dist(wide));
    expect(tall.maxDistance).toBeGreaterThan(dist(tall));
    expect(tall.minDistance).toBeLessThan(dist(tall));
  });

  it('usa a câmera do manifesto quando informada', () => {
    const f = computeFraming(building, 40, 1, { position: [50, 30, 50], target: [0, 10, 0] });
    expect(f.position).toEqual([50, 30, 50]);
    expect(f.target).toEqual([0, 10, 0]);
  });

  it('mantém o ângulo horizontal pedido (transição suave)', () => {
    const f = computeFraming(building, 40, 1, undefined, Math.PI / 2);
    expect(azimuthOf(f.position, f.target)).toBeCloseTo(Math.PI / 2);
  });

  it('o alvo da órbita fica preso ao volume do prédio e acima do chão', () => {
    const f = computeFraming({ min: [-1, -5, -1], max: [1, 10, 1] }, 40, 1);
    expect(clampToBounds([50, -20, 0], f.targetBounds)).toEqual([1, 0, 0]);
  });
});

describe('terreno e vistas prontas', () => {
  // Jardim das Águas: modelo leve de x −48..56, z −40..41,9; prédios até 12,9 m.
  const model: Bounds = { min: [-48, 0, -40], max: [56, 12.9, 41.9] };
  const buildings: Bounds = { min: [-48, 0, -24], max: [9, 12.9, 28] };

  it('terreno = modelo leve + 6 m de margem', () => {
    expect(siteBounds(model)).toEqual({ min: [-54, 0, -46], max: [62, 12.9, 47.9] });
  });

  it('modo edifício com terreno: alvo no terreno todo, quase a pino, distância para o terreno', () => {
    const site = siteBounds(model);
    const f = computeFraming(buildings, 40, 16 / 9, undefined, undefined, site);
    expect(f.targetBounds).toEqual({ min: [-54, 0, -46], max: [62, 12.9, 47.9] });
    expect(f.minPolarAngle).toBe(SITE_MIN_POLAR);
    expect(f.maxPolarAngle).toBeLessThan(Math.PI / 2);
    const geral = computeAreaView(site, 40, 16 / 9, (55 * Math.PI) / 180);
    const d = Math.hypot(...geral.position.map((v, i) => v - geral.target[i]!));
    expect(f.maxDistance).toBeGreaterThanOrEqual(d);
    // Sem terreno (modo bloco), como antes.
    const g = computeFraming(buildings, 40, 16 / 9);
    expect(g.targetBounds.max).toEqual(buildings.max);
    expect(g.minPolarAngle).toBe(0.12);
  });

  it('vista pronta: todos os cantos da área dentro do campo de visão', () => {
    const area = siteBounds(model);
    for (const aspect of [16 / 9, 390 / 600]) {
      const v = computeAreaView(area, 40, aspect, (55 * Math.PI) / 180);
      const fwd = v.target.map((t, i) => t - v.position[i]!) as [number, number, number];
      const n = Math.hypot(...fwd);
      const f = fwd.map((x) => x / n) as [number, number, number];
      const right = [-f[2], 0, f[0]].map((x) => x / Math.hypot(f[0], f[2])) as [
        number,
        number,
        number,
      ];
      const up = [
        right[1] * f[2] - right[2] * f[1],
        right[2] * f[0] - right[0] * f[2],
        right[0] * f[1] - right[1] * f[0],
      ];
      const tanV = Math.tan((20 * Math.PI) / 180);
      for (const x of [area.min[0], area.max[0]])
        for (const y of [area.min[1], area.max[1]])
          for (const z of [area.min[2], area.max[2]]) {
            const p = [x - v.position[0], y - v.position[1], z - v.position[2]];
            const depth = p[0]! * f[0] + p[1]! * f[1] + p[2]! * f[2];
            const sx = (p[0]! * right[0] + p[2]! * right[2]) / depth;
            const sy = (p[0]! * up[0]! + p[1]! * up[1]! + p[2]! * up[2]!) / depth;
            expect(Math.abs(sx)).toBeLessThanOrEqual(tanV * aspect + 1e-9);
            expect(Math.abs(sy)).toBeLessThanOrEqual(tanV + 1e-9);
          }
    }
  });

  it('lazer: só áreas comuns planas, com meia-largura mínima; sem elas, null', () => {
    const piscina: Bounds = { min: [28, 0, 8], max: [50, 0.1, 15] };
    const quadra: Bounds = { min: [34, 0, -40], max: [46, 0.1, -18] };
    const salao: Bounds = { min: [24, 0.1, 24], max: [36, 3.3, 32] };
    const l = leisureBounds([piscina, quadra, salao])!;
    expect(l.min[0]).toBeCloseTo(25);
    expect(l.max[0]).toBeCloseTo(53);
    expect(l.min[2]).toBe(-40);
    expect(l.max[2]).toBe(15);
    expect(leisureBounds([salao])).toBeNull();
    expect(leisureBounds([])).toBeNull();
  });
});
