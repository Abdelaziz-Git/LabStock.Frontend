import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import ActionDialog from "../../components/ActionDialog";
import {
  ApiError,
  createStorageLocation,
  getStorageLocation,
  listWarehouses,
  listStorageLocations,
  listStorageTypes,
  updateStorageLocation,
} from "../../services/api";
import type {
  StorageLocation,
  StorageLocationFields,
  StorageLocationVersion,
  StorageLocationsPage,
  StorageType,
  User,
  Warehouse,
  WarehousesPage,
} from "../../services/api";

type Props = {
  warehouse: Warehouse;
  user: User;
  onAuthFailure: (
    error: ApiError,
    allowRefresh?: boolean,
  ) => Promise<User | null>;
  onBusyChange: (busy: boolean) => void;
  onPendingChangesChange: (pending: boolean) => void;
};

type Draft = {
  storage_type_code: string;
  code: string;
  name: string;
  zone: string;
  temperature_minimum_c: string;
  temperature_maximum_c: string;
};

type FieldErrors = Partial<Record<keyof Draft, string>>;
const pageSize = 10;
const emptyDraft: Draft = {
  storage_type_code: "",
  code: "",
  name: "",
  zone: "",
  temperature_minimum_c: "",
  temperature_maximum_c: "",
};

function draftFromLocation(location: StorageLocation): Draft {
  return {
    storage_type_code: location.storage_type_code,
    code: location.code,
    name: location.name,
    zone: location.zone ?? "",
    temperature_minimum_c:
      location.temperature_minimum_c === null
        ? ""
        : String(location.temperature_minimum_c),
    temperature_maximum_c:
      location.temperature_maximum_c === null
        ? ""
        : String(location.temperature_maximum_c),
  };
}

function temperature(value: string): number | null | undefined {
  if (!value.trim()) return null;
  if (!/^-?\d+(?:[.,]\d{1,2})?$/.test(value)) return undefined;
  const parsed = Number(value.replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < -9999.99 || parsed > 9999.99)
    return undefined;
  return parsed;
}

function validate(draft: Draft): {
  errors: FieldErrors;
  fields: StorageLocationFields | null;
} {
  const errors: FieldErrors = {};
  const required = [
    ["storage_type_code", "Le type de stockage", 32],
    ["code", "Le code", 64],
    ["name", "Le nom", 160],
  ] as const;
  for (const [key, label, maximum] of required) {
    const value = draft[key];
    if (!value) errors[key] = "Ce champ est obligatoire.";
    else if (!value.trim()) errors[key] = "Saisissez un texte non vide.";
    else if (value !== value.trim())
      errors[key] = "Les espaces en début ou fin ne sont pas autorisés.";
    else if (value.length > maximum)
      errors[key] = `${label} : ${maximum} caractères maximum.`;
  }
  if (draft.zone && !draft.zone.trim()) {
    errors.zone = "Saisissez une zone non vide ou laissez le champ vide.";
  } else if (draft.zone.trim() && draft.zone !== draft.zone.trim()) {
    errors.zone = "Les espaces en début ou fin ne sont pas autorisés.";
  } else if (draft.zone.length > 80) {
    errors.zone = "La zone est limitée à 80 caractères.";
  }

  const minimum = temperature(draft.temperature_minimum_c);
  const maximum = temperature(draft.temperature_maximum_c);
  if (minimum === undefined)
    errors.temperature_minimum_c =
      "Saisissez une température valide avec au plus deux décimales, entre -9999,99 et 9999,99 °C.";
  if (maximum === undefined)
    errors.temperature_maximum_c =
      "Saisissez une température valide avec au plus deux décimales, entre -9999,99 et 9999,99 °C.";
  if (
    minimum !== undefined &&
    maximum !== undefined &&
    minimum !== null &&
    maximum !== null &&
    minimum > maximum
  ) {
    errors.temperature_minimum_c =
      "La température minimale ne peut pas dépasser la température maximale.";
  }
  if (Object.keys(errors).length) return { errors, fields: null };
  return {
    errors,
    fields: {
      storage_type_code: draft.storage_type_code,
      code: draft.code,
      name: draft.name,
      zone: draft.zone || null,
      temperature_minimum_c: minimum!,
      temperature_maximum_c: maximum!,
    },
  };
}

