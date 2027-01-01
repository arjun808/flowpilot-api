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
    .mockRejectedValueOnce(new Error('service unavailable'))
    .mockResolvedValueOnce({ summary: 'ok', recommendations: [] });
  const post = () =>
    api.post('/api/v1/audits/' + audit._id + '/recommendations').set('Authorization', token);
  await post().expect(502);
  expect((await AuditModel.findById(audit._id))?.toObject()).toMatchObject({
    report,
    status: 'completed',
    aiRunId: null,
  });
  await post().expect(200);
  await post().expect(200);
  expect(generate).toHaveBeenCalledTimes(2);
});
