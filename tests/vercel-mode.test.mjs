import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import jwt from 'jsonwebtoken';
import test from 'node:test';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const close = server => new Promise(resolve => server.close(resolve));
const url = server => `http://127.0.0.1:${server.address().port}`;

test('Vercel entry uses Supabase, rejects unavailable storage and reports readiness', async () => {
  let dbOnline = true;
  let saved;
  const rest = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!dbOnline) {
      res.writeHead(503).end(JSON.stringify({ message: 'Test database unavailable' }));
    } else if (path === '/rest/v1/rpc/create_report_with_notifications') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      saved = JSON.parse(Buffer.concat(chunks)).report;
      res.end('true');
    } else if (path === '/rest/v1/reports') {
      res.end(JSON.stringify(saved ? [saved] : []));
    } else {
      res.writeHead(404).end(JSON.stringify({ message: 'Test route not found' }));
    }
  });
  await listen(rest);
  process.env.VERCEL = '1';
  process.env.NODE_ENV = 'test';
  process.env.VERCEL_ENV = 'preview';
  process.env.SUPABASE_URL = 'https://unused-production.example';
  process.env.SUPABASE_SECRET_KEY = 'sb_secret_production_fixture';
  process.env.DNG_PREVIEW_SUPABASE_URL = url(rest);
  process.env.DNG_PREVIEW_SUPABASE_SECRET_KEY = 'sb_secret_local_stub';
  process.env.JWT_SECRET = randomUUID();

  const { default: handler } = await import('../api/[...path].ts');
  const api = createServer(handler);
  try {
    await listen(api);
    const health = () => fetch(url(api) + '/api/health');
    assert.equal((await (await health()).json()).ready, true);

    const payload = {
      id: randomUUID(), latitude: 16.0474, longitude: 108.2197,
      aiAnalysis: { issueType: 'Khác', description: 'Kiểm thử', priority: 'Thấp', solution: '', isIssuePresent: false },
    };
    const response = await fetch(url(api) + '/api/reports', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    assert.equal(response.status, 201);
    assert.equal(saved.id, payload.id);
    assert.equal(saved.area, 'Hải Châu');
    assert.equal(saved.isIssuePresent, 0);

    dbOnline = false;
    assert.equal((await health()).status, 503);
    assert.equal((await fetch(url(api) + '/api/reports?summary=1')).status, 503);
    assert.equal((await fetch(url(api) + `/api/reports/${payload.id}`)).status, 503);
    assert.equal((await fetch(url(api) + '/api/stats')).status, 503);
    const token = jwt.sign({ id: 1, username: 'test-staff' }, process.env.JWT_SECRET, { issuer: 'dananggreen' });
    assert.equal((await fetch(url(api) + '/api/notifications', {
      headers: { Authorization: `Bearer ${token}` },
    })).status, 503);
    dbOnline = true;
    assert.equal((await health()).status, 200);
  } finally {
    await close(api);
    await close(rest);
  }
});
