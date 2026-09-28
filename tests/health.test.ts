import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

describe('health endpoint', () => {
  beforeAll(() => {
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ?? 'postgresql://zuno:zuno@localhost:5432/zuno_test';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
  });

  it('reports that the API process is healthy', async () => {
    const { app } = await import('../src/app');
    const response = await request(app).get('/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});
