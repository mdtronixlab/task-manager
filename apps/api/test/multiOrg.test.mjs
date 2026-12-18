// Multi-organization isolation smoke test. Runs the real Express app
// against a DISPOSABLE copy of a database (it creates a second org and
// writes to it), with Firebase sign-in stubbed so `Bearer <email>` signs in
// as that email. Expects the existing users from a copy of the live data
// (SA1/STAFF1 below) — adjust those two emails for other data.
//
//   cp prisma/dev.db /tmp/otm-test.db
//   DATABASE_URL=file:/tmp/otm-test.db npx prisma migrate deploy
//   DATABASE_URL=file:/tmp/otm-test.db BOOTSTRAP_ADMIN_EMAIL=mdtronix.lab@gmail.com npm run test:multi-org

import { test, mock, before, after } from 'node:test';
import assert from 'node:assert/strict';

mock.module('firebase-admin/app', { namedExports: { getApps: () => [1], initializeApp() {}, applicationDefault() {} } });
mock.module('firebase-admin/auth', {
  namedExports: { getAuth: () => ({ verifyIdToken: async (t) => ({ email: t, name: undefined }) }) },
});

const API = new URL('..', import.meta.url).href.replace(/\/$/, '');
const { createApp } = await import(`${API}/src/app.js`);
const { rawPrisma } = await import(`${API}/src/db.js`);
const { prisma } = await import(`${API}/src/db.js`);

