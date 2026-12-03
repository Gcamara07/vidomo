/**
 * Decodificador Draco (KHR_draco_mesh_compression). Servido pelo próprio app — no web, de
 * apps/web/public/draco/ (cópia de three/examples/jsm/libs/draco/gltf/) — e nunca de CDN de
 * terceiros. Só baixa quando um GLB comprimido com Draco é aberto: modelos com Meshopt (ou
 * sem compressão) não buscam o decodificador.
 */
export const DRACO = { path: '/draco/' };

/** Muda o caminho do decodificador (chame antes de montar o viewer). */
export function setDracoDecoderPath(path: string) {
  DRACO.path = path.endsWith('/') ? path : `${path}/`;
}
