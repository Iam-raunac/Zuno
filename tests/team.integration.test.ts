import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let app: typeof import('../src/app').app;
let prisma: typeof import('../src/prisma').prisma;
const context = randomUUID();
const password = 'test-only-password-42';
const users: string[] = [];
const workspaces: string[] = [];

beforeAll(async () => {
  if (!process.env.TEST_DATABASE_URL || new URL(process.env.TEST_DATABASE_URL).pathname !== '/zuno_test') {
    throw new Error('Use a dedicated zuno_test database via TEST_DATABASE_URL.');
  }
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.JWT_ACCESS_SECRET = 'integration-access-secret-only';
  process.env.JWT_REFRESH_SECRET = 'integration-refresh-secret-only';
  ({ app } = await import('../src/app'));
  ({ prisma } = await import('../src/prisma'));
});
afterAll(async () => {
  if (!prisma) return;
  try {
    await prisma.workspace.deleteMany({ where: { id: { in: workspaces } } });
    await prisma.user.deleteMany({ where: { id: { in: users } } });
  } finally {
    await prisma.$disconnect();
    (await import('../src/middleware/rateLimit')).closeRateLimiter();
  }
});
async function account(name: string) {
  const email = `${name}-${context}@example.test`;
  const agent = request.agent(app);
  const signedUp = await agent.post('/api/signup').send({ email, password }).expect(201);
  users.push(signedUp.body.id);
  const login = await agent.post('/api/login').send({ email, password }).expect(200);
  return { email, agent, auth: 'Bearer ' + login.body.accessToken, id: signedUp.body.id };
}
describe('real API and PostgreSQL', () => {
  it('scopes membership, validates invites, enforces roles, audits changes and removes access', async () => {
    const owner = await account('owner');
    const member = await account('member');
    const other = await account('other');
    const created = await owner.agent.post('/api/workspaces').set('Authorization', owner.auth).send({ name: 'Test Operations' }).expect(201);
    const id: string = created.body.workspace.id;
    workspaces.push(id);
    const base = '/api/workspaces/' + id;
    await other.agent.get(base + '/members').set('Authorization', other.auth).expect(403);
    const invite = await owner.agent.post(base + '/invitations').set('Authorization', owner.auth).send({ email: member.email, role: 'VIEWER' }).expect(201);
    const invitationToken = invite.body.token;
    expect(invite.body.invitation.tokenHash).toBeUndefined();
    await other.agent.post('/api/invitations/accept').set('Authorization', other.auth).send({ token: invitationToken }).expect(403);
    await member.agent.post('/api/invitations/accept').set('Authorization', member.auth).send({ token: invitationToken }).expect(201);
    await member.agent.post('/api/invitations/accept').set('Authorization', member.auth).send({ token: invitationToken }).expect(404);
    await member.agent.patch(base).set('Authorization', member.auth).send({ name: 'New name' }).expect(403);
    await member.agent.get(base + '/activity').set('Authorization', member.auth).expect(403);
    const directory = await member.agent.get(base + '/members').set('Authorization', member.auth).expect(200);
    const memberId = directory.body.members.find((m: { user: { id: string } }) => m.user.id === member.id).membershipId;
    await owner.agent.patch(base + '/members/' + memberId).set('Authorization', owner.auth).send({ role: 'ADMIN' }).expect(204);
    await member.agent.post(base + '/invitations').set('Authorization', member.auth).send({ email: other.email, role: 'ADMIN' }).expect(403);
    const revoke = await owner.agent.post(base + '/invitations').set('Authorization', owner.auth).send({ email: other.email, role: 'MEMBER' }).expect(201);
    await owner.agent.delete(base + '/invitations/' + revoke.body.invitation.id).set('Authorization', owner.auth).expect(204);
    await other.agent.post('/api/invitations/accept').set('Authorization', other.auth).send({ token: revoke.body.token }).expect(404);
    await owner.agent.delete(base + '/members/' + memberId).set('Authorization', owner.auth).expect(204);
    await member.agent.get(base + '/members').set('Authorization', member.auth).expect(403);
    const audit = await owner.agent.get(base + '/activity').set('Authorization', owner.auth).expect(200);
    expect(audit.body.events.map((e: {action: string}) => e.action)).toEqual(expect.arrayContaining([
      'INVITE_CREATED', 'INVITE_ACCEPTED', 'ROLE_CHANGED', 'INVITE_REVOKED', 'MEMBER_REMOVED',
    ]));
  });
  it('refreshes and signs out the current session', async () => {
    const { agent } = await account('refresh');
    const rotation = await agent.post('/api/refresh').expect(200);
    await agent.get('/api/me').set('Authorization', 'Bearer ' + rotation.body.accessToken).expect(200);
    await agent.post('/api/logout').expect(204);
    await agent.post('/api/refresh').expect(401);
  });
  it.runIf(Boolean(process.env.REDIS_URL))('rejects excess login requests through Redis', async () => {
    // Invalid JSON fields reach the limiter without spending time on password hashing.
    let limited = false;
    for (let n = 0; n < 45 && !limited; n++) {
      const response = await request(app).post('/api/login').send({});
      if (response.status === 429) {
        expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
        limited = true;
      } else {
        expect(response.status).toBe(400);
      }
    }
    expect(limited).toBe(true);
  });
});
