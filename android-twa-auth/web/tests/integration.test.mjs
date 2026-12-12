import { before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { config as parseConfig } from '../lib/config.mjs';
import { encryptedCodec, random, handleKey, transactionStore, consumeProof } from '../lib/store.mjs';
import { oidc } from '../lib/oidc.mjs';
import { sessions } from '../lib/sessions.mjs';
import { createBff } from '../lib/bff.mjs';

const config = {
  origin: 'https://app.example.test', issuer: 'https://issuer.example.test',
  clientId: 'web-client', clientSecret: 'test-secret', callbackUrl: 'https://app.example.test/namoid/native/callback',
  audience: 'https://app.example.test/api', encryptionKey: '42'.repeat(32),
  androidPackage: 'in.namoid.examples.androidtwa', certificates: [Array(32).fill('AB').join(':')],
};
const hash = value => createHash('sha256').update(value).digest('base64url');
let pool, embedded, keys, jwk, fixture;
before(async () => {
  if (process.env.TEST_DATABASE_URL) pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  else {
    embedded = new PGlite();
    // PGlite has one connection. Serialize transaction ownership, like a size-one pool.
    let tail = Promise.resolve();
    pool = {
      query: (sql, values) => embedded.query(sql, values),
      async connect() {
        const previous = tail; let unlock;
        tail = new Promise(resolve => { unlock = resolve; });
        await previous;
        return { query: (sql, values) => embedded.query(sql, values), release: unlock };
      },
    };
  }
  const schema = await readFile(new URL('../lib/schema.sql', import.meta.url), 'utf8');
  if (embedded) await embedded.exec(schema); else await pool.query(schema);
  keys = await generateKeyPair('RS256', { extractable: true });
  jwk = { ...await exportJWK(keys.publicKey), kid: 'fixture', alg: 'RS256', use: 'sig' };
});
after(async () => { if (embedded) await embedded.close(); else await pool.end(); });
beforeEach(async () => {
  await pool.query('TRUNCATE example_sessions,example_grants,example_transactions,example_dpop_replays,example_confirmations CASCADE');
  fixture = makeFixture();
});

function makeFixture() {
  let latestPar, refreshCount = 0, revoked = [], userInfoFailure = false, revokeFailure = false;
  const codes = new Map(), refreshTokens = new Map(), accessTokens = new Map();
  async function mint(subject, nonce) {
    const refresh = random(), access = random();
    const id = await new SignJWT({ ...(nonce ? { nonce } : {}) }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuer(config.issuer).setAudience(config.clientId).setSubject(subject).setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
    refreshTokens.set(refresh, subject); accessTokens.set(access, subject);
    return { access_token: access, refresh_token: refresh, id_token: id, token_type: 'Bearer', expires_in: 300 };
  }
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    if (url.pathname === '/.well-known/openid-configuration') return Response.json({ issuer: config.issuer, jwks_uri: config.issuer + '/jwks', token_endpoint: config.issuer + '/v1/oauth/token', userinfo_endpoint: config.issuer + '/v1/oauth/userinfo', revocation_endpoint: config.issuer + '/v1/oauth/revoke' });
    if (url.pathname === '/jwks') return Response.json({ keys: [jwk] });
    if (url.pathname === '/v1/oauth/par') {
      assert.equal(options.headers.Authorization, 'Basic ' + Buffer.from('web-client:test-secret').toString('base64'));
      latestPar = new URLSearchParams(options.body);
      return Response.json({ request_uri: 'urn:ietf:params:oauth:request_uri:' + random(), expires_in: 300 });
    }
    if (url.pathname === '/v1/oauth/token') {
      const form = new URLSearchParams(options.body);
      if (form.get('grant_type') === 'refresh_token') {
        refreshCount++;
        const token = form.get('refresh_token'), subject = refreshTokens.get(token);
        if (!subject) return Response.json({ error: 'invalid_grant' }, { status: 400 });
        refreshTokens.delete(token);
        return Response.json(await mint(subject));
      }
      const code = codes.get(form.get('code'));
      if (!code || code.challenge !== hash(form.get('code_verifier')) || form.get('redirect_uri') !== config.callbackUrl) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      codes.delete(form.get('code'));
      return Response.json(await mint(code.subject, code.nonce));
    }
    if (url.pathname === '/v1/oauth/userinfo') {
      if (userInfoFailure) return Response.json({ error: 'unavailable' }, { status: 503 });
      const subject = accessTokens.get(options.headers.Authorization.slice(7));
      return subject ? Response.json({ sub: subject }) : Response.json({ error: 'inactive' }, { status: 401 });
    }
    if (url.pathname === '/v1/oauth/revoke') {
      if (revokeFailure) return new Response(null, { status: 503 });
      const token = new URLSearchParams(options.body).get('token');
      revoked.push(token); refreshTokens.delete(token);
      return new Response(null, { status: 200 });
    }
    throw new Error('Unexpected fixture request');
  };
  const codec = encryptedCodec(config.encryptionKey), provider = oidc(config, fetcher);
  const sessionService = sessions(pool, codec, provider);
  const handler = createBff({ config, pool, codec, provider, sessionService });
  const request = (path, { cookie, method = 'GET', body, origin = config.origin } = {}) => handler(new Request(config.origin + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { Origin: origin, 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return { codec, provider, sessionService, handler, request, revoked,
    get refreshCount() { return refreshCount; },
    outage(value) { userInfoFailure = value; }, revokeOutage(value) { revokeFailure = value; },
    async start(subject = 'user-a', existingCookie) {
      const response = await request('/namoid/native/bootstrap?launchId=' + random());
      assert.equal(response.status, 200);
      const html = await response.text();
      const bridge = JSON.parse(html.match(/attachNativeBridge\((.*)\);<\/script>/)[1]);
      const cookie = response.headers.get('set-cookie').split(';')[0];
      const code = random();
      codes.set(code, { subject, nonce: latestPar.get('nonce'), challenge: latestPar.get('code_challenge') });
      return { cookie: [cookie, existingCookie].filter(Boolean).join('; '), bridge, code, state: latestPar.get('state') };
    },
    callback(flow, extra = '') { return request('/namoid/native/callback?' + new URLSearchParams({ code: flow.code, state: flow.state, iss: config.issuer }) + extra, { cookie: flow.cookie }); },
    async login(subject = 'user-a') {
      const flow = await this.start(subject), response = await this.callback(flow);
      assert.equal(response.status, 303);
      return response.headers.get('set-cookie').split(';')[0];
    },
  };
}

test('configuration rejects noncanonical origins, weak encryption settings and invalid certificates', () => {
  const env = { APP_ORIGIN: config.origin, NAMOID_ISSUER: config.issuer, SESSION_ENCRYPTION_KEY: config.encryptionKey, ANDROID_PACKAGE: config.androidPackage, ANDROID_CERT_SHA256: config.certificates[0], NAMOID_WEB_CLIENT_ID: config.clientId, NAMOID_WEB_CLIENT_SECRET: config.clientSecret, NAMOID_API_AUDIENCE: config.audience, DATABASE_URL: 'postgresql://test' };
  assert.equal(parseConfig(env).origin, config.origin);
  for (const patch of [{ APP_ORIGIN: 'http://localhost' }, { APP_ORIGIN: config.origin + '/' }, { SESSION_ENCRYPTION_KEY: 'weak' }, { ANDROID_CERT_SHA256: 'bad' }]) assert.throws(() => parseConfig({ ...env, ...patch }));
});
test('encrypted records reject tampering and moving ciphertext between record contexts', () => {
  const codec = fixture.codec, sealed = codec.seal({ refresh_token: 'secret' }, 'a');
  assert.ok(!sealed.includes('secret'));
  assert.deepEqual(codec.open(sealed, 'a'), { refresh_token: 'secret' });
  assert.throws(() => codec.open(sealed, 'b'));
  const parts = sealed.split('.'); parts[2] = Buffer.from('tampered').toString('base64url');
  assert.throws(() => codec.open(parts.join('.'), 'a'));
});
test('transaction consumption and replay inserts are atomic', async () => {
  const store = transactionStore(pool, fixture.codec), handle = random();
  await store.put(handle, { state: 'test' }, 60);
  const values = await Promise.all([store.take(handle), store.take(handle)]);
  assert.equal(values.filter(Boolean).length, 1);
  const proofs = await Promise.all([consumeProof(pool, 'proof', 120), consumeProof(pool, 'proof', 120)]);
  assert.deepEqual(proofs.sort(), [false, true]);
});
test('bootstrap binds PAR to browser transaction without exposing PKCE or client secret', async () => {
  const flow = await fixture.start();
  assert.match(flow.cookie, /^__Host-namoid-native=/);
  assert.ok(flow.bridge.requestUri.startsWith('urn:ietf:params:oauth:request_uri:'));
  const row = (await pool.query('SELECT payload FROM example_transactions')).rows[0];
  assert.ok(!row.payload.includes('verifier'));
  let response = await fixture.request('/namoid/native/continue', { cookie: flow.cookie, method: 'POST', body: { csrf: flow.bridge.csrf }, origin: 'https://attacker.test' });
  assert.equal(response.status, 403);
  response = await fixture.request('/namoid/native/continue', { cookie: flow.cookie, method: 'POST', body: { csrf: 'wrong' } });
  assert.notEqual(response.status, 200);
  response = await fixture.request('/namoid/native/continue', { cookie: flow.cookie, method: 'POST', body: { csrf: flow.bridge.csrf } });
  assert.equal(response.status, 200);
  const { authorizationUrl } = await response.json();
  assert.equal(new URL(authorizationUrl).searchParams.get('request_uri'), flow.bridge.requestUri);
  assert.ok(!authorizationUrl.includes(config.clientSecret));
});
test('callback validates state and issuer, consumes once, and creates opaque secure web session', async () => {
  const flow = await fixture.start();
  const bad = await fixture.request('/namoid/native/callback?' + new URLSearchParams({ code: flow.code, state: 'wrong', iss: config.issuer }), { cookie: flow.cookie });
  assert.notEqual(bad.status, 303);
  const badIssuer = await fixture.request('/namoid/native/callback?' + new URLSearchParams({ code: flow.code, state: flow.state, iss: 'https://attacker.test' }), { cookie: flow.cookie });
  assert.notEqual(badIssuer.status, 303);
  const result = await fixture.callback(flow);
  assert.equal(result.status, 303);
  const cookie = result.headers.get('set-cookie');
  assert.match(cookie, /Secure; HttpOnly; SameSite=Lax/);
  assert.notEqual((await fixture.callback(flow)).status, 303);
  const session = await fixture.request('/namoid/session', { cookie: cookie.split(';')[0] });
  assert.deepEqual(Object.keys(await session.clone().json()).sort(), ['csrf', 'issuer', 'signedIn', 'subject']);
  assert.equal((await session.json()).subject, 'user-a');
});
test('account-switch cancellation preserves old session and queues the new grant for revocation', async () => {
  const cookie = await fixture.login('user-a'), flow = await fixture.start('user-b', cookie);
  const response = await fixture.callback(flow), page = await response.text();
  assert.equal(response.status, 200); assert.match(page, /Switch account/);
  const csrf = page.match(/name="csrf" value="([^"]+)"/)[1], confirmation = page.match(/name="confirmation" value="([^"]+)"/)[1];
  const cancelled = await fixture.request('/namoid/native/cancel', { cookie: flow.cookie, method: 'POST', body: { csrf, confirmation } });
  assert.equal(cancelled.status, 303);
  assert.equal((await (await fixture.request('/namoid/session', { cookie })).json()).subject, 'user-a');
  await fixture.sessionService.cleanup(); assert.equal(fixture.revoked.length, 1);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 1);
});
test('account-switch confirmation requires browser binding and CSRF before replacing old session', async () => {
  const old = await fixture.login('user-a'), flow = await fixture.start('user-b', old);
  const page = await (await fixture.callback(flow)).text();
  const csrf = page.match(/name="csrf" value="([^"]+)"/)[1], confirmation = page.match(/name="confirmation" value="([^"]+)"/)[1];
  assert.notEqual((await fixture.request('/namoid/native/confirm', { cookie: old, method: 'POST', body: { csrf, confirmation } })).status, 303);
  assert.notEqual((await fixture.request('/namoid/native/confirm', { cookie: flow.cookie, method: 'POST', body: { csrf: 'bad', confirmation } })).status, 303);
  const response = await fixture.request('/namoid/native/confirm', { cookie: flow.cookie, method: 'POST', body: { csrf, confirmation } });
  assert.equal(response.status, 303);
  const current = response.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await fixture.request('/namoid/session', { cookie: current })).json()).subject, 'user-b');
  assert.equal((await (await fixture.request('/namoid/session', { cookie: old })).json()).signedIn, false);
  await fixture.sessionService.cleanup(); assert.equal(fixture.revoked.length, 1);
});
test('pending expiry and revocation outage cannot create an orphan active session', async () => {
  const flow = await fixture.start('user-a');
  // Force the pending grant to expire between exchange and session establishment.
  const establish = fixture.sessionService.establish;
  fixture.sessionService.establish = async (...args) => {
    await pool.query('UPDATE example_grants SET cleanup_at=$1', [Date.now() - 1]);
    return establish(...args);
  };
  assert.notEqual((await fixture.callback(flow)).status, 303);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 0);
  fixture.revokeOutage(true); await fixture.sessionService.cleanup();
  assert.equal((await pool.query('SELECT status FROM example_grants')).rows[0].status, 'revoking');
  fixture.revokeOutage(false); await pool.query('UPDATE example_grants SET cleanup_at=$1', [Date.now() - 1]);
  await fixture.sessionService.cleanup();
  assert.equal((await pool.query('SELECT * FROM example_grants')).rows.length, 0);
});
test('online session check fails closed during issuer outage and recovers without overwriting session', async () => {
  const cookie = await fixture.login(); fixture.outage(true);
  assert.equal((await fixture.request('/namoid/session', { cookie })).status, 503);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 1);
  fixture.outage(false);
  assert.equal((await (await fixture.request('/namoid/session', { cookie })).json()).signedIn, true);
});
test('logout requires CSRF and removes only the web grant', async () => {
  const cookie = await fixture.login(), session = await (await fixture.request('/namoid/session', { cookie })).json();
  assert.equal((await fixture.request('/namoid/logout', { cookie, method: 'POST', body: { csrf: 'wrong' } })).status, 403);
  assert.equal((await fixture.request('/namoid/logout', { cookie, method: 'POST', body: { csrf: session.csrf } })).status, 303);
  assert.equal((await (await fixture.request('/namoid/session', { cookie })).json()).signedIn, false);
  await fixture.sessionService.cleanup(); assert.equal(fixture.revoked.length, 1);
});
test('parallel web requests serialize refresh and do not replay the old refresh credential', async () => {
  const cookie = await fixture.login();
  const row = (await pool.query('SELECT * FROM example_grants')).rows[0];
  const identity = fixture.codec.open(row.payload, 'grant:' + row.id); identity.accessExpiresAt = Date.now() - 1;
  await pool.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, fixture.codec.seal(identity, 'grant:' + row.id)]);
  const responses = await Promise.all([fixture.request('/namoid/session', { cookie }), fixture.request('/namoid/session', { cookie })]);
  assert.deepEqual(responses.map(x => x.status), [200, 200]);
  assert.equal(fixture.refreshCount, 1);
});
test('native API validates a real signed access JWT and DPoP proof, rejecting replay and Bearer downgrade', async () => {
  const device = await generateKeyPair('ES256', { extractable: true }), publicKey = await exportJWK(device.publicKey);
  const jkt = hash(JSON.stringify({ crv: publicKey.crv, kty: publicKey.kty, x: publicKey.x, y: publicKey.y }));
  const token = await new SignJWT({ token_use: 'access', cnf: { jkt } }).setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuer(config.issuer).setAudience(config.audience).setSubject('native-user').setIssuedAt().setExpirationTime('5m').sign(keys.privateKey);
  const proof = await new SignJWT({ htm: 'GET', htu: config.origin + '/api/me', ath: hash(token) }).setProtectedHeader({ typ: 'dpop+jwt', alg: 'ES256', jwk: publicKey }).setIssuedAt().setJti(random()).sign(device.privateKey);
  const request = scheme => fixture.handler(new Request(config.origin + '/api/me', { headers: { Authorization: scheme + ' ' + token, DPoP: proof } }));
  assert.equal((await request('Bearer')).status, 401);
  const result = await request('DPoP'); assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { issuer: config.issuer, subject: 'native-user' });
  assert.equal((await request('DPoP')).status, 401);
});
test('Digital Asset Links publish only configured certificates and TWA relations', async () => {
  const response = await fixture.request('/.well-known/assetlinks.json');
  const [entry] = await response.json();
  assert.deepEqual(entry.relation, ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.use_as_origin']);
  assert.deepEqual(entry.target.sha256_cert_fingerprints, config.certificates);
});

test('same-account completion replaces the web session without an account-switch prompt', async () => {
  const old = await fixture.login('user-a'), flow = await fixture.start('user-a', old);
  const response = await fixture.callback(flow);
  assert.equal(response.status, 303);
  assert.notEqual(response.headers.get('set-cookie').split(';')[0], old);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 1);
  assert.equal((await pool.query("SELECT * FROM example_grants WHERE status='revoking'")).rows.length, 1);
});
test('a pending account switch cannot replace a different browser session established later', async () => {
  const old = await fixture.login('user-a'), flow = await fixture.start('user-b', old);
  const page = await (await fixture.callback(flow)).text();
  const csrf = page.match(/name="csrf" value="([^"]+)"/)[1], confirmation = page.match(/name="confirmation" value="([^"]+)"/)[1];
  const unrelated = await fixture.login('user-c');
  const txCookie = flow.cookie.split('; ')[0];
  const response = await fixture.request('/namoid/native/confirm', { cookie: txCookie + '; ' + unrelated, method: 'POST', body: { csrf, confirmation } });
  assert.equal(response.status, 409);
  assert.equal((await (await fixture.request('/namoid/session', { cookie: unrelated })).json()).subject, 'user-c');
});
test('expired browser transactions cannot authorize or exchange a grant', async () => {
  const flow = await fixture.start();
  await pool.query('UPDATE example_transactions SET expires_at=$1', [Date.now()-1]);
  assert.notEqual((await fixture.callback(flow)).status, 303);
  assert.notEqual((await fixture.request('/namoid/native/continue', { cookie: flow.cookie, method: 'POST', body: { csrf: flow.bridge.csrf } })).status, 200);
  assert.equal((await pool.query('SELECT * FROM example_grants')).rows.length, 0);
});
test('invalid ID token nonce retains the minted grant for cleanup without creating a session', async () => {
  const exchange = fixture.provider.exchange;
  fixture.provider.exchange = (input, retain) => exchange({ ...input, nonce: 'wrong-nonce' }, retain);
  const flow = await fixture.start();
  assert.notEqual((await fixture.callback(flow)).status, 303);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 0);
  assert.equal((await pool.query('SELECT * FROM example_grants')).rows.length, 1);
  await pool.query('UPDATE example_grants SET cleanup_at=$1', [Date.now()-1]);
  await fixture.sessionService.cleanup(); assert.equal(fixture.revoked.length, 1);
});
test('ambiguous refresh removes local authority without retrying the refresh request', async () => {
  const cookie = await fixture.login(), row = (await pool.query('SELECT * FROM example_grants')).rows[0];
  const identity = fixture.codec.open(row.payload, 'grant:' + row.id); identity.accessExpiresAt = 0;
  await pool.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, fixture.codec.seal(identity, 'grant:' + row.id)]);
  let attempts = 0;
  fixture.provider.refresh = async () => { attempts++; throw new Error('simulated response loss'); };
  assert.equal((await fixture.request('/namoid/session', { cookie })).status, 401);
  assert.equal((await (await fixture.request('/namoid/session', { cookie })).json()).signedIn, false);
  assert.equal(attempts, 1);
  assert.equal((await pool.query('SELECT status FROM example_grants')).rows[0].status, 'revoking');
});
test('a UserInfo outage after rotation commits the new refresh credential instead of replaying the old one', async () => {
  const cookie = await fixture.login(), row = (await pool.query('SELECT * FROM example_grants')).rows[0];
  const identity = fixture.codec.open(row.payload, 'grant:' + row.id); identity.accessExpiresAt = 0;
  await pool.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, fixture.codec.seal(identity, 'grant:' + row.id)]);
  fixture.outage(true);
  assert.equal((await fixture.request('/namoid/session', { cookie })).status, 503);
  const saved = fixture.codec.open((await pool.query('SELECT * FROM example_grants')).rows[0].payload, 'grant:' + row.id);
  assert.notEqual(saved.tokens.refresh_token, identity.tokens.refresh_token);
  fixture.outage(false);
  assert.equal((await fixture.request('/namoid/session', { cookie })).status, 200);
  assert.equal(fixture.refreshCount, 1);
});
test('invalid rotated identity retains the new refresh credential for revocation', async () => {
  const cookie = await fixture.login(), row = (await pool.query('SELECT * FROM example_grants')).rows[0];
  const identity = fixture.codec.open(row.payload, 'grant:' + row.id); identity.accessExpiresAt = 0;
  await pool.query('UPDATE example_grants SET payload=$2 WHERE id=$1', [row.id, fixture.codec.seal(identity, 'grant:' + row.id)]);
  const refresh = fixture.provider.refresh;
  fixture.provider.refresh = (current, retain) => refresh({ ...current, sub: 'different-user' }, retain);
  assert.equal((await fixture.request('/namoid/session', { cookie })).status, 401);
  const saved = fixture.codec.open((await pool.query('SELECT * FROM example_grants')).rows[0].payload, 'grant:' + row.id);
  assert.notEqual(saved.tokens.refresh_token, identity.tokens.refresh_token);
  await fixture.sessionService.cleanup();
  assert.equal(fixture.revoked[0], saved.tokens.refresh_token);
});
test('request body limits and missing Origin reject browser state mutation', async () => {
  const flow = await fixture.start();
  const response = await fixture.request('/namoid/native/continue', { cookie: flow.cookie, method: 'POST', body: { csrf: 'x'.repeat(5000) } });
  assert.equal(response.status, 413);
  const missingOrigin = await fixture.handler(new Request(config.origin + '/namoid/native/continue', { method: 'POST', headers: { Cookie: flow.cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: flow.bridge.csrf }) }));
  assert.equal(missingOrigin.status, 403);
});
test('foreign issuer discovery endpoints fail before credentials are sent', async () => {
  let calls = 0;
  const provider = oidc(config, async () => { calls++; return Response.json({ issuer: config.issuer, jwks_uri: 'https://attacker.test/jwks' }); });
  await assert.rejects(() => provider.exchange({ code: 'code', verifier: 'verifier', nonce: 'nonce', callbackUrl: config.callbackUrl }, () => {}), /invalid_discovery/);
  assert.equal(calls, 1);
});

