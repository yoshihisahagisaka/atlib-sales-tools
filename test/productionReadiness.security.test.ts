import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createServer as createNetServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pino from 'pino';
import pinoHttp from 'pino-http';
import { OAuth2Client } from 'google-auth-library';
import { StaffAuthService } from '../src/services/staffAuthService';
import { createStaffAuthRouter } from '../src/routes/staffAuth';
import { requireStaffAuth } from '../src/middleware/staffAuth';
import { safeRequestError } from '../src/middleware/safeRequestError';
import { safeAccessRequest, safeAccessResponse } from '../src/middleware/diagnosisLogging';
import { loadConfig, loadDatabaseConfig, loadSecumieAdminDatabaseConfig } from '../src/config';

const key = 'synthetic-readiness-signing-key-only-123456';
test('JWT purpose separation, malformed / expired / tampered session rejection', () => {
  const auth = new StaffAuthService(key);
  const state = auth.issueOauthStateToken({ nonce: 'nonce', codeVerifier: 'verifier', returnTo: '/admin/test.html' });
  const session = auth.issueSessionToken({ email: 'synthetic@atlib.jp' });
  assert.equal(auth.verifySessionToken(session).email, 'synthetic@atlib.jp');
  assert.throws(() => auth.verifySessionToken(state));
  assert.throws(() => auth.verifyOauthStateToken(session));
  for (const payload of [{ purpose: 'staff_session' }, { email: 'legacy@atlib.jp' }, { purpose: 'staff_session', email: '' }]) {
    assert.throws(() => auth.verifySessionToken(jwt.sign(payload, key)));
  }
  assert.throws(() => auth.verifySessionToken(jwt.sign({ purpose: 'staff_session', email: 'x', exp: 1 }, key)));
  assert.throws(() => auth.verifySessionToken(session + 'x'));
});

