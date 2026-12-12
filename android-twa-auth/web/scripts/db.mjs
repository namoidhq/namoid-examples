import { readFile } from 'node:fs/promises';
import { loadEnvConfig } from '@next/env';
import { getRuntime } from '../lib/runtime.mjs';
loadEnvConfig(process.cwd());
const { pool, sessionService } = getRuntime();
try {
  if (process.argv[2] === 'setup') {
    await pool.query(await readFile(new URL('../lib/schema.sql', import.meta.url), 'utf8'));
    console.log('Example schema ready');
  } else if (process.argv[2] === 'cleanup') {
    console.log(`Processed ${await sessionService.cleanup()} due grants`);
  } else throw new Error('Use setup or cleanup');
} catch { console.error('Example maintenance failed; check configuration and service availability'); process.exitCode = 1; }
finally { await pool.end(); }