let server, base;
before(async () => {
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(async () => { server.close(); await rawPrisma.$disconnect(); });

async function call(method, path, { as, org, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (as) headers.Authorization = `Bearer ${as}`;
  if (org) headers['X-Org-Id'] = org;
  const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

const SA1 = 'mdtronix.lab@gmail.com'; // super admin, org 1, platform admin via env
const STAFF1 = 'mrunmay9776@gmail.com';
const SA2 = 'boss@org2.test';
let org2;

test('existing user signs in to the first org with no header', async () => {
  const r = await call('GET', '/users/me', { as: STAFF1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.organization.orgId, 'ORG_000001');
  assert.equal(r.json.data.isPlatformAdmin, false);
});

test('existing tasks still visible to org 1 super admin', async () => {
  const r = await call('GET', '/tasks?range=thisMonth', { as: SA1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('non platform admin cannot create orgs', async () => {
  const r = await call('POST', '/organizations', { as: STAFF1, body: { name: 'X', superAdminEmail: 'a@b.co' } });
  assert.equal(r.status, 403);
});

test('platform admin creates org 2 and is added to it', async () => {
  const r = await call('POST', '/organizations', { as: SA1, body: { name: 'Second Co', superAdminEmail: SA2, addMe: true } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  org2 = r.json.data.orgId;
  assert.equal(r.json.data.slug, 'second-co');
  const list = await call('GET', '/organizations', { as: SA1 });
  assert.equal(list.json.data.length, 2);
  const me = await call('GET', '/users/me', { as: SA1 });
  assert.equal(me.json.data.memberships.length, 2);
  assert.equal(me.json.data.isPlatformAdmin, true);
});

test('org 2 starts empty with its own defaults', async () => {
  const users = await call('GET', '/users', { as: SA2 });
  assert.equal(users.status, 200, JSON.stringify(users.json));
  assert.deepEqual(users.json.data.map((u) => u.email).sort(), [SA1, SA2].sort());
  const cats = await call('GET', '/categories', { as: SA2 });
  assert.equal(cats.json.data.length, 4);
  const pub = await call('GET', `/settings/public?org=${org2}`);
  assert.equal(pub.json.data.applicationName, 'Second Co');
});

test('org 2 cannot see or touch org 1 data', async () => {
  const t1 = await rawPrisma.task.findFirst({ where: { orgId: 'ORG_000001', deletedAt: null } });
  const tasks = await call('GET', '/tasks?range=thisMonth', { as: SA2 });
  assert.equal(tasks.json.data.tasks ? tasks.json.data.tasks.length : tasks.json.data.length, 0);
  const patch = await call('PATCH', `/tasks/${t1.taskId}`, { as: SA2, body: { title: 'hacked' } });
  assert.equal(patch.status, 404, JSON.stringify(patch.json));
  const del = await call('DELETE', `/tasks/${t1.taskId}`, { as: SA2 });
  assert.equal(del.status, 404);
  const u1 = await call('PATCH', `/users/USR_000001`, { as: SA2, body: { role: 'ADMIN' } });
  assert.equal(u1.status, 404, JSON.stringify(u1.json));
  const logs = await call('GET', '/activity-logs', { as: SA2 });
  assert.ok(logs.json.data.every((l) => !l.taskId || !l.taskId.startsWith('TSK_0000')) || logs.json.data.length === 0);
  const rep = await call('GET', '/reports/summary?range=thisMonth', { as: SA2 });
  assert.ok(rep.status === 200 || rep.status === 404, JSON.stringify(rep.json));
  const after = await rawPrisma.task.findUnique({ where: { taskId: t1.taskId } });
  assert.equal(after.title, t1.title);
});

test('staff of org 1 is refused in org 2', async () => {
  const r = await call('GET', '/tasks', { as: STAFF1, org: org2 });
  assert.equal(r.status, 403);
});

test('platform admin switches to org 2 and creates a task there', async () => {
  const cats = await call('GET', '/categories', { as: SA1, org: org2 });
  const r = await call('POST', '/tasks', { as: SA1, org: org2, body: { title: 'Org2 task', categoryId: cats.json.data[0].categoryId } });
  assert.ok(r.status < 300, JSON.stringify(r.json));
  const t = await rawPrisma.task.findUnique({ where: { taskId: r.json.data.taskId } });
  assert.equal(t.orgId, org2);
  const inOrg1 = await call('GET', '/tasks?range=today', { as: SA1 });
  const list = inOrg1.json.data.tasks || inOrg1.json.data;
  assert.ok(!list.some((x) => x.taskId === t.taskId));
});

test('org 1 category cannot be used in org 2', async () => {
  const c1 = await rawPrisma.category.findFirst({ where: { orgId: 'ORG_000001' } });
  const r = await call('POST', '/tasks', { as: SA2, body: { title: 'x', categoryId: c1.categoryId } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
});

test('same email added to org 2 by its super admin', async () => {
  const r = await call('POST', '/users', { as: SA2, body: { name: 'Mrun', email: STAFF1, role: 'STAFF' } });
  assert.ok(r.status < 300, JSON.stringify(r.json));
  const me = await call('GET', '/users/me', { as: STAFF1, org: org2 });
  assert.equal(me.json.data.organization.orgId, org2);
  assert.equal(me.json.data.memberships.length, 2);
});

test('platform admin renames org 2 and changes its short name', async () => {
  const r = await call('PATCH', `/organizations/${org2}`, { as: SA1, body: { name: 'Renamed Co', slug: 'renamed-co' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.name, 'Renamed Co');
  assert.equal(r.json.data.slug, 'renamed-co');
  const pub = await call('GET', `/settings/public?org=${org2}`);
  assert.equal(pub.json.data.applicationName, 'Renamed Co');
});

test('a short name already used by another org is refused', async () => {
  const org1 = await rawPrisma.organization.findUnique({ where: { orgId: 'ORG_000001' } });
  const r = await call('PATCH', `/organizations/${org2}`, { as: SA1, body: { slug: org1.slug } });
  assert.equal(r.status, 400, JSON.stringify(r.json));
});

test('addSuperAdminEmail adds a new Super Admin and promotes an existing member', async () => {
  const fresh = 'newboss@org2.test';
  const r = await call('PATCH', `/organizations/${org2}`, { as: SA1, body: { addSuperAdminEmail: fresh } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.superAdmins.some((a) => a.email === fresh));
  const added = await rawPrisma.user.findFirst({ where: { orgId: org2, email: fresh } });
  assert.equal(added.role, 'SUPER_ADMIN');

  const r2 = await call('PATCH', `/organizations/${org2}`, { as: SA1, body: { addSuperAdminEmail: STAFF1 } });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  const promoted = await rawPrisma.user.findFirst({ where: { orgId: org2, email: STAFF1 } });
  assert.equal(promoted.role, 'SUPER_ADMIN');
  assert.equal(promoted.active, true);
  const inOrg1 = await rawPrisma.user.findFirst({ where: { orgId: 'ORG_000001', email: STAFF1 } });
  assert.notEqual(inOrg1.role, 'SUPER_ADMIN');
});

test('deactivated org refuses sign-in', async () => {
  await call('PATCH', `/organizations/${org2}`, { as: SA1, body: { active: false } });
  const r = await call('GET', '/users/me', { as: SA2, org: org2 });
  assert.equal(r.status, 403);
  const r2 = await call('GET', '/users/me', { as: SA2 });
  assert.equal(r2.status, 403);
});

test('unscoped tenant query throws', async () => {
  await assert.rejects(() => prisma.task.findMany(), /without an organization context/);
});

test('schedulers run per org without throwing', async () => {
  const { forEachActiveOrg } = await import(`${API}/src/lib/orgs.js`);
  const { getWhatsAppScheduleSettings } = await import(`${API}/src/services/whatsappSettingsService.js`);
  const { today } = await import(`${API}/src/lib/time.js`);
  const seen = [];
  await forEachActiveOrg(async (org) => { seen.push([org.orgId, await today(), (await getWhatsAppScheduleSettings()).taskReminderSchedules.length]); });
  assert.ok(seen.length >= 1);
});
