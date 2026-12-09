import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const index = readFileSync(resolve(dist, 'index.html'), 'utf8');
const assets = [...index.matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)].map((match) => match[1]);
if (!assets.length) throw new Error('Build index has no generated asset references. Run npm run build.');
for (const asset of assets) {
  const path = resolve(dist, `.${asset}`);
  if (!path.startsWith(resolve(dist) + sep) || !existsSync(path)) {
    throw new Error('Build index references a missing generated asset. Run npm run build.');
  }
}
if (!index.includes('__udeesaTakeAuthCallback')) {
  throw new Error('Build index is missing the early authentication callback sanitizer. Run npm run build.');
}
console.log(`Build artifact check passed (${assets.length} referenced assets).`);
