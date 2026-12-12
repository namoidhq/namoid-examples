import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(root + '/package.json');
const reserve = createServer();
await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
const port = reserve.address().port;
await new Promise(resolve => reserve.close(resolve));
const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '-p', String(port), '-H', '127.0.0.1'], { cwd: root, env: { ...process.env, APP_ORIGIN: 'https://app.example.test', NAMOID_ISSUER: 'https://issuer.example.test', NAMOID_WEB_CLIENT_ID: 'web-fixture', NAMOID_WEB_CLIENT_SECRET: 'synthetic-only', NAMOID_API_AUDIENCE: 'https://app.example.test/api', DATABASE_URL: 'postgresql://unused@127.0.0.1:1/unused', SESSION_ENCRYPTION_KEY: '42'.repeat(32), ANDROID_PACKAGE: 'in.namoid.examples.androidtwa', ANDROID_CERT_SHA256: Array(32).fill('AB').join(':') }, stdio: ['ignore', 'pipe', 'pipe'] });
const fetchRaw = (path, headers = {}) => new Promise((resolve, reject) => {
  http.get({ hostname: '127.0.0.1', port, path, headers }, response => {
    const data = [];
    response.on('data', chunk => data.push(chunk));
    response.on('end', () => resolve(new Response(Buffer.concat(data), { status: response.statusCode })));
  }).on('error', reject);
});
try {
  await new Promise((resolve, reject) => {
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; if (output.includes('Ready in')) resolve(); });
    child.once('exit', () => reject(new Error('Next.js exited before readiness')));
    setTimeout(() => reject(new Error('Next.js startup timed out')), 15000).unref();
  });
  const headers = { Host: 'app.example.test', 'X-Forwarded-Host': 'app.example.test', 'X-Forwarded-Proto': 'https' };
  const response = await fetchRaw('/.well-known/assetlinks.json', headers);
  console.log('Production DAL route:', response.status);
  const [association] = await response.json();
  assert.equal(association.target.package_name, 'in.namoid.examples.androidtwa');
  assert.equal(response.status, 200);
  const invalid = await fetchRaw('/.well-known/assetlinks.json');
  assert.equal(invalid.status, 400);
  const bridge = await fetchRaw('/namoid/twa-bridge.mjs', headers);
  assert.equal(bridge.status, 200); assert.match(await bridge.text(), /attachNativeBridge/);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/namoid/session', route => route.fulfill({ json: { signedIn: false } }));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.getByText('Open the Android example to sign in and continue here.').waitFor();
    await page.unroute('**/namoid/session');
    await page.route('**/namoid/session', route => route.fulfill({ json: { signedIn: true, issuer: 'https://issuer.example.test', subject: 'synthetic-user', csrf: 'synthetic-csrf' } }));
    await page.getByRole('button', { name: 'Check session' }).click();
    await page.getByRole('heading', { name: 'You’re signed in' }).waitFor();
    assert.equal(await page.locator('input[name="csrf"]').getAttribute('value'), 'synthetic-csrf');
    assert.deepEqual(errors, []);
    console.log('Production page: signed-out and signed-in UI passed without browser errors');
  } finally { await browser.close(); }
} finally {
  child.kill('SIGTERM');
  if (child.exitCode === null) await new Promise(resolve => child.once('exit', resolve));
}
