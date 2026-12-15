import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../../services/api";
import type { User } from "../../services/api";
import {
  listStockBalances,
  type StockBalanceFilters,
  type StockBalancesPage,
} from "../../services/api/stock";

type Props = {
  user: User;
  onAuthFailure: (
    error: ApiError,
    allowRefresh?: boolean,
  ) => Promise<User | null>;
  onBusyChange: (busy: boolean) => void;
};

const pageSize = 20;

const emptyFilters: StockBalanceFilters = {
  search: "",
  storageLocationId: null,
  lotStatusCode: "",
  expiresOnOrBefore: "",
  availableOnly: false,
};

function message(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Une erreur inattendue est survenue.";
  if (error.code === "invalid_pagination")
    return "Les filtres saisis ne sont pas valides.";
  if (error.status === 0)
    return "Impossible de joindre le serveur. Vérifiez le réseau.";
  if (error.status === 401)
    return "Session absente, expirée ou révoquée. Reconnectez-vous.";
  if (error.status === 403)
    return "Accès refusé par le serveur. Votre rôle a peut-être changé.";
  return `Le stock n’a pas pu être chargé (${error.status}).`;
}
const maxBigintId = "9223372036854775807";

function validStorageLocationId(value: string): boolean {
  if (!/^\d+$/.test(value)) return false;
  const normalized = value.replace(/^0+/, "");
  return normalized.length > 0 &&
    (normalized.length < 19 ||
      (normalized.length === 19 && normalized <= maxBigintId));
}

function hasQuantity(value: string): boolean {
  return /[1-9]/.test(value);
}

function readableLotStatus(code: string): string {
  const labels: Record<string, string> = {
    AVAILABLE: "Utilisable",
    RELEASED: "Libéré",
    QUARANTINE: "Quarantaine",
  };
  const label = labels[code.toUpperCase()];
  return label ? `${label} (${code})` : code;
}

