// Bundles the CobroFlow web app (Firebase JS SDK + app code) into web/assets/cobroflow.js.
import { build } from 'esbuild';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
await build({
  entryPoints: [join(here, 'src/app.js')], outfile: join(here, '../web/assets/cobroflow.js'),
  bundle: true, minify: true, format: 'esm', target: ['chrome120', 'safari16'], legalComments: 'none', logLevel: 'warning',
});
console.log('built web/assets/cobroflow.js');
