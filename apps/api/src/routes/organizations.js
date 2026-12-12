// Platform-level organization management (multi-tenancy). Platform admins
// only (config.platformAdminEmails) — an org's own Super Admin manages its
// members from the Team page instead (routes/users.js).

import { Router } from 'express';
import { requirePlatformAdmin } from '../middleware/auth.js';
import { success } from '../lib/response.js';
import { listOrganizations, createOrganization, updateOrganization } from '../services/organizationService.js';

const router = Router();

router.use(requirePlatformAdmin);

router.get('/', async (req, res, next) => {
  try {
    res.json(success(await listOrganizations()));
  } catch (err) {
    next(err);
  }
});

router.post('/', async (req, res, next) => {
  try {
    res.json(success(await createOrganization(req.platformAdminEmail, req.body), 'Organization created.'));
  } catch (err) {
    next(err);
  }
});

router.patch('/:orgId', async (req, res, next) => {
  try {
    res.json(success(await updateOrganization(req.platformAdminEmail, req.params.orgId, req.body)));
  } catch (err) {
    next(err);
  }
});

export default router;