function message(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Une erreur inattendue est survenue.";
  if (error.code === "api_configuration")
    return "La configuration de l’adresse API est invalide.";
  if (error.code === "account_changed")
    return "Le compte ou le rôle a changé : la modification n’a pas été envoyée.";
  if (error.code === "password_change_required")
    return "Un changement de mot de passe est obligatoire avant de poursuivre.";
  if (error.code === "duplicate_code")
    return "Ce code d’emplacement est déjà utilisé dans cet entrepôt.";
  if (error.code === "warehouse_inactive")
    return "Cet entrepôt est inactif : ses emplacements ne peuvent pas être créés ou modifiés.";
  if (error.code === "storage_type_not_found")
    return "Le type de stockage sélectionné n’existe plus.";
  if (error.code === "storage_type_inactive")
    return "Ce type de stockage est inactif et ne peut pas être nouvellement affecté.";
  if (error.code === "validation_failed")
    return "Le serveur a refusé un ou plusieurs champs. Vérifiez les erreurs indiquées.";
  if (
    error.code === "location_not_found" ||
    error.code === "storage_item_not_found"
  )
    return "Cet emplacement n’existe pas dans cet entrepôt.";
  if (error.code === "warehouse_not_found")
    return "Cet entrepôt n’existe plus.";
  if (error.status === 0)
    return "Impossible de joindre le serveur. Vérifiez le réseau, HTTPS et CORS.";
  if (error.status === 401)
    return "Session absente, expirée ou révoquée. Reconnectez-vous.";
  if (error.status === 403)
    return "Accès refusé par le serveur. Votre rôle a peut-être changé.";
  if (error.status === 404)
    return "L’entrepôt ou l’emplacement demandé est introuvable.";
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
  const fields: Record<string, keyof Draft> = {
    storage_type_code: "storage_type_code",
    code: "code",
    name: "name",
    zone: "zone",
    temperature_minimum_c: "temperature_minimum_c",
    temperature_maximum_c: "temperature_maximum_c",
  };
  for (const [serverKey, field] of Object.entries(fields)) {
    const messages = error.errors?.[serverKey];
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
        if (
          value ===
          "Value must have at most two decimal places; it is not rounded automatically."
        )
          return "Au plus deux décimales sont autorisées, sans arrondi automatique.";
        const maximum = /^Maximum length is (\d+) characters\.$/.exec(value);
        return maximum ? `Maximum : ${maximum[1]} caractères.` : value;
      })
      .join(" ");
    if (text) result[field] = text;
  }
  return result;
}

function LocationDetails({
  version,
  types,
}: {
  version: StorageLocationVersion;
  types: StorageType[];
}) {
  const location = version.location;
  const type = types.find(
    (item) => item.storage_type_code === location.storage_type_code,
  );
  return (
    <dl className="profile-details">
      <div>
        <dt>Code</dt>
        <dd>{location.code}</dd>
      </div>
      <div>
        <dt>Nom</dt>
        <dd>{location.name}</dd>
      </div>
      <div>
        <dt>Type de stockage</dt>
        <dd>
          {type
            ? `${type.name} (${type.storage_type_code})`
            : location.storage_type_code}
        </dd>
      </div>
      <div>
        <dt>Zone</dt>
        <dd>{location.zone ?? "—"}</dd>
      </div>
      <div>
        <dt>Température minimale</dt>
        <dd>
          {location.temperature_minimum_c === null
            ? "—"
            : `${location.temperature_minimum_c} °C`}
        </dd>
      </div>
      <div>
        <dt>Température maximale</dt>
        <dd>
          {location.temperature_maximum_c === null
            ? "—"
            : `${location.temperature_maximum_c} °C`}
        </dd>
      </div>
      <div>
        <dt>État</dt>
        <dd>{location.is_active ? "Actif" : "Inactif"}</dd>
      </div>
    </dl>
  );
}

