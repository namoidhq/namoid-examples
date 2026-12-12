import pg from 'pg';
import { config } from './config.mjs';
import { encryptedCodec } from './store.mjs';
import { oidc } from './oidc.mjs';
import { sessions } from './sessions.mjs';
import { createBff } from './bff.mjs';
let runtime;
export function getRuntime() {
  if (!runtime) {
    const settings = config();
    const pool = new pg.Pool({ connectionString: settings.databaseUrl, max: 10, connectionTimeoutMillis: 5000, query_timeout: 15000 });
    // Error messages can include database credentials. Do not print them.
    pool.on('error', () => console.error('Example database connection failed'));
    const codec = encryptedCodec(settings.encryptionKey), provider = oidc(settings);
    const sessionService = sessions(pool, codec, provider);
    runtime = { pool, sessionService, handler: createBff({ config: settings, pool, codec, provider, sessionService }) };
  }
  return runtime;
}
