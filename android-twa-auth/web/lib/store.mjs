import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
export const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
export const handleKey = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : 'invalid';
export function encryptedCodec(key) {
  const bytes = Buffer.from(key, 'hex');
  if (bytes.length !== 32) throw new Error('Invalid encryption key');
  return {
    seal(value, context) {
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', bytes, iv);
      cipher.setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
      return [iv, cipher.getAuthTag(), data].map(x => x.toString('base64url')).join('.');
    },
    open(value, context) {
      const [iv, tag, data] = value.split('.').map(x => Buffer.from(x, 'base64url'));
      const cipher = createDecipheriv('aes-256-gcm', bytes, iv);
      cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(tag);
      return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]));
    },
  };
}
export async function transaction(pool, operation) {
  const connection = await pool.connect();
  try {
    await connection.query('BEGIN');
    const result = await operation(connection);
    await connection.query('COMMIT');
    return result;
  } catch (error) { await connection.query('ROLLBACK'); throw error; }
  finally { connection.release(); }
}
export function transactionStore(pool, codec) {
  return {
    async put(handle, value, ttl) {
      const key = handleKey(handle);
      if (key === 'invalid') throw new Error('Invalid store key');
      await pool.query('INSERT INTO example_transactions(key,payload,expires_at) VALUES($1,$2,$3)', [key, codec.seal(value, `tx:${key}`), Date.now() + ttl * 1000]);
    },
    async get(handle) {
      const key = handleKey(handle);
      const { rows } = await pool.query('SELECT payload FROM example_transactions WHERE key=$1 AND expires_at>$2', [key, Date.now()]);
      return rows[0] ? codec.open(rows[0].payload, `tx:${key}`) : undefined;
    },
    async take(handle) {
      const key = handleKey(handle);
      const { rows } = await pool.query('DELETE FROM example_transactions WHERE key=$1 AND expires_at>$2 RETURNING payload', [key, Date.now()]);
      return rows[0] ? codec.open(rows[0].payload, `tx:${key}`) : undefined;
    },
  };
}
export async function consumeProof(pool, key, ttl) {
  const result = await pool.query('INSERT INTO example_dpop_replays(key,expires_at) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET expires_at=EXCLUDED.expires_at WHERE example_dpop_replays.expires_at<=$3 RETURNING key', [key, Date.now() + ttl * 1000, Date.now()]);
  return result.rows.length === 1;
}