export default function StockBalances({
  user,
  onAuthFailure,
  onBusyChange,
}: Props) {
  const [draft, setDraft] = useState<StockBalanceFilters>(emptyFilters);
  const [filters, setFilters] = useState<StockBalanceFilters>(emptyFilters);
  const [page, setPage] = useState(1);
  const [reloadToken, setReloadToken] = useState(0);
  const [result, setResult] = useState<StockBalancesPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterError, setFilterError] = useState<string | null>(null);
  const requestId = useRef(0);

  useEffect(() => {
    const current = ++requestId.current;
    let cancelled = false;
    setLoading(true);
    setError(null);
    onBusyChange(true);

    async function load() {
      try {
        let response: StockBalancesPage;
        try {
          response = await listStockBalances(page, pageSize, filters);
        } catch (caught) {
          if (
            !(caught instanceof ApiError) ||
            (caught.status !== 401 && caught.status !== 403)
          )
            throw caught;
          const refreshed = await onAuthFailure(caught);
          if (
            caught.status !== 401 ||
            !refreshed ||
            refreshed.id !== user.id ||
            refreshed.password_change_required
          )
            throw caught;
          try {
            response = await listStockBalances(page, pageSize, filters);
          } catch (retry) {
            if (
              retry instanceof ApiError &&
              (retry.status === 401 || retry.status === 403)
            )
              await onAuthFailure(retry, false);
            throw retry;
          }
        }
        if (!cancelled && current === requestId.current) {
          setResult(response);
        }
      } catch (caught) {
        if (!cancelled && current === requestId.current) {
          setResult(null);
          setError(message(caught));
        }
      } finally {
        if (!cancelled && current === requestId.current) {
          setLoading(false);
          onBusyChange(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [page, filters, reloadToken, user.id, onAuthFailure, onBusyChange]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const storageLocationId = draft.storageLocationId?.trim() || null;
    if (storageLocationId && !validStorageLocationId(storageLocationId)) {
      setFilterError("Saisissez un identifiant d’emplacement positif valide.");
      return;
    }
    setFilterError(null);
    setPage(1);
    setFilters({
      ...draft,
      search: draft.search.trim(),
      storageLocationId,
      lotStatusCode: draft.lotStatusCode.trim(),
    });
  }

  function resetFilters() {
    setDraft(emptyFilters);
    setPage(1);
    setFilters(emptyFilters);
    setFilterError(null);
  }

  return (
    <section className="stock-page">
      <h1>Soldes</h1>
      <p>
        Consultation en lecture seule. La quantité physique est ce qui se
        trouve dans l’emplacement ; la quantité disponible exclut les lots et
        emplacements non utilisables ainsi que les quantités réservées ou bloquées.
        Une disponibilité nulle peut aussi signifier que tout le solde est réservé
        ou bloqué ; le statut du lot reste affiché séparément.
      </p>

      <form className="users-toolbar stock-filters" onSubmit={applyFilters}>
        <div>
          <label htmlFor="stock-search">Produit ou lot</label>
          <input
            id="stock-search"
            value={draft.search}
            maxLength={100}
            onChange={(event) => setDraft({ ...draft, search: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor="stock-location">Identifiant d’emplacement</label>
          <input
            id="stock-location"
            type="text"
            inputMode="numeric"
            maxLength={19}
            value={draft.storageLocationId ?? ""}
            aria-invalid={Boolean(filterError)}
            aria-describedby={filterError ? "stock-location-error" : undefined}
            onChange={(event) => {
              setDraft({ ...draft, storageLocationId: event.target.value });
              setFilterError(null);
            }}
          />
          {filterError && <p className="field-error" id="stock-location-error" role="alert">{filterError}</p>}
        </div>
        <div>
          <label htmlFor="stock-status">Statut du lot (code)</label>
          <input
            id="stock-status"
            value={draft.lotStatusCode}
            maxLength={32}
            onChange={(event) => setDraft({ ...draft, lotStatusCode: event.target.value })}
          />
        </div>
        <div>
          <label htmlFor="stock-expiry">Périme au plus tard le</label>
          <input
            id="stock-expiry"
            type="date"
            value={draft.expiresOnOrBefore}
            onChange={(event) => setDraft({ ...draft, expiresOnOrBefore: event.target.value })}
          />
        </div>
        <label className="stock-checkbox">
          <input
            type="checkbox"
            checked={draft.availableOnly}
            onChange={(event) => setDraft({ ...draft, availableOnly: event.target.checked })}
          />
          Disponible uniquement
        </label>
        <button type="submit" disabled={loading}>Appliquer</button>
        <button type="button" className="quiet" disabled={loading} onClick={resetFilters}>
          Réinitialiser
        </button>
      </form>

      {loading && <p role="status">Chargement du stock…</p>}
      {!loading && error && (
        <>
          <p className="error" role="alert">{error}</p>
          <button className="quiet" onClick={() => setReloadToken((value) => value + 1)}>
            Réessayer
          </button>
        </>
      )}
      {!loading && result && result.items.length === 0 && (
        <p>Aucune ligne de stock ne correspond à ces critères.</p>
      )}
      {!loading && result && result.items.length > 0 && (
        <div
          className="stock-table-wrapper"
          role="region"
          aria-label="Résultats du stock"
          tabIndex={0}
        >
          <table className="stock-table">
            <thead>
              <tr>
                <th scope="col">Produit</th>
                <th scope="col">Lot</th>
                <th scope="col">Péremption</th>
                <th scope="col">Emplacement</th>
                <th scope="col">Statut</th>
                <th scope="col" className="numeric">Quantité physique</th>
                <th scope="col" className="numeric">Quantité disponible</th>
              </tr>
            </thead>
            <tbody>
              {result.items.map((item) => (
                <tr key={`${item.lot_id}-${item.storage_location_id}`}>
                  <td>
                    <strong>{item.product_code}</strong>
                    <div>{item.product_name}</div>
                  </td>
                  <td>{item.lot_number}</td>
                  <td>
                    {item.expiration_date
                      ? <time dateTime={item.expiration_date}>{item.expiration_date}</time>
                      : "Non renseignée"}
                  </td>
                  <td>
                    {item.location_code}
                    <div className="muted">{item.warehouse_code}</div>
                  </td>
                  <td>
                    {readableLotStatus(item.lot_status_code)}
                  </td>
                  <td className="numeric">{item.physical_quantity} {item.unit_of_measure_code}</td>
                  <td className="numeric">
                    {item.available_quantity} {item.unit_of_measure_code}
                    {hasQuantity(item.reserved_quantity) && (
                      <div className="muted">Réservé : {item.reserved_quantity} {item.unit_of_measure_code}</div>
                    )}
                    {hasQuantity(item.blocked_quantity) && (
                      <div className="muted">Bloqué : {item.blocked_quantity} {item.unit_of_measure_code}</div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && result && (
        <div className="pagination">
          <button className="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Précédent
          </button>
          <span>
            Page {result.page} · {result.total_count} ligne(s)
          </span>
          <button
            className="quiet"
            disabled={result.page * result.page_size >= result.total_count}
            onClick={() => setPage(page + 1)}
          >
            Suivant
          </button>
        </div>
      )}
    </section>
  );
}
