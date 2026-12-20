import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import {
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  Copy,
  FlaskConical,
  Home,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Navigation,
  Package,
  Route,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { getNotifications, type Profile } from '../api/client'
import { usePolling } from '../hooks/usePolling'
import VolunteerPage from '../pages/volunteer/VolunteerPage'
import ShelterPage from '../pages/shelter/ShelterPage'
import CoordinatorPage from '../pages/coordinator/CoordinatorPage'
import LiveMapPage from '../pages/map/LiveMapPage'
import OnYourWayPage from '../pages/planner/OnYourWayPage'
import TonightPlanPage from '../pages/planner/TonightPlanPage'
import NotificationBanner from './NotificationBanner'
import Brand from './Brand'

type Screen = { path: string; title: string; icon: LucideIcon; content: ReactNode }
const roles = { VOLUNTEER: 'Volunteer', SHELTER: 'Shelter caretaker', COORDINATOR: 'Coordinator' }

export default function Workspace({ profile, logout }: { profile: Profile; logout: () => Promise<void> }) {
  const { pathname } = useLocation()
  const menu = useRef<HTMLDialogElement>(null)
  const [copyMessage, setCopyMessage] = useState('')
  const [unread, setUnread] = useState(0)
  const home = '/' + profile.role.toLowerCase()

  const refreshUnread = useCallback(async () => {
    try {
      const items = await getNotifications()
      setUnread(items.filter((n) => !n.read).length)
    } catch {
      // keep last known badge count
    }
  }, [])

  useEffect(() => {
    void refreshUnread()
  }, [refreshUnread])
  usePolling(refreshUnread, 5000)

  const screen = (suffix: string, title: string, icon: LucideIcon, content: ReactNode): Screen => ({
    path: home + suffix,
    title,
    icon,
    content,
  })

  const screens: Screen[] =
    profile.role === 'VOLUNTEER'
      ? [
          screen('', 'Find deliveries', Navigation, <VolunteerPage view="find" />),
          screen('/deliveries', 'My deliveries', Package, <VolunteerPage view="deliveries" />),
          screen('/map', 'Map', MapPin, <LiveMapPage role={profile.role} />),
          screen('/on-your-way', 'On your way', Route, <OnYourWayPage />),
          screen('/plan', "Tonight's plan", CalendarClock, <TonightPlanPage role={profile.role} />),
        ]
      : profile.role === 'SHELTER'
        ? [
            screen('', 'My shelter', Home, <ShelterPage profile={profile} view="home" />),
            screen('/requests', 'Requests', ClipboardList, <ShelterPage profile={profile} view="requests" />),
            screen('/incoming', 'Incoming', Package, <ShelterPage profile={profile} view="incoming" />),
            screen('/map', 'Map', MapPin, <LiveMapPage role={profile.role} />),
          ]
        : [
            screen('', 'Overview', LayoutDashboard, <CoordinatorPage tab="exceptions" />),
            screen('/stock', 'Stock', Boxes, <CoordinatorPage tab="stock" />),
            screen('/requests', 'Requests', ClipboardList, <CoordinatorPage tab="requests" />),
            screen('/map', 'Map', MapPin, <LiveMapPage role={profile.role} />),
            screen('/plan', "Tonight's plan", CalendarClock, <TonightPlanPage role={profile.role} />),
            screen('/places', 'Places & access', Building2, <CoordinatorPage tab="places" />),
            screen('/break-it', 'Break it', FlaskConical, <CoordinatorPage tab="break" />),
          ]

  screens.push(
    screen('/alerts', 'Alerts', Bell, <NotificationBanner inbox onCountChange={setUnread} />),
    screen(
      '/account',
      'Account',
      UserRound,
      <section className="card">
        <h2>{profile.name}</h2>
        <p>
          {roles[profile.role]}
          {profile.shelter_id && ' · ' + profile.shelter_id}
        </p>
        <p className="muted">User ID: {profile.user_id}</p>
        <div className="inline-edit">
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(profile.user_id)
                setCopyMessage('User ID copied.')
              } catch {
                setCopyMessage('Select the user ID above to copy it.')
              }
            }}
          >
            <Copy aria-hidden="true" /> Copy my user ID
          </button>
          <button type="button" onClick={logout}>
            <LogOut aria-hidden="true" /> Sign out
          </button>
        </div>
        {copyMessage && <p role="status">{copyMessage}</p>}
      </section>,
    ),
  )

  const current =
    screens.find((s) => s.path === pathname) ??
    (profile.role === 'SHELTER' && pathname === home + '/new'
      ? screen('/new', 'Request supplies', ClipboardList, <ShelterPage profile={profile} view="new" />)
      : null)

  if (pathname === '/') return <Navigate replace to={home} />

  const nav = (s: Screen) => (
    <Link
      key={s.path}
      to={s.path}
      aria-current={current?.path === s.path ? 'page' : undefined}
      onClick={() => menu.current?.close()}
    >
      <s.icon aria-hidden="true" />
      {s.title}
    </Link>
  )

  return (
    <div className="workspace">
      <aside className="rail">
        <Brand />
        <nav aria-label="Workspace">{screens.map(nav)}</nav>
        <div className="rail-user">
          <UserRound aria-hidden="true" />
          <div>
            <strong>{profile.name}</strong>
            <small>{roles[profile.role]}</small>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-head">
          <span className="desktop-role">{roles[profile.role]} workspace</span>
          <div className="mobile-brand">
            <Brand />
          </div>
          <Link
            className="icon-button"
            aria-label={unread > 0 ? `Open alerts (${unread} unread)` : 'Open alerts'}
            to={home + '/alerts'}
          >
            <Bell aria-hidden="true" />
            {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
          </Link>
        </header>
        <main className="content">
          <h1>{current?.title ?? 'Page unavailable'}</h1>
          {current?.content ?? (
            <section className="card">
              <p className="muted">This page belongs to another role or has not shipped yet.</p>
              <Link className="action-link" to={home}>
                Go to my home
              </Link>
            </section>
          )}
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Mobile workspace">
        {screens.slice(0, 3).map(nav)}
        <button type="button" onClick={() => menu.current?.showModal()}>
          <Menu aria-hidden="true" />
          More
        </button>
      </nav>
      <dialog ref={menu} className="more-sheet">
        <div className="row-between">
          <h2>More</h2>
          <button type="button" aria-label="Close menu" onClick={() => menu.current?.close()}>
            <X aria-hidden="true" />
          </button>
        </div>
        <nav>{screens.map(nav)}</nav>
      </dialog>
    </div>
  )
}
