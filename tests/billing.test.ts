import { createHmac } from 'node:crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { razorpay } from '../src/config/razorpay';
import { PaymentModel } from '../src/modules/subscription/models/payment.model';
import { SubscriptionModel } from '../src/modules/subscription/models/subscription.model';
import { WebsiteModel } from '../src/modules/website/models/website.model';

jest.setTimeout(120000);
const api = request(createApp());
const base = '/api/v1/subscriptions';
let db: MongoMemoryReplSet;
let token: string;
let sequence = 0;
beforeAll(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri());
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const credentials = { email: 'billing@example.org', password: 'password123' };
  await api
    .post('/api/v1/auth/register')
    .send({ ...credentials, name: 'Customer' })
    .expect(201);
  const login = await api.post('/api/v1/auth/login').send(credentials).expect(200);
  token = 'Bearer ' + login.body.data.accessToken;
  const create = razorpay.orders.create;
  if (!jest.isMockFunction(create)) throw new Error('Razorpay must be mocked');
  create.mockImplementation(async () => ({ id: 'order_' + ++sequence }));
});
afterAll(async () => {
  await mongoose.disconnect();
  await db?.stop();
});
beforeEach(async () => {
  await PaymentModel.deleteMany({});
  await WebsiteModel.deleteMany({});
  await SubscriptionModel.updateOne(
    {},
    {
      $set: { plan: 'free', status: 'active', currentPeriodEnd: null, checkoutRevision: 0 },
      $unset: { appliedRevision: 1, cancelledAt: 1 },
    },
  );
});
type Order = { orderId: string; amount: number; currency: string };
async function checkout(plan = 'pro'): Promise<Order> {
  const res = await api
    .post(base + '/checkout')
    .set('Authorization', token)
    .send({ plan })
    .expect(201);
  return res.body.data;
}
function send(
  body: string,
  signature = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(body).digest('hex'),
) {
  return api
    .post(base + '/webhook')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', signature)
    .send(body);
}
function payload(o: Order, status = 'captured', event = 'payment.' + status) {
  return JSON.stringify(
    {
      event,
      payload: {
        payment: {
          entity: {
            order_id: o.orderId,
            id: 'pay_' + o.orderId + status,
            amount: o.amount,
            currency: o.currency,
            status,
          },
        },
      },
    },
    null,
    2,
  );
}
const payment = (o: Order) => PaymentModel.findOne({ razorpayOrderId: o.orderId }).orFail();
const current = () => SubscriptionModel.findOne().orFail();

test('rejects tampering, malformed payload, inconsistent status and mismatched money', async () => {
  const o = await checkout();
  expect(o.amount).toBe(49900);
  await send(payload(o), '0'.repeat(64)).expect(401);
  await send('{').expect(400);
  await send(payload(o, 'failed', 'payment.captured')).expect(400);
  await send(payload({ ...o, amount: 1 })).expect(400);
  await send(payload({ ...o, currency: 'USD' }, 'failed')).expect(400);
  await send(payload({ ...o, orderId: 'unknown' })).expect(200);
  await send(JSON.stringify({ event: 'payment.authorized' })).expect(200);
  expect((await payment(o)).status).toBe('pending');
  expect((await current()).plan).toBe('free');
});
test('failed retries can recover and concurrent duplicate captures grant exactly one period', async () => {
  const o = await checkout();
  await send(payload(o, 'failed')).expect(200);
  await send(payload(o, 'failed')).expect(200);
  expect((await payment(o)).status).toBe('failed');
  expect((await current()).plan).toBe('free');
  await Promise.all([send(payload(o)).expect(200), send(payload(o)).expect(200)]);
  const sub = await current();
  expect(sub.plan).toBe('pro');
  expect(Number(sub.currentPeriodEnd) - Number(sub.currentPeriodStart)).toBe(30 * 86400000);
  await send(payload(o, 'failed')).expect(200);
  await send(payload(o)).expect(200);
  expect((await payment(o)).status).toBe('paid');
  expect((await current()).currentPeriodEnd).toEqual(sub.currentPeriodEnd);
});
test('failed changes preserve paid access and late captures cannot override a newer paid plan', async () => {
  const pro = await checkout();
  await send(payload(pro)).expect(200);
  const old = await checkout('business');
  await send(payload(old, 'failed')).expect(200);
  expect((await current()).plan).toBe('pro');
  const business = await checkout('business');
  await send(payload(business)).expect(200);
  expect((await current()).plan).toBe('business');
  const next = await checkout('pro');
  await send(payload(next)).expect(200);
  await send(payload(old)).expect(200);
  expect((await current()).plan).toBe('pro');
  expect((await payment(old)).needsReview).toBe(true);
});
test('cancellation pauses excess sites, fences in-flight orders and permits later checkout', async () => {
  const o = await checkout('business');
  await send(payload(o)).expect(200);
  const { userId } = await current();
  await WebsiteModel.create(
    ['a', 'b'].map((name) => ({ name, userId, url: 'https://' + name + '.example.org' })),
  );
  const outstanding = await checkout();
  await api.post(base + '/downgrade').expect(401);
  await api
    .post(base + '/downgrade')
    .set('Authorization', token)
    .expect(200);
  const cancelled = await current();
  expect(cancelled.cancelledAt).toBeInstanceOf(Date);
  expect(await WebsiteModel.countDocuments({ status: 'paused' })).toBe(1);
  await send(payload(o)).expect(200);
  await send(payload(outstanding)).expect(200);
  expect((await current()).plan).toBe('free');
  expect((await payment(outstanding)).needsReview).toBe(true);
  await send(payload(await checkout())).expect(200);
  expect((await current()).plan).toBe('pro');
  expect((await current()).cancelledAt).toBeNull();
});
