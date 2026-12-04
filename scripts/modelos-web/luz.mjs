// Grava a luz do empreendimento nos extras da cena de um GLB, mexendo só no chunk JSON.
//
// uso: node luz.mjs in.glb out.glb [--sol-azimute 165] [--sol-altura 40] [--ceu 0.55]
//
// - Sempre grava vidomo_luz = "sol"; os outros campos só se forem passados (sem eles, o
//   viewer usa o sol e o céu padrão). Ver a regra no CLAUDE.md e em packages/viewer/src/Lighting.tsx.
// - Cena: a padrão do arquivo (`scene`, ou a 0), que é a que o viewer lê.
// - O chunk binário (e qualquer outro chunk depois do JSON) é copiado byte a byte; o script
//   confere isso ao final e falha se algo mudou.
// - Sem dependências: só Node (não recomprime nem toca em texturas, ao contrário do webopt.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'sol-azimute': { type: 'string' },
    'sol-altura': { type: 'string' },
    ceu: { type: 'string' },
  },
});
const [inp, out] = positionals;
if (!inp || !out) {
  console.error(
    'uso: node luz.mjs in.glb out.glb [--sol-azimute 165] [--sol-altura 40] [--ceu 0.55]',
  );
  process.exit(1);
}

function num(name, min, max) {
  const raw = values[name];
  if (raw === undefined) return undefined;
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new Error(`--${name} ${raw}: esperado um número entre ${min} e ${max}`);
  }
  return v;
}
const luz = { vidomo_luz: 'sol' };
const az = num('sol-azimute', 0, 360);
const alt = num('sol-altura', 5, 89);
const ceu = num('ceu', 0.05, 0.95);
if (az !== undefined) luz.vidomo_sol_azimute = az;
if (alt !== undefined) luz.vidomo_sol_altura = alt;
if (ceu !== undefined) luz.vidomo_ceu = ceu;

const JSON_CHUNK = 0x4e4f534a;
const src = readFileSync(inp);
if (src.readUInt32LE(0) !== 0x46546c67) throw new Error(`${inp}: não é um GLB`);
if (src.readUInt32LE(4) !== 2) throw new Error(`${inp}: só GLB versão 2`);
if (src.readUInt32LE(8) !== src.length) throw new Error(`${inp}: tamanho no cabeçalho não confere`);
const jsonLen = src.readUInt32LE(12);
if (src.readUInt32LE(16) !== JSON_CHUNK) throw new Error(`${inp}: o primeiro chunk não é JSON`);
const json = JSON.parse(src.subarray(20, 20 + jsonLen).toString('utf8'));
// Tudo depois do chunk JSON (BIN e eventuais outros), intocado.
const rest = src.subarray(20 + jsonLen);

const sceneIndex = json.scene ?? 0;
const scene = json.scenes?.[sceneIndex];
if (!scene) throw new Error(`${inp}: sem a cena ${sceneIndex}`);
const before = { ...(scene.extras ?? {}) };
scene.extras = { ...before, ...luz };

// Chunk JSON alinhado a 4 bytes com espaços (especificação do GLB).
let text = Buffer.from(JSON.stringify(json), 'utf8');
const pad = (4 - (text.length % 4)) % 4;
if (pad) text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
const header = Buffer.alloc(20);
header.writeUInt32LE(0x46546c67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(20 + text.length + rest.length, 8);
header.writeUInt32LE(text.length, 12);
header.writeUInt32LE(JSON_CHUNK, 16);
const result = Buffer.concat([header, text, rest]);
writeFileSync(out, result);

// Conferência: relê a saída e compara o que vem depois do JSON com o original.
const back = readFileSync(out);
const backJsonLen = back.readUInt32LE(12);
const backRest = back.subarray(20 + backJsonLen);
if (!backRest.equals(rest)) throw new Error('o chunk binário mudou');
const backScene = JSON.parse(back.subarray(20, 20 + backJsonLen).toString('utf8')).scenes[
  sceneIndex
];

console.log(`${inp} → ${out}`);
console.log(`  tamanho: ${src.length} → ${back.length} bytes (JSON ${jsonLen} → ${backJsonLen})`);
console.log(`  cena ${sceneIndex} extras antes: ${JSON.stringify(before)}`);
console.log(`  cena ${sceneIndex} extras agora: ${JSON.stringify(backScene.extras)}`);
console.log(`  depois do JSON (BIN): ${rest.length} bytes, byte a byte igual`);
