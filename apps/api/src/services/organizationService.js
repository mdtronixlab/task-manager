// Organizations (multi-tenancy) — platform-admin management, plus the
// per-org starter data every new org gets. Cross-org by nature, so the
// organization table itself is read/written with rawPrisma; anything
// *inside* an org runs under runWithOrg so it's scoped like a request.

import { prisma, rawPrisma } from '../db.js';
import { runWithOrg } from '../lib/tenant.js';
import { generateOrganizationId, generateUserId, generateCategoryId, generateDepartmentId } from '../lib/ids.js';
import { requireString } from '../lib/validate.js';
import { ValidationError, NotFound } from '../lib/errors.js';
import { ROLES } from '../config.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

const DEFAULT_CATEGORIES = [
  { name: 'General', description: 'General tasks' },
  { name: 'Technical', description: 'Technical work' },
  { name: 'Administrative', description: 'Administrative work' },
  { name: 'Meeting', description: 'Meetings and calls' },
];

const DEFAULT_DEPARTMENTS = [
  { name: 'General', description: 'Unassigned / general' },
  { name: 'Technical', description: 'Technical department' },
  { name: 'Administrative', description: 'Administrative department' },
];

function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'org';
}

/**
 * Idempotent starter data for the org in the current context (call inside
 * runWithOrg): default settings, categories and departments. Only fills in
 * what's missing — used by both seed.js (every API start) and createOrganization.
 */
export async function seedOrganizationDefaults({ applicationName, timezone = DEFAULT_TIMEZONE } = {}) {
  const settings = [
    { key: 'APPLICATION_NAME', value: applicationName || 'Organisation Task Manager', description: 'Application display name' },
    // Hardcoded India default — see the original seed.js note: a bare
    // Docker container's own timezone is UTC, which pushed every reminder
    // hours off. Editable per org.
    { key: 'TIMEZONE', value: timezone, description: 'Organisation default timezone (IANA name)' },
  ];
  for (const setting of settings) {
    const existing = await prisma.setting.findFirst({ where: { key: setting.key } });
    if (!existing) await prisma.setting.create({ data: setting });
  }

  for (const category of DEFAULT_CATEGORIES) {
    const existing = await prisma.category.findFirst({ where: { name: category.name } });
    if (!existing) await prisma.category.create({ data: { categoryId: await generateCategoryId(), ...category } });
  }

  for (const department of DEFAULT_DEPARTMENTS) {
    const existing = await prisma.department.findFirst({ where: { name: department.name } });
    if (!existing) {
      await prisma.department.create({ data: { departmentId: await generateDepartmentId(), ...department } });
    }
  }
}

/** Adds `email` as a member of the current-context org with `role`, unless already a member. */
export async function ensureMember(email, { name, role = ROLES.SUPER_ADMIN } = {}) {
  const normalized = String(email).trim().toLowerCase();
  const existing = await prisma.user.findFirst({ where: { email: normalized } });
  if (existing) return existing;

  // Reuse their name/avatar from another org if they're already known.
  const known = await rawPrisma.user.findFirst({ where: { email: normalized } });
  return prisma.user.create({
    data: {
      userId: await generateUserId(),
      name: name || known?.name || normalized.split('@')[0],
      avatar: known?.avatar || null,
      email: normalized,
      role,
      active: true,
    },
  });
}

async function shapeOrganization(org) {
  const [memberCount, superAdmins] = await Promise.all([
    rawPrisma.user.count({ where: { orgId: org.orgId, active: true } }),
    rawPrisma.user.findMany({
      where: { orgId: org.orgId, role: ROLES.SUPER_ADMIN, active: true },
      select: { email: true, name: true },
    }),
  ]);
  return {
    orgId: org.orgId,
    name: org.name,
    slug: org.slug,
    active: org.active,
    createdAt: org.createdAt,
    memberCount,
    superAdmins,
  };
}

/** Every organization, oldest first. Platform admin only. */
export async function listOrganizations() {
  const orgs = await rawPrisma.organization.findMany({ orderBy: { id: 'asc' } });
  return Promise.all(orgs.map(shapeOrganization));
}

/**
 * Creates an organization with its starter data and first Super Admin.
 * @param {string} platformAdminEmail Who's creating it (added as a Super
 *   Admin too when `addMe` is true, so they can open the new org).
 * @param {{name: string, slug?: string, timezone?: string, superAdminEmail: string, superAdminName?: string, addMe?: boolean}} data
 */
