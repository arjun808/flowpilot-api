import { recommendationTask } from '../src/trigger/recommendation.task';
import { reconcileRecommendations } from '../src/modules/audit/services/recommendation-queue';
import { createPasswordResetToken } from '../src/modules/auth/service/auth.service';
import { scheduleDueAudits } from '../src/modules/audit/services/audit-scheduler';
import { crawlWebsite } from '../src/modules/audit/utils/crawler';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../src/app';
import { UserModel } from '../src/modules/auth/models/user.models';
import { WebsiteModel } from '../src/modules/website/models/website.model';
import { SubscriptionModel } from '../src/modules/subscription/models/subscription.model';
import { AuditModel } from '../src/modules/audit/models/audit.models';
import { downgradeToFree } from '../src/modules/subscription/service/subscription.service';
import { tasks, idempotencyKeys } from '@trigger.dev/sdk';
import * as network from '../src/modules/website/utils/safe-fatch';
import { auditTask } from '../src/trigger/audit.task';
import { auditSchedulerTask } from '../src/trigger/audit-scheduler.task';
import { generateRecommendations } from '../src/modules/audit/services/ai-recommendation.service';
jest.mock('../src/modules/audit/services/ai-recommendation.service');
jest.setTimeout(120000);
const api = request(createApp());
const auth = '/api/v1/auth';
const sites = '/api/v1/websites';
const credentials = { email: 'test@example.com', password: 'example-password' };
let db: MongoMemoryReplSet;
let token: string, userId: string, cookie: string;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri());
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await api
    .post(auth + '/register')
    .send({ ...credentials, name: 'Tester' })
    .expect(201);
  const response = await api
    .post(auth + '/login')
    .send(credentials)
    .expect(200);
  cookie = String(response.headers['set-cookie']).split(';')[0] ?? '';
  token = 'Bearer ' + response.body.data.accessToken;
  userId = String((await UserModel.findOne())?._id);
});
afterAll(async () => {
  await mongoose.disconnect();
  await db?.stop();
});
beforeEach(async () => {
  await WebsiteModel.deleteMany({});
  await AuditModel.deleteMany({});
  await SubscriptionModel.updateOne(
    { userId },
    { plan: 'free', status: 'active', currentPeriodEnd: null },
  );
  await UserModel.updateOne({ _id: userId }, { role: 'user' });
});
test('refresh with cookie alone rotates it and rejects replay', async () => {
  const r = await api
    .post(auth + '/refresh')
    .set('Cookie', cookie)
    .expect(200);
  expect(r.headers['set-cookie']).toEqual([
    expect.stringMatching(/Path=\/api\/v1\/auth.*HttpOnly.*SameSite=Lax/),
  ]);
  expect(r.body.data.refreshToken).toBeUndefined();
  await api
    .post(auth + '/refresh')
    .set('Cookie', cookie)
    .expect(401);
  await api
    .get(auth + '/me')
    .set('Authorization', 'Bearer ' + r.body.data.accessToken)
    .expect(200);
});
test('admin uses database role and only safe fields', async () => {
  for (const path of ['users', 'stats', 'subscriptions', 'audits']) {
    const url = '/api/v1/admin/' + path;
    await api.get(url).expect(401);
    await api.get(url).set('Authorization', token).expect(403);
  }
  await UserModel.updateOne({ _id: userId }, { role: 'admin', passwordResetTokenHash: 'hidden' });
  const r = await api.get('/api/v1/admin/users?limit=1').set('Authorization', token).expect(200);
  expect(r.body.data.items[0].email).toBe(credentials.email);
  expect(r.text).not.toMatch(/password|hash|token/i);
  await api.get('/api/v1/admin/stats').set('Authorization', token).expect(200);
});
const site = (owner = userId, url = 'https://example.org') =>
  WebsiteModel.create({ userId: owner, name: 'Example', url });
