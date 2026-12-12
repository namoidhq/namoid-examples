export function config(env = process.env) {
  const required = name => { if (!env[name]) throw new Error(`Missing ${name}`); return env[name]; };
  const origin = required('APP_ORIGIN');
  const issuer = required('NAMOID_ISSUER');
  for (const value of [origin, issuer]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) throw new Error('Use a canonical HTTPS origin without a trailing slash');
  }
  const encryptionKey = required('SESSION_ENCRYPTION_KEY');
  if (!/^[a-f0-9]{64}$/i.test(encryptionKey)) throw new Error('SESSION_ENCRYPTION_KEY must be 32 random bytes in hex');
  const androidPackage = required('ANDROID_PACKAGE');
  const certificates = required('ANDROID_CERT_SHA256').split(',').map(x => x.trim().toUpperCase());
  if (!/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(androidPackage) || certificates.some(x => !/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(x))) throw new Error('Invalid Android association configuration');
  return { origin, issuer, encryptionKey, androidPackage, certificates,
    clientId: required('NAMOID_WEB_CLIENT_ID'), clientSecret: required('NAMOID_WEB_CLIENT_SECRET'),
    audience: required('NAMOID_API_AUDIENCE'), databaseUrl: required('DATABASE_URL'),
    callbackUrl: origin + '/namoid/native/callback' };
}