export async function createOrganization(platformAdminEmail, data = {}) {
  const name = requireString(data.name, 'Organization name', 100);
  const slug = data.slug ? String(data.slug).trim().toLowerCase() : slugify(name);
  if (!SLUG_PATTERN.test(slug)) {
    throw ValidationError('Short name may only use lowercase letters, numbers and dashes.');
  }
  if (await rawPrisma.organization.findUnique({ where: { slug } })) {
    throw ValidationError(`The short name "${slug}" is already taken.`);
  }

  const superAdminEmail = String(requireString(data.superAdminEmail, 'Super Admin email', 200)).trim().toLowerCase();
  if (!EMAIL_PATTERN.test(superAdminEmail)) throw ValidationError('Enter a valid Super Admin email address.');

  let timezone = DEFAULT_TIMEZONE;
  if (data.timezone) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: data.timezone });
      timezone = data.timezone;
    } catch {
      throw ValidationError(`"${data.timezone}" is not a valid timezone.`);
    }
  }

  const org = await rawPrisma.organization.create({
    data: { orgId: await generateOrganizationId(), name, slug, active: true },
  });

  await runWithOrg(org.orgId, async () => {
    await seedOrganizationDefaults({ applicationName: name, timezone });
    await ensureMember(superAdminEmail, { name: data.superAdminName, role: ROLES.SUPER_ADMIN });
    if (data.addMe && platformAdminEmail && platformAdminEmail !== superAdminEmail) {
      await ensureMember(platformAdminEmail, { role: ROLES.SUPER_ADMIN });
    }
  });

  console.log(`[organizationService] ${platformAdminEmail} created organization ${org.orgId} (${slug}).`);
  return shapeOrganization(org);
}

/**
 * Edits an organization: renames it (its APPLICATION_NAME setting follows,
 * so the header and branding show the new name), changes its short name,
 * (de)activates it, or adds a Super Admin. A deactivated org's members
 * can't sign in to it and its reminders stop; nothing is deleted.
 * @param {{name?: string, slug?: string, active?: boolean, addSuperAdminEmail?: string}} data
 */
export async function updateOrganization(platformAdminEmail, orgId, data = {}) {
  const org = await rawPrisma.organization.findUnique({ where: { orgId: String(orgId) } });
  if (!org) throw NotFound('Organization not found.');

  const updates = {};
  if (data.name !== undefined) {
    const name = requireString(data.name, 'Organization name', 100).trim();
    if (name !== org.name) updates.name = name;
  }
  if (data.slug !== undefined) {
    const slug = String(data.slug).trim().toLowerCase();
    if (!SLUG_PATTERN.test(slug)) {
      throw ValidationError('Short name may only use lowercase letters, numbers and dashes.');
    }
    if (slug !== org.slug) {
      const taken = await rawPrisma.organization.findUnique({ where: { slug } });
      if (taken && taken.orgId !== org.orgId) throw ValidationError(`The short name "${slug}" is already taken.`);
      updates.slug = slug;
    }
  }
  if (data.active !== undefined) updates.active = Boolean(data.active);

  let addSuperAdminEmail = null;
  if (data.addSuperAdminEmail !== undefined && data.addSuperAdminEmail !== null && String(data.addSuperAdminEmail).trim()) {
    addSuperAdminEmail = String(data.addSuperAdminEmail).trim().toLowerCase();
    if (!EMAIL_PATTERN.test(addSuperAdminEmail)) throw ValidationError('Enter a valid Super Admin email address.');
  }

  const updated = Object.keys(updates).length
    ? await rawPrisma.organization.update({ where: { orgId: org.orgId }, data: updates })
    : org;

  if (updates.name || addSuperAdminEmail) {
    await runWithOrg(org.orgId, async () => {
      if (updates.name) {
        await prisma.setting.upsert({
          where: { orgId_key: { orgId: org.orgId, key: 'APPLICATION_NAME' } },
          update: { value: updates.name },
          create: { key: 'APPLICATION_NAME', value: updates.name, description: 'Application display name' },
        });
      }
      if (addSuperAdminEmail) {
        const member = await ensureMember(addSuperAdminEmail, { role: ROLES.SUPER_ADMIN });
        if (member.role !== ROLES.SUPER_ADMIN || !member.active) {
          await prisma.user.update({
            where: { userId: member.userId },
            data: { role: ROLES.SUPER_ADMIN, active: true },
          });
        }
      }
    });
  }

  if (Object.keys(updates).length || addSuperAdminEmail) {
    console.log(`[organizationService] ${platformAdminEmail} updated organization ${org.orgId}:`, {
      ...updates,
      ...(addSuperAdminEmail ? { addSuperAdminEmail } : {}),
    });
  }
  return shapeOrganization(updated);
}
