import request from 'supertest';
import { createApp } from '../src/app';
import { healthRepository } from '../src/modules/health/health.repository';

const app = createApp();

describe('GET /api/v1/health', () => {
  it('returns health status with consistent response format and request ID', async () => {
    jest.spyOn(healthRepository, 'getDatabaseStatus').mockReturnValue('connected');

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body).toMatchObject({
      success: true,
      message: 'Service is healthy',
      data: {
        status: 'ok',
        service: 'flowpilot-api',
        environment: 'test',
        database: {
          status: 'connected',
        },
      },
    });
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
    expect(typeof res.body.data.timestamp).toBe('string');
  });

  it('reports degraded status when database is disconnected', async () => {
    jest.spyOn(healthRepository, 'getDatabaseStatus').mockReturnValue('disconnected');

    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      success: true,
      message: 'Service is degraded',
      data: {
        status: 'degraded',
        database: {
          status: 'disconnected',
        },
      },
    });
  });

  it('propagates incoming X-Request-Id header', async () => {
    const customRequestId = 'req-health-check-123';

    const res = await request(app).get('/api/v1/health').set('X-Request-Id', customRequestId);

    expect(res.status).toBe(200);
    expect(res.headers['x-request-id']).toBe(customRequestId);
  });
});

describe('Error handling', () => {
  it('returns 404 with consistent error format for unknown routes', async () => {
    const res = await request(app).get('/api/v1/unknown-route');

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Route GET /api/v1/unknown-route not found',
      },
    });
    expect(res.body.error.requestId).toBeDefined();
  });

  it('returns 400 for malformed JSON request bodies', async () => {
    const res = await request(app)
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"invalid": ');

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      success: false,
      error: {
        code: 'INVALID_JSON',
        message: 'Request body contains invalid JSON',
      },
    });
    expect(res.body.error.requestId).toBeDefined();
  });
});
