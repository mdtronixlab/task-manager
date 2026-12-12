// Runs after every migration (`npm run db:seed` in apps/api; the Docker
// entrypoint runs it on every container start). Idempotent — safe to
// re-run; it only fills in what's missing.
//
// Multi-organization: the multi_organization migration always creates the
// first organization (ORG_000001 — existing data, or a fresh install's
// first org). This seeds that org's starter settings/categories/
// departments and bootstraps its first Super Admin. Other orgs get their
// starter data when created (services/organizationService.js).

import 'dotenv/config';
import { rawPrisma } from '../src/db.js';
import { runWithOrg } from '../src/lib/tenant.js';
import { seedOrganizationDefaults, ensureMember } from '../src/services/organizationService.js';

const FIRST_ORG_ID = 'ORG_000001';

async function main() {
  const org = await rawPrisma.organization.findUnique({ where: { orgId: FIRST_ORG_ID } });
  if (!org) {
    console.log(`Organization ${FIRST_ORG_ID} not found — run migrations first.`);
    return;
  }

  await runWithOrg(org.orgId, async () => {
    await seedOrganizationDefaults({ applicationName: org.name });

    const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
    if (email) {
      const before = await rawPrisma.user.count({ where: { orgId: org.orgId, email: email.trim().toLowerCase() } });
      await ensureMember(email, { name: process.env.BOOTSTRAP_ADMIN_NAME || 'Super Admin' });
      if (before === 0) console.log(`Bootstrapped Super Admin: ${email.trim().toLowerCase()}`);
    }
  });

  console.log('Database seeded.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await rawPrisma.$disconnect();
  });
