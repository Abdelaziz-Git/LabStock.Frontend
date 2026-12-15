import { useEffect, useRef, useState } from "react";

export type Page =
  | "password"
  | "laboratory"
  | "users"
  | "warehouses"
  | "storage-locations"
  | "suppliers"
  | "products"
  | "manufacturers"
  | "purchase-requests"
  | "purchase-orders"
  | "receipt-preparations"
  | "stock-balances";

type Props = {
  role: string;
  page: Page;
  busy: boolean;
  passwordOnly: boolean;
  onNavigate: (page: Page) => void;
  onLogout: () => void;
};

type IconName =
  | "organisation"
  | "laboratory"
  | "users"
  | "warehouses"
  | "storage-locations"
  | "suppliers"
  | "catalogue"
  | "products"
  | "manufacturers"
  | "purchases"
  | "stock"
  | "password"
  | "logout";

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    organisation:
      "M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18zM6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2M10 6h4M10 10h4M10 14h4M10 18h4",
    laboratory:
      "M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2M8.5 2h7M7 16h10",
    users:
      "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
    warehouses:
      "M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35zM6 18h12M6 14h12M6 10h12",
    "storage-locations":
      "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6",
    suppliers:
      "M14 17V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11h3M9 18h6M19 18h2v-5l-3-4h-4v9M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
    catalogue:
      "M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
    products:
      "M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73zM12 22V12M3.29 7 12 12l8.71-5M7.5 4.27l9 5.15",
    manufacturers:
      "M2 20a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8l-7 5V8l-7 5V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2zM17 18h1M12 18h1M7 18h1",
    purchases:
      "M3 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 2-1.6L22 7H6M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2M18 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2",
    stock: "M21 8l-9-5-9 5v8l9 5 9-5zM3 8l9 5 9-5M12 13v8",
    password:
      "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
    logout: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  };

  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
      <path d={paths[name]} />
    </svg>
  );
}

const organizationItems: {
  page: Exclude<Page, "password">;
  label: string;
  icon: IconName;
}[] = [
  { page: "laboratory", label: "Profil du laboratoire", icon: "laboratory" },
  { page: "users", label: "Utilisateurs", icon: "users" },
  { page: "warehouses", label: "Entrepôts", icon: "warehouses" },
  {
    page: "storage-locations",
    label: "Emplacements",
    icon: "storage-locations",
  },
  { page: "suppliers", label: "Fournisseurs", icon: "suppliers" },
];

const catalogueItems: {
  page: Exclude<Page, "password">;
  label: string;
  icon: IconName;
}[] = [
  { page: "products", label: "Produits", icon: "products" },
  { page: "manufacturers", label: "Fabricants", icon: "manufacturers" },
];

const purchasesItems: {
  page: Exclude<Page, "password">;
  label: string;
  icon: IconName;
}[] = [
  { page: "purchase-requests", label: "Demandes d’achat", icon: "purchases" },
  { page: "purchase-orders", label: "Commandes", icon: "purchases" },
  {
    page: "receipt-preparations",
    label: "Préparations de réception",
    icon: "purchases",
  },
];

const stockItems: {
  page: Exclude<Page, "password">;
  label: string;
  icon: IconName;
}[] = [{ page: "stock-balances", label: "Soldes", icon: "stock" }];

