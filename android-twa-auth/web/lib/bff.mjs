import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createNativeWebClient, authenticateDpopRequest } from '@namoidhq/native-web';
import { transactionStore, consumeProof, handleKey } from './store.mjs';
import { AuthError } from './oidc.mjs';
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const escape = value => String(value).replace(/[&<>"']/g, x => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[x]);
const literal = value => JSON.stringify(value).replaceAll('<', '\\u003c');
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
function cookie(request, name) { return (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1); }
function json(value, status = 200, extra = {}) { return Response.json(value, { status, headers: { ...headers, ...extra } }); }
function html(body, extra = {}) { return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NamoID sign in</title><body>${body}</body></html>`, { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'", ...extra } }); }
async function body(request, origin) {
  if (request.headers.get('origin') !== origin) throw new AuthError('invalid_origin', 403);
  const reader = request.body?.getReader(), parts = [];
  let size = 0;
  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); throw new AuthError('request_too_large', 413); }
      parts.push(Buffer.from(value));
    }
  }
  const raw = Buffer.concat(parts).toString('utf8');
  const type = request.headers.get('content-type')?.split(';')[0];
  if (type === 'application/json') return JSON.parse(raw);
  if (type === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(raw));
  throw new AuthError('unsupported_content_type', 415);
}
export function createBff({ config, pool, codec, provider, sessionService }) {
  const client = createNativeWebClient({ ...config, store: transactionStore(pool, codec), fetcher: provider.fetcher });
  const sessionHandle = request => cookie(request, '__Host-example-session');
  const transactionHandle = request => cookie(request, '__Host-namoid-native');
  const redirect = (setCookie) => new Response(null, { status: 303, headers: { ...headers, Location: config.origin + '/', ...(setCookie ? { 'Set-Cookie': setCookie } : {}) } });
  async function establish(identity, request, existing) {
    return redirect(await sessionService.establish(identity, sessionHandle(request), existing));
  }
  return async request => {
    try {
      const url = new URL(request.url), path = url.pathname;
      const expectedHost = new URL(config.origin).host;
      const suppliedHost = request.headers.get('host');
      if (suppliedHost && suppliedHost !== expectedHost) throw new AuthError('invalid_origin', 400);
      // Next.js can construct an internal HTTP URL behind TLS termination.
      // The private listener trusts only a preserved Host plus overwritten proto.
      if (url.origin !== config.origin && (suppliedHost !== expectedHost || request.headers.get('x-forwarded-proto') !== 'https')) throw new AuthError('invalid_origin', 400);
      if (path === '/.well-known/assetlinks.json' && request.method === 'GET') return json([{ relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.use_as_origin'], target: { namespace: 'android_app', package_name: config.androidPackage, sha256_cert_fingerprints: config.certificates } }]);
      if (path === '/namoid/native/bootstrap' && request.method === 'GET') {
        const launchId = url.searchParams.get('launchId');
        if (!/^[A-Za-z0-9_-]{43}$/.test(launchId || '')) throw new AuthError('invalid_launch');
        const tx = await client.begin();
        const nonce = randomBytes(24).toString('base64');
        return html(`<p>Completing sign in…</p><p>If this page does not continue, return to the Android app and try again.</p><script type="module" nonce="${nonce}">import {attachNativeBridge} from '/namoid/twa-bridge.mjs';attachNativeBridge(${literal({ nativeOrigin: config.origin, expectedLaunchId: launchId, requestUri: tx.requestUri, csrf: tx.csrf, continueUrl: '/namoid/native/continue' })});</script>`, { 'Set-Cookie': tx.cookie, 'Content-Security-Policy': `default-src 'none'; script-src 'self' 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'` });
      }
      if (path === '/namoid/native/continue' && request.method === 'POST') {
        const input = await body(request, config.origin);
        return json({ authorizationUrl: await client.continueAuthorization({ handle: transactionHandle(request), csrf: input.csrf }) });
      }
      if (path === '/namoid/native/callback' && request.method === 'GET') {
        const existing = await sessionService.read(sessionHandle(request));
        const result = await client.finish({ handle: transactionHandle(request), code: url.searchParams.get('code'), state: url.searchParams.get('state'), responseIssuer: url.searchParams.get('iss'), currentSubject: existing?.sub, currentIssuer: existing?.iss, exchangeAndValidate: input => sessionService.exchange(input) });
        if (result.requiresAccountSwitch) {
          await pool.query('INSERT INTO example_confirmations(key,previous_grant,expires_at) VALUES($1,$2,$3)', [handleKey(result.confirmation), existing.grantId, Date.now() + 60000]);
          const fields = `<input type="hidden" name="csrf" value="${escape(result.csrf)}"><input type="hidden" name="confirmation" value="${escape(result.confirmation)}">`;
          return html(`<h1>Switch account?</h1><p>You already have a web session. Continue with the account you selected in the Android app?</p><form method="post" action="/namoid/native/confirm">${fields}<button>Switch account</button></form><form method="post" action="/namoid/native/cancel">${fields}<button>Keep current account</button></form>`);
        }
        return await establish(result.identity, request, existing);
      }
      if (['/namoid/native/confirm', '/namoid/native/cancel'].includes(path) && request.method === 'POST') {
        const input = await body(request, config.origin);
        const args = { ...input, handle: transactionHandle(request) };
        if (path.endsWith('/cancel')) {
          await client.cancelAccountSwitch({ ...args, revokeGrant: identity => sessionService.revoke(identity) });
          return redirect();
        }
        const existing = await sessionService.read(sessionHandle(request));
        const binding = await pool.query('SELECT previous_grant FROM example_confirmations WHERE key=$1 AND expires_at>$2', [handleKey(input.confirmation), Date.now()]);
        if (!binding.rows[0] || existing?.grantId !== binding.rows[0].previous_grant) throw new AuthError('session_changed', 409);
        const result = await client.confirmAccountSwitch(args);
        return await establish(result.identity, request, existing);
      }
      if (path === '/namoid/session' && request.method === 'GET') {
        const identity = await sessionService.read(sessionHandle(request), true);
        if (!identity) return json({ signedIn: false });
        return json({ signedIn: true, issuer: identity.iss, subject: identity.sub, csrf: identity.csrf });
      }
      if (path === '/namoid/logout' && request.method === 'POST') {
        const input = await body(request, config.origin);
        const identity = await sessionService.read(sessionHandle(request));
        if (!identity || !equal(identity.csrf, input.csrf)) throw new AuthError('invalid_csrf', 403);
        await sessionService.revoke(identity);
        return redirect('__Host-example-session=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
      }
      if (path === '/api/me' && request.method === 'GET') {
        if (!request.headers.get('authorization')?.startsWith('DPoP ')) throw new AuthError('dpop_required', 401);
        let claims;
        try {
          claims = await authenticateDpopRequest({ authorization: request.headers.get('authorization'), proof: request.headers.get('dpop'), method: 'GET', url: config.origin + '/api/me', issuer: config.issuer, audience: config.audience, verifyAccessToken: (...args) => provider.verifyAccessToken(...args), consumeProof: (key, ttl) => consumeProof(pool, key, ttl) });
          if (!claims.cnf?.jkt || !claims.sub) throw new Error('Unbound token');
        } catch { throw new AuthError('invalid_token_or_proof', 401); }
        return json({ issuer: claims.iss, subject: claims.sub });
      }
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      // Never log exceptions, request URLs, headers, token bodies or raw identifiers.
      const known = error instanceof AuthError;
      return json({ error: known ? error.code : 'request_failed' }, known ? error.status : 400);
    }
  };
}
