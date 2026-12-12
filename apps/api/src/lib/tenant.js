// Multi-organization isolation. The current request's (or scheduler
// tick's) organization lives in an AsyncLocalStorage context, and db.js's
// `prisma` client is extended so every query on a tenant-owned model gets
// `orgId` injected automatically from that context:
//   - reads/updates/deletes: `where.orgId` is forced to the current org
//   - creates/upserts: `data.orgId` is set to the current org
// A tenant query with no org context throws instead of silently reading
// every organization's rows, so a code path that forgets to set the org
// fails loudly. Cross-org work (sign-in lookup by email, the platform
// admin's Organizations page, backups) uses `rawPrisma` explicitly.

import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();

// Prisma model names (not table names) that carry an orgId column.
export const TENANT_MODELS = new Set([
  'User',
  'AdminTaskVisibility',
  'Task',
  'Category',
  'Department',
  'ActivityLog',
  'Setting',
  'PushSubscription',
  'WhatsAppMessageLog',
]);

const WHERE_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
  'update',
  'updateMany',
  'delete',
  'deleteMany',
]);

/** Runs `fn` with `orgId` as the current organization. */
export function runWithOrg(orgId, fn) {
  if (!orgId) throw new Error('runWithOrg requires an orgId');
  return store.run({ orgId }, fn);
}

/** @return {string|null} The current organization's orgId, or null outside any org context. */
export function currentOrgId() {
  return store.getStore()?.orgId || null;
}

/** Like currentOrgId(), but throws when there is no org context. */
export function requireOrgId() {
  const orgId = currentOrgId();
  if (!orgId) throw new Error('No organization context for a tenant-scoped operation.');
  return orgId;
}

function withOrgData(data, orgId) {
  if (Array.isArray(data)) return data.map((d) => withOrgData(d, orgId));
  if (data && data.orgId && data.orgId !== orgId) {
    throw new Error(`Refusing to write orgId ${data.orgId} from org context ${orgId}.`);
  }
  return { ...data, orgId };
}

/** Prisma client extension enforcing the rules described above. */
export function tenantExtension(Prisma) {
  return Prisma.defineExtension({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) return query(args);

          const orgId = currentOrgId();
          if (!orgId) {
            throw new Error(`Tenant query ${model}.${operation} ran without an organization context.`);
          }

          const next = { ...(args || {}) };
          if (WHERE_OPS.has(operation)) {
            next.where = { ...(next.where || {}), orgId };
          } else if (operation === 'create') {
            next.data = withOrgData(next.data, orgId);
          } else if (operation === 'createMany' || operation === 'createManyAndReturn') {
            next.data = withOrgData(next.data, orgId);
          } else if (operation === 'upsert') {
            next.where = { ...(next.where || {}), orgId };
            next.create = withOrgData(next.create, orgId);
          }
          return query(next);
        },
      },
    },
  });
}
