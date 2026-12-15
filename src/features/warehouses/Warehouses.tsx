import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import ActionDialog from "../../components/ActionDialog";
import {
  ApiError,
  createWarehouse,
  getWarehouse,
  listWarehouses,
  updateWarehouse,
} from "../../services/api";
import type {
  User,
  Warehouse,
  WarehouseFields,
  WarehouseVersion,
  WarehousesPage,
} from "../../services/api";

type Props = {
  user: User;
  onAuthFailure: (
    error: ApiError,
    allowRefresh?: boolean,
  ) => Promise<User | null>;
  onBusyChange: (busy: boolean) => void;
  onPendingChangesChange: (pending: boolean) => void;
};

type FieldErrors = Partial<Record<keyof WarehouseFields, string>>;
const pageSize = 10;

function toFields(warehouse: Warehouse): WarehouseFields {
  return { code: warehouse.code, name: warehouse.name };
}

function validate(fields: WarehouseFields): FieldErrors {
  const errors: FieldErrors = {};
  for (const [key, label, maximum] of [
    ["code", "Le code", 32],
    ["name", "Le nom", 200],
  ] as const) {
    const value = fields[key];
    if (!value) errors[key] = "Ce champ est obligatoire.";
    else if (!value.trim()) errors[key] = "Saisissez un texte non vide.";
    else if (value !== value.trim())
      errors[key] = "Les espaces en début ou fin ne sont pas autorisés.";
    else if (value.length > maximum)
      errors[key] = `${label} : ${maximum} caractères maximum.`;
  }
  return errors;
}

function message(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Une erreur inattendue est survenue.";
  if (error.code === "api_configuration")
    return "La configuration de l’adresse API est invalide.";
  if (error.code === "duplicate_code")
    return "Ce code d’entrepôt est déjà utilisé.";
  if (error.code === "laboratory_profile_unavailable")
    return "Le profil laboratoire est absent ou inactif. Un administrateur doit le rétablir avant de créer un entrepôt.";
  if (error.code === "account_changed")
    return "Le compte ou le rôle a changé : la modification n’a pas été envoyée.";
  if (error.code === "password_change_required")
    return "Un changement de mot de passe est obligatoire avant de poursuivre.";
  if (error.status === 0)
    return "Impossible de joindre le serveur. Vérifiez le réseau, HTTPS et CORS.";
  if (error.status === 401)
    return "Session absente, expirée ou révoquée. Reconnectez-vous.";
  if (error.status === 403)
    return "Accès refusé par le serveur. Votre rôle a peut-être changé.";
  if (error.status === 404)
    return "Cet entrepôt n’existe plus. Actualisez la liste.";
  if (error.status === 428)
    return "La version ETag est requise. Relisez le détail avant de sauvegarder.";
  if (error.status === 412)
    return "Une autre modification a eu lieu. Votre brouillon est conservé ; lisez la dernière version.";
  if (error.status === 400)
    return "La demande a été refusée. Vérifiez les champs ou le jeton CSRF.";
  return `La demande a été refusée ou le serveur est indisponible (${error.status}).`;
}

function uncertainResult(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return (
    error.status >= 500 ||
    (error.status === 0 && error.code !== "api_configuration")
  );
}

function serverErrors(error: ApiError): FieldErrors {
  const result: FieldErrors = {};
  for (const key of ["code", "name"] as const) {
    const messages = error.errors?.[key];
    if (!Array.isArray(messages)) continue;
    const text = messages
      .filter((value): value is string => typeof value === "string")
      .map((value) => {
        if (value === "This field is required.")
          return "Ce champ est obligatoire.";
        if (value === "Use null rather than an empty value.")
          return "Saisissez un texte non vide.";
        if (value === "Leading and trailing whitespace is not allowed.")
          return "Les espaces en début ou fin ne sont pas autorisés.";
        const maximum = /^Maximum length is (\d+) characters\.$/.exec(value);
        return maximum ? `Maximum : ${maximum[1]} caractères.` : value;
      })
      .join(" ");
    if (text) result[key] = text;
  }
  return result;
}

function WarehouseDetails({ version }: { version: WarehouseVersion }) {
  const item = version.warehouse;
  return (
    <dl className="profile-details">
      <div>
        <dt>Code</dt>
        <dd>{item.code}</dd>
      </div>
      <div>
        <dt>Nom</dt>
        <dd>{item.name}</dd>
      </div>
      <div>
        <dt>État</dt>
        <dd>{item.is_active ? "Actif" : "Inactif"}</dd>
      </div>
    </dl>
  );
}

