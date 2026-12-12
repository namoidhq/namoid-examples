import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const sdkRepo = resolve(process.argv[2] || '../../namoid-js');
const ref = process.argv[3] || 'feat/native-web';
const androidRepo = resolve(process.argv[4] || '../../namoid-android');
const vendor = join(root, 'vendor');
const temporary = await mkdtemp(join(tmpdir(), 'namoid-twa-sdk-'));
const run = (binary, args, cwd) => execFileSync(binary, args, { cwd, stdio: 'inherit' });
try {
  const revision = execFileSync('git', ['rev-parse', '--verify', ref + '^{commit}'], { cwd: sdkRepo, encoding: 'utf8' }).trim();
  const archive = execFileSync('git', ['archive', revision], { cwd: sdkRepo });
  execFileSync('tar', ['-xf', '-', '-C', temporary], { input: archive });
  run('corepack', ['pnpm', 'install', '--frozen-lockfile'], temporary);
  run('corepack', ['pnpm', '--filter', '@namoidhq/js', 'build'], temporary);
  run('corepack', ['pnpm', '--filter', '@namoidhq/native-web', 'build'], temporary);
  await mkdir(vendor, { recursive: true });
  for (const directory of ['packages/js', 'packages/native-web']) run('corepack', ['pnpm', 'pack', '--pack-destination', vendor], join(temporary, directory));
  // Consume Maven artifacts; do not copy SDK implementation sources into this example.
  execFileSync('git', ['diff', '--exit-code', 'HEAD', '--', 'sdk', 'ui', 'build.gradle.kts'], { cwd: androidRepo });
  await cp(join(androidRepo, 'build/maven-repository'), join(vendor, 'maven'), { recursive: true });
  const hashes = {};
  for (const file of await readdir(vendor)) if (file.endsWith('.tgz')) hashes[file] = createHash('sha256').update(await readFile(join(vendor, file))).digest('hex');
  async function hashMaven(directory, relative = 'maven') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = join(directory, entry.name), label = relative + '/' + entry.name;
      if (entry.isDirectory()) await hashMaven(file, label);
      else if (/\.(aar|jar|pom|module)$/.test(entry.name)) hashes[label] = createHash('sha256').update(await readFile(file)).digest('hex');
    }
  }
  await hashMaven(join(vendor, 'maven'));
  await writeFile(join(vendor, 'provenance.json'), JSON.stringify({ javascriptRevision: revision, androidRevision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: androidRepo, encoding: 'utf8' }).trim(), sha256: hashes }, null, 2) + '\n');
  console.log('Prepared local SDK packages; no artifacts were published.');
} finally { await rm(temporary, { recursive: true, force: true }); }