test('foreign website is inaccessible', async () => {
  const path = sites + '/' + (await site(String(new mongoose.Types.ObjectId())))._id;
  await api.delete(path).set('Authorization', token).expect(404);
  await api
    .patch(path + '/status')
    .set('Authorization', token)
    .send({ status: 'paused' })
    .expect(404);
  await api
    .post(path + '/audits')
    .set('Authorization', token)
    .expect(404);
});
test('free concurrent creates and resumes serialize', async () => {
  jest.spyOn(network, 'safeFetch').mockImplementation(async (url) => ({
    statusCode: 200,
    headers: {},
    body: '',
    finalUrl: url,
    responseTimeMs: 1,
  }));
  const results = await Promise.all(
    ['a', 'b'].map((name) =>
      api
        .post(sites)
        .set('Authorization', token)
        .send({ name: 'site', url: 'https://' + name + '.example.com' }),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
  const extra = await site();
  await WebsiteModel.updateOne({ _id: extra._id }, { status: 'paused' });
  await api
    .patch(sites + '/' + extra._id + '/status')
    .set('Authorization', token)
    .send({ status: 'active' })
    .expect(409);
});
test('downgrade pauses excess, recalculates due date and retains sites', async () => {
  await SubscriptionModel.updateOne(
    { userId },
    { plan: 'pro', currentPeriodEnd: new Date(Date.now() + 60000) },
  );
  const first = await site();
  await WebsiteModel.updateOne({ _id: first._id }, { lastQueuedAt: new Date() });
  await site(userId, 'https://other.example.org');
  await downgradeToFree(userId);
  expect(await WebsiteModel.countDocuments({ status: 'paused' })).toBe(1);
  expect((await WebsiteModel.findById(first._id))?.nextAuditAt.getTime()).toBeGreaterThan(
    Date.now() + 86000000,
  );
});
test('one due audit survives dispatch failure and cron retries with same global key', async () => {
  const path = sites + '/' + (await site())._id;
  jest.mocked(tasks.trigger).mockRejectedValueOnce(new Error('offline'));
  const responses = await Promise.all(
    [1, 2].map(() => api.post(path + '/audits').set('Authorization', token)),
  );
  expect(responses.map((r) => r.status).sort()).toEqual([202, 409]);
  const auditId = responses.find((r) => r.status === 202)?.body.data.auditId;
  expect(await AuditModel.countDocuments({ status: 'pending' })).toBe(1);
  await Reflect.get(auditSchedulerTask, 'run')();
  expect(idempotencyKeys.create).toHaveBeenCalledWith('audit-' + auditId, { scope: 'global' });
  expect(tasks.trigger).toHaveBeenCalledTimes(2);
  await api.delete(path).set('Authorization', token).expect(204);
  await Reflect.get(auditTask, 'run')(
    { auditId },
    { ctx: { run: { id: 'job' }, attempt: { number: 1 } } },
  );
  expect((await AuditModel.findById(auditId))?.status).toBe('failed');
  await api
    .get('/api/v1/audits/' + auditId)
    .set('Authorization', token)
    .expect(200);
});
test('expired users cannot read or generate cached AI', async () => {
  const audit = await AuditModel.create({
    userId,
    websiteId: (await site())._id,
    status: 'completed',
    scheduledAt: new Date(),
    report: {},
    aiRecommendations: { summary: 'paid' },
  });
  const path = '/api/v1/audits/' + audit._id;
  await SubscriptionModel.updateOne({ userId }, { plan: 'pro', currentPeriodEnd: new Date(0) });
  expect(
    (await api.get(path).set('Authorization', token).expect(200)).body.data.aiRecommendations,
  ).toBeUndefined();
  await api
    .post(path + '/recommendations')
    .set('Authorization', token)
    .expect(403);
  expect(generateRecommendations).not.toHaveBeenCalled();
});
test.each(['127.0.0.1', '[::1]', '169.254.169.254'])('blocks %s before HTTP', async (ip) => {
  await expect(network.safeFetch('http://' + ip)).rejects.toThrow(/unsafe IP/);
});

test('robots policy blocks disallowed paths before the network request', async () => {
  const fetched: string[] = [];
  jest.spyOn(network, 'safeFetch').mockImplementation(async (url, check) => {
    await check?.(new URL(url));
    fetched.push(url);
    return {
      statusCode: 200,
      headers: { 'content-type': 'text/html' },
      body: url.endsWith('/robots.txt')
        ? 'User-agent: *\nDisallow: /private'
        : '<a href="/private">private</a><a href="/public">open</a>',
      finalUrl: url,
      responseTimeMs: 1,
    };
  });
  const result = await crawlWebsite('https://example.org/');
  expect(result.pages).toHaveLength(2);
  expect(fetched).not.toContain('https://example.org/private');
});
test('expiry pauses the newer website before the worker can crawl', async () => {
  await site();
  const second = await site(userId, 'https://second.example.com');
  const audit = await AuditModel.create({ userId, websiteId: second._id, scheduledAt: new Date() });
  await SubscriptionModel.updateOne(
    { userId },
    { plan: 'business', currentPeriodEnd: new Date(0) },
  );
  const fetch = jest.spyOn(network, 'safeFetch').mockRejectedValue(new Error('unexpected request'));
  await Reflect.get(auditTask, 'run')(
    { auditId: String(audit._id) },
    { ctx: { run: { id: 'worker' }, attempt: { number: 1 } } },
  );
  expect(fetch).not.toHaveBeenCalled();
  expect((await WebsiteModel.findById(second._id))?.status).toBe('paused');
  expect((await AuditModel.findById(audit._id))?.status).toBe('failed');
});
test('AI failure preserves the report and releases the lease for a cached retry', async () => {
  await SubscriptionModel.updateOne(
    { userId },
    { plan: 'pro', currentPeriodEnd: new Date(Date.now() + 60000) },
  );
  const report = {
    pages: [],
    robots: { available: true },
    sitemap: { available: true },
    failedLinks: [],
  };
  const audit = await AuditModel.create({
    userId,
    websiteId: (await site())._id,
    scheduledAt: new Date(),
    status: 'completed',
    report,
  });
  const generate = jest.mocked(generateRecommendations);
  generate
    .mockRejectedValueOnce(Object.assign(new Error('private-provider-message'), { status: 429 }))
    .mockResolvedValueOnce({ summary: 'ok', recommendations: [] });
  const post = () =>
    api.post('/api/v1/audits/' + audit._id + '/recommendations').set('Authorization', token);
  const failure = await post().expect(429);
  expect(failure.body.error.code).toBe('AI_RATE_LIMITED');
  expect(failure.text).not.toContain('private-provider-message');
  expect((await AuditModel.findById(audit._id))?.toObject()).toMatchObject({
    report,
    status: 'completed',
    aiRunId: null,
  });
  await post().expect(200);
  await post().expect(200);
  expect(generate).toHaveBeenCalledTimes(2);
});
test('only admins may change regular accounts with an explicit boolean', async () => {
  const path = '/api/v1/admin/users/' + userId + '/status';
  await api.patch(path).send({ disabled: true }).expect(401);
  await api.patch(path).set('Authorization', token).send({ disabled: true }).expect(403);
  await UserModel.updateOne({ _id: userId }, { role: 'admin' });
  await api.patch(path).set('Authorization', token).send({ disabled: true }).expect(403);
  await api.patch(path).set('Authorization', token).send({ disabled: 'false' }).expect(400);
  await api
    .patch(path)
    .set('Authorization', token)
    .send({ disabled: false, role: 'admin' })
    .expect(400);
  await api
    .patch('/api/v1/admin/users/' + new mongoose.Types.ObjectId() + '/status')
    .set('Authorization', token)
    .send({ disabled: true })
    .expect(404);
});
test('suspension revokes every session and reset link, preserves history and blocks scheduling until enabled', async () => {
  await UserModel.updateOne({ _id: userId }, { role: 'admin' });
  const member = { email: 'member@example.com', password: 'member-password' };
  await api
    .post(auth + '/register')
    .send({ ...member, name: 'Member' })
    .expect(201);
  const user = await UserModel.findOne({ email: member.email }).orFail();
  const owner = String(user._id);
  const login = () => api.post(auth + '/login').send(member);
  const first = await login().expect(200);
  const second = await login().expect(200);
  const oldCookie = String(first.headers['set-cookie']).split(';')[0] ?? '';
  const access = (t: string) => api.get(auth + '/me').set('Authorization', 'Bearer ' + t);
  const reset = await createPasswordResetToken(member.email);
  expect(reset).toBeTruthy();
  const web = await site(owner);
  const scheduled = { userId: owner, websiteId: web._id };
  const pending = await AuditModel.create({ ...scheduled, scheduledAt: new Date(1) });
  const history = await AuditModel.create({
    ...scheduled,
    scheduledAt: new Date(0),
    status: 'completed',
    score: 94,
  });
  const toggle = (disabled: boolean) =>
    api
      .patch('/api/v1/admin/users/' + owner + '/status')
      .set('Authorization', token)
      .send({ disabled })
      .expect(200);
  const suspended = await toggle(true);
  expect(suspended.body.data.disabledAt).toBeTruthy();
  expect((await toggle(true)).body.data).toEqual(suspended.body.data);
  await login().expect(403);
  await access(first.body.data.accessToken).expect(401);
  await api
    .post(auth + '/refresh')
    .set('Cookie', oldCookie)
    .expect(401);
  expect(await createPasswordResetToken(member.email)).toBeNull();
  expect((await AuditModel.findById(pending._id))?.status).toBe('failed');
  await scheduleDueAudits();
  expect(await AuditModel.countDocuments({ userId: owner })).toBe(2);
  await toggle(false);
  await access(second.body.data.accessToken).expect(401);
  await api
    .post(auth + '/refresh')
    .set('Cookie', oldCookie)
    .expect(401);
  await api
    .post(auth + '/reset-password')
    .send({ token: reset?.token, newPassword: 'NewPassword123' })
    .expect(401);
  await login().expect(200);
  await scheduleDueAudits();
  expect(await AuditModel.countDocuments({ userId: owner, status: 'pending' })).toBe(1);
  expect((await AuditModel.findById(history._id))?.score).toBe(94);
});

test('edit requires ownership and rejects empty, invalid or privileged fields before fetching', async () => {
  const probe = jest.spyOn(network, 'safeFetch').mockRejectedValue(new Error('unsafe'));
  const path = sites + '/' + (await site())._id;
  await api.patch(path).send({ name: 'New' }).expect(401);
  const other = await site(String(new mongoose.Types.ObjectId()));
  await api
    .patch(sites + '/' + other._id)
    .set('Authorization', token)
    .send({ url: 'https://other.example.org' })
    .expect(404);
  for (const body of [
    {},
    { name: ' ' },
    { url: 'file:///data' },
    { url: 'https://name:pw@example.org' },
    { name: 'New', status: 'active' },
    { nextAuditAt: new Date() },
    { userId },
  ]) {
    await api.patch(path).set('Authorization', token).send(body).expect(400);
  }
  expect(probe).not.toHaveBeenCalled();
  await api
    .patch(path)
    .set('Authorization', token)
    .send({ name: 'New', url: 'http://127.0.0.1' })
    .expect(400);
  expect(probe).toHaveBeenCalledWith('http://127.0.0.1');
  expect((await WebsiteModel.findOne({ userId }))?.name).toBe('Example');
});
test('editing a paused site preserves its schedule, history and plan slots', async () => {
  const web = await site();
  web.status = 'paused';
  web.nextAuditAt = new Date(Date.now() + 86400000);
  await web.save();
  await site(userId, 'https://other.example.org');
  const audit = await AuditModel.create({
    websiteId: web._id,
    userId,
    scheduledAt: new Date(),
    status: 'completed',
    report: { websiteUrl: web.url },
  });
  const patch = (body: object) =>
    api
      .patch(sites + '/' + web._id)
      .set('Authorization', token)
      .send(body);
  const probe = jest.spyOn(network, 'safeFetch').mockImplementation(async (url) => ({
    statusCode: 200,
    body: '',
    headers: {},
    finalUrl: url,
    responseTimeMs: 1,
  }));
  await patch({ name: '  Renamed ' }).expect(200);
  expect(probe).not.toHaveBeenCalled();
  await patch({ url: 'https://other.example.org/path' }).expect(409);
  const res = await patch({ url: 'https://New.example.org/path?x=1' }).expect(200);
  expect(probe).toHaveBeenCalledWith('https://new.example.org');
  expect(res.body.data).toMatchObject({
    _id: String(web._id),
    name: 'Renamed',
    url: 'https://new.example.org',
    status: 'paused',
    nextAuditAt: web.nextAuditAt.toISOString(),
  });
  expect((await AuditModel.findById(audit._id))?.report?.websiteUrl).toBe(web.url);
});
test.each(['pending', 'running'])(
  'URL cannot redirect a %s audit when it starts during validation',
  async (status) => {
    const web = await site();
    jest.spyOn(network, 'safeFetch').mockImplementation(async (url) => {
      await AuditModel.create({ websiteId: web._id, userId, status, scheduledAt: new Date() });
      return { statusCode: 200, body: '', headers: {}, finalUrl: url, responseTimeMs: 1 };
    });
    const patch = (body: object) =>
      api
        .patch(sites + '/' + web._id)
        .set('Authorization', token)
        .send(body);
    await patch({ url: 'https://new.example.org' }).expect(409);
    const res = await patch({ name: 'Renamed' }).expect(200);
    expect(res.body.data.url).toBe(web.url);
  },
);
async function runFixture(paid: boolean) {
  if (paid)
    await SubscriptionModel.updateOne(
      { userId },
      { plan: 'pro', currentPeriodEnd: new Date(Date.now() + 600000) },
    );
  const website = await site();
  const audit = await AuditModel.create({
    websiteId: website._id,
    userId,
    scheduledAt: new Date(),
  });
  const html =
    '<html lang="en"><title>résumé</title><h1>Headline</h1><h2>Part</h2><img src="/image"></html>';
  const fetch = jest.spyOn(network, 'safeFetch').mockImplementation(async (url, check) => {
    await check?.(new URL(url));
    return {
      statusCode: 200,
      finalUrl: url,
      body: url.endsWith('robots.txt')
        ? 'User-agent: *'
        : url.endsWith('sitemap.xml')
          ? '<urlset/>'
          : html,
      headers: {},
      responseTimeMs: 2200,
    };
  });
  const payload = { auditId: String(audit._id) };
  await Reflect.get(auditTask, 'run')(payload, {
    ctx: { run: { id: 'local' }, attempt: { number: 1 } },
  });
  return {
    payload,
    website,
    fetch,
    html,
    job: () => Reflect.get(recommendationTask, 'run')(payload),
    saved: () => AuditModel.findById(audit._id).orFail(),
  };
}
test('scores use measured checks, count UTF-8 bytes, filter by site and skip free AI', async () => {
  const { saved, html, website, job } = await runFixture(false);
  const audit = await saved();
  expect(audit.status).toBe('completed');
  expect(audit.aiStatus).toBe('skipped');
  expect(audit.report).toMatchObject({
    score: 62,
    categoryScores: { security: 100, performance: 0, seo: 63, accessibility: 67 },
    pages: [{ performance: { pageSizeBytes: Buffer.byteLength(html) }, seo: { headingCount: 2 } }],
  });
  expect(audit.report?.issues).toHaveLength(5);
  expect(audit.report?.issues).toContainEqual(
    expect.objectContaining({ code: 'ALT', category: 'accessibility' }),
  );
  await job();
  expect(generateRecommendations).not.toHaveBeenCalled();
  expect(tasks.trigger).not.toHaveBeenCalled();
  await AuditModel.create({
    websiteId: website._id,
    userId: new mongoose.Types.ObjectId(),
    scheduledAt: new Date(0),
    status: 'completed',
  });
  await AuditModel.create({
    websiteId: new mongoose.Types.ObjectId(),
    userId,
    scheduledAt: new Date(1),
    status: 'completed',
  });
  const list = await api
    .get('/api/v1/audits?websiteId=' + website._id)
    .set('Authorization', token)
    .expect(200);
  expect(list.body.data).toHaveLength(1);
  await api.get('/api/v1/audits?websiteId=bad').set('Authorization', token).expect(400);
});
test('paid automatic recommendations retry independently and use only sanitized metrics', async () => {
  const { saved, job, payload, fetch } = await runFixture(true);
  expect(tasks.trigger).toHaveBeenCalledWith(
    'audit-recommendations',
    payload,
    expect.objectContaining({ idempotencyKey: 'recommendations-' + payload.auditId }),
  );
  const before = await saved();
  fetch.mockClear();
  const ai = jest.mocked(generateRecommendations);
  ai.mockRejectedValueOnce({ status: 429 }).mockResolvedValueOnce({
    summary: 'Check labels',
    recommendations: [],
  });
  await expect(job()).rejects.toThrow('AI_RATE_LIMITED');
  expect((await saved()).status).toBe('completed');
  await job();
  await job();
  expect(ai).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(ai.mock.calls[0])).not.toMatch(/résumé|example.org|Headline/);
  expect(fetch).not.toHaveBeenCalled();
  const after = await saved();
  expect(after.report).toEqual(before.report);
  expect(after.aiStatus).toBe('completed');
  expect(after.aiRecommendations?.summary).toBe('Check labels');
});
test('cron recovers an undispatched AI task and a downgrade blocks generation', async () => {
  jest.mocked(tasks.trigger).mockRejectedValueOnce(new Error('offline'));
  const { job, saved } = await runFixture(true);
  await reconcileRecommendations();
  expect(tasks.trigger).toHaveBeenCalledTimes(2);
  await downgradeToFree(userId);
  await job();
  expect(generateRecommendations).not.toHaveBeenCalled();
  expect((await saved()).aiStatus).toBe('skipped');
});
test('terminal recommendation failure leaves the completed report available for manual retry', async () => {
  const { saved, job } = await runFixture(true);
  jest.mocked(generateRecommendations).mockRejectedValueOnce({ status: 403 });
  await job();
  const result = await saved();
  expect(result.status).toBe('completed');
  expect(result.aiStatus).toBe('failed');
  expect(result.report).toBeTruthy();
});
