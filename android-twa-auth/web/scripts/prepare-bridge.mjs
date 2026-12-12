import { copyFile, mkdir } from 'node:fs/promises';
await mkdir(new URL('../public/namoid/', import.meta.url), { recursive: true });
await copyFile(new URL(import.meta.resolve('@namoidhq/native-web/twa-bridge')),
  new URL('../public/namoid/twa-bridge.mjs', import.meta.url));
