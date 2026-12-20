import { LogOut } from 'lucide-react'
import { CopyId, Facts, PageHeader } from '../../components/ui'
import { useAppData } from '../../hooks/appData'
import { roleTitle } from '../../lib/routes'

export default function AccountPage({ logout }: { logout: () => Promise<void> }) {
  const { profile, shelterName } = useAppData()
  return (
    <div className="page">
      <PageHeader title="Account" />
      <section className="card">
        <h2>{profile.name}</h2>
        <Facts
          items={[
            { label: 'Role', value: roleTitle[profile.role] },
            ...(profile.shelter_id ? [{ label: 'Shelter', value: shelterName(profile.shelter_id) }] : []),
            { label: 'User ID', value: <span className="small">{profile.user_id}</span> },
          ]}
        />
        <p className="muted small">
          Coordinators need your user ID to change your role or link you to a shelter.
        </p>
        <div className="btn-row">
          <CopyId value={profile.user_id} />
          <button type="button" onClick={() => void logout()}>
            <LogOut aria-hidden="true" /> Sign out
          </button>
        </div>
      </section>
    </div>
  )
}
