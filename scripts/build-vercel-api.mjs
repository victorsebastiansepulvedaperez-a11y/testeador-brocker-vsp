import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const entryFile = path.join(root, 'server', 'vercel-entry.ts');
const outFile = path.join(root, 'server', 'vercel-bundle.js');

async function main() {
  let esbuild;
  try {
    esbuild = await import('esbuild');
  } catch {
    if (fs.existsSync(outFile)) {
      console.log('[build-vercel-api] esbuild not found; keeping existing server/vercel-bundle.js');
      return;
    }
    throw new Error('esbuild is required to build server/vercel-bundle.js');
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

  console.log('[build-vercel-api] Built server/vercel-bundle.js');
}

main().catch((err) => {
  console.error('[build-vercel-api] Failed:', err);
  process.exit(1);
});
