import { random, handleKey, transaction } from './store.mjs';
import { AuthError } from './oidc.mjs';
const lifetime = 8 * 60 * 60 * 1000;
export function sessions(pool, codec, provider) {
  const encode = (value, id) => codec.seal(value, `grant:${id}`);
  const decode = row => codec.open(row.payload, `grant:${row.id}`);
  return {
    async exchange(input) {
      const id = random();
      const identity = await provider.exchange(input, async tokens => {
        // Retain revocation authority before validating claims. An invalid response
        // or failed callback must still be cleaned up if the issuer minted a grant.
        try { await pool.query('INSERT INTO example_grants(id,payload,status,cleanup_at) VALUES($1,$2,$3,$4)', [id, encode({ tokens }, id), 'pending', Date.now() + 60000]); }
        catch (error) { await provider.revoke(tokens).catch(() => {}); throw error; }
      });
      await pool.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [id, encode(identity, id)]);
      return { iss: identity.iss, sub: identity.sub, grantId: id };
    },
    async read(handle, online = false) {
      const key = handleKey(handle);
      const result = await transaction(pool, async db => {
        const { rows } = await db.query('SELECT g.*,s.csrf,s.expires_at FROM example_sessions s JOIN example_grants g ON g.id=s.grant_id WHERE s.key=$1 FOR UPDATE OF g', [key]);
        const row = rows[0];
        if (!row || row.status !== 'active' || Number(row.expires_at) <= Date.now()) return undefined;
        let identity = decode(row);
        if (online) {
          try {
            if (identity.accessExpiresAt <= Date.now() + 30000) {
              // The grant row lock serializes refresh across all BFF workers.
              // Never retry an ambiguous refresh response.
              identity = await provider.refresh(identity, async tokens => {
                identity = { ...identity, tokens, accessExpiresAt: 0 };
                await db.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, encode(identity, row.id)]);
              });
              await db.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, encode(identity, row.id)]);
            }
            await provider.userInfo(identity);
          } catch (error) {
            if (error.code === 'session_inactive' && error.status === 503) return { unavailable: true };
            await db.query('DELETE FROM example_sessions WHERE grant_id=$1', [row.id]);
            await db.query("UPDATE example_grants SET status='revoking',cleanup_at=$2 WHERE id=$1", [row.id, Date.now()]);
            return { failed: true };
          }
        }
        return { iss: identity.iss, sub: identity.sub, grantId: row.id, csrf: row.csrf };
      });
      if (result?.unavailable) throw new AuthError('session_inactive', 503);
      if (result?.failed) throw new AuthError('session_inactive', 401);
      return result;
    },
    async establish(identity, oldHandle, expectedOld) {
      const handle = random(), key = handleKey(handle), csrf = random();
      await transaction(pool, async db => {
        const { rows } = await db.query('SELECT * FROM example_grants WHERE id=$1 FOR UPDATE', [identity.grantId]);
        const grant = rows[0];
        if (!grant || grant.status !== 'pending' || Number(grant.cleanup_at) <= Date.now()) throw new AuthError('approval_expired');
        const actual = decode(grant);
        if (actual.sub !== identity.sub || actual.iss !== identity.iss) throw new AuthError('invalid_identity');
        if (expectedOld) {
          const previous = await db.query('DELETE FROM example_sessions WHERE key=$1 AND grant_id=$2 RETURNING grant_id', [handleKey(oldHandle), expectedOld.grantId]);
          if (!previous.rows.length) throw new AuthError('session_changed', 409);
          await db.query("UPDATE example_grants SET status='revoking',cleanup_at=$2 WHERE id=$1", [expectedOld.grantId, Date.now()]);
        }
        const expires = Date.now() + lifetime;
        await db.query('INSERT INTO example_sessions(key,grant_id,csrf,expires_at) VALUES($1,$2,$3,$4)', [key, identity.grantId, csrf, expires]);
        await db.query("UPDATE example_grants SET status='active',cleanup_at=$2 WHERE id=$1", [identity.grantId, expires]);
      });
      return `__Host-example-session=${handle}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${lifetime / 1000}`;
    },
    async revoke(identity) {
      await transaction(pool, async db => {
        await db.query('DELETE FROM example_sessions WHERE grant_id=$1', [identity.grantId]);
        await db.query("UPDATE example_grants SET status='revoking',cleanup_at=$2 WHERE id=$1", [identity.grantId, Date.now()]);
      });
    },
    async cleanup(limit = 50) {
      let count = 0;
      for (let i = 0; i < limit; i++) {
        const processed = await transaction(pool, async db => {
          const { rows } = await db.query('SELECT * FROM example_grants WHERE cleanup_at<=$1 ORDER BY cleanup_at LIMIT 1 FOR UPDATE SKIP LOCKED', [Date.now()]);
          const row = rows[0]; if (!row) return false;
          // Remove local authority first. Retry provider revocation if unavailable.
          await db.query('DELETE FROM example_sessions WHERE grant_id=$1', [row.id]);
          try {
            await provider.revoke(decode(row).tokens);
            await db.query('DELETE FROM example_grants WHERE id=$1', [row.id]);
          } catch {
            await db.query("UPDATE example_grants SET status='revoking',cleanup_at=$2 WHERE id=$1", [row.id, Date.now() + 60000]);
          }
          return true;
        });
        if (!processed) break;
        count++;
      }
      await pool.query('DELETE FROM example_transactions WHERE expires_at<=$1', [Date.now()]);
      await pool.query('DELETE FROM example_confirmations WHERE expires_at<=$1', [Date.now()]);
      await pool.query('DELETE FROM example_dpop_replays WHERE expires_at<=$1', [Date.now()]);
      return count;
    },
  };
}
