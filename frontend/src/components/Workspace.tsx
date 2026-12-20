import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import {
  Bell,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  FlaskConical,
  Home,
  LayoutDashboard,
  MapPin,
  Menu,
  Navigation,
  Package,
  Route as RouteIcon,
  Truck,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import type { Profile, Role } from '../api/client'
import { useAppData } from '../hooks/appData'
import { homePath, roleTitle } from '../lib/routes'
import AccountPage from '../pages/shared/AccountPage'
import AlertsPage from '../pages/shared/AlertsPage'
import DeliveriesPage from '../pages/shared/DeliveriesPage'
import DeliveryDetailPage from '../pages/shared/DeliveryDetailPage'
import RequestDetailPage from '../pages/shared/RequestDetailPage'
import RequestEditor from '../pages/shared/RequestEditor'
import RequestsPage from '../pages/shared/RequestsPage'
import LiveMapPage from '../pages/map/LiveMapPage'
import OnYourWayPage from '../pages/planner/OnYourWayPage'
import TonightPlanPage from '../pages/planner/TonightPlanPage'
import BreakIt from '../pages/coordinator/BreakIt'
import Overview from '../pages/coordinator/Overview'
import Places from '../pages/coordinator/Places'
import Stock from '../pages/coordinator/Stock'
import ShelterHome from '../pages/shelter/ShelterHome'
import FindDeliveries from '../pages/volunteer/FindDeliveries'
import MatchReview from '../pages/volunteer/MatchReview'
import AppDataProvider from './AppDataProvider'
import Brand from './Brand'
import ErrorBoundary from './ErrorBoundary'
import { EmptyState, OfflineBanner, Sheet } from './ui'

type NavItem = { suffix: string; label: string; icon: LucideIcon; end?: boolean; alerts?: boolean }

/** Order matters: the first three also fill the phone's bottom bar, the rest live under More. */
const NAV: Record<Role, NavItem[]> = {
  VOLUNTEER: [
    { suffix: '', label: 'Find deliveries', icon: Navigation, end: true },
    { suffix: '/deliveries', label: 'My deliveries', icon: Package },
    { suffix: '/alerts', label: 'Alerts', icon: Bell, alerts: true },
    { suffix: '/map', label: 'Map', icon: MapPin },
    { suffix: '/on-your-way', label: 'On your way', icon: RouteIcon },
    { suffix: '/plan', label: "Tonight's plan", icon: CalendarClock },
    { suffix: '/account', label: 'Account', icon: UserRound },
  ],
  SHELTER: [
    { suffix: '', label: 'My shelter', icon: Home, end: true },
    { suffix: '/requests', label: 'Requests', icon: ClipboardList },
    { suffix: '/incoming', label: 'Incoming', icon: Package },
    { suffix: '/alerts', label: 'Alerts', icon: Bell, alerts: true },
    { suffix: '/map', label: 'Map', icon: MapPin },
    { suffix: '/account', label: 'Account', icon: UserRound },
  ],
  COORDINATOR: [
    { suffix: '', label: 'Overview', icon: LayoutDashboard, end: true },
    { suffix: '/stock', label: 'Stock', icon: Boxes },
    { suffix: '/requests', label: 'Requests', icon: ClipboardList },
    { suffix: '/deliveries', label: 'Deliveries', icon: Truck },
    { suffix: '/map', label: 'Map', icon: MapPin },
    { suffix: '/plan', label: "Tonight's plan", icon: CalendarClock },
    { suffix: '/places', label: 'Places & access', icon: Building2 },
    { suffix: '/break-it', label: 'Break it', icon: FlaskConical },
    { suffix: '/alerts', label: 'Alerts', icon: Bell, alerts: true },
    { suffix: '/account', label: 'Account', icon: UserRound },
  ],
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?'
}

function NotFound() {
  const { profile } = useAppData()
  return (
    <div className="page">
      <EmptyState
        title="This page belongs to another role or does not exist"
        text="Use the menu to open a page for your role."
        action={
          <Link className="action-link" to={homePath(profile.role)}>
            Go to my home
          </Link>
        }
      />
    </div>
  )
}

function RoleRoutes({ role, logout }: { role: Role; logout: () => Promise<void> }) {
  const home = homePath(role)
  return (
    <Routes>
      <Route path="/" element={<Navigate replace to={home} />} />
      <Route path={`${home}/alerts`} element={<AlertsPage />} />
      <Route path={`${home}/account`} element={<AccountPage logout={logout} />} />
      <Route path={`${home}/map`} element={<LiveMapPage role={role} />} />
      {role === 'VOLUNTEER' && (
        <>
          <Route path={home} element={<FindDeliveries />} />
          <Route path={`${home}/matches/:bundleId/:requestId`} element={<MatchReview />} />
          <Route path={`${home}/deliveries`} element={<DeliveriesPage />} />
          <Route path={`${home}/deliveries/:claimId`} element={<DeliveryDetailPage />} />
          <Route path={`${home}/on-your-way`} element={<OnYourWayPage />} />
          <Route path={`${home}/plan`} element={<TonightPlanPage role={role} />} />
        </>
      )}
      {role === 'SHELTER' && (
        <>
          <Route path={home} element={<ShelterHome />} />
          <Route path={`${home}/requests`} element={<RequestsPage />} />
          <Route path={`${home}/requests/new`} element={<RequestEditor mode="new" />} />
          <Route path={`${home}/requests/:requestId`} element={<RequestDetailPage />} />
          <Route path={`${home}/requests/:requestId/edit`} element={<RequestEditor mode="edit" />} />
          <Route path={`${home}/incoming`} element={<DeliveriesPage />} />
          <Route path={`${home}/incoming/:claimId`} element={<DeliveryDetailPage />} />
        </>
      )}
      {role === 'COORDINATOR' && (
        <>
          <Route path={home} element={<Overview />} />
          <Route path={`${home}/stock`} element={<Stock />} />
          <Route path={`${home}/requests`} element={<RequestsPage />} />
          <Route path={`${home}/requests/new`} element={<RequestEditor mode="new" />} />
          <Route path={`${home}/requests/:requestId`} element={<RequestDetailPage />} />
          <Route path={`${home}/requests/:requestId/edit`} element={<RequestEditor mode="edit" />} />
          <Route path={`${home}/deliveries`} element={<DeliveriesPage />} />
          <Route path={`${home}/deliveries/:claimId`} element={<DeliveryDetailPage />} />
          <Route path={`${home}/places`} element={<Places />} />
          <Route path={`${home}/plan`} element={<TonightPlanPage role={role} />} />
          <Route path={`${home}/break-it`} element={<BreakIt />} />
        </>
      )}
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}

function Shell({ logout }: { logout: () => Promise<void> }) {
  const { profile, notifications, shelterName } = useAppData()
  const { pathname } = useLocation()
  const [more, setMore] = useState(false)
  const home = homePath(profile.role)
  const items = NAV[profile.role]
  const unread = notifications.filter((n) => !n.read).length

  // A new page starts at the top. (Filters live in the query string and do not move the page.)
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  const link = (item: NavItem, onNavigate?: () => void) => (
    <NavLink key={item.suffix} className="nav-link" to={home + item.suffix} end={item.end} onClick={onNavigate}>
      <item.icon aria-hidden="true" />
      {item.label}
      {item.alerts && unread > 0 && (
        <span className="nav-count" aria-label={`${unread} unread`}>
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </NavLink>
  )

  return (
    <div className="workspace">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="rail">
        <Brand />
        <nav aria-label="Workspace">{items.map((item) => link(item))}</nav>
        <div className="rail-user">
          <span className="avatar" aria-hidden="true">{initials(profile.name)}</span>
          <div>
            <strong>{profile.name}</strong>
            <small>{roleTitle[profile.role]}{profile.shelter_id ? ` · ${shelterName(profile.shelter_id)}` : ''}</small>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-head">
          <span className="desktop-role">{roleTitle[profile.role]} workspace</span>
          <div className="mobile-brand">
            <Brand />
          </div>
          <Link
            className="icon-button"
            aria-label={unread > 0 ? `Open alerts (${unread} unread)` : 'Open alerts'}
            to={`${home}/alerts`}
          >
            <Bell aria-hidden="true" />
            {unread > 0 && <span className="bell-count">{unread > 99 ? '99+' : unread}</span>}
          </Link>
        </header>
        <OfflineBanner />
        <main className="content" id="main" tabIndex={-1}>
          <ErrorBoundary key={pathname}>
            <RoleRoutes role={profile.role} logout={logout} />
          </ErrorBoundary>
        </main>
      </div>
      <nav className="bottom-nav" aria-label="Mobile workspace">
        {items.slice(0, 3).map((item) => link(item))}
        <button type="button" onClick={() => setMore(true)}>
          <Menu aria-hidden="true" />
          More
        </button>
      </nav>
      <Sheet open={more} title="More" onClose={() => setMore(false)}>
        <nav aria-label="All pages">{items.map((item) => link(item, () => setMore(false)))}</nav>
      </Sheet>
    </div>
  )
}

export default function Workspace({ profile, logout }: { profile: Profile; logout: () => Promise<void> }) {
  return (
    <AppDataProvider profile={profile}>
      <Shell logout={logout} />
    </AppDataProvider>
  )
}
