import { createLocalJWKSet, jwtVerify } from 'jose';
import { validateOIDCIdToken } from '@namoidhq/js/server';
export class AuthError extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status; } }
export function oidc(config, fetcher = fetch) {
  let metadata, jwks;
  const boundedFetch = (url, options = {}) => fetcher(url, { ...options, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
  async function discovery() {
    if (!metadata) {
      const response = await boundedFetch(config.issuer + '/.well-known/openid-configuration');
      if (!response.ok) throw new AuthError('issuer_unavailable', 503);
      const value = await response.json();
      for (const name of ['jwks_uri', 'token_endpoint', 'userinfo_endpoint', 'revocation_endpoint']) {
        if (new URL(value[name]).origin !== config.issuer) throw new AuthError('invalid_discovery', 503);
      }
      if (value.issuer !== config.issuer) throw new AuthError('invalid_discovery', 503);
      metadata = value;
    }
    return metadata;
  }
  async function signingKeys() {
    if (!jwks || jwks.expires <= Date.now()) {
      const meta = await discovery();
      const response = await boundedFetch(meta.jwks_uri);
      if (!response.ok) throw new AuthError('issuer_unavailable', 503);
      jwks = { value: createLocalJWKSet(await response.json()), expires: Date.now() + 60000 };
    }
    return jwks.value;
  }
  async function validateTokens(tokens, { nonce, expectedSubject } = {}) {
    const meta = await discovery();
    if (tokens.token_type !== 'Bearer' || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0 || !tokens.access_token || !tokens.refresh_token) throw new AuthError('invalid_token_response');
    let claims;
    if (nonce) claims = await validateOIDCIdToken({ idToken: tokens.id_token, discovery: meta, clientId: config.clientId, nonce, fetcher: boundedFetch });
    else {
      const resolver = await signingKeys();
      ({ payload: claims } = await jwtVerify(tokens.id_token, resolver, { issuer: config.issuer, audience: config.clientId, algorithms: ['RS256'], requiredClaims: ['sub', 'iat', 'exp'] }));
    }
    if (typeof claims.sub !== 'string' || !claims.sub || (claims.azp !== undefined && claims.azp !== config.clientId) || (Array.isArray(claims.aud) && claims.aud.length > 1 && claims.azp !== config.clientId) || !Number.isFinite(claims.iat) || claims.iat > Date.now() / 1000 + 5 || (expectedSubject && claims.sub !== expectedSubject)) throw new AuthError('invalid_identity');
    return { iss: config.issuer, sub: claims.sub, tokens, accessExpiresAt: Date.now() + tokens.expires_in * 1000 };
  }
  async function token(form) {
    const meta = await discovery();
    const response = await boundedFetch(meta.token_endpoint, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
    if (!response.ok) throw new AuthError('token_exchange_failed', response.status >= 500 ? 503 : 401);
    return response.json();
  }
  return {
    fetcher: boundedFetch,
    async exchange({ code, verifier, nonce, callbackUrl }, retainTokens) {
      const tokens = await token({ grant_type: 'authorization_code', client_id: config.clientId, code, code_verifier: verifier, redirect_uri: callbackUrl });
      await retainTokens(tokens);
      return validateTokens(tokens, { nonce });
    },
    async refresh(identity, retainTokens) {
      const tokens = await token({ grant_type: 'refresh_token', client_id: config.clientId, refresh_token: identity.tokens.refresh_token });
      await retainTokens(tokens);
      return validateTokens(tokens, { expectedSubject: identity.sub });
    },
    async userInfo(identity) {
      const meta = await discovery();
      const response = await boundedFetch(meta.userinfo_endpoint, { headers: { Authorization: `Bearer ${identity.tokens.access_token}` } });
      if (!response.ok) throw new AuthError('session_inactive', response.status >= 500 ? 503 : 401);
      const user = await response.json();
      if (user.sub !== identity.sub) throw new AuthError('session_subject_changed', 401);
      return user;
    },
    async revoke(tokens) {
      const meta = await discovery();
      const response = await boundedFetch(meta.revocation_endpoint, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: config.clientId, token: tokens.refresh_token, token_type_hint: 'refresh_token' }) });
      if (!response.ok) throw new AuthError('revocation_unavailable', 503);
    },
    async verifyAccessToken(token, { issuer, audience }) {
      const resolver = await signingKeys();
      const { payload } = await jwtVerify(token, resolver, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['sub', 'iat', 'exp'] });
      return payload;
    },
  };
}
