// Which organization this browser is working in (multi-org). Sent as the
// X-Org-Id header on every API call (services/api.js); the server checks
// membership, so this is only a preference, never an authorization.

const STORAGE_KEY = 'otm.currentOrgId'

export function getCurrentOrgId() {
  try {
    return localStorage.getItem(STORAGE_KEY) || null
  } catch {
    return null
  }
}

export function setCurrentOrgId(orgId) {
  try {
    if (orgId) localStorage.setItem(STORAGE_KEY, orgId)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Private mode / storage disabled — falls back to the server's default org.
  }
}
