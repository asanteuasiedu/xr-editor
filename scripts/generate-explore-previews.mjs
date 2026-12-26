// Run manually with Node 22.18+ after adding a catalog scene or Featured source.
import { mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { featuredExternalExperiences } from '../src/data/featuredExternalExperiences.ts';
import { CATALOG_PREVIEWS } from '../src/utils/sceneLibrary.ts';

const publicRoot = fileURLToPath(new URL('../public/', import.meta.url));
const featured = new Map();
for (const { id, thumbnailUrl } of featuredExternalExperiences) {
  if (!thumbnailUrl) {
    console.log(`${id}: using card fallback`);
    continue;
  }
  const match = /^\/explore-previews\/featured\/([a-z0-9-]+)\.webp$/.exec(thumbnailUrl);
  if (!match) throw new Error(`Invalid Featured preview path for ${id}`);
  featured.set(`/featured-thumbnails/${match[1]}.jpg`, thumbnailUrl);
}

for (const [group, entries] of [['featured', featured], ['catalog', CATALOG_PREVIEWS]]) {
  let before = 0;
  let after = 0;
  for (const [source, preview] of entries) {
    if (!/^\/explore-previews\/(featured|catalog)\/[a-z0-9-]+\.webp$/.test(preview)) {
      throw new Error(`Invalid preview path: ${preview}`);
    }
    const input = join(publicRoot, source);
    const output = join(publicRoot, preview);
    await mkdir(dirname(output), { recursive: true });
    const original = await stat(input);
    const result = await sharp(input)
      .autoOrient()
      .resize({ width: 640, withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(output);
    before += original.size;
    after += result.size;
    console.log(`${source} -> ${preview} (${result.width}x${result.height}): ${original.size} -> ${result.size} bytes`);
  }
  console.log(`${group} (${entries.size}): ${before} -> ${after} bytes, ${((1 - after / before) * 100).toFixed(2)}% smaller`);
}
