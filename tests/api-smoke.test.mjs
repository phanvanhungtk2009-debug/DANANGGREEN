import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

test('local API registration, authorization and report persistence', async () => {
  const originalDirectory = process.cwd();
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'dananggreen-'));
  const previousEnvironment = Object.fromEntries(
    ['JWT_SECRET', 'PORT', 'NODE_ENV', 'VERCEL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY']
      .map(name => [name, process.env[name]]),
  );
  process.chdir(temporaryDirectory);
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SECRET_KEY;
  delete process.env.VERCEL;
  process.env.JWT_SECRET = randomUUID();
  process.env.PORT = '0';
  process.env.NODE_ENV = 'test';

  const { default: handler } = await import('../api/[...path].ts');
  const { createServer } = await import('node:http');
  const httpServer = createServer(handler);
  try {
    await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
    const port = httpServer.address().port;

    function request(path, { method = 'GET', body, token } = {}) {
      return fetch(`http://127.0.0.1:${port}${path}`, {
        method,
        headers: {
          ...(body && { 'Content-Type': 'application/json' }),
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: body && JSON.stringify(body),
      });
    }

    assert.equal((await request('/api/health')).status, 200);
    assert.equal((await request('/api/unknown')).status, 404);
    assert.equal((await request('/api/notifications/1/read', { method: 'PATCH' })).status, 401);
    const credentials = { username: 'local-test', password: randomUUID() };
    assert.equal((await request('/api/auth/register', { method: 'POST', body: credentials })).status, 201);
    const login = await request('/api/auth/login', { method: 'POST', body: credentials });
    assert.equal(login.status, 200);
    const { token, user } = await login.json();
    assert.equal(user.role, 'citizen');
    assert.equal((await request('/api/reports/bulk', { method: 'POST', body: { reports: [] }, token })).status, 403);

    const report = {
      id: randomUUID(), mediaUrl: '', mediaType: 'image', latitude: 16, longitude: 108,
      userDescription: 'Dữ liệu kiểm thử cục bộ',
      aiAnalysis: { issueType: 'Khác', description: 'Kiểm thử', solution: 'Kiểm thử', priority: 'Thấp', isIssuePresent: true },
    };
    assert.equal((await request('/api/reports', { method: 'POST', body: report })).status, 201);
    assert.equal((await request('/api/reports', { method: 'POST', body: report })).status, 200);
    const reports = await (await request('/api/reports')).json();
    assert.equal(reports.filter(item => item.id === report.id).length, 1);
  } finally {
    await new Promise(resolve => httpServer.close(resolve));
    const { closeLocalDb } = await import('../database.ts');
    closeLocalDb();
    process.chdir(originalDirectory);
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
});
