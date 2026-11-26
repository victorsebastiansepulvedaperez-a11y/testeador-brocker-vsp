import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const entryFile = path.join(root, 'server', 'vercel-entry.ts');
const outFile = path.join(root, 'api', 'index.js');

async function main() {
  let esbuild;
  try {
    esbuild = await import('esbuild');
  } catch {
    if (fs.existsSync(outFile)) {
      console.log('[build-vercel-api] esbuild not found; keeping existing api/index.js');
      return;
    }
    throw new Error('esbuild is required to build api/index.js');
  }

  await esbuild.build({
    entryPoints: [entryFile],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    packages: 'external',
    outfile: outFile,
  });

  console.log('[build-vercel-api] Built api/index.js');
}

main().catch((err) => {
  console.error('[build-vercel-api] Failed:', err);
  process.exit(1);
});