test('TLS-terminating proxy requires the configured Host and exact HTTPS forwarding', async () => {
  const path = '/.well-known/assetlinks.json';
  const request = headers => fixture.handler(new Request('http://127.0.0.1:3020' + path, { headers }));
  assert.equal((await request({ Host: 'app.example.test', 'X-Forwarded-Proto': 'https' })).status, 200);
  assert.equal((await request({ Host: 'attacker.test', 'X-Forwarded-Proto': 'https' })).status, 400);
  assert.equal((await request({ Host: 'app.example.test' })).status, 400);
  assert.equal((await request({ Host: 'app.example.test', 'X-Forwarded-Proto': 'http' })).status, 400);
});

test('bootstrap safely embeds issuer-provided data without closing its script element', async () => {
  const fetcher = fixture.provider.fetcher;
  fixture.provider.fetcher = (url, options) => new URL(url).pathname === '/v1/oauth/par'
    ? Promise.resolve(Response.json({ request_uri: 'urn:ietf:params:oauth:request_uri:</script><script>unexpected()</script>' }))
    : fetcher(url, options);
  const handler = createBff({ config, pool, codec: fixture.codec, provider: fixture.provider, sessionService: fixture.sessionService });
  const response = await handler(new Request(config.origin + '/namoid/native/bootstrap?launchId=' + random()));
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.ok(!html.includes('</script><script>unexpected()'));
  assert.equal((html.match(/<script/g) || []).length, 1);
});
test('concurrent launches cannot exchange a callback using another browser transaction', async () => {
  const first = await fixture.start('user-a'), second = await fixture.start('user-b');
  const response = await fixture.callback({ ...first, cookie: second.cookie });
  assert.notEqual(response.status, 303);
  assert.equal((await pool.query('SELECT * FROM example_sessions')).rows.length, 0);
  assert.equal((await fixture.callback(second)).status, 303);
});
