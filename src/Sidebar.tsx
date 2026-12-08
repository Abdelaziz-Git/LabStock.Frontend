import { useEffect, useRef, useState } from 'react'

export type Page = 'password' | 'laboratory' | 'users' | 'warehouses' | 'storage-locations' | 'products' | 'manufacturers'

type Props = {
  role: string
  page: Page
  busy: boolean
  passwordOnly: boolean
  onNavigate: (page: Page) => void
  onLogout: () => void
}

type IconName = 'organisation' | 'laboratory' | 'users' | 'warehouses' | 'storage-locations' | 'catalogue' | 'password' | 'logout'

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    organisation: 'M3 10.5 12 3l9 7.5M5 9v11h14V9M9 20v-6h6v6',
    laboratory: 'M9 3h6M10 3v6l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 14h8',
    users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
    warehouses: 'M3 10 12 4l9 6v10H3zM9 20v-6h6v6M7 11h.01M12 11h.01M17 11h.01',
    'storage-locations': 'M4 4h16v16H4zM8 8h8M8 12h3M15 12h1M8 16h3M15 16h1',
    catalogue: 'M4 5h16v14H4zM8 9h8M8 12h8M8 15h5',
    password: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3',
    logout: 'M10 17l5-5-5-5M15 12H3M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7',
  }

  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
    <path d={paths[name]} />
  </svg>
}

const organizationItems: { page: Exclude<Page, 'password'>; label: string; icon: IconName }[] = [
  { page: 'laboratory', label: 'Profil du laboratoire', icon: 'laboratory' },
  { page: 'users', label: 'Utilisateurs', icon: 'users' },
  { page: 'warehouses', label: 'Entrepôts', icon: 'warehouses' },
  { page: 'storage-locations', label: 'Emplacements', icon: 'storage-locations' },
]

