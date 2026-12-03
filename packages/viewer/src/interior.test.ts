import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Texture,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { partArrays } from './batch';
import { fitInterior, rectFromPositions, type FitSubject } from './fit';
import {
  extractInterior,
  INTERIOR_CUT_HEIGHT,
  interiorRole,
  placeInterior,
  statusBand,
  type InteriorSource,
} from './interior';

describe('interiorRole', () => {
  it('pisos tingidos: PISO, MADEIRA_PISO e MOLHADO (varanda não); VIDRO é vidro', () => {
    expect(interiorRole('VIS__INTA_PISO')).toBe('floor');
    expect(interiorRole('VIS__INTB_PISO')).toBe('floor');
    expect(interiorRole('VIS__INTA_MADEIRA_PISO')).toBe('floor');
    expect(interiorRole('VIS__INTA_MOLHADO')).toBe('floor');
    expect(interiorRole('VIS__INTA_VARANDA')).toBe('solid');
    expect(interiorRole('VIS__INTA_BOXPISO')).toBe('solid');
    expect(interiorRole('VIS__INTB_VIDRO')).toBe('glass');
    expect(interiorRole('VIS__INTA_CORTE')).toBe('solid');
  });
});

/** Um triângulo de piso, virado para cima (+Y), no referencial do interior. */
function floorSource(): InteriorSource {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-9, 0, -2, -2, 0, -8, -9, 0, -8]), 3),
  );
  return {
    parts: [
      { role: 'floor', arrays: partArrays(g, new Matrix4(), 30), color: new Color(0.8, 0.7, 0.6) },
      { role: 'solid', arrays: partArrays(g, new Matrix4(), 30), color: new Color(1, 0.5, 0.25) },
    ],
  };
}

function normalOf(pos: Float32Array): Vector3 {
  const a = new Vector3().fromArray(pos, 0);
  const b = new Vector3().fromArray(pos, 3).sub(a);
  const c = new Vector3().fromArray(pos, 6).sub(a);
  return b.cross(c).normalize();
}

describe('placeInterior', () => {
  const src = floorSource();
  const up = normalOf(src.parts[0]!.arrays.position);

  it('sem espelho: mantém a face de frente e o UV em metros (x, z do mundo)', () => {
    const m = new Matrix4().makeTranslation(0, 7.2, 0).toArray();
    const g = placeInterior(src, m);
    expect(normalOf(g.floor.position).dot(up)).toBeCloseTo(1, 5);
    expect(g.floor.position[1]).toBeCloseTo(7.2, 5);
    expect([...g.floor.uv!.slice(0, 2)]).toEqual([g.floor.position[0], g.floor.position[2]]);
    // Topo: sem escurecer; cor do material.
    expect(g.solid.color![0]).toBeCloseTo(1, 5);
  });

  it('com espelho: troca a ordem dos vértices (a face continua de frente)', () => {
    const m = new Matrix4().makeScale(1, 1, -1).toArray();
    const g = placeInterior(src, m);
    expect(normalOf(g.floor.position).dot(up)).toBeCloseTo(1, 5);
    expect(normalOf(g.solid.position).dot(up)).toBeCloseTo(1, 5);
  });
});

describe('placeInterior com materiais do GLB (textura, recorte, transparência)', () => {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-9, 0, -2, -2, 0, -8, -9, 0, -8]), 3),
  );
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  const tex = new MeshStandardMaterial({ map: new Texture() });
  const blend = new MeshStandardMaterial({ transparent: true, depthWrite: false });
  const arrays = partArrays(g, new Matrix4(), null);
  const white = new Color(1, 1, 1);
  const src: InteriorSource = {
    parts: [
      { role: 'floor', arrays, color: white, material: tex },
      { role: 'solid', arrays, color: white, material: tex, shade: false },
      { role: 'solid', arrays, color: white, material: tex },
      { role: 'solid', arrays, color: white, material: blend },
      { role: 'solid', arrays, color: new Color(0.5, 0.5, 0.5) },
    ],
  };
  const id = new Matrix4().toArray();

  it('um lote por material, com o UV do arquivo e só o sombreado nas cores', () => {
    const p = placeInterior(src, id);
    expect(p.textured.map((t) => t.material)).toEqual([tex, blend]);
    const t = p.textured[0]!.arrays;
    // Duas peças com o mesmo material: 2 triângulos; UV do arquivo, não em metros.
    expect(t.position.length).toBe(2 * 9);
    expect([...t.uv!.slice(0, 6)]).toEqual([0, 0, 1, 0, 0, 1]);
    // Cor = sombreado (topo = 1); a cor e a textura ficam no material.
    expect([...t.color!.slice(0, 3)]).toEqual([1, 1, 1]);
    // O sem material continua no lote de cor por vértice; o piso continua tingível.
    expect(p.solid.position.length).toBe(9);
    expect(p.floor.position.length).toBe(9);
  });

  it('Ver apartamento: o piso com textura vai para o lote do material', () => {
    const p = placeInterior(src, id, { texturedFloors: true });
    expect(p.floor.position.length).toBe(0);
    expect(p.textured[0]!.arrays.position.length).toBe(3 * 9);
  });

  it('espelho: o UV acompanha o vértice trocado', () => {
    const p = placeInterior(src, new Matrix4().makeScale(1, 1, -1).toArray());
    const t = p.textured[0]!.arrays;
    expect([...t.uv!.slice(0, 6)]).toEqual([0, 0, 0, 1, 1, 0]);
  });
});

