// Organizations (platform admin only) — routes/organizations.js.

import { api } from './api'

export function getOrganizations() {
  return api.get('/api/organizations')
}

/** @param {{name: string, superAdminEmail: string, superAdminName?: string, addMe?: boolean}} data */
export function createOrganization(data) {
  return api.post('/api/organizations', data)
}

/** @param {string} orgId @param {{name?: string, active?: boolean}} data */
export function updateOrganization(orgId, data) {
  return api.patch(`/api/organizations/${orgId}`, data)
}