export default function Sidebar({
  role,
  page,
  busy,
  passwordOnly,
  onNavigate,
  onLogout,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [organizationOpen, setOrganizationOpen] = useState(
    page === "laboratory" ||
      page === "users" ||
      page === "warehouses" ||
      page === "storage-locations" ||
      page === "suppliers",
  );
  const [catalogueOpen, setCatalogueOpen] = useState(
    catalogueItems.some((item) => item.page === page),
  );
  const [purchasesOpen, setPurchasesOpen] = useState(
    purchasesItems.some((item) => item.page === page),
  );
  const [stockOpen, setStockOpen] = useState(
    stockItems.some((item) => item.page === page),
  );
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const organizationActive =
    page === "laboratory" ||
    page === "users" ||
    page === "warehouses" ||
    page === "storage-locations" ||
    page === "suppliers";
  const catalogueActive = catalogueItems.some((item) => item.page === page);
  const purchasesActive = purchasesItems.some((item) => item.page === page);
  const stockActive = stockItems.some((item) => item.page === page);
  const visibleItems = organizationItems.filter(
    (item) => item.page !== "users" || role === "Admin",
  );

  useEffect(() => {
    if (!mobileOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMobileOpen(false);
      mobileToggle.current?.focus();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [mobileOpen]);

  return (
    <aside
      className={`app-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-mobile-open" : ""}`}
    >
      <div className="sidebar-header">
        <span className="sidebar-title">Navigation</span>
        <button
          type="button"
          className="sidebar-collapse"
          aria-label={
            collapsed
              ? "Agrandir la barre latérale"
              : "Réduire la barre latérale"
          }
          aria-pressed={collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? "›" : "‹"}
        </button>
        <button
          ref={mobileToggle}
          type="button"
          className="sidebar-mobile-toggle"
          aria-expanded={mobileOpen}
          aria-controls="sidebar-navigation"
          aria-label={
            mobileOpen
              ? "Fermer le menu de navigation"
              : "Ouvrir le menu de navigation"
          }
          onClick={() => setMobileOpen((value) => !value)}
        >
          <span aria-hidden="true">{mobileOpen ? "×" : "☰"}</span>
        </button>
      </div>
      <nav
        id="sidebar-navigation"
        className="sidebar-nav"
        aria-label="Navigation principale"
      >
        <span className="sidebar-nav-heading">ESPACE DE TRAVAIL</span>
        {!passwordOnly && (
          <>
            <button
              type="button"
              className={`sidebar-link organization-toggle${organizationActive ? " is-active" : ""}`}
              aria-label="Organisation"
              aria-expanded={organizationOpen}
              aria-controls="organization-submenu"
              aria-current={organizationActive ? "location" : undefined}
              disabled={busy}
              title={collapsed ? "Organisation" : undefined}
              onClick={() => setOrganizationOpen((value) => !value)}
            >
              <Icon name="organisation" />
              <span className="sidebar-link-label">Organisation</span>
              <span className="organization-indicator" aria-hidden="true">
                ›
              </span>
            </button>
            <div
              id="organization-submenu"
              className="organization-submenu"
              role="group"
              aria-label="Rubriques Organisation"
              hidden={!organizationOpen}
            >
              {visibleItems.map((item) => {
                const active = page === item.page;
                return (
                  <button
                    key={item.page}
                    type="button"
                    className={`sidebar-link organization-child${active ? " is-active" : ""}`}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    disabled={busy}
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setOrganizationOpen(true);
                      setMobileOpen(false);
                      onNavigate(item.page);
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="sidebar-link-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={`sidebar-link organization-toggle${catalogueActive ? " is-active" : ""}`}
              aria-label="Catalogue"
              aria-expanded={catalogueOpen}
              aria-controls="catalogue-submenu"
              aria-current={catalogueActive ? "location" : undefined}
              disabled={busy}
              title={collapsed ? "Catalogue" : undefined}
              onClick={() => setCatalogueOpen((value) => !value)}
            >
              <Icon name="catalogue" />
              <span className="sidebar-link-label">Catalogue</span>
              <span className="organization-indicator" aria-hidden="true">
                ›
              </span>
            </button>
            <div
              id="catalogue-submenu"
              className="organization-submenu"
              role="group"
              aria-label="Rubriques Catalogue"
              hidden={!catalogueOpen}
            >
              {catalogueItems.map((item) => {
                const active = page === item.page;
                return (
                  <button
                    key={item.page}
                    type="button"
                    className={`sidebar-link organization-child${active ? " is-active" : ""}`}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    disabled={busy}
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setCatalogueOpen(true);
                      setMobileOpen(false);
                      onNavigate(item.page);
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="sidebar-link-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={`sidebar-link organization-toggle${purchasesActive ? " is-active" : ""}`}
              aria-label="Achats"
              aria-expanded={purchasesOpen}
              aria-controls="purchases-submenu"
              aria-current={purchasesActive ? "location" : undefined}
              disabled={busy}
              title={collapsed ? "Achats" : undefined}
              onClick={() => setPurchasesOpen((value) => !value)}
            >
              <Icon name="purchases" />
              <span className="sidebar-link-label">Achats</span>
              <span className="organization-indicator" aria-hidden="true">
                ›
              </span>
            </button>
            <div
              id="purchases-submenu"
              className="organization-submenu"
              role="group"
              aria-label="Rubriques Achats"
              hidden={!purchasesOpen}
            >
              {purchasesItems.map((item) => {
                const active = page === item.page;
                return (
                  <button
                    key={item.page}
                    type="button"
                    className={`sidebar-link organization-child${active ? " is-active" : ""}`}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    disabled={busy}
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setPurchasesOpen(true);
                      setMobileOpen(false);
                      onNavigate(item.page);
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="sidebar-link-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className={`sidebar-link organization-toggle${stockActive ? " is-active" : ""}`}
              aria-label="Stock"
              aria-expanded={stockOpen}
              aria-controls="stock-submenu"
              aria-current={stockActive ? "location" : undefined}
              disabled={busy}
              title={collapsed ? "Stock" : undefined}
              onClick={() => setStockOpen((value) => !value)}
            >
              <Icon name="stock" />
              <span className="sidebar-link-label">Stock</span>
              <span className="organization-indicator" aria-hidden="true">
                ›
              </span>
            </button>
            <div
              id="stock-submenu"
              className="organization-submenu"
              role="group"
              aria-label="Rubriques Stock"
              hidden={!stockOpen}
            >
              {stockItems.map((item) => {
                const active = page === item.page;
                return (
                  <button
                    key={item.page}
                    type="button"
                    className={`sidebar-link organization-child${active ? " is-active" : ""}`}
                    aria-label={item.label}
                    aria-current={active ? "page" : undefined}
                    disabled={busy}
                    title={collapsed ? item.label : undefined}
                    onClick={() => {
                      setStockOpen(true);
                      setMobileOpen(false);
                      onNavigate(item.page);
                    }}
                  >
                    <Icon name={item.icon} />
                    <span className="sidebar-link-label">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </nav>
      <div className="sidebar-footer">
        <button
          type="button"
          className={`sidebar-link${page === "password" ? " is-active" : ""}`}
          aria-label="Mot de passe"
          aria-current={page === "password" ? "page" : undefined}
          disabled={busy}
          title={collapsed ? "Mot de passe" : undefined}
          onClick={() => {
            setMobileOpen(false);
            onNavigate("password");
          }}
        >
          <Icon name="password" />
          <span className="sidebar-link-label">Mot de passe</span>
        </button>
        <button
          type="button"
          className="sidebar-logout"
          aria-label="Déconnexion"
          title={collapsed ? "Déconnexion" : undefined}
          disabled={busy}
          onClick={onLogout}
        >
          <Icon name="logout" />
          <span className="sidebar-link-label">Déconnexion</span>
        </button>
      </div>
    </aside>
  );
}