describe('placeInterior com luz (acervo)', () => {
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-9, 0, -2, -2, 0, -8, -9, 0, -8]), 3),
  );
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  const tex = new MeshStandardMaterial({ map: new Texture() });
  const arrays = partArrays(g, new Matrix4(), 30);
  const c = new Color(0.5, 0.25, 1);
  const src: InteriorSource = {
    parts: [
      { role: 'solid', arrays, color: c, lit: true },
      { role: 'solid', arrays, color: c },
      { role: 'solid', arrays, color: c, material: tex, lit: true },
      { role: 'solid', arrays, color: c, material: tex, shade: false },
      { role: 'floor', arrays, color: c },
    ],
  };
  const id = new Matrix4().toArray();

  it('sem luz no modelo: tudo como antes (sombreado gravado)', () => {
    const p = placeInterior(src, id);
    expect(p.litSolid.position.length).toBe(0);
    expect(p.solid.position.length).toBe(2 * 9);
    expect(p.textured).toHaveLength(1);
    expect(p.textured[0]!.lit).toBe(false);
  });

  it('com luz: candidatas saem do sombreado gravado; o resto fica igual', () => {
    const p = placeInterior(src, id, { lighting: true });
    // Parede com luz: cor do material, sem sombreado (a luz sombreia).
    expect(p.litSolid.position.length).toBe(9);
    expect([...p.litSolid.color!.slice(0, 3)]).toEqual([c.r, c.g, c.b]);
    expect(p.solid.position.length).toBe(9);
    // Mesmo material, com e sem luz: lotes separados; o com luz sem cor por vértice.
    expect(p.textured.map((t) => t.lit)).toEqual([true, false]);
    expect(p.textured[0]!.arrays.color).toBeNull();
    // Piso tingido: sem luz.
    expect(p.floor.position.length).toBe(9);
    // Contornos das peças (menos o piso, como antes) continuam no lote de linhas.
    expect(p.solid.edges.length).toBe(4 * arrays.edges.length);
  });
});

describe('extractInterior: quem pode receber luz', () => {
  it('só KIT_*; paredes, corte, pisos, móveis assados, vidro e IMP_* não', () => {
    const names = {
      VIS__INTA_KIT_SOFA_ROSA: true,
      VIS__INTA_PAREDE: false,
      VIS__INTB_CORTE: false,
      VIS__INTA_PISO: false,
      VIS__INTA_MADEIRA_PISO: false,
      VIS__INTA_MOLHADO: false,
      VIS__INTA_MOVEIS_ASSADOS: false,
      VIS__INTA_VIDRO: false,
      VIS__INTA_VARANDA: false,
    };
    const root = new Group();
    const geo = new BufferGeometry();
    geo.setAttribute(
      'position',
      new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    );
    for (const name of Object.keys(names)) {
      const mesh = new Mesh(geo, new MeshStandardMaterial());
      mesh.name = name;
      root.add(mesh);
    }
    const imp = new Mesh(geo, new MeshStandardMaterial({ name: 'IMP_ARVORE_A' }));
    imp.name = 'VIS__INTA_KIT_ARVORE';
    root.add(imp);
    root.updateMatrixWorld(true);
    const parts = extractInterior(root).parts;
    expect(parts.map((p) => !!p.lit)).toEqual([...Object.values(names), false]);
  });
});

describe('statusBand', () => {
  const unit: number[] = [];
  for (const [x, z] of [
    [-9.45, -8.45],
    [-1.25, -8.45],
    [-1.25, -1.55],
    [-9.45, -1.55],
  ] as const)
    unit.push(x, 7.2, z);
  const rect = rectFromPositions(unit);

  it('faixa na altura do corte, em volta da unidade (8 triângulos)', () => {
    const { arrays, outline } = statusBand(rect, false);
    expect(arrays.position.length).toBe(8 * 3 * 3);
    for (let i = 1; i < arrays.position.length; i += 3) {
      expect(arrays.position[i]).toBeCloseTo(7.2 + INTERIOR_CUT_HEIGHT + 0.012, 5);
    }
    // Borda externa no eixo da parede: 5 cm fora da caixa.
    const xs = [...outline].filter((_, i) => i % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(-9.5, 5);
    expect(Math.max(...xs)).toBeCloseTo(-1.2, 5);
  });

  it('selecionada: faixa mais larga', () => {
    const inner = (sel: boolean) =>
      Math.max(...[...statusBand(rect, sel).arrays.position].filter((_, i) => i % 3 === 0));
    // A borda interna não aparece no máximo; compara a largura pela área (soma dos x).
    expect(inner(true)).toBeCloseTo(inner(false), 5);
    const area = (sel: boolean) => {
      const p = statusBand(rect, sel).arrays.position;
      let a = 0;
      for (let i = 0; i < p.length; i += 9) {
        a +=
          Math.abs(
            (p[i + 3]! - p[i]!) * (p[i + 8]! - p[i + 2]!) -
              (p[i + 6]! - p[i]!) * (p[i + 5]! - p[i + 2]!),
          ) / 2;
      }
      return a;
    };
    expect(area(true)).toBeGreaterThan(area(false) * 2);
  });

  it('encaixe + faixa: a faixa da unidade espelhada fica na caixa dela', () => {
    const south = unit.map((v, i) => (i % 3 === 2 ? -v : v));
    const s: FitSubject = { rect: rectFromPositions(south), exterior: new Set(['u-', 'v+']) };
    const r: FitSubject = { rect, exterior: new Set(['u-', 'v-']) };
    expect(fitInterior(r, s).transform.mirror).toBe(true);
    const zs = [...statusBand(s.rect, false).outline].filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(1.5, 5);
    expect(Math.max(...zs)).toBeCloseTo(8.5, 5);
  });
});
