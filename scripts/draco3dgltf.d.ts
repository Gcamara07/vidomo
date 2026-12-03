// Declaração mínima do draco3dgltf (o pacote não traz tipos): só o decodificador, que o
// gltf-transform recebe como 'draco3d.decoder'.
declare module 'draco3dgltf' {
  const draco3d: {
    createDecoderModule(options?: object): Promise<unknown>;
    createEncoderModule(options?: object): Promise<unknown>;
  };
  export default draco3d;
}