export default function Warehouses({
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
}: Props) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<WarehousesPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, setReload] = useState(0);
  const listSequence = useRef(0);
  const verifyCreate = useRef<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [version, setVersion] = useState<WarehouseVersion | null>(null);
  const [latest, setLatest] = useState<WarehouseVersion | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [mode, setMode] = useState<"create" | "edit" | null>(null);
  const [draft, setDraft] = useState<WarehouseFields>({ code: "", name: "" });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [actionError, setActionError] = useState("");
  const [needsVerification, setNeedsVerification] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [createUncertain, setCreateUncertain] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const returnFocus = useRef<HTMLElement | null>(null);
  const detailSequence = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    const changedDraft =
      mode === "create"
        ? Boolean(draft.code || draft.name)
        : mode === "edit" &&
          version !== null &&
          (draft.code !== version.warehouse.code ||
            draft.name !== version.warehouse.name);
    onPendingChangesChange(
      (needsVerification && mode === "edit") ||
        createUncertain ||
        changedDraft,
    );
    return () => onPendingChangesChange(false);
  }, [
    createUncertain,
    draft,
    mode,
    needsVerification,
    onPendingChangesChange,
    version,
  ]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const id = ++listSequence.current;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        let response: WarehousesPage;
        try {
          response = await listWarehouses(page, pageSize, search);
        } catch (error) {
          if (cancelled || id !== listSequence.current) return;
          if (
            !(error instanceof ApiError) ||
            (error.status !== 401 && error.status !== 403)
          )
            throw error;
          const current = await onAuthFailure(error);
          if (
            error.status !== 401 ||
            !current ||
            current.id !== user.id ||
            current.password_change_required
          )
            throw error;
          try {
            response = await listWarehouses(page, pageSize, search);
          } catch (retry) {
            if (
              retry instanceof ApiError &&
              (retry.status === 401 || retry.status === 403)
            )
              await onAuthFailure(retry, false);
            throw retry;
          }
        }
        if (cancelled || id !== listSequence.current) return;
        setResult(response);
        setListError("");
        if (verifyCreate.current === search) {
          verifyCreate.current = null;
          setCreateUncertain(false);
          setNotice(
            "Liste relue. Vérifiez si l’entrepôt a été créé avant toute nouvelle tentative.",
          );
        }
      } catch (error) {
        if (!cancelled && id === listSequence.current) {
          setResult(null);
          setListError(message(error));
        }
      } finally {
        if (!cancelled && id === listSequence.current) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [page, search, reload, user.id, onAuthFailure]);

  function refreshList() {
    listSequence.current++;
    setResult(null);
    setLoading(true);
    setReload((value) => value + 1);
  }

  function changeSearch(value: string) {
    listSequence.current++;
    setResult(null);
    setLoading(true);
    setSearch(value);
    setPage(1);
  }

  function changePage(value: number) {
    listSequence.current++;
    setResult(null);
    setLoading(true);
    setPage(value);
  }

  async function readDetail(id: number, recovery = false) {
    const requestId = ++detailSequence.current;
    setSelectedId(id);
    setDetailLoading(true);
    setDetailError("");
    if (recovery) {
      setLatest(null);
      setConfirmReplace(false);
    }
    try {
      let response: WarehouseVersion;
      try {
        response = await getWarehouse(id);
      } catch (error) {
        if (
          !(error instanceof ApiError) ||
          (error.status !== 401 && error.status !== 403)
        )
          throw error;
        const current = await onAuthFailure(error);
        if (
          error.status !== 401 ||
          !current ||
          current.id !== user.id ||
          current.password_change_required
        )
          throw error;
        try {
          response = await getWarehouse(id);
        } catch (retry) {
          if (
            retry instanceof ApiError &&
            (retry.status === 401 || retry.status === 403)
          )
            await onAuthFailure(retry, false);
          throw retry;
        }
      }
      if (!mounted.current || requestId !== detailSequence.current) return;
      if (recovery && mode === "edit") setLatest(response);
      else {
        setVersion(response);
        setNeedsVerification(!response.etag);
        setLatest(null);
      }
    } catch (error) {
      if (mounted.current && requestId === detailSequence.current)
        setDetailError(message(error));
    } finally {
      if (mounted.current && requestId === detailSequence.current)
        setDetailLoading(false);
    }
  }

  function beginCreate() {
    if (user.role !== "Admin" || createUncertain) return;
    setSelectedId(null);
    setMode("create");
    setDraft({ code: "", name: "" });
    setFieldErrors({});
    setActionError("");
    setNotice("");
  }

  function beginEdit() {
    if (!version || user.role !== "Admin" || needsVerification) return;
    setDraft(toFields(version.warehouse));
    setFieldErrors({});
    setActionError("");
    setMode("edit");
  }

  function cancelForm(): boolean {
    if (busyRef.current) return false;
    const changedDraft =
      mode === "create"
        ? Boolean(draft.code || draft.name)
        : mode === "edit" &&
          version !== null &&
          (draft.code !== version.warehouse.code ||
            draft.name !== version.warehouse.name);
    if (
      (changedDraft ||
        (needsVerification && mode === "edit") ||
        (createUncertain && mode === "create")) &&
      !window.confirm(
        "Abandonner le brouillon ou l’état à vérifier ? Cette action ne modifiera pas les données du serveur.",
      )
    )
      return false;
    if (mode === "edit" && version) setDraft(toFields(version.warehouse));
    else if (mode === "create" && !createUncertain)
      setDraft({ code: "", name: "" });
    setMode(null);
    setFieldErrors({});
    setActionError("");
    setLatest(null);
    setConfirmReplace(false);
    return true;
  }

  function closeDialog() {
    const closingMode = mode;
    if (closingMode && !cancelForm()) return;
    setSelectedId(null);
    setDetailError("");
  }

  function verifyCreateResult() {
    verifyCreate.current = draft.code;
    setSearch(draft.code);
    setPage(1);
    setResult(null);
    setLoading(true);
    setReload((value) => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      busyRef.current ||
      !mode ||
      user.role !== "Admin" ||
      createUncertain ||
      (mode === "edit" && needsVerification)
    )
      return;
    if (mode === "edit" && (!version || !version.etag)) return;
    const errors = validate(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      setActionError("Corrigez les champs indiqués avant de sauvegarder.");
      return;
    }
    busyRef.current = true;
    onBusyChange(true);
    setBusy(true);
    setActionError("");
    setNotice("");
    try {
      const saved =
        mode === "create"
          ? await createWarehouse(draft, user.id)
          : await updateWarehouse(
              version!.warehouse.warehouse_id,
              draft,
              version!.etag!,
              user.id,
            );
      if (!mounted.current) return;
      setVersion(saved);
      setSelectedId(saved.warehouse.warehouse_id);
      setMode(null);
      setDraft(toFields(saved.warehouse));
      setFieldErrors({});
      setNeedsVerification(!saved.etag);
      setLatest(null);
      setNotice(mode === "create" ? "Entrepôt créé." : "Entrepôt modifié.");
      refreshList();
    } catch (error) {
      if (
        error instanceof ApiError &&
        (error.status === 401 || error.status === 403)
      )
        await onAuthFailure(error);
      if (!mounted.current) return;
      if (mode === "create" && uncertainResult(error)) {
        setCreateUncertain(true);
        setActionError(
          "Résultat de création inconnu : l’entrepôt a peut-être été créé. Vérifiez la liste par code avant toute nouvelle tentative ; la requête ne sera pas rejouée.",
        );
      } else if (
        mode === "edit" &&
        error instanceof ApiError &&
        (error.status === 412 || error.status === 428)
      ) {
        setNeedsVerification(true);
        setLatest(null);
        setActionError(
          error.status === 412
            ? "Conflit de version : votre brouillon est conservé. Lisez la dernière version avant de décider de la suite."
            : "Le serveur exige un ETag. Votre brouillon est conservé ; relisez le détail avant toute nouvelle sauvegarde.",
        );
      } else if (mode === "edit" && uncertainResult(error)) {
        setNeedsVerification(true);
        setLatest(null);
        setActionError(
          "Résultat de modification inconnu : le serveur a peut-être enregistré les changements. Lisez le détail sans répéter la demande.",
        );
      } else {
        if (error instanceof ApiError && error.status === 400)
          setFieldErrors(serverErrors(error));
        setActionError(message(error));
      }
    } finally {
      busyRef.current = false;
      onBusyChange(false);
      if (mounted.current) setBusy(false);
    }
  }

  function useLatest() {
    if (!latest || !confirmReplace) return;
    setVersion(latest);
    setDraft(toFields(latest.warehouse));
    setNeedsVerification(!latest.etag);
    setLatest(null);
    setConfirmReplace(false);
    setFieldErrors({});
    setActionError("");
    setNotice(
      "Dernière version chargée. Votre brouillon précédent a été abandonné après confirmation.",
    );
  }

  return (
    <section>
      <span className="eyebrow">ORGANISATION</span>
      <h1 id="warehouses-title" tabIndex={-1}>
        Entrepôts
      </h1>
      <p>
        Consultation pour les administrateurs et utilisateurs ; création et
        modification réservées aux administrateurs.
      </p>
      {listError && (
        <p className="error" role="alert">
          {listError}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="users-toolbar">
        <div>
          <label htmlFor="warehouse-search">Rechercher par code ou nom</label>
          <input
            id="warehouse-search"
            value={search}
            maxLength={100}
            disabled={busy}
            onChange={(event) => changeSearch(event.target.value)}
          />
        </div>
        {user.role === "Admin" && (
          <button
            disabled={busy || createUncertain}
            onClick={(event) => {
              returnFocus.current = event.currentTarget;
              beginCreate();
            }}
          >
            Créer un entrepôt
          </button>
        )}
        <button
          className="quiet"
          disabled={busy || loading}
          onClick={refreshList}
        >
          Actualiser la liste
        </button>
      </div>
      {loading && <p role="status">Chargement des entrepôts…</p>}
      {!loading && listError && (
        <button className="quiet" onClick={refreshList}>
          Réessayer
        </button>
      )}
      {!loading &&
        result &&
        (result.items.length === 0 ? (
          <p>Aucun entrepôt trouvé.</p>
        ) : (
          <div className="warehouse-list">
            {result.items.map((item) => (
              <article className="panel warehouse-card" key={item.warehouse_id}>
                <div>
                  <h2>{item.code}</h2>
                  <p>{item.name}</p>
                  <p>{item.is_active ? "Actif" : "Inactif"}</p>
                </div>
                <button
                  className="quiet"
                  disabled={busy}
                  onClick={(event) => {
                    returnFocus.current = event.currentTarget;
                    setMode(null);
                    void readDetail(item.warehouse_id);
                  }}
                >
                  Consulter{" "}
                  <span className="visually-hidden">
                    l’entrepôt {item.code}
                  </span>
                </button>
              </article>
            ))}
          </div>
        ))}
      {!loading && result && (
        <div className="pagination">
          <button
            className="quiet"
            disabled={busy || result.page <= 1}
            onClick={() => changePage(result.page - 1)}
          >
            Précédent
          </button>
          <span>
            Page {result.page} · {result.total_count} résultat(s)
          </span>
          <button
            className="quiet"
            disabled={
              busy || result.page * result.page_size >= result.total_count
            }
            onClick={() => changePage(result.page + 1)}
          >
            Suivant
          </button>
        </div>
      )}

      {mode === "create" && user.role === "Admin" && (
        <ActionDialog
          title="Créer un entrepôt"
          busy={busy}
          onClose={closeDialog}
          returnFocus={returnFocus}
        >
          <form className="warehouse-form" onSubmit={save} noValidate>
            <p>
              Le laboratoire actif est associé automatiquement par le serveur.
            </p>
            {actionError && (
              <p className="error" role="alert">
                {actionError}
              </p>
            )}
            {(["code", "name"] as const).map((key) => (
              <div key={key}>
                <label htmlFor={`warehouse-create-${key}`}>
                  {key === "code" ? "Code" : "Nom"} (obligatoire)
                </label>
                <input
                  id={`warehouse-create-${key}`}
                  value={draft[key]}
                  maxLength={key === "code" ? 32 : 200}
                  disabled={busy || createUncertain}
                  aria-invalid={!!fieldErrors[key]}
                  aria-describedby={
                    fieldErrors[key]
                      ? `warehouse-create-error-${key}`
                      : undefined
                  }
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.target.value })
                  }
                />
                {fieldErrors[key] && (
                  <p
                    className="field-error"
                    id={`warehouse-create-error-${key}`}
                  >
                    {fieldErrors[key]}
                  </p>
                )}
              </div>
            ))}
            {createUncertain && (
              <div className="recovery">
                <p>Vérifiez la liste avant de reprendre la création.</p>
                <button
                  type="button"
                  className="quiet"
                  disabled={loading || busy}
                  onClick={verifyCreateResult}
                >
                  Vérifier la liste avant une nouvelle tentative
                </button>
              </div>
            )}
            <div className="actions">
              <button type="submit" disabled={busy || createUncertain}>
                {busy ? "Création en cours…" : "Créer"}
              </button>
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={cancelForm}
              >
                Annuler
              </button>
            </div>
          </form>
        </ActionDialog>
      )}

      {selectedId !== null && mode !== "create" && (
        <ActionDialog
          title={
            mode === "edit" ? "Modifier l’entrepôt" : "Détail de l’entrepôt"
          }
          busy={busy}
          onClose={closeDialog}
          returnFocus={returnFocus}
        >
          {detailLoading && <p role="status">Chargement du détail…</p>}
          {detailError && (
            <p className="error" role="alert">
              {detailError}
            </p>
          )}
          {version?.warehouse.warehouse_id === selectedId && (
            <>
              {mode !== "edit" ? (
                <>
                  {!version.etag && (
                    <p className="error" role="alert">
                      ETag absent ou inaccessible : la sauvegarde est
                      désactivée. Vérifiez CORS et relisez le détail.
                    </p>
                  )}
                  <WarehouseDetails version={version} />
                  {user.role === "Admin" && (
                    <button
                      disabled={busy || needsVerification}
                      onClick={beginEdit}
                    >
                      Modifier l’entrepôt
                    </button>
                  )}
                  <div className="actions">
                    <button
                      className="quiet"
                      disabled={busy}
                      onClick={closeDialog}
                    >
                      Fermer
                    </button>
                  </div>
                </>
              ) : (
                <form className="warehouse-form" onSubmit={save} noValidate>
                  <p>
                    Les modifications remplacent le code et le nom de
                    l’entrepôt.
                  </p>
                  {actionError && (
                    <p className="error" role="alert">
                      {actionError}
                    </p>
                  )}
                  {(["code", "name"] as const).map((key) => (
                    <div key={key}>
                      <label htmlFor={`warehouse-edit-${key}`}>
                        {key === "code" ? "Code" : "Nom"} (obligatoire)
                      </label>
                      <input
                        id={`warehouse-edit-${key}`}
                        value={draft[key]}
                        maxLength={key === "code" ? 32 : 200}
                        disabled={busy}
                        aria-invalid={!!fieldErrors[key]}
                        aria-describedby={
                          fieldErrors[key]
                            ? `warehouse-edit-error-${key}`
                            : undefined
                        }
                        onChange={(event) =>
                          setDraft({ ...draft, [key]: event.target.value })
                        }
                      />
                      {fieldErrors[key] && (
                        <p
                          className="field-error"
                          id={`warehouse-edit-error-${key}`}
                        >
                          {fieldErrors[key]}
                        </p>
                      )}
                    </div>
                  ))}
                  <div className="actions">
                    <button
                      type="submit"
                      disabled={busy || !version.etag || needsVerification}
                    >
                      {busy ? "Modification en cours…" : "Enregistrer"}
                    </button>
                    <button
                      type="button"
                      className="quiet"
                      disabled={busy}
                      onClick={cancelForm}
                    >
                      Annuler
                    </button>
                  </div>
                </form>
              )}
              {needsVerification && (
                <div className="recovery">
                  <p>
                    {mode === "edit"
                      ? "Votre brouillon reste intact pendant la lecture de vérification."
                      : "L’ETag doit être vérifié avant toute modification."}
                  </p>
                  <button
                    className="quiet"
                    disabled={busy || detailLoading}
                    onClick={() => void readDetail(selectedId, true)}
                  >
                    Lire la dernière version
                  </button>
                  {latest && mode === "edit" && (
                    <>
                      <h2>Dernière version du serveur</h2>
                      <WarehouseDetails version={latest} />
                      {!confirmReplace ? (
                        <button
                          className="quiet"
                          disabled={busy}
                          onClick={() => setConfirmReplace(true)}
                        >
                          Utiliser cette version
                        </button>
                      ) : (
                        <div>
                          <p>
                            Cette action abandonnera votre brouillon. Confirmer
                            ?
                          </p>
                          <div className="actions">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={useLatest}
                            >
                              Abandonner le brouillon
                            </button>
                            <button
                              type="button"
                              className="quiet"
                              disabled={busy}
                              onClick={() => setConfirmReplace(false)}
                            >
                              Conserver mon brouillon
                            </button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </ActionDialog>
      )}
    </section>
  );
}
