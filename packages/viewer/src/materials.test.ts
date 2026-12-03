import {
  DoubleSide,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  Texture,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import {
  createClipPlanes,
  isAlphaMaterial,
  isUnlitSource,
  setClipRange,
  toFlatMaterial,
  toLitMaterial,
} from './materials';

describe('planos de corte por altura', () => {
  // three recorta o que fica com distância negativa ao plano.
  const kept = (plane: { distanceToPoint(p: Vector3): number }, y: number) =>
    plane.distanceToPoint(new Vector3(0, y, 0)) >= 0;

  it('modo andar: passada normal só na faixa do andar; passada esmaecida só abaixo', () => {
    const p = createClipPlanes();
    setClipRange(p, { bottom: 25, top: 28 });
    const normal = (y: number) => kept(p.top, y) && kept(p.bottom, y);
    expect([normal(24), normal(26), normal(29)]).toEqual([false, true, false]);
    expect([kept(p.below, 24), kept(p.below, 26)]).toEqual([true, false]);
  });

  it('modo edifício: nada é recortado', () => {
    const p = createClipPlanes();
    setClipRange(p, { bottom: 25, top: 28 });
    setClipRange(p, null);
    expect([0, 30, 500].every((y) => kept(p.top, y) && kept(p.bottom, y))).toBe(true);
  });
});

describe('toFlatMaterial', () => {
  it('mantém a cor exportada, sem luz, com transparência e lados do original', () => {
    const src = new MeshStandardMaterial({
      name: 'VID_agua',
      color: '#7FB7C9',
      roughness: 0.2,
      transparent: true,
      opacity: 0.8,
      side: DoubleSide,
    });
    const flat = toFlatMaterial(src);
    expect(flat).toBeInstanceOf(MeshBasicMaterial);
    expect(flat.name).toBe('VID_agua');
    expect(flat.color.getHexString()).toBe('7fb7c9');
    expect(flat.transparent).toBe(true);
    expect(flat.opacity).toBe(0.8);
    expect(flat.side).toBe(DoubleSide);
    expect(flat.polygonOffset).toBe(true);
    // Não compartilha a cor com o original (mudar um não muda o outro).
    flat.color.set('#000000');
    expect(src.color.getHexString()).toBe('7fb7c9');
  });

  it('preserva o recorte (MASK) e o depthWrite da transparência (BLEND)', () => {
    const mask = new MeshBasicMaterial({ name: 'IMP_ARVORE', alphaTest: 0.5 });
    expect(toFlatMaterial(mask).alphaTest).toBe(0.5);
    expect(isAlphaMaterial(mask)).toBe(true);
    const blend = new MeshStandardMaterial({ transparent: true, depthWrite: false });
    const flat = toFlatMaterial(blend);
    expect(flat.transparent).toBe(true);
    expect(flat.depthWrite).toBe(false);
    expect(isAlphaMaterial(blend)).toBe(true);
    expect(isAlphaMaterial(new MeshStandardMaterial())).toBe(false);
  });
});

describe('luz (Lambert) e materiais sem luz', () => {
  it('toLitMaterial: Lambert com a mesma cor, textura e recorte', () => {
    const map = new Texture();
    const src = new MeshStandardMaterial({ color: '#E6DFD2', map, alphaTest: 0.5 });
    const lit = toLitMaterial(src);
    expect(lit).toBeInstanceOf(MeshLambertMaterial);
    expect(lit.color.getHexString()).toBe('e6dfd2');
    expect(lit.map).toBe(map);
    expect(lit.alphaTest).toBe(0.5);
  });

  it('sem luz por natureza: KHR_materials_unlit (MeshBasicMaterial) e IMP_*', () => {
    expect(isUnlitSource(new MeshBasicMaterial())).toBe(true);
    expect(isUnlitSource(new MeshStandardMaterial({ name: 'IMP_ARVORE_A' }))).toBe(true);
    expect(isUnlitSource(new MeshStandardMaterial({ name: 'EXT_GRAMA' }))).toBe(false);
    expect(isUnlitSource(null)).toBe(false);
  });
});