export default function Sidebar({ role, page, busy, passwordOnly, onNavigate, onLogout }: Props) {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [organizationOpen, setOrganizationOpen] = useState(
    page === 'laboratory' || page === 'users' || page === 'warehouses' || page === 'storage-locations',
  )
  const [catalogueOpen, setCatalogueOpen] = useState(page === 'products' || page === 'manufacturers')
  const mobileToggle = useRef<HTMLButtonElement>(null)
  const organizationActive = page === 'laboratory' || page === 'users' || page === 'warehouses' || page === 'storage-locations'
  const catalogueActive = page === 'products' || page === 'manufacturers'
  const visibleItems = organizationItems.filter(item => item.page !== 'users' || role === 'Admin')

  useEffect(() => {
    if (!mobileOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setMobileOpen(false)
      mobileToggle.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [mobileOpen])

  return <aside className={`app-sidebar${collapsed ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}`}>
    <div className="sidebar-header">
      <div className="sidebar-brand">
        <span className="sidebar-brand-mark" aria-hidden="true">L</span>
        <span className="sidebar-brand-name">LabStock<small>Gestion de laboratoire</small></span>
      </div>
      <button
        type="button"
        className="sidebar-collapse"
        aria-label={collapsed ? 'Agrandir la barre latérale' : 'Réduire la barre latérale'}
        aria-pressed={collapsed}
        onClick={() => setCollapsed(value => !value)}
      >{collapsed ? '›' : '‹'}</button>
      <button
        ref={mobileToggle}
        type="button"
        className="sidebar-mobile-toggle"
        aria-expanded={mobileOpen}
        aria-controls="sidebar-navigation"
        aria-label={mobileOpen ? 'Fermer le menu de navigation' : 'Ouvrir le menu de navigation'}
        onClick={() => setMobileOpen(value => !value)}
      ><span aria-hidden="true">{mobileOpen ? '×' : '☰'}</span></button>
    </div>
    <nav id="sidebar-navigation" className="sidebar-nav" aria-label="Navigation principale">
      <span className="sidebar-nav-heading">ESPACE DE TRAVAIL</span>
      {!passwordOnly && <>
        <button
          type="button"
          className={`sidebar-link organization-toggle${organizationActive ? ' is-active' : ''}`}
          aria-label="Organisation"
          aria-expanded={organizationOpen}
          aria-controls="organization-submenu"
          aria-current={organizationActive ? 'location' : undefined}
          disabled={busy}
          title={collapsed ? 'Organisation' : undefined}
          onClick={() => setOrganizationOpen(value => !value)}
        >
          <Icon name="organisation" />
          <span className="sidebar-link-label">Organisation</span>
          <span className="organization-indicator" aria-hidden="true">{organizationOpen ? '⌄' : '›'}</span>
        </button>
        <div id="organization-submenu" className="organization-submenu" role="group" aria-label="Rubriques Organisation" hidden={!organizationOpen}>
          {visibleItems.map(item => {
            const active = page === item.page
            return <button
              key={item.page}
              type="button"
              className={`sidebar-link organization-child${active ? ' is-active' : ''}`}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              disabled={busy}
              title={collapsed ? item.label : undefined}
              onClick={() => {
                setOrganizationOpen(true)
                setMobileOpen(false)
                onNavigate(item.page)
              }}
            >
              <Icon name={item.icon} />
              <span className="sidebar-link-label">{item.label}</span>
            </button>
          })}
        </div>
        <button
          type="button"
          className={`sidebar-link organization-toggle${catalogueActive ? ' is-active' : ''}`}
          aria-label="Catalogue"
          aria-expanded={catalogueOpen}
          aria-controls="catalogue-submenu"
          aria-current={catalogueActive ? 'location' : undefined}
          disabled={busy}
          title={collapsed ? 'Catalogue' : undefined}
          onClick={() => setCatalogueOpen(value => !value)}
        >
          <Icon name="catalogue" />
          <span className="sidebar-link-label">Catalogue</span>
          <span className="organization-indicator" aria-hidden="true">{catalogueOpen ? '⌄' : '›'}</span>
        </button>
        <div id="catalogue-submenu" className="organization-submenu" role="group" aria-label="Rubriques Catalogue" hidden={!catalogueOpen}>
          <button
            type="button"
            className={`sidebar-link organization-child${page === 'products' ? ' is-active' : ''}`}
            aria-label="Produits"
            aria-current={page === 'products' ? 'page' : undefined}
            disabled={busy}
            title={collapsed ? 'Produits' : undefined}
            onClick={() => {
              setCatalogueOpen(true)
              setMobileOpen(false)
              onNavigate('products')
            }}
          >
            <Icon name="catalogue" />
            <span className="sidebar-link-label">Produits</span>
          </button>
          <button
            type="button"
            className={`sidebar-link organization-child${page === 'manufacturers' ? ' is-active' : ''}`}
            aria-label="Fabricants"
            aria-current={page === 'manufacturers' ? 'page' : undefined}
            disabled={busy}
            title={collapsed ? 'Fabricants' : undefined}
            onClick={() => {
              setCatalogueOpen(true)
              setMobileOpen(false)
              onNavigate('manufacturers')
            }}
          >
            <Icon name="catalogue" />
            <span className="sidebar-link-label">Fabricants</span>
          </button>
        </div>
      </>}
    </nav>
    <div className="sidebar-footer">
      <button
        type="button"
        className={`sidebar-link${page === 'password' ? ' is-active' : ''}`}
        aria-label="Mot de passe"
        aria-current={page === 'password' ? 'page' : undefined}
        disabled={busy}
        title={collapsed ? 'Mot de passe' : undefined}
        onClick={() => { setMobileOpen(false); onNavigate('password') }}
      >
        <Icon name="password" />
        <span className="sidebar-link-label">Mot de passe</span>
      </button>
      <button
        type="button"
        className="sidebar-logout"
        aria-label={busy ? 'Déconnexion en cours…' : 'Déconnexion'}
        title={collapsed ? 'Déconnexion' : undefined}
        disabled={busy}
        onClick={onLogout}
      >
        <Icon name="logout" />
        <span className="sidebar-link-label">{busy ? 'Déconnexion en cours…' : 'Déconnexion'}</span>
      </button>
    </div>
  </aside>
}
