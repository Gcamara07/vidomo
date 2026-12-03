/**
 * Validador oficial do glTF (Khronos) em um ou mais GLBs.
 *
 *   pnpm model:gltf-validate <arquivo.glb> [outro.glb …] [--json]
 *
 * Mostra, por arquivo, erros, avisos, informações e dicas, agrupados por código. Sai com
 * código 1 se algum arquivo tiver erro. É a validação do formato; a das convenções do
 * Vidomo (nomes, unidades, encaixe) continua no `pnpm model:validate`.
 */
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import validator from 'gltf-validator';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: 'boolean', default: false } },
});

const SEVERITY = ['erro', 'aviso', 'info', 'dica'] as const;

interface Message {
  code: string;
  message: string;
  severity: number;
  pointer?: string;
}

async function main() {
  if (positionals.length === 0) throw new Error('Uso: pnpm model:gltf-validate <arquivo.glb> …');
  let failed = false;
  const all: Record<string, unknown> = {};
  for (const file of positionals) {
    const bytes = new Uint8Array(await readFile(resolve(file)));
    const report = await validator.validateBytes(bytes, {
      uri: basename(file),
      maxIssues: 0,
      writeTimestamp: false,
    });
    all[file] = report;
    const issues = report.issues as {
      numErrors: number;
      numWarnings: number;
      numInfos: number;
      numHints: number;
      messages: Message[];
    };
    failed ||= issues.numErrors > 0;
    if (values.json) continue;
    console.log(
      `${file}: ${issues.numErrors} erros · ${issues.numWarnings} avisos · ` +
        `${issues.numInfos} infos · ${issues.numHints} dicas`,
    );
    const byCode = new Map<string, { severity: number; count: number; example: Message }>();
    for (const m of issues.messages) {
      const k = `${m.severity}|${m.code}`;
      const e = byCode.get(k);
      if (e) e.count++;
      else byCode.set(k, { severity: m.severity, count: 1, example: m });
    }
    for (const { severity, count, example } of [...byCode.values()].sort(
      (a, b) => a.severity - b.severity,
    )) {
      console.log(
        `  [${SEVERITY[severity] ?? severity}] ${example.code} × ${count}: ${example.message}` +
          (example.pointer ? ` (ex.: ${example.pointer})` : ''),
      );
    }
  }
  if (values.json) console.log(JSON.stringify(all, null, 2));
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
