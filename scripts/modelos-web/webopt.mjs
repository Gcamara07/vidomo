// usage: node webopt.mjs in.glb out.glb [maxTex=512] [atlasMax=2048]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRMaterialsUnlit, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, weld, draco, compressTexture } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const [, , inp, out, maxTexArg, atlasArg] = process.argv;
const maxTex = Number(maxTexArg || 512);
const atlasMax = Number(atlasArg || 2048);
const IMPMAX = Number(process.env.IMPMAX || 512);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});
const doc = await io.read(inp);
// web: keep only base colour textures (bake/AO carries the shading)
for (const m of doc.getRoot().listMaterials()) {
  m.setNormalTexture(null);
  m.setOcclusionTexture(null);
  m.setMetallicRoughnessTexture(null);
  m.setEmissiveTexture(null);
  for (const ext of m.listExtensions()) ext.dispose();
}
// impostor trees/shrubs: unlit + alpha mask; goal net: blend
const unlitExt = doc.createExtension(KHRMaterialsUnlit);
const impTex = new Set();
let webpExt = null;
for (const m of doc.getRoot().listMaterials()) {
  const n = m.getName() || '';
  if (n.startsWith('IMP_')) {
    m.setExtension('KHR_materials_unlit', unlitExt.createUnlit());
    m.setAlphaMode('MASK');
    m.setAlphaCutoff(0.4);
    m.setDoubleSided(true);
    m.setRoughnessFactor(1);
    m.setMetallicFactor(0);
    if (m.getBaseColorTexture()) impTex.add(m.getBaseColorTexture());
  } else if (n.startsWith('EXT_REDE_ALPHA')) {
    m.setAlphaMode('BLEND');
    m.setDoubleSided(true);
  }
}
if (process.env.DROP) {
  const re = new RegExp(process.env.DROP);
  for (const nd of doc.getRoot().listNodes()) if (re.test(nd.getName() || '')) nd.dispose();
}
await doc.transform(prune(), dedup());
const alphaTex = new Set();
for (const m of doc.getRoot().listMaterials())
  if (m.getAlphaMode() !== 'OPAQUE' && m.getBaseColorTexture())
    alphaTex.add(m.getBaseColorTexture());
const isAtlas = (t) => /^moveis_/.test(t.getName() || '');
for (const t of doc.getRoot().listTextures()) {
  if (impTex.has(t)) {
    if (!webpExt) webpExt = doc.createExtension(EXTTextureWebP).setRequired(true);
    const sz = t.getSize() || [1024, 1024];
    const lim = /ARBUSTO/.test(t.getName() || '') ? IMPMAX / 2 : IMPMAX;
    await compressTexture(t, {
      encoder: sharp,
      targetFormat: 'webp',
      quality: 74,
      resize: [Math.min(sz[0], lim), Math.min(sz[1], lim)],
    });
    continue;
  }
  const atlas = isAtlas(t);
  let alpha = t.getMimeType() === 'image/png' && !atlas && alphaTex.has(t);
  if (alpha) {
    const st = await sharp(Buffer.from(t.getImage())).stats();
    if (st.channels.length < 4 || st.channels[3].min >= 250) {
      alpha = false;
      for (const m of doc.getRoot().listMaterials())
        if (m.getBaseColorTexture() === t && !(m.getName() || '').startsWith('IMP_'))
          m.setAlphaMode('OPAQUE');
    }
  }
  if (alpha) continue;
  const n = atlas ? atlasMax : maxTex;
  await compressTexture(t, {
    encoder: sharp,
    targetFormat: 'jpeg',
    quality: atlas ? 82 : Number(process.env.JQ || 78),
    resize: [n, n],
  });
}
// FURN_* (baked furniture atlas) -> project naming
for (const nd of doc.getRoot().listNodes()) {
  const m = /^FURN_([AB])_(det|simp)/.exec(nd.getName() || '');
  if (m) {
    nd.setName(`VIS__INT${m[1]}_MOVEIS_ASSADOS`);
    if (nd.getMesh()) nd.getMesh().setName(`VIS__INT${m[1]}_MOVEIS_ASSADOS`);
  }
}
// scene flag read by the viewer (only on the detail layer)
if (process.env.LUZ) {
  const sc = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  sc.setExtras({ ...(sc.getExtras() || {}), vidomo_luz: process.env.LUZ });
}
await doc.transform(weld());
if (!process.env.NODRACO) await doc.transform(draco());
await io.write(out, doc);
const tris = doc
  .getRoot()
  .listMeshes()
  .reduce(
    (s, me) =>
      s +
      me
        .listPrimitives()
        .reduce((a, p) => a + (p.getIndices() ? p.getIndices().getCount() / 3 : 0), 0),
    0,
  );
console.log(
  out,
  'meshes',
  doc.getRoot().listMeshes().length,
  'materials',
  doc.getRoot().listMaterials().length,
  'textures',
  doc.getRoot().listTextures().length,
  'unique tris',
  Math.round(tris),
);
