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

    const { getDb } = await import('../database.ts');
    const recipients = [
      ['global-staff', 'admin', 'All', 'active'],
      ['local-staff', 'district_manager', 'Hải Châu', 'active'],
      ['other-area', 'district_manager', 'Sơn Trà', 'active'],
      ['inactive-staff', 'admin', 'All', 'inactive'],
      ['ward-staff', 'ward_manager', 'Hải Châu', 'active'],
    ];
    const addUser = getDb().prepare('INSERT INTO users (username, role, area, status, password) VALUES (?, ?, ?, ?, ?)');
    const { default: bcrypt } = await import('bcryptjs');
    const staffPassword = randomUUID();
    const passwordHash = await bcrypt.hash(staffPassword, 4);
    for (const recipient of recipients) addUser.run(...recipient, passwordHash);

    const report = {
      id: randomUUID(), mediaUrl: 'data:image/jpeg;base64,' + Buffer.alloc(2_500_000).toString('base64'),
      mediaType: 'image', latitude: 16.0474, longitude: 108.2197,
      userDescription: 'Dữ liệu kiểm thử cục bộ',
      aiAnalysis: { issueType: 'Khác', description: 'Kiểm thử', solution: 'Kiểm thử', priority: 'Thấp', isIssuePresent: true },
    };
    const invalid = { ...report, id: randomUUID(), aiAnalysis: { ...report.aiAnalysis, description: ' ' } };
    assert.equal((await request('/api/reports', { method: 'POST', body: invalid })).status, 400);
    assert.equal((await request('/api/reports', { method: 'POST', body: { ...report, mediaType: 'video' } })).status, 400);
    assert.equal((await request('/api/reports', { method: 'POST', body: report })).status, 201);
    assert.equal((await request('/api/reports', { method: 'POST', body: report })).status, 200);
    const reports = await (await request('/api/reports?summary=1')).json();
    assert.equal(reports.filter(item => item.id === report.id).length, 1);
    assert.equal(reports.find(item => item.id === report.id).mediaUrl, '');
    assert.equal((await (await request(`/api/reports/${report.id}`)).json()).mediaUrl, report.mediaUrl);
    assert.equal((await request('/api/reports/missing')).status, 404);

    const notificationRecipients = getDb().prepare(`
      SELECT u.username FROM notifications n JOIN users u ON u.id = n.userId
      WHERE n.reportId = ? ORDER BY u.username
    `).all(report.id);
    assert.deepEqual(notificationRecipients.map(row => row.username), ['global-staff', 'local-staff']);
    const localLogin = await request('/api/auth/login', {
      method: 'POST', body: { username: 'local-staff', password: staffPassword },
    });
    const localToken = (await localLogin.json()).token;
    assert.equal(localLogin.status, 200);
    const notices = await (await request('/api/notifications', { token: localToken })).json();
    assert.equal(notices[0].reportId, report.id);
    assert.equal((await request(`/api/notifications/${notices[0].id}/read`, { method: 'PATCH', token })).status, 404);
    assert.equal((await request(`/api/notifications/${notices[0].id}/read`, { method: 'PATCH', token: localToken })).status, 200);
    assert.equal((await request(`/api/reports/${report.id}/status`, {
      method: 'PATCH', body: { status: 'Đang xử lý' }, token: localToken,
    })).status, 200);

    getDb().exec(`
      CREATE TRIGGER test_notification_failure BEFORE INSERT ON notifications
      BEGIN SELECT RAISE(ABORT, 'test transaction rollback'); END;
    `);
    const retry = { ...report, id: randomUUID(), mediaUrl: '' };
    assert.equal((await request('/api/reports', { method: 'POST', body: retry })).status, 503);
    assert.equal((await request(`/api/reports/${retry.id}`)).status, 404);
    getDb().exec('DROP TRIGGER test_notification_failure');
    assert.equal((await request('/api/reports', { method: 'POST', body: retry })).status, 201);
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
