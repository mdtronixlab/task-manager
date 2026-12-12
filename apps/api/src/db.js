// Single Prisma client instance for the whole process (rules.md §34 — a
// central data-access layer rather than ad-hoc connections everywhere).
//
// `prisma` is org-scoped (lib/tenant.js): every query on a tenant model is
// limited to the current organization. `rawPrisma` is the unscoped base
// client, for the few deliberately cross-org operations only.

import { PrismaClient, Prisma } from '@prisma/client';
import { tenantExtension } from './lib/tenant.js';

export const rawPrisma = new PrismaClient();

export const prisma = rawPrisma.$extends(tenantExtension(Prisma));
