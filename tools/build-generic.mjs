import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../', import.meta.url));
const destination = resolve(source, '..', 'contact-bridge-chrome-generic');
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
manifest.name = '設定したアドレスから送る';
manifest.short_name = 'contact-bridge';

await mkdir(destination, { recursive: true });
for (const entry of ['content.js', 'content.css', 'profiles.js', 'options.html', 'options.css', 'options.js', 'icons']) {
  await cp(join(source, entry), join(destination, entry), { recursive: true });
}
await writeFile(join(destination, 'config.js'), 'const CB_CONFIG = {};\n', 'utf8');
await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(destination);
