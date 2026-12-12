// Implements architecture.md §11 (as amended — see memory.md change log).
// React sends the Firebase ID token with every request; this server never
// trusts it at face value. Every authenticated route must go through
// `authenticate`, never trust a userId/email/role supplied directly in the
// request body (rules.md §12/§13).
//
// Uses the Firebase Admin SDK's verifyIdToken (local JWT/JWKS verification
// against Google's public certs) instead of the Identity Toolkit REST
// workaround the Apps Script version needed — a real Node runtime can use
// the Admin SDK directly.

import { getApps, initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { rawPrisma } from '../db.js';
import { runWithOrg } from '../lib/tenant.js';
import { isPlatformAdminEmail } from '../config.js';
import { Unauthorized, Forbidden } from '../lib/errors.js';

if (!getApps().length) {
  // Reads GOOGLE_APPLICATION_CREDENTIALS (path to a service account JSON) —
  // see apps/api/.env.example.
  initializeApp({ credential: applicationDefault() });
}

const auth = getAuth();

/** @param {string} email @return {string} trimmed, lowercased — architecture.md §5. */
function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

// The org a request is for. Sent by apps/web's services/api.js on every
// call (the org picked in the switcher); absent means "my default org".
const ORG_HEADER = 'x-org-id';

/**
 * Verifies the Firebase ID token and returns the verified identity. Never
 * trusts anything in the request body (rules.md §12/§13).
 * @return {Promise<{email: string, decoded: object}>}
 */
async function verifyIdentity(req) {
  const header = req.headers.authorization || '';
  const idToken = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!idToken) throw Unauthorized();

  let decoded;
  try {
    decoded = await auth.verifyIdToken(idToken);
  } catch (err) {
    // rules.md §29 — don't silently swallow the real cause. A genuinely
    // expired/invalid token is unremarkable, but this catch also fires
    // for infrastructure misconfiguration (e.g. a missing
    // GOOGLE_APPLICATION_CREDENTIALS file) — that's not normal and is
    // otherwise invisible, since the client only ever sees the generic
    // message below by design (never leak verification internals).
    console.error('Firebase token verification failed:', err.code || err.message);
    throw Unauthorized('Your session is invalid or has expired. Please sign in again.');
  }

  if (!decoded.email) {
    throw Unauthorized('Your Google account has no email address on file.');
  }
  return { email: normalizeEmail(decoded.email), decoded };
}

/**
 * Every org this email can use: one `users` row per org (that row is the
 * membership — role, department, phone are per org), only active rows in
 * active organizations, oldest membership first.
 * @return {Promise<Array<{user: object, org: object}>>}
 */
export async function getMemberships(email) {
  const users = await rawPrisma.user.findMany({ where: { email }, orderBy: { createdAt: 'asc' } });
  if (users.length === 0) return [];
  const orgs = await rawPrisma.organization.findMany({ where: { orgId: { in: users.map((u) => u.orgId) } } });
  const orgById = new Map(orgs.map((o) => [o.orgId, o]));
  return users
    .map((user) => ({ user, org: orgById.get(user.orgId) }))
    .filter((m) => m.org);
}

/**
 * Verifies the Firebase ID token, then resolves it to an active member of
 * the requested organization (X-Org-Id header, or their first org). This
 * is THE authorization gate (prd.md §5) — unknown emails, disabled
 * memberships and other orgs are all denied here, before any route
 * handler runs. Everything after it runs inside that org's context
 * (lib/tenant.js), so every query is limited to that org.
 */
export async function authenticate(req, res, next) {
  try {
    const { email, decoded } = await verifyIdentity(req);
    const memberships = await getMemberships(email);

    if (memberships.length === 0) {
      throw Unauthorized('This Google account is not registered for this application.');
    }

    const usable = memberships.filter((m) => m.user.active && m.org.active);
    const requestedOrgId = req.headers[ORG_HEADER] ? String(req.headers[ORG_HEADER]) : null;

    let chosen;
    if (requestedOrgId) {
      chosen = memberships.find((m) => m.org.orgId === requestedOrgId);
      if (!chosen) throw Forbidden('You are not a member of this organization.');
      if (!chosen.org.active) throw Forbidden('This organization has been deactivated.');
      if (!chosen.user.active) throw Forbidden('This account has been disabled. Contact your administrator.');
    } else {
      chosen = usable[0];
      if (!chosen) throw Forbidden('This account has been disabled. Contact your administrator.');
    }

    const user = chosen.user;

    // Keep name/avatar in sync with the verified Google profile — this is
    // the only place a verified name claim is available, and it means no
    // account (including ones registered manually, e.g. the bootstrap
    // admin) is ever stuck showing a placeholder. Only writes on an actual
    // change, not every request (rules.md §43). Applied to every org's row
    // for this email, since it's the same person.
    const profileUpdates = {};
    if (decoded.name && decoded.name !== user.name) profileUpdates.name = decoded.name;
    if (decoded.picture && decoded.picture !== user.avatar) profileUpdates.avatar = decoded.picture;
    if (Object.keys(profileUpdates).length > 0) {
      await rawPrisma.user.updateMany({ where: { email }, data: profileUpdates });
      Object.assign(user, profileUpdates);
    }

    req.user = user;
    req.org = chosen.org;
    req.memberships = usable.map((m) => ({ orgId: m.org.orgId, name: m.org.name, slug: m.org.slug, role: m.user.role }));
    req.isPlatformAdmin = isPlatformAdminEmail(email);

    runWithOrg(chosen.org.orgId, () => next());
  } catch (err) {
    next(err);
  }
}

/**
 * Identity-only gate for platform-level routes (routes/organizations.js):
 * verifies the token and requires the email to be a platform admin
 * (PLATFORM_ADMIN_EMAILS). No org context — those routes use rawPrisma.
 */
export async function requirePlatformAdmin(req, res, next) {
  try {
    const { email } = await verifyIdentity(req);
    if (!isPlatformAdminEmail(email)) throw Forbidden();
    req.platformAdminEmail = email;
    next();
  } catch (err) {
    next(err);
  }
}

/** @param {string|string[]} role One role (e.g. ROLES.SUPER_ADMIN), or several — e.g. config.js's ADMIN_ROLES — any of which passes. */
export function requireRole(role) {
  const allowed = Array.isArray(role) ? role : [role];
  return (req, res, next) => {
    if (!allowed.includes(req.user.role)) return next(Forbidden());
    next();
  };
}
