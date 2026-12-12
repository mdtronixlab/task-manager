// Background jobs (the reminder schedulers) aren't tied to a request, so
// they have no org context of their own. forEachActiveOrg runs a job once
// per active organization, inside that org's context (lib/tenant.js), so
// each org's own timezone, schedule and members are used. One org's
// failure is logged and doesn't stop the others.

import { rawPrisma } from '../db.js';
import { runWithOrg } from './tenant.js';

/** @param {(org: object) => Promise<void>} fn @param {string} label for error logs */
export async function forEachActiveOrg(fn, label = 'job') {
  const orgs = await rawPrisma.organization.findMany({ where: { active: true }, orderBy: { id: 'asc' } });
  for (const org of orgs) {
    try {
      await runWithOrg(org.orgId, () => fn(org));
    } catch (err) {
      console.error(`[${label}] failed for ${org.orgId}:`, err);
    }
  }
}