test('local OAuth contract (stubbed provider): state, cookies, authorization, logout and safe failure logs', async () => {
  const auth = new StaffAuthService(key), app = express();
  const accessLogs: string[] = [];
  app.use(pinoHttp({logger:pino({}, {write: text => { accessLogs.push(text); }}),serializers:{req:safeAccessRequest,res:safeAccessResponse}}));
  app.use(cookieParser());
  app.use('/auth', createStaffAuthRouter(auth, { staffAuth: { googleClientId: 'synthetic', googleClientSecret: 'synthetic-secret', jwtSecret: key } }, true));
  app.get('/api/admin/probe', requireStaffAuth(auth), (_req, res) => res.sendStatus(204));
  app.get('/admin/probe', requireStaffAuth(auth), (_req, res) => res.sendStatus(204));
  app.use(express.json({ limit: '1kb' }));
  app.post('/parse', (_req, res) => res.sendStatus(204));
  app.use(safeRequestError);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const getToken = OAuth2Client.prototype.getToken, verifyIdToken = OAuth2Client.prototype.verifyIdToken;
  const log = console.error, logs: string[] = [];
  try {
    assert.equal((await fetch(base + '/api/admin/probe')).status, 401);
    assert.equal((await fetch(base + '/admin/probe', { redirect: 'manual' })).status, 302);
    for (const returnTo of ['//evil.example', '/\\evil.example', '/admin/\\evil.example']) {
      const r = await fetch(base + '/auth/login?returnTo=' + encodeURIComponent(returnTo), { redirect: 'manual' });
      const cookie = r.headers.get('set-cookie')!;
      assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Lax/);
      const token = cookie.split(';')[0]!.split('=')[1]!;
      assert.equal(auth.verifyOauthStateToken(token).returnTo, '/admin/estimates.html');
      assert.equal((await fetch(base + '/api/admin/probe', { headers: { cookie: `staff_session=${token}` } })).status, 401);
    }
    const state = auth.issueOauthStateToken({ nonce: 'nonce', codeVerifier: 'verifier', returnTo: '/admin/probe' });
    const callback = (nonce = 'nonce') => fetch(base + `/auth/callback?code=synthetic-code&state=${nonce}`, { headers: { cookie: `staff_oauth_state=${state}` }, redirect: 'manual' });
    assert.equal((await callback('wrong')).status, 400);
    console.error = (...values: unknown[]) => logs.push(values.join(' '));
    OAuth2Client.prototype.getToken = (async () => { throw Error('PRIVATE_SYNTHETIC_MARKER'); }) as typeof getToken;
    assert.equal((await callback()).status, 400);
    OAuth2Client.prototype.getToken = (async () => ({ tokens: { id_token: 'synthetic' } })) as unknown as typeof getToken;
    for (const [hd, expected] of [['outside.example', 403], ['atlib.jp', 302]] as const) {
      OAuth2Client.prototype.verifyIdToken = (async () => ({ getPayload: () => ({ email: 'synthetic@' + hd, email_verified: true, hd }) })) as unknown as typeof verifyIdToken;
      const r = await callback(); assert.equal(r.status, expected);
      if (expected === 302) {
        const cookie = r.headers.get('set-cookie')!;
        assert.match(cookie, /staff_session=/); assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/);
      }
    }
    const logout = await fetch(base + '/auth/logout', { redirect: 'manual' });
    assert.match(logout.headers.get('set-cookie')!, /staff_session=;/);
    for (const [body, status] of [['{"PRIVATE_SYNTHETIC_MARKER":', 400], ['x'.repeat(2000), 413]] as const) {
      const r = await fetch(base + '/parse', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      assert.equal(r.status, status); assert.doesNotMatch(await r.text(), /PRIVATE_SYNTHETIC_MARKER/);
    }
    assert.ok(logs.some(s => s.includes('staff_oauth_token_exchange_failed')));
    assert.doesNotMatch(logs.join('\n'), /PRIVATE_SYNTHETIC_MARKER|synthetic-secret|synthetic-code/);
    assert.doesNotMatch(accessLogs.join('\n'), /staff_session=|staff_oauth_state=|synthetic-code|synthetic-secret|PRIVATE_SYNTHETIC_MARKER|code_challenge|set-cookie/i);
  } finally {
    console.error = log; OAuth2Client.prototype.getToken = getToken; OAuth2Client.prototype.verifyIdToken = verifyIdToken;
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('production config fail-fast; migration only needs DB config; Human-only configuration without AI key', async () => {
  const before = { ...process.env };
  try {
    Object.assign(process.env, { NODE_ENV: 'production', DB_NAME: 'synthetic', DB_USER: 'synthetic', DB_PASSWORD: 'synthetic', SMTP_HOST: 'example.test', SMTP_USER: 'synthetic', SMTP_FROM: 'synthetic@example.test', SMTP_PASSWORD: 'synthetic', GOOGLE_OAUTH_CLIENT_ID: 'synthetic', GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic', STAFF_JWT_SECRET: key, PORTAL_BASE_URL: 'https://example.test', DIAGNOSTIC_NOTIFY_EMAIL: 'synthetic@example.test' });
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.DIAGNOSIS_PUBLIC_INTAKE_ENABLED;
    const config = await loadConfig();
    assert.equal(config.aiAssist.anthropicApiKey, undefined);
    assert.equal(config.publicIntakeEnabled, false);
    process.env.DIAGNOSIS_PUBLIC_INTAKE_ENABLED = 'true';
    assert.equal((await loadConfig()).publicIntakeEnabled, true);
    process.env.DIAGNOSIS_PUBLIC_INTAKE_ENABLED = 'TRUE';
    assert.equal((await loadConfig()).publicIntakeEnabled, false);
    process.env.PORTAL_BASE_URL = 'http://example.test'; await assert.rejects(loadConfig(), /HTTPS/);
    process.env.PORTAL_BASE_URL = 'https://example.test'; process.env.STAFF_JWT_SECRET = 'short'; await assert.rejects(loadConfig(), /strong signing key/);
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET; delete process.env.SMTP_PASSWORD;
    assert.equal((await loadDatabaseConfig()).name, 'synthetic');
    delete process.env.DB_NAME; await assert.rejects(loadDatabaseConfig(), /DB_NAME/);
  } finally { for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name]; Object.assign(process.env, before); }
});

test('migration credentials are independent from runtime credentials and fail closed', async () => {
  const before = { ...process.env };
  try {
    Object.assign(process.env,{DB_NAME:'synthetic',DB_USER:'runtime_user',DB_PASSWORD:'runtime_password',DB_SOCKET_PATH:'/cloudsql/synthetic'});
    delete process.env.DB_MIGRATION_USER; delete process.env.DB_MIGRATION_PASSWORD;
    await assert.rejects(loadDatabaseConfig('migration'),/DB_MIGRATION_USER/);
    process.env.DB_MIGRATION_USER='migration_user'; process.env.DB_MIGRATION_PASSWORD='migration_password';
    const migration=await loadDatabaseConfig('migration'),runtime=await loadDatabaseConfig('runtime');
    assert.equal(migration.user,'migration_user'); assert.equal(migration.password,'migration_password'); assert.equal(migration.socketPath,'/cloudsql/synthetic');
    assert.equal(runtime.user,'runtime_user'); assert.equal(runtime.password,'runtime_password');
  } finally { for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name]; Object.assign(process.env,before); }
});

test('SECU:MIE administration credentials are independent and fail closed', async () => {
  const before = { ...process.env };
  try {
    Object.assign(process.env, {
      DB_NAME:'business', DB_USER:'business_user', DB_PASSWORD:'business_password',
      SECUMIE_DB_NAME:'secumie', SECUMIE_DB_ADMIN_USER:'secumie_admin',
      SECUMIE_DB_ADMIN_PASSWORD:'secumie_password', SECUMIE_DB_SOCKET_PATH:'/cloudsql/secumie',
    });
    const business = await loadDatabaseConfig();
    const secumie = await loadSecumieAdminDatabaseConfig();
    assert.equal(business.name, 'business'); assert.equal(business.user, 'business_user');
    assert.equal(secumie.name, 'secumie'); assert.equal(secumie.user, 'secumie_admin');
    assert.equal(secumie.socketPath, '/cloudsql/secumie');
    delete process.env.SECUMIE_DB_ADMIN_PASSWORD;
    await assert.rejects(loadSecumieAdminDatabaseConfig(), /SECUMIE_DB_ADMIN_PASSWORD/);
    assert.equal((await loadDatabaseConfig()).name, 'business');
  } finally { for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name]; Object.assign(process.env,before); }
});

test('PIRA administration is explicit opt-in and remains behind staff authentication', async () => {
  const server = await readFile(path.resolve(__dirname, '../src/server.ts'), 'utf8');
  assert.match(server, /process\.env\.SECUMIE_PIRA_ADMIN_ENABLED === 'true'/);
  assert.match(server, /const secumiePool = piraAdminEnabled \? createPool\([\s\S]*?await loadSecumieAdminDatabaseConfig\(\)[\s\S]*?\) : undefined;/);
  assert.match(server, /const piraAdminRepo = secumiePool \? new PiraAdminRepo\(secumiePool\) : undefined;/);
  assert.match(server, /app\.use\('\/api\/admin\/pira\/v1', \.\.\.adminAuthGate,[\s\S]*?piraAdminRepo[\s\S]*?status\(503\)\.json\(\{code:'NOT_READY'\}\)/);
  assert.match(server, /\.\.\.\(secumiePool\?\[secumiePool\.end\(\)\]:\[\]\)/);
});

test('Staff starts without PIRA DB when disabled; PIRA API keeps auth and returns NOT_READY', async () => {
  const root = path.resolve(__dirname, '..');
  const probe = createNetServer();
  await new Promise<void>((resolve, reject) => probe.once('error', reject).listen(0, '127.0.0.1', resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));

  const jwtSecret = 'synthetic-pira-boundary-signing-key-123456789';
  const child = spawn(process.execPath, ['-r', 'ts-node/register', 'src/server.ts'], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'test', PORT: String(port), GCP_PROJECT_ID: 'synthetic',
      DB_NAME: 'synthetic', DB_USER: 'synthetic', DB_PASSWORD: 'synthetic', DB_HOST: '127.0.0.1', DB_PORT: '1',
      SMTP_HOST: '127.0.0.1', SMTP_PORT: '1', SMTP_USER: 'synthetic', SMTP_PASSWORD: 'synthetic', SMTP_FROM: 'synthetic@example.invalid',
      GOOGLE_OAUTH_CLIENT_ID: 'synthetic', GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic', STAFF_JWT_SECRET: jwtSecret,
      DIAGNOSTIC_NOTIFY_EMAIL: 'synthetic@example.invalid', PORTAL_BASE_URL: 'http://127.0.0.1',
      SECUMIE_PIRA_ADMIN_ENABLED: 'false', SECUMIE_GENERAL_ADMIN_ENABLED: 'false',
      SECUMIE_DB_NAME: '', SECUMIE_DB_ADMIN_USER: '', SECUMIE_DB_ADMIN_PASSWORD: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  try {
    let ready = false;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (child.exitCode !== null) throw new Error(`Staff exited before readiness: ${output}`);
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/admin/pira/v1/initiatives`);
        if (response.status === 401) { ready = true; break; }
      } catch { /* startup in progress */ }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.equal(ready, true, `Staff did not become ready: ${output}`);

    const unauthenticated = await fetch(`http://127.0.0.1:${port}/api/admin/pira/v1/initiatives`);
    assert.equal(unauthenticated.status, 401);
    const token = jwt.sign({ email: 'synthetic@atlib.jp', purpose: 'staff_session' }, jwtSecret, { expiresIn: '5m' });
    const authenticated = await fetch(`http://127.0.0.1:${port}/api/admin/pira/v1/initiatives`, {
      headers: { cookie: `staff_session=${token}` },
    });
    assert.equal(authenticated.status, 503);
    assert.deepEqual(await authenticated.json(), { code: 'NOT_READY' });
  } finally {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 5_000)),
    ]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
