/** Tipos mínimos do validador oficial do glTF (o pacote não traz os dele). */
declare module 'gltf-validator' {
  interface ValidationOptions {
    uri?: string;
    format?: 'glb' | 'gltf';
    maxIssues?: number;
    ignoredIssues?: string[];
    onlyIssues?: string[];
    severityOverrides?: Record<string, number>;
    writeTimestamp?: boolean;
    externalResourceFunction?: (uri: string) => Promise<Uint8Array>;
  }
  interface ValidationReport {
    issues: unknown;
    [key: string]: unknown;
  }
  const validator: {
    version(): string;
    supportedExtensions(): string[];
    validateBytes(data: Uint8Array, options?: ValidationOptions): Promise<ValidationReport>;
    validateString(json: string, options?: ValidationOptions): Promise<ValidationReport>;
  };
  export default validator;
}