export default function StorageLocations({
  warehouse,
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
}: Props) {
  const [types, setTypes] = useState<StorageType[]>([]);
  const [typesLoading, setTypesLoading] = useState(true);
  const [typesError, setTypesError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<StorageLocationsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState("");
  const listSequence = useRef(0);
  const verifyCreate = useRef<string | null>(null);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [version, setVersion] = useState<StorageLocationVersion | null>(null);
  const [latest, setLatest] = useState<StorageLocationVersion | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [mode, setMode] = useState<"create" | "edit" | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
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
  const createDraftBaseline = useRef(emptyDraft);

  useEffect(() => {
    const changedDraft =
      mode === "create"
        ? JSON.stringify(draft) !== JSON.stringify(createDraftBaseline.current)
        : mode === "edit" &&
          version !== null &&
          JSON.stringify(draft) !==
            JSON.stringify(draftFromLocation(version.location));
    onPendingChangesChange(
      (needsVerification && mode === "edit") || createUncertain || changedDraft,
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
    document.getElementById("locations-title")?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function readTypePage(currentPage: number) {
      try {
        return await listStorageTypes(currentPage, 100);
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
          return await listStorageTypes(currentPage, 100);
        } catch (retry) {
          if (
            retry instanceof ApiError &&
            (retry.status === 401 || retry.status === 403)
          )
            await onAuthFailure(retry, false);
          throw retry;
        }
      }
    }
    async function loadTypes() {
      setTypesLoading(true);
      setTypesError("");
      try {
        const all: StorageType[] = [];
        let currentPage = 1;
        let total = 0;
        do {
          const response = await readTypePage(currentPage);
          if (
            response.page !== currentPage ||
            response.page_size < 1 ||
            (currentPage > 1 && response.items.length === 0)
          ) {
            throw new ApiError(500, "invalid_storage_types");
          }
          all.push(...response.items);
          total = response.total_count;
          currentPage++;
        } while (all.length < total);
        if (!cancelled) setTypes(all);
      } catch (error) {
        if (!cancelled) setTypesError(message(error));
      } finally {
        if (!cancelled) setTypesLoading(false);
      }
    }
    void loadTypes();
    return () => {
      cancelled = true;
    };
  }, [onAuthFailure, user.id]);

  useEffect(() => {
    const id = ++listSequence.current;
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        let response: StorageLocationsPage;
        try {
          response = await listStorageLocations(
            warehouse.warehouse_id,
            page,
            pageSize,
            search,
          );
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
            response = await listStorageLocations(
              warehouse.warehouse_id,
              page,
              pageSize,
              search,
            );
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
            "Liste relue. Vérifiez si l’emplacement a été créé avant toute nouvelle tentative.",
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
  }, [warehouse.warehouse_id, page, search, reload, user.id, onAuthFailure]);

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
      let response: StorageLocationVersion;
      try {
        response = await getStorageLocation(warehouse.warehouse_id, id);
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
          response = await getStorageLocation(warehouse.warehouse_id, id);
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
    if (
      user.role !== "Admin" ||
      warehouse.is_active === false ||
      typesLoading ||
      typesError ||
      !types.some((type) => type.is_active)
    )
      return;
    setSelectedId(null);
    const initial = {
      ...emptyDraft,
      storage_type_code:
        types.find((type) => type.is_active)?.storage_type_code ?? "",
    };
    createDraftBaseline.current = initial;
    setMode("create");
    setDraft(initial);
    setFieldErrors({});
    setActionError("");
    setNotice("");
  }

  function beginEdit() {
    if (
      !version ||
      user.role !== "Admin" ||
      needsVerification ||
      !version.etag ||
      !warehouse.is_active
    )
      return;
    setDraft(draftFromLocation(version.location));
    setFieldErrors({});
    setActionError("");
    setMode("edit");
  }

  function cancelForm(): boolean {
    if (busyRef.current) return false;
    const changedDraft =
      mode === "create"
        ? JSON.stringify(draft) !== JSON.stringify(createDraftBaseline.current)
        : mode === "edit" &&
          version !== null &&
          JSON.stringify(draft) !==
            JSON.stringify(draftFromLocation(version.location));
    if (
      (changedDraft ||
        (needsVerification && mode === "edit") ||
        (createUncertain && mode === "create")) &&
      !window.confirm(
        "Abandonner le brouillon ou l’état à vérifier ? Cette action ne modifiera pas les données du serveur.",
      )
    )
      return false;
    if (mode === "edit" && version)
      setDraft(draftFromLocation(version.location));
    else if (mode === "create" && !createUncertain) setDraft(emptyDraft);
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
      (mode === "edit" && (needsVerification || !version?.etag)) ||
      !warehouse.is_active
    )
      return;
    const validation = validate(draft);
    setFieldErrors(validation.errors);
    if (!validation.fields || (mode === "edit" && !version)) {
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
          ? await createStorageLocation(
              warehouse.warehouse_id,
              validation.fields,
              user.id,
            )
          : await updateStorageLocation(
              warehouse.warehouse_id,
              version!.location.storage_location_id,
              validation.fields,
              version!.etag!,
              user.id,
            );
      if (!mounted.current) return;
      setVersion(saved);
      setSelectedId(saved.location.storage_location_id);
      setMode(null);
      setDraft(draftFromLocation(saved.location));
      setFieldErrors({});
      setNeedsVerification(!saved.etag);
      setLatest(null);
      setNotice(
        mode === "create" ? "Emplacement créé." : "Emplacement modifié.",
      );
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
          "Résultat de création inconnu : l’emplacement a peut-être été créé. Vérifiez la liste par code avant toute nouvelle tentative ; la requête ne sera pas rejouée.",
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
    setDraft(draftFromLocation(latest.location));
    setNeedsVerification(!latest.etag);
    setLatest(null);
    setConfirmReplace(false);
    setFieldErrors({});
    setActionError("");
    setNotice(
      "Dernière version chargée. Votre brouillon précédent a été abandonné après confirmation.",
    );
  }

  const activeTypes = types.filter((type) => type.is_active);
  const existingTypeCode = version?.location.storage_type_code;
  const choices = types.filter(
    (type) =>
      type.is_active ||
      (mode === "edit" && type.storage_type_code === existingTypeCode),
  );
  const typeIsInactive =
    !!existingTypeCode &&
    !types.find((type) => type.storage_type_code === existingTypeCode)
      ?.is_active;

  return (
    <section className="storage-locations" aria-labelledby="locations-title">
      <div className="locations-heading">
        <h2 id="locations-title" tabIndex={-1}>
          Emplacements de l’entrepôt
        </h2>
      </div>
      <p>
        Emplacements de {warehouse.name} ·{" "}
        {warehouse.is_active ? "Entrepôt actif" : "Entrepôt inactif"}
      </p>
      {!warehouse.is_active && (
        <p className="notice" role="status">
          Un entrepôt inactif ne permet pas de créer ou modifier ses
          emplacements.
        </p>
      )}
      {typesError && (
        <p className="error" role="alert">
          Impossible de charger les types de stockage : {typesError}
        </p>
      )}
      {!typesLoading && !typesError && activeTypes.length === 0 && (
        <p className="notice" role="status">
          Aucun type de stockage actif n’est disponible. Un provisionnement
          local contrôlé est nécessaire ; la création d’emplacement est
          désactivée.
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {listError && (
        <p className="error" role="alert">
          {listError}
        </p>
      )}
      <div className="users-toolbar">
        <div>
          <label htmlFor="location-search">Rechercher par code ou nom</label>
          <input
            id="location-search"
            value={search}
            maxLength={100}
            disabled={busy}
            onChange={(event) => changeSearch(event.target.value)}
          />
        </div>
        {user.role === "Admin" && (
          <button
            disabled={
              busy ||
              typesLoading ||
              !!typesError ||
              activeTypes.length === 0 ||
              !warehouse.is_active ||
              createUncertain
            }
            onClick={(event) => {
              returnFocus.current = event.currentTarget;
              beginCreate();
            }}
          >
            Créer un emplacement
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
      {typesLoading && <p role="status">Chargement des types de stockage…</p>}
      {loading && <p role="status">Chargement des emplacements…</p>}
      {!loading && listError && (
        <button className="quiet" onClick={refreshList}>
          Réessayer
        </button>
      )}
      {!loading &&
        result &&
        (result.items.length === 0 ? (
          <p>Aucun emplacement trouvé.</p>
        ) : (
          <div className="warehouse-list">
            {result.items.map((item) => {
              const type = types.find(
                (storageType) =>
                  storageType.storage_type_code === item.storage_type_code,
              );
              return (
                <article
                  className="panel warehouse-card"
                  key={item.storage_location_id}
                >
                  <div>
                    <h3>{item.code}</h3>
                    <p>{item.name}</p>
                    <p>
                      {type
                        ? `${type.name} (${type.storage_type_code})`
                        : item.storage_type_code}
                    </p>
                    <p>
                      Zone : {item.zone ?? "—"} ·{" "}
                      {item.is_active ? "Actif" : "Inactif"}
                    </p>
                  </div>
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={(event) => {
                      returnFocus.current = event.currentTarget;
                      setMode(null);
                      void readDetail(item.storage_location_id);
                    }}
                  >
                    Consulter{" "}
                    <span className="visually-hidden">
                      l’emplacement {item.code}
                    </span>
                  </button>
                </article>
              );
            })}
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
          title="Créer un emplacement"
          busy={busy}
          onClose={closeDialog}
          returnFocus={returnFocus}
        >
          <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
            Entrepôt parent : <strong>{warehouse.code} — {warehouse.name}</strong>
          </p>
          <form className="warehouse-form" onSubmit={save} noValidate>
            {actionError && (
              <p className="error" role="alert">
                {actionError}
              </p>
            )}
            <LocationFieldsForm
              draft={draft}
              setDraft={setDraft}
              errors={fieldErrors}
              types={choices}
              busy={busy}
              mode="create"
            />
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
              <button
                type="submit"
                disabled={
                  busy ||
                  typesLoading ||
                  !!typesError ||
                  activeTypes.length === 0 ||
                  createUncertain
                }
              >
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
            mode === "edit"
              ? "Modifier l’emplacement"
              : "Détail de l’emplacement"
          }
          busy={busy}
          onClose={closeDialog}
          returnFocus={returnFocus}
        >
          <p className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950">
            Entrepôt parent : <strong>{warehouse.code} — {warehouse.name}</strong>
          </p>
          {detailLoading && <p role="status">Chargement du détail…</p>}
          {detailError && (
            <p className="error" role="alert">
              {detailError}
            </p>
          )}
          {version?.location.storage_location_id === selectedId &&
            mode !== "edit" && (
              <>
                {!version.etag && user.role === "Admin" && (
                  <p className="error" role="alert">
                    ETag absent ou inaccessible : la sauvegarde est
                    désactivée. Vérifiez CORS et relisez le détail.
                  </p>
                )}
                <LocationDetails version={version} types={types} />
                {typeIsInactive && (
                  <p className="notice" role="status">
                    Le type associé est inactif. Il peut être conservé lors
                    d’une modification, mais le serveur refuse sa nouvelle
                    affectation.
                  </p>
                )}
                {user.role === "Admin" && (
                  <button
                    disabled={
                      busy ||
                      needsVerification ||
                      !version.etag ||
                      !warehouse.is_active
                    }
                    onClick={beginEdit}
                  >
                    Modifier l’emplacement
                  </button>
                )}
                <div className="actions">
                  <button
                    type="button"
                    className="quiet"
                    disabled={busy}
                    onClick={closeDialog}
                  >
                    Fermer
                  </button>
                </div>
              </>
            )}
          {mode === "edit" &&
            user.role === "Admin" &&
            version?.location.storage_location_id === selectedId && (
              <form className="warehouse-form" onSubmit={save} noValidate>
                {actionError && (
                  <p className="error" role="alert">
                    {actionError}
                  </p>
                )}
                <LocationFieldsForm
                  draft={draft}
                  setDraft={setDraft}
                  errors={fieldErrors}
                  types={choices}
                  busy={busy}
                  mode="edit"
                />
                <div className="actions">
                  <button
                    type="submit"
                    disabled={
                      busy ||
                      !version.etag ||
                      needsVerification ||
                      typesLoading ||
                      !!typesError
                    }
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
          {version?.location.storage_location_id === selectedId &&
            needsVerification && (
              <div className="recovery">
                <p>
                  {mode === "edit"
                    ? "Votre brouillon reste intact pendant la lecture de vérification."
                    : "L’ETag doit être vérifié avant toute modification."}
                </p>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy || detailLoading}
                  onClick={() => void readDetail(selectedId, true)}
                >
                  Lire la dernière version
                </button>
                {latest && mode === "edit" && (
                  <>
                    <h3>Dernière version du serveur</h3>
                    <LocationDetails version={latest} types={types} />
                    {!confirmReplace ? (
                      <button
                        type="button"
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
        </ActionDialog>
      )}
    </section>
  );
}

type StorageLocationsPageProps = {
  user: User;
  onAuthFailure: (
    error: ApiError,
    allowRefresh?: boolean,
  ) => Promise<User | null>;
  onBusyChange: (busy: boolean) => void;
  onPendingChangesChange: (pending: boolean) => void;
};

export function StorageLocationsPage({
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
}: StorageLocationsPageProps) {
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<number | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [reload, setReload] = useState(0);
  const pendingRef = useRef(false);
  const requestSequence = useRef(0);

  const reportPending = useCallback(
    (value: boolean) => {
      pendingRef.current = value;
      onPendingChangesChange(value);
    },
    [onPendingChangesChange],
  );

  useEffect(() => {
    const requestId = ++requestSequence.current;
    let cancelled = false;
    async function readPage(page: number): Promise<WarehousesPage> {
      try {
        return await listWarehouses(page, 100, "");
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
          return await listWarehouses(page, 100, "");
        } catch (retry) {
          if (
            retry instanceof ApiError &&
            (retry.status === 401 || retry.status === 403)
          )
            await onAuthFailure(retry, false);
          throw retry;
        }
      }
    }

    async function loadWarehouses() {
      setLoading(true);
      setListError("");
      try {
        const all: Warehouse[] = [];
        let currentPage = 1;
        let total = 0;
        do {
          const response = await readPage(currentPage);
          if (
            cancelled ||
            requestId !== requestSequence.current
          )
            return;
          if (
            response.page !== currentPage ||
            response.page_size < 1 ||
            response.total_count < 0 ||
            (currentPage > 1 && response.total_count !== total) ||
            (all.length < response.total_count && response.items.length === 0)
          )
            throw new ApiError(500, "invalid_warehouses");
          total = response.total_count;
          all.push(...response.items);
          currentPage++;
        } while (all.length < total);
        setWarehouses(all);
        setSelectedWarehouseId((current) =>
          all.some((warehouse) => warehouse.warehouse_id === current)
            ? current
            : (all[0]?.warehouse_id ?? null),
        );
      } catch (error) {
        if (!cancelled && requestId === requestSequence.current) {
          setWarehouses([]);
          setSelectedWarehouseId(null);
          setListError(message(error));
        }
      } finally {
        if (!cancelled && requestId === requestSequence.current)
          setLoading(false);
      }
    }

    void loadWarehouses();
    return () => {
      cancelled = true;
    };
  }, [onAuthFailure, reload, user.id]);

  function changeWarehouse(value: string) {
    const nextId = value === "" ? null : Number(value);
    if (nextId === selectedWarehouseId) return;
    if (
      pendingRef.current &&
      !window.confirm(
        "Changer d’entrepôt ? Le brouillon modifié ou le résultat à vérifier sera perdu. Aucune mutation ne sera rejouée.",
      )
    )
      return;
    reportPending(false);
    setSelectedWarehouseId(nextId);
  }

  const selectedWarehouse = warehouses.find(
    (warehouse) => warehouse.warehouse_id === selectedWarehouseId,
  );

  return (
    <section>
      <span className="eyebrow">ORGANISATION</span>
      <h1 tabIndex={-1}>Emplacements</h1>
      <p>
        Consultation pour les utilisateurs et administrateurs ; création et
        modification réservées aux administrateurs.
      </p>
      {listError && (
        <p className="error" role="alert">
          {listError}
        </p>
      )}
      {listError && (
        <button
          className="quiet"
          disabled={loading}
          onClick={() => setReload((value) => value + 1)}
        >
          Réessayer
        </button>
      )}
      <div className="users-toolbar">
        <div>
          <label htmlFor="locations-warehouse">Entrepôt</label>
          <select
            id="locations-warehouse"
            value={selectedWarehouseId ?? ""}
            disabled={loading || warehouses.length === 0}
            onChange={(event) => changeWarehouse(event.target.value)}
          >
            <option value="">Choisir un entrepôt</option>
            {warehouses.map((warehouse) => (
              <option
                key={warehouse.warehouse_id}
                value={warehouse.warehouse_id}
              >
                {warehouse.code} — {warehouse.name}
                {warehouse.is_active ? "" : " (inactif)"}
              </option>
            ))}
          </select>
        </div>
        <button
          className="quiet"
          disabled={loading}
          onClick={() => setReload((value) => value + 1)}
        >
          Actualiser les entrepôts
        </button>
      </div>
      {loading && <p role="status">Chargement des entrepôts…</p>}
      {!loading && !listError && warehouses.length === 0 && (
        <p>Aucun entrepôt disponible.</p>
      )}
      {selectedWarehouse && (
        <StorageLocations
          key={selectedWarehouse.warehouse_id}
          warehouse={selectedWarehouse}
          user={user}
          onAuthFailure={onAuthFailure}
          onBusyChange={onBusyChange}
          onPendingChangesChange={reportPending}
        />
      )}
    </section>
  );
}

function LocationFieldsForm({
  draft,
  setDraft,
  errors,
  types,
  busy,
  mode,
}: {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  errors: FieldErrors;
  types: StorageType[];
  busy: boolean;
  mode: "create" | "edit";
}) {
  const input = (
    key: keyof Draft,
    label: string,
    maximum: number,
    type: "text" | "temperature" = "text",
  ) => {
    const id = `location-${mode}-${key}`;
    return (
      <div key={key}>
        <label htmlFor={id}>
          {label}
          {type === "text" && (key === "code" || key === "name")
            ? " (obligatoire)"
            : ""}
        </label>
        <input
          id={id}
          type="text"
          inputMode={type === "temperature" ? "decimal" : undefined}
          value={draft[key]}
          maxLength={type === "text" ? maximum : undefined}
          disabled={busy}
          aria-invalid={!!errors[key]}
          aria-describedby={errors[key] ? `${id}-error` : undefined}
          onChange={(event) =>
            setDraft({ ...draft, [key]: event.target.value })
          }
        />
        {errors[key] && (
          <p className="field-error" id={`${id}-error`}>
            {errors[key]}
          </p>
        )}
      </div>
    );
  };
  const typeId = `location-${mode}-storage_type_code`;
  return (
    <>
      <div>
        <label htmlFor={typeId}>Type de stockage (obligatoire)</label>
        <select
          id={typeId}
          value={draft.storage_type_code}
          disabled={busy}
          aria-invalid={!!errors.storage_type_code}
          aria-describedby={
            errors.storage_type_code ? `${typeId}-error` : undefined
          }
          onChange={(event) =>
            setDraft({ ...draft, storage_type_code: event.target.value })
          }
        >
          <option value="">Choisir un type de stockage</option>
          {types.map((type) => (
            <option key={type.storage_type_code} value={type.storage_type_code}>
              {type.name} ({type.storage_type_code})
              {type.is_active ? "" : " — inactif, type actuel"}
            </option>
          ))}
        </select>
        {errors.storage_type_code && (
          <p className="field-error" id={`${typeId}-error`}>
            {errors.storage_type_code}
          </p>
        )}
        {types.find(
          (type) => type.storage_type_code === draft.storage_type_code,
        )?.description && (
          <p className="field-help">
            {
              types.find(
                (type) => type.storage_type_code === draft.storage_type_code,
              )?.description
            }
          </p>
        )}
        {types.find(
          (type) => type.storage_type_code === draft.storage_type_code,
        )?.requires_temperature_monitoring && (
          <p className="field-help">
            Ce type indique une surveillance de température. Les bornes restent
            facultatives.
          </p>
        )}
      </div>
      {input("code", "Code", 64)}
      {input("name", "Nom", 160)}
      {input("zone", "Zone (facultative)", 80)}
      <div className="temperature-fields">
        {input(
          "temperature_minimum_c",
          "Température minimale (°C, facultative)",
          0,
          "temperature",
        )}
        {input(
          "temperature_maximum_c",
          "Température maximale (°C, facultative)",
          0,
          "temperature",
        )}
      </div>
    </>
  );
}
