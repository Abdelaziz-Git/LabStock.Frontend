import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
  ApiError,
  changePassword,
  login,
  logout,
  passwordValid,
  session,
} from "../services/api";
import Laboratory from "../features/laboratory/Laboratory";
import CatalogueProducts from "../features/catalogue/CatalogueProducts";
import CatalogueManufacturers from "../features/catalogue/CatalogueManufacturers";
import Sidebar from "../components/Sidebar";
import AccountMenu from "../components/AccountMenu";
import type { Page } from "../components/Sidebar";
import { StorageLocationsPage } from "../features/storage/StorageLocations";
import Users from "../features/users/Users";
import Warehouses from "../features/warehouses/Warehouses";
import Suppliers from "../features/suppliers/Suppliers";
import PurchaseRequests from "../features/purchasing/PurchaseRequests";
import PurchaseOrders from "../features/purchasing/PurchaseOrders";
import ReceiptPreparations from "../features/purchasing/ReceiptPreparations";
import StockBalances from "../features/stock/StockBalances";

type User = Awaited<ReturnType<typeof session>>;

function message(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Une erreur inattendue est survenue. Réessayez.";
  if (error.code === "api_configuration")
    return "La configuration de l’adresse API est invalide : indiquez une origine HTTPS sans chemin ni identifiants.";
  if (error.status === 0)
    return "Impossible de joindre le serveur. Vérifiez la connexion, HTTPS et la configuration CORS.";
  if (error.code === "password_change_required")
    return "Le renouvellement est refusé : reconnectez-vous pour changer votre mot de passe.";
  if (error.code === "coordination_unavailable")
    return "Le renouvellement sécurisé entre onglets est indisponible. Reconnectez-vous.";
  if (error.code === "invalid_current_password")
    return "Le mot de passe actuel est incorrect.";
  if (error.code === "invalid_new_password")
    return "Le nouveau mot de passe ne respecte pas la politique du serveur.";
  if (error.status === 401)
    return "Session absente, expirée ou révoquée. Reconnectez-vous.";
  if (error.status === 403) return "Accès refusé par le serveur.";
  if (error.status === 409)
    return "Le compte a changé pendant la demande. Reconnectez-vous avant de réessayer.";
  if (error.status === 429)
    return "Trop de demandes. Patientez avant de réessayer.";
  return `La demande a été refusée ou le serveur est indisponible (${error.status}).`;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [page, setPage] = useState<Page>("laboratory");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const channel = useRef<BroadcastChannel | null>(null);
  const generation = useRef(0);
  const busyRef = useRef(false);
  const pendingVerification = useRef(false);
  const manualReconnect = useRef(false);
  const pageRef = useRef(page);
  const pendingScreenChangesRef = useRef(false);
  const pendingProductChangesRef = useRef(false);
  const pendingManufacturerChangesRef = useRef(false);
  const pendingSupplierChangesRef = useRef(false);
  const pendingPurchaseRequestChangesRef = useRef(false);
  const pendingPurchaseOrderChangesRef = useRef(false);
  const pendingReceiptPreparationChangesRef = useRef(false);
  const passwordDraftRef = useRef(false);
  const [catalogueReferenceVersion, setCatalogueReferenceVersion] = useState(0);
  const [purchaseOrderSourceId, setPurchaseOrderSourceId] = useState<
    string | null
  >(null);
  const [purchaseRequestTargetId, setPurchaseRequestTargetId] = useState<
    string | null
  >(null);

  const reportPendingScreenChanges = useCallback((pending: boolean) => {
    pendingScreenChangesRef.current = pending;
  }, []);
  const reportProductChanges = useCallback((pending: boolean) => {
    pendingProductChangesRef.current = pending;
    pendingScreenChangesRef.current = pending;
  }, []);
  const reportManufacturerChanges = useCallback((pending: boolean) => {
    pendingManufacturerChangesRef.current = pending;
    pendingScreenChangesRef.current = pending;
  }, []);
  const reportSupplierChanges = useCallback((pending: boolean) => {
    pendingSupplierChangesRef.current = pending;
    pendingScreenChangesRef.current = pending;
  }, []);
  const reportPurchaseRequestChanges = useCallback((pending: boolean) => {
    pendingPurchaseRequestChangesRef.current = pending;
    pendingScreenChangesRef.current = pending;
  }, []);
  const reportPurchaseOrderChanges = useCallback((pending: boolean) => {
    pendingPurchaseOrderChangesRef.current = pending;
    pendingScreenChangesRef.current = pending;
  }, []);
  const hasPendingScreenChanges = () =>
    pendingScreenChangesRef.current ||
    pendingProductChangesRef.current ||
    pendingManufacturerChangesRef.current ||
    pendingSupplierChangesRef.current ||
    pendingPurchaseRequestChangesRef.current ||
    pendingPurchaseOrderChangesRef.current ||
    pendingReceiptPreparationChangesRef.current ||
    (page === "password" && Boolean(current || next || confirmation));
  const confirmLeavingScreen = () =>
    !hasPendingScreenChanges() ||
    window.confirm(
      "Quitter cet écran ? Tout contenu non enregistré ou résultat à vérifier présent ici sera perdu. Aucune mutation ne sera rejouée.",
    );
  const navigate = (nextPage: Page) => {
    if (nextPage === page) return;
    if (!confirmLeavingScreen()) return;
    if (page === "products" || page === "manufacturers") {
      if (nextPage !== "products" && nextPage !== "manufacturers") {
        pendingProductChangesRef.current = false;
        pendingManufacturerChangesRef.current = false;
      }
    } else {
      if (page === "suppliers") pendingSupplierChangesRef.current = false;
      if (page === "purchase-requests")
        pendingPurchaseRequestChangesRef.current = false;
      if (page === "purchase-orders")
        pendingPurchaseOrderChangesRef.current = false;
      if (page === "receipt-preparations")
        pendingReceiptPreparationChangesRef.current = false;
      pendingScreenChangesRef.current = false;
    }
    pendingScreenChangesRef.current = false;
    if (page === "password") {
      setCurrent("");
      setNext("");
      setConfirmation("");
    }
    setPage(nextPage);
  };

  const announce = () => channel.current?.postMessage("session-changed");
  const verify = useCallback(async (allowRefresh: boolean, initial = false) => {
    const requestId = ++generation.current;
    try {
      const currentUser = await session(allowRefresh);
      if (requestId !== generation.current) return;
      setUser(currentUser);
      if (currentUser.role !== "Admin" && pageRef.current === "users") {
        pendingScreenChangesRef.current = false;
        setPage("laboratory");
      }
      setError("");
    } catch (e) {
      if (requestId !== generation.current) return;
      setUser(null);
      if (
        e instanceof ApiError &&
        e.status === 401 &&
        initial &&
        e.code !== "coordination_unavailable"
      ) {
        setNotice(
          "Aucune session active. Si votre session a expiré ou a été révoquée, reconnectez-vous.",
        );
      } else setError(message(e));
    } finally {
      if (requestId === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  useEffect(() => {
    const preventLeavingDuringRequest = (event: BeforeUnloadEvent) => {
      if (
        !busyRef.current &&
        !pendingScreenChangesRef.current &&
        !pendingProductChangesRef.current &&
        !pendingManufacturerChangesRef.current &&
        !pendingSupplierChangesRef.current &&
        !pendingPurchaseRequestChangesRef.current &&
        !pendingPurchaseOrderChangesRef.current &&
        !passwordDraftRef.current
      )
        return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventLeavingDuringRequest);
    return () =>
      window.removeEventListener("beforeunload", preventLeavingDuringRequest);
  }, []);

  useEffect(() => {
    passwordDraftRef.current =
      page === "password" && Boolean(current || next || confirmation);
  }, [page, current, next, confirmation]);

  const profileAuthFailure = useCallback(
    async (failure: ApiError, allowRefresh = true): Promise<User | null> => {
      const requestId = ++generation.current;
      try {
        const currentUser = await session(
          failure.status === 401 && allowRefresh,
        );
        if (requestId !== generation.current) return null;
        setUser(currentUser);
        if (
          (page === "users" &&
            (failure.status === 403 || currentUser.role !== "Admin")) ||
          ((page === "warehouses" || page === "storage-locations") &&
            failure.status === 403 &&
            currentUser.role !== "Admin")
        ) {
          pendingScreenChangesRef.current = false;
          setPage("laboratory");
          setError(
            failure.code === "account_changed"
              ? "Le compte ou le rôle a changé : la modification n’a pas été envoyée."
              : "Accès refusé : vos droits ont changé ou le serveur refuse cette opération.",
          );
        } else if (failure.code === "account_changed")
          setError(
            "Le compte ou le rôle a changé : la modification n’a pas été envoyée.",
          );
        return currentUser;
      } catch (e) {
        if (requestId === generation.current) {
          setUser(null);
          setError(message(e));
        }
        return null;
      }
    },
    [page],
  );

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void verify(true, true);
    });
    const revision = generation;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      if (manualReconnect.current) return;
      if (busyRef.current) pendingVerification.current = true;
      else void verify(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      bc = new BroadcastChannel("labstock-session");
      channel.current = bc;
      bc.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data !== "session-changed" || manualReconnect.current) return;
        if (busyRef.current) pendingVerification.current = true;
        else void verify(false);
      };
    }
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
      bc?.close();
      channel.current = null;
      revision.current++;
    };
  }, [verify]);

  useEffect(() => {
    if (loading) return;
    document
      .querySelector<HTMLElement>(".content > section:not([hidden]) h1")
      ?.focus();
  }, [page, loading, user?.id]);

  const manufacturerCreated = useCallback(() => {
    setCatalogueReferenceVersion((version) => version + 1);
  }, []);

  const clearPendingDrafts = () => {
    pendingScreenChangesRef.current = false;
    pendingProductChangesRef.current = false;
    pendingManufacturerChangesRef.current = false;
    pendingSupplierChangesRef.current = false;
    pendingPurchaseRequestChangesRef.current = false;
    pendingPurchaseOrderChangesRef.current = false;
  };

  const begin = () => {
    generation.current++;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setNotice("");
  };
  const finish = useCallback(() => {
    busyRef.current = false;
    setBusy(false);
    if (pendingVerification.current) {
      pendingVerification.current = false;
      void verify(false);
    }
  }, [verify]);
  // Stable identity: child screens list it in effect dependencies, and a new function on each render would reload them endlessly.
  const setProfileBusy = useCallback(
    (value: boolean) => {
      if (value) {
        generation.current++;
        busyRef.current = true;
        setBusy(true);
      } else finish();
    },
    [finish],
  );
  const selfDeactivated = () => {
    generation.current++;
    pendingVerification.current = false;
    manualReconnect.current = true;
    setUser(null);
    setPage("laboratory");
    setError(
      "Votre compte a été désactivé et votre session révoquée. Contactez un administrateur.",
    );
    announce();
  };
  const selfDeactivationUncertain = () => {
    generation.current++;
    pendingVerification.current = false;
    manualReconnect.current = true;
    setUser(null);
    setPage("laboratory");
    setError(
      "Résultat de désactivation inconnu : le compte peut être désactivé et la session peut rester active. Vérifiez auprès d’un administrateur avant de vous reconnecter.",
    );
    announce();
  };
  const onLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      !/^[^@\s]+@[^@\s]+$/.test(email) ||
      email.length > 255 ||
      !password.trim()
    ) {
      setError("Renseignez une adresse e-mail valide et votre mot de passe.");
      return;
    }
    begin();
    try {
      const loggedIn = await login(email, password);
      manualReconnect.current = false;
      setUser(loggedIn);
      setPassword("");
      clearPendingDrafts();
      setPage("laboratory");
    } catch (e) {
      setPassword("");
      setError(
        e instanceof ApiError && e.status === 401
          ? "Connexion refusée. Vérifiez vos identifiants ; le compte peut être temporairement verrouillé."
          : e instanceof ApiError &&
              e.status === 0 &&
              e.code !== "api_configuration"
            ? "Résultat de connexion inconnu. Vérifiez la connexion au serveur avant de réessayer."
            : message(e),
      );
    } finally {
      announce();
      finish();
    }
  };

  const onLogout = async () => {
    if (!confirmLeavingScreen()) return;
    begin();
    try {
      const response = await logout();
      if ((await response.json()) !== true) throw new ApiError(500);
      setUser(null);
      clearPendingDrafts();
      setCurrent("");
      setNext("");
      setConfirmation("");
      setNotice("Vous êtes déconnecté.");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setUser(null);
        clearPendingDrafts();
        setCurrent("");
        setNext("");
        setConfirmation("");
      } else if (e instanceof ApiError && e.status === 403) {
        await verify(false);
      }
      setError(
        `Déconnexion non confirmée : ${message(e)} La session serveur peut rester active. Réessayez ou contactez un administrateur pour la révoquer.`,
      );
    } finally {
      announce();
      finish();
    }
  };

  const onChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!current) {
      setError("Renseignez le mot de passe actuel.");
      return;
    }
    if (!passwordValid(next)) {
      setError(
        "Le nouveau mot de passe doit contenir au moins 8 caractères, ne pas être uniquement composé d’espaces et ne pas dépasser 72 octets UTF-8.",
      );
      return;
    }
    if (next !== confirmation) {
      setError("La confirmation ne correspond pas au nouveau mot de passe.");
      return;
    }
    begin();
    try {
      await changePassword(current, next);
      clearPendingDrafts();
      passwordDraftRef.current = false;
      setUser(null);
      setCurrent("");
      setNext("");
      setConfirmation("");
      setNotice(
        "Mot de passe modifié. Toutes les sessions ont été fermées ; reconnectez-vous.",
      );
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 409)) {
        setUser(null);
        setCurrent("");
        setNext("");
        setConfirmation("");
      } else if (e instanceof ApiError && e.status === 403) {
        await verify(false);
      }
      setError(
        e instanceof ApiError &&
          e.status === 0 &&
          e.code !== "api_configuration"
          ? "Résultat inconnu : le serveur a peut-être modifié le mot de passe. Ne répétez pas la demande automatiquement ; vérifiez en vous reconnectant."
          : message(e),
      );
    } finally {
      announce();
      finish();
    }
  };

  const mandatory = user?.password_change_required === true;
  return (
    <div className="app">
      <header className={`topbar${user ? " authenticated-topbar" : ""}`}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            L
          </span>
          <span className="brand-name">LabStock</span>
        </div>
        {user && (
          <AccountMenu
            user={user}
            busy={busy}
            onChangePassword={() => navigate("password")}
            onLogout={onLogout}
          />
        )}
      </header>
      {loading ? (
        <main className="center">
          <p role="status">Vérification de la session…</p>
        </main>
      ) : !user ? (
        <main className="center login-page">
          <section className="card login">
            <span className="eyebrow login-badge">
              <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                <path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6zM9 12l2 2 4-4" />
              </svg>
              ESPACE SÉCURISÉ
            </span>
            <h1 tabIndex={-1}>Connexion</h1>
            <p className="login-lead">Accédez à votre espace de laboratoire.</p>
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <form onSubmit={onLogin} noValidate>
              <label htmlFor="email">Adresse e-mail (obligatoire)</label>
              <div className="field-with-icon">
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                  <path d="M4 6h16v12H4zM4 7l8 6 8-6" />
                </svg>
                <input
                  id="email"
                  type="email"
                  autoComplete="username"
                  placeholder="nom@laboratoire.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <label htmlFor="password">Mot de passe (obligatoire)</label>
              <div className="field-with-icon has-toggle">
                <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                  <path d="M7 10V7a5 5 0 0 1 10 0v3M5 10h14v11H5zM12 14v3" />
                </svg>
                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="Votre mot de passe"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="field-toggle"
                  aria-pressed={showPassword}
                  aria-label={
                    showPassword ? "Masquer la saisie" : "Afficher la saisie"
                  }
                  onClick={() => setShowPassword((value) => !value)}
                >
                  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">
                    {showPassword ? (
                      <path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a15 15 0 0 1-3 3.8M6.5 6.6A15 15 0 0 0 2.5 12S6 19 12 19a9.7 9.7 0 0 0 4-.9" />
                    ) : (
                      <path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6" />
                    )}
                  </svg>
                </button>
              </div>
              <button type="submit" className="login-submit" disabled={busy}>
                {busy ? "Connexion en cours…" : "Se connecter"}
              </button>
            </form>
            <p className="help">
              Votre compte est créé par un administrateur. Contactez-le si vous
              ne pouvez pas accéder à votre compte.
            </p>
          </section>
        </main>
      ) : (
        <div className="app-layout">
          <Sidebar
            role={user.role}
            page={mandatory ? "password" : page}
            passwordOnly={mandatory}
            busy={busy}
            onNavigate={navigate}
            onLogout={onLogout}
          />
          <main className="content">
            {!mandatory && page !== "laboratory" && (
              <nav className="breadcrumb" aria-label="Fil d’Ariane">
                <span>
                  {page === "products" || page === "manufacturers"
                    ? "Catalogue"
                    : page === "purchase-requests" ||
                        page === "purchase-orders" ||
                        page === "receipt-preparations"
                      ? "Achats"
                      : page === "stock-balances"
                        ? "Stock"
                        : "Organisation"}
                </span>
                <span aria-hidden="true">/</span>
                <span aria-current="page">
                  {page === "password"
                    ? "Mot de passe"
                    : page === "users"
                      ? "Utilisateurs"
                      : page === "products"
                        ? "Produits"
                        : page === "manufacturers"
                          ? "Fabricants"
                          : page === "storage-locations"
                            ? "Emplacements"
                            : page === "suppliers"
                              ? "Fournisseurs"
                              : page === "purchase-requests"
                                ? "Demandes d’achat"
                                : page === "purchase-orders"
                                  ? "Commandes"
                                  : page === "receipt-preparations"
                                    ? "Préparations de réception"
                                    : page === "stock-balances"
                                      ? "Soldes"
                                      : "Entrepôts"}
                </span>
              </nav>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            {notice && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {mandatory || page === "password" ? (
              <section className="panel">
                <span className="eyebrow">SÉCURITÉ DU COMPTE</span>
                <h1 tabIndex={-1}>
                  {mandatory
                    ? "Changement de mot de passe obligatoire"
                    : "Changer mon mot de passe"}
                </h1>
                <p>
                  {mandatory
                    ? "Avant de continuer, choisissez un nouveau mot de passe. Une nouvelle connexion sera nécessaire."
                    : "Après modification, toutes vos sessions seront fermées et vous devrez vous reconnecter."}
                </p>
                <form onSubmit={onChange} noValidate>
                  <label htmlFor="current">Mot de passe actuel</label>
                  <input
                    id="current"
                    type="password"
                    autoComplete="current-password"
                    value={current}
                    onChange={(e) => setCurrent(e.target.value)}
                    required
                  />
                  <label htmlFor="new-password">Nouveau mot de passe</label>
                  <input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    aria-describedby="password-help"
                    value={next}
                    onChange={(e) => setNext(e.target.value)}
                    required
                  />
                  <p id="password-help" className="field-help">
                    Au moins 8 caractères, pas uniquement des espaces, et au
                    plus 72 octets UTF-8.
                  </p>
                  <label htmlFor="confirmation">
                    Confirmer le nouveau mot de passe
                  </label>
                  <input
                    id="confirmation"
                    type="password"
                    autoComplete="new-password"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    required
                  />
                  <button disabled={busy}>
                    {busy
                      ? "Modification en cours…"
                      : "Modifier mon mot de passe"}
                  </button>
                </form>
              </section>
            ) : page === "laboratory" ? (
              <Laboratory
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPendingScreenChanges}
              />
            ) : page === "users" && user.role === "Admin" ? (
              <Users
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPendingScreenChanges}
                onSelfDeactivated={selfDeactivated}
                onSelfDeactivationUncertain={selfDeactivationUncertain}
              />
            ) : page === "warehouses" ? (
              <Warehouses
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPendingScreenChanges}
              />
            ) : page === "storage-locations" ? (
              <StorageLocationsPage
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPendingScreenChanges}
              />
            ) : page === "suppliers" ? (
              <Suppliers
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportSupplierChanges}
              />
            ) : page === "products" || page === "manufacturers" ? (
              <>
                <section hidden={page !== "products"}>
                  <CatalogueProducts
                    key={user.id}
                    user={user}
                    onAuthFailure={profileAuthFailure}
                    onBusyChange={setProfileBusy}
                    onPendingChangesChange={reportProductChanges}
                    referenceVersion={catalogueReferenceVersion}
                  />
                </section>
                <section hidden={page !== "manufacturers"}>
                  <CatalogueManufacturers
                    key={user.id}
                    user={user}
                    onAuthFailure={profileAuthFailure}
                    onBusyChange={setProfileBusy}
                    onPendingChangesChange={reportManufacturerChanges}
                    onManufacturerCreated={manufacturerCreated}
                  />
                </section>
              </>
            ) : page === "stock-balances" ? (
              <StockBalances
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
              />
            ) : page === "purchase-requests" ? (
              <PurchaseRequests
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPurchaseRequestChanges}
                initialRequestId={purchaseRequestTargetId}
                onInitialRequestHandled={() => setPurchaseRequestTargetId(null)}
                onCreatePurchaseOrder={(requestId) => {
                  if (!confirmLeavingScreen()) return;
                  pendingPurchaseRequestChangesRef.current = false;
                  pendingScreenChangesRef.current = false;
                  setPurchaseOrderSourceId(requestId);
                  setPage("purchase-orders");
                }}
              />
            ) : page === "purchase-orders" ? (
              <PurchaseOrders
                key={user.id}
                user={user}
                initialRequestId={purchaseOrderSourceId}
                onInitialRequestHandled={() => setPurchaseOrderSourceId(null)}
                onOpenPurchaseRequest={(requestId) => {
                  setPurchaseRequestTargetId(requestId);
                  navigate("purchase-requests");
                }}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={reportPurchaseOrderChanges}
              />
            ) : page === "receipt-preparations" ? (
              <ReceiptPreparations
                key={user.id}
                user={user}
                onAuthFailure={profileAuthFailure}
                onBusyChange={setProfileBusy}
                onPendingChangesChange={(pending) => {
                  pendingReceiptPreparationChangesRef.current = pending;
                  pendingScreenChangesRef.current = pending;
                }}
              />
            ) : null}
          </main>
        </div>
      )}
    </div>
  );
}
