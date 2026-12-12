import { useCallback, useEffect, useState } from 'react'
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '../Card'
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '../Table'
import Button from '../Button'
import Badge from '../Badge'
import Input from '../Input'
import LoadingState from '../LoadingState'
import ErrorState from '../ErrorState'
import { useToast } from '../../context/ToastContext'
import { useAuth } from '../../context/AuthContext'
import { getOrganizations, createOrganization, updateOrganization } from '../../services/organizations'

const EMPTY_FORM = { name: '', superAdminEmail: '', addMe: true }

/**
 * Settings > Organizations (platform admins only — PLATFORM_ADMIN_EMAILS
 * on the API). Lists every organization, creates a new one with its first
 * Super Admin, and deactivates/reactivates one. That Super Admin then adds
 * the org's own members from Settings > Team, same as today.
 */
export default function OrganizationsCard() {
  const { showToast } = useToast()
  const { appUser, switchOrganization } = useAuth()
  const [orgs, setOrgs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [formError, setFormError] = useState(null)
  const [creating, setCreating] = useState(false)
  const [togglingId, setTogglingId] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setOrgs(await getOrganizations())
    } catch (err) {
      setError(err.message || 'Could not load organizations. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function handleCreate(event) {
    event.preventDefault()
    setFormError(null)
    setCreating(true)
    try {
      const org = await createOrganization({
        name: form.name,
        superAdminEmail: form.superAdminEmail,
        addMe: form.addMe,
      })
      showToast(`${org.name} created.`)
      setForm(EMPTY_FORM)
      await load()
    } catch (err) {
      setFormError(err.message || 'Could not create the organization. Please try again.')
    } finally {
      setCreating(false)
    }
  }

  async function toggleActive(org) {
    setTogglingId(org.orgId)
    try {
      await updateOrganization(org.orgId, { active: !org.active })
      showToast(`${org.name} ${org.active ? 'deactivated' : 'reactivated'}.`)
      await load()
    } catch (err) {
      showToast(err.message || 'Could not update the organization.', { tone: 'error' })
    } finally {
      setTogglingId(null)
    }
  }

  const memberOf = new Set((appUser?.memberships || []).map((m) => m.orgId))

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Organizations</CardTitle>
          <CardDescription>
            Each organization has its own staff, tasks, departments, categories, settings and reminders. Nobody can see
            another organization&apos;s data. Deactivating an organization blocks sign-in to it and stops its reminders;
            nothing is deleted.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState label="Loading organizations…" />
          ) : error ? (
            <ErrorState description={error} onRetry={load} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Super Admins</TableHead>
                  <TableHead>Members</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orgs.map((org) => (
                  <TableRow key={org.orgId}>
                    <TableCell>
                      <p className="font-medium text-on-surface">{org.name}</p>
                      <p className="text-body-sm text-on-surface-variant">{org.slug}</p>
                    </TableCell>
                    <TableCell className="text-body-sm">
                      {org.superAdmins.map((a) => a.email).join(', ') || '—'}
                    </TableCell>
                    <TableCell>{org.memberCount}</TableCell>
                    <TableCell>
                      <Badge tone={org.active ? 'success' : 'neutral'}>{org.active ? 'Active' : 'Inactive'}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {org.active && memberOf.has(org.orgId) && org.orgId !== appUser?.organization?.orgId && (
                          <Button variant="secondary" onClick={() => switchOrganization(org.orgId)}>
                            Open
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          disabled={togglingId === org.orgId || org.orgId === appUser?.organization?.orgId}
                          onClick={() => toggleActive(org)}
                        >
                          {org.active ? 'Deactivate' : 'Reactivate'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>New organization</CardTitle>
          <CardDescription>
            Gets its own default departments, categories and settings. Its Super Admin signs in with Google using this
            email, then adds their team from Settings &gt; Team.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="flex flex-col gap-4">
            <Input
              label="Organization name"
              required
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              maxLength={100}
            />
            <Input
              label="Super Admin email"
              type="email"
              required
              value={form.superAdminEmail}
              onChange={(e) => setForm((f) => ({ ...f, superAdminEmail: e.target.value }))}
              hint="A Google account email."
            />
            <label className="flex items-center gap-2 text-body-sm text-on-surface">
              <input
                type="checkbox"
                checked={form.addMe}
                onChange={(e) => setForm((f) => ({ ...f, addMe: e.target.checked }))}
                className="size-4 rounded border-outline-variant text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              />
              Also add me as a Super Admin, so I can open it
            </label>
            {formError && (
              <p role="alert" className="text-body-sm text-error">
                {formError}
              </p>
            )}
            <div>
              <Button type="submit" disabled={creating}>
                {creating ? 'Creating…' : 'Create organization'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
