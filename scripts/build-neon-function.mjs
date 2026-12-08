import { build } from 'esbuild';
import JSZip from 'jszip';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Build only: no credentials, deployment, local runtime, database or bucket writes.
const output = join(project, '.local', 'neon-function');
const result = await build({
  entryPoints: [join(project, 'server', 'neon-function.ts')],
  outfile: 'index.mjs', write: false, bundle: true, format: 'esm', platform: 'node',
  target: 'node24', logLevel: 'silent', sourcemap: false,
  banner: { js: 'import { createRequire as __nybCreateRequire } from "node:module"; import { fileURLToPath as __nybFileURL } from "node:url"; import { dirname as __nybDirname } from "node:path"; const require=__nybCreateRequire(import.meta.url); const __filename=__nybFileURL(import.meta.url); const __dirname=__nybDirname(__filename);' },
});
const source = result.outputFiles.find(file => file.path.endsWith('index.mjs'));
if (!source || result.outputFiles.length !== 1) throw new Error('Expected one self-contained index.mjs.');
const zip = new JSZip();
zip.file('index.mjs', source.contents);
const archive = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
await mkdir(output, { recursive: true, mode: 0o700 });
await writeFile(join(output, 'index.mjs'), source.contents, { mode: 0o600 });
await writeFile(join(output, 'function.zip'), archive, { mode: 0o600 });
console.log(JSON.stringify({ entry: 'index.mjs', runtime: 'nodejs24', sourceBytes: source.contents.length, zipBytes: archive.length, output: '.local/neon-function/function.zip', deployed: false }));
