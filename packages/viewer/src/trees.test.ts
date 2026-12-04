import { describe, expect, it } from 'vitest';
import {
  cameraElevation,
  lineCriterionApplies,
  TREE_FADE_MS,
  treeBox,
  TreeFade,
  treeHidden,
  type TreeBox,
} from './trees';
import type { Vec3 } from './types';

/** Árvore de 4 m de largura e 7 m de altura com o pé em (x, 0, z). */
const tree = (x: number, z: number): TreeBox => ({
  min: [x - 2, 0, z - 2],
  max: [x + 2, 7, z + 2],
});

describe('treeBox', () => {
  it('caixa pelos vértices', () => {
    expect(treeBox([1, 0, 2, -1, 6, 3, 0, 3, -2])).toEqual({ min: [-1, 0, -2], max: [1, 6, 3] });
  });
});

describe('treeHidden', () => {
  const target: Vec3 = [0, 1, 0];

  it('some a menos de ~12 m da câmera', () => {
    expect(treeHidden(tree(0, 30), [0, 2, 40], target, false)).toBe(true);
    expect(treeHidden(tree(0, 20), [0, 2, 40], target, false)).toBe(false);
  });

  it('some na linha entre a câmera e o alvo (órbita baixa)', () => {
    const cam: Vec3 = [0, 3, 60];
    expect(treeHidden(tree(0, 25), cam, target, true)).toBe(true);
    // Fora da linha, não.
    expect(treeHidden(tree(10, 25), cam, target, true)).toBe(false);
    // Sem o critério da linha, só a distância vale.
    expect(treeHidden(tree(0, 25), cam, target, false)).toBe(false);
  });

  it('a árvore no próprio alvo não some', () => {
    expect(treeHidden(tree(0, 0), [0, 3, 60], [0, 1, 0], true)).toBe(false);
  });
});

describe('lineCriterionApplies', () => {
  it('não vale na vista de cima', () => {
    expect(lineCriterionApplies([0, 120, 60], [0, 6, 0])).toBe(false);
    expect(lineCriterionApplies([0, 10, 60], [0, 1, 0])).toBe(true);
    expect(cameraElevation([0, 10, 0.0001], [0, 0, 0])).toBeCloseTo(Math.PI / 2);
  });
});

describe('TreeFade', () => {
  it('primeiro quadro direto; depois, fade curto nos dois sentidos', () => {
    const f = new TreeFade([tree(0, 30), tree(50, 0)]);
    const target: Vec3 = [30, 1, 0];
    let step = f.update([0, 2, 40], target, 16);
    expect(f.opacityOf(0)).toBe(0);
    expect(f.opacityOf(1)).toBe(1);
    expect(step.animating).toBe(false);
    // A câmera se afasta: a árvore volta aos poucos.
    step = f.update([0, 2, 80], target, TREE_FADE_MS / 2);
    expect(step.hiddenChanged).toBe(true);
    expect(step.animating).toBe(true);
    expect(f.opacityOf(0)).toBeCloseTo(0.5);
    step = f.update([0, 2, 80], target, TREE_FADE_MS);
    expect(f.opacityOf(0)).toBe(1);
    expect(step.animating).toBe(false);
    expect(step.hiddenChanged).toBe(false);
    f.dispose();
  });
});
