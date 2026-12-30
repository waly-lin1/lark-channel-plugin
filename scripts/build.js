import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const BUNDLE_PATH = 'dist/plugin-server.js';

export function bundleServer({ write }) {
  return build({
    absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
    entryPoints: ['src/plugin-server.js'],
    outfile: BUNDLE_PATH,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    legalComments: 'none',
    banner: { js: "import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);" },
    write,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await bundleServer({ write: true });
