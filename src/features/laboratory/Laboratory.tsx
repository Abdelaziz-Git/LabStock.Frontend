import { useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Button } from "../../components/ui/Button";
import { ApiError, getLaboratory, updateLaboratory } from "../../services/api";
import type { LaboratoryFields, LaboratoryVersion, User } from "../../services/api";

type Props = {
  user: User;
  onAuthFailure: (
    error: ApiError,
    allowRefresh?: boolean,
  ) => Promise<User | null>;
  onBusyChange: (busy: boolean) => void;
  onPendingChangesChange: (pending: boolean) => void;
};

type Field = keyof LaboratoryFields;
type Draft = Record<Field, string>;
type FieldErrors = Partial<Record<Field, string>>;

const fields: { key: Field; label: string; max: number; required?: boolean }[] =
  [
    { key: "code", label: "Code du laboratoire", max: 32, required: true },
    { key: "name", label: "Nom du laboratoire", max: 200, required: true },
    { key: "institution_code", label: "Code de l’institution", max: 32 },
    { key: "institution_name", label: "Nom de l’institution", max: 200 },
    {
      key: "time_zone_id",
      label: "Fuseau horaire SQL Server",
      max: 100,
      required: true,
    },
    { key: "address_line", label: "Adresse", max: 300 },
    { key: "city", label: "Ville", max: 120 },
    { key: "country_code", label: "Code pays", max: 2 },
  ];

function toDraft(version: LaboratoryVersion): Draft {
  const p = version.profile;
  return {
    code: p.code,
    name: p.name,
    institution_code: p.institution_code ?? "",
    institution_name: p.institution_name ?? "",
    time_zone_id: p.time_zone_id,
    address_line: p.address_line ?? "",
    city: p.city ?? "",
    country_code: p.country_code ?? "",
  };
}

function validate(draft: Draft): FieldErrors {
  const errors: FieldErrors = {};
  for (const field of fields) {
    const value = draft[field.key];
    if (!value && field.required)
      errors[field.key] = "Ce champ est obligatoire.";
    else if (value && !value.trim())
      errors[field.key] = "Effacez la valeur ou saisissez un texte non vide.";
    else if (value !== value.trim())
      errors[field.key] = "Les espaces en début ou fin ne sont pas autorisés.";
    else if (value.length > field.max)
      errors[field.key] = `Maximum : ${field.max} caractères.`;
  }
  if (draft.country_code && !/^[a-zA-Z]{2}$/.test(draft.country_code))
    errors.country_code = "Saisissez exactement deux lettres ASCII.";
  return errors;
}

function payload(draft: Draft): LaboratoryFields {
  return {
    code: draft.code,
    name: draft.name,
    time_zone_id: draft.time_zone_id,
    institution_code: draft.institution_code || null,
    institution_name: draft.institution_name || null,
    address_line: draft.address_line || null,
    city: draft.city || null,
    country_code: draft.country_code || null,
  };
}

function problem(error: unknown): string {
  if (!(error instanceof ApiError))
    return "Une erreur inattendue est survenue.";
  if (error.code === "api_configuration")
    return "La configuration de l’adresse API est invalide.";
  if (error.status === 0)
    return "Impossible de joindre le serveur. Vérifiez le réseau, HTTPS et CORS.";
  if (error.status === 404)
    return "Profil non initialisé. Un opérateur doit initialiser l’installation avec LabStock.Setup.";
  if (error.status === 401)
    return "La demande a été refusée : session expirée ou révoquée. Après vérification de la session, relancez-la manuellement si nécessaire.";
  if (error.status === 403)
    return "Accès refusé par le serveur. Vos droits ont peut-être changé.";
  if (error.status === 428)
    return "La version du profil est requise. Relisez le profil avant de sauvegarder.";
  if (error.status === 400)
    return "La demande a été refusée. Vérifiez les champs ou rechargez le profil.";
  return `Le serveur a refusé la demande ou est indisponible (${error.status}).`;
}

function serverErrors(error: ApiError): FieldErrors {
  const result: FieldErrors = {};
  for (const field of fields) {
    const messages = error.errors?.[field.key];
    if (Array.isArray(messages)) {
      const text = messages
        .filter((value): value is string => typeof value === "string")
        .map((value) => {
          if (value === "Time zone is not supported by SQL Server.")
            return "Ce fuseau n’est pas reconnu par SQL Server.";
          if (value === "This field is required.")
            return "Ce champ est obligatoire.";
          if (value === "Use null rather than an empty value.")
            return "Effacez la valeur ou saisissez un texte non vide.";
          if (value === "Leading and trailing whitespace is not allowed.")
            return "Les espaces en début ou fin ne sont pas autorisés.";
          if (value === "Country code must contain exactly two ASCII letters.")
            return "Saisissez exactement deux lettres ASCII.";
          const maximum = /^Maximum length is (\d+) characters\.$/.exec(value);
          return maximum ? `Maximum : ${maximum[1]} caractères.` : value;
        })
        .join(" ");
      if (text) result[field.key] = text;
    }
  }
  return result;
}

const profileGroups: { title: string; icon: string; keys: Field[] }[] = [
  { title: "Rattachement", icon: "M3 21h18M5 21V8l7-5 7 5v13M9 21v-6h6v6", keys: ["institution_code", "institution_name"] },
  { title: "Localisation", icon: "M12 21s-7-5.2-7-11a7 7 0 0 1 14 0c0 5.8-7 11-7 11zM12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4", keys: ["address_line", "city", "country_code"] },
  { title: "Paramètres", icon: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0", keys: ["time_zone_id"] },
];

function Details({ version, action }: { version: LaboratoryVersion; action?: ReactNode }) {
  const profile = version.profile;
  const initials = profile.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
  return (
    <>
      <div className="profile-hero">
        <span className="profile-avatar" aria-hidden="true">{initials || "L"}</span>
        <div className="profile-identity">
          <h2>{profile.name}</h2>
          <p>Code laboratoire : <strong>{profile.code}</strong></p>
        </div>
        <span className={`status-badge${profile.is_active ? "" : " is-inactive"}`}>{profile.is_active ? "Actif" : "Inactif"}</span>
        {action}
      </div>
      <div className="profile-groups">
        {profileGroups.map((group) => (
          <section key={group.title} className="profile-group" aria-label={group.title}>
            <h3>
              <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d={group.icon} /></svg>
              {group.title}
            </h3>
            <dl className="profile-details">
              {group.keys.map((key) => {
                const value = profile[key];
                return (
                  <div key={key}>
                    <dt>{fields.find((field) => field.key === key)?.label}</dt>
                    <dd className={value ? undefined : "is-empty"}>{value || "Non renseigné"}</dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
    </>
  );
}

export default function Laboratory({
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
}: Props) {
  const [version, setVersion] = useState<LaboratoryVersion | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [latest, setLatest] = useState<LaboratoryVersion | null>(null);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [needsVerification, setNeedsVerification] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef(true);
  const busyRef = useRef(false);

  useEffect(() => {
    const baseline = version ? toDraft(version) : null;
    const changedDraft =
      editing &&
      user.role === "Admin" &&
      draft !== null &&
      version !== null &&
      baseline !== null &&
      fields.some((field) => draft[field.key] !== baseline[field.key]);
    onPendingChangesChange(needsVerification || changedDraft);
    return () => onPendingChangesChange(false);
  }, [
    draft,
    editing,
    needsVerification,
    onPendingChangesChange,
    user.role,
    version,
  ]);

  useEffect(() => {
    active.current = true;
    let cancelled = false;
    async function initialLoad() {
      try {
        let result: LaboratoryVersion;
        try {
          result = await getLaboratory();
        } catch (e) {
          if (
            !(e instanceof ApiError) ||
            (e.status !== 401 && e.status !== 403)
          )
            throw e;
          const current = await onAuthFailure(e);
          if (
            e.status !== 401 ||
            !current ||
            current.id !== user.id ||
            current.password_change_required
          )
            throw e;
          try {
            result = await getLaboratory();
          } catch (retryError) {
            if (
              retryError instanceof ApiError &&
              (retryError.status === 401 || retryError.status === 403)
            )
              await onAuthFailure(retryError, false);
            throw retryError;
          }
        }
        if (!cancelled) {
          setVersion(result);
          setDraft(toDraft(result));
          setError("");
        }
      } catch (e) {
        if (!cancelled) setError(problem(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void initialLoad();
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [user.id, onAuthFailure, reload]);

  async function checkLatest() {
    if (busyRef.current) return;
    busyRef.current = true;
    onBusyChange(true);
    setBusy(true);
    setError("");
    setLatest(null);
    setConfirmReplace(false);
    try {
      const result = await getLaboratory();
      if (active.current) {
        if (editing && user.role === "Admin") setLatest(result);
        else {
          setVersion(result);
          setDraft(toDraft(result));
          setNeedsVerification(false);
          setNotice("Dernière version chargée.");
        }
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403))
        await onAuthFailure(e);
      if (active.current) setError(problem(e));
    } finally {
      busyRef.current = false;
      onBusyChange(false);
      if (active.current) setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      busyRef.current ||
      !draft ||
      !version?.etag ||
      needsVerification ||
      user.role !== "Admin"
    )
      return;
    const errors = validate(draft);
    setFieldErrors(errors);
    if (Object.keys(errors).length) {
      setError("Corrigez les champs indiqués avant de sauvegarder.");
      return;
    }
    busyRef.current = true;
    onBusyChange(true);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await updateLaboratory(
        payload(draft),
        version.etag,
        user.id,
      );
      if (!active.current) return;
      setVersion(result);
      setDraft(toDraft(result));
      setEditing(false);
      setFieldErrors({});
      setNotice("Profil enregistré.");
    } catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403))
        await onAuthFailure(e);
      if (!active.current) return;
      if (e instanceof ApiError && e.status === 412) {
        setNeedsVerification(true);
        setError(
          "Une autre modification a eu lieu. Votre brouillon est conservé ; consultez la dernière version avant de le remplacer.",
        );
      } else if (
        !(e instanceof ApiError) ||
        e.status === 0 ||
        e.status >= 500
      ) {
        setNeedsVerification(true);
        setError(
          "Résultat de sauvegarde inconnu : le serveur a peut-être enregistré la modification. Vérifiez la dernière version sans répéter la demande.",
        );
      } else {
        if (e.status === 428) setNeedsVerification(true);
        if (e.status === 400) setFieldErrors(serverErrors(e));
        setError(problem(e));
      }
    } finally {
      busyRef.current = false;
      onBusyChange(false);
      if (active.current) setBusy(false);
    }
  }

  function cancelEditing() {
    const baseline = version ? toDraft(version) : null;
    const changedDraft =
      draft !== null &&
      baseline !== null &&
      fields.some((field) => draft[field.key] !== baseline[field.key]);
    if (
      (changedDraft || needsVerification) &&
      !window.confirm(
        "Abandonner le brouillon ou l’état à vérifier ? Cette action ne modifiera pas les données du serveur.",
      )
    )
      return;
    if (version) setDraft(toDraft(version));
    setEditing(false);
    setFieldErrors({});
    setError("");
    setLatest(null);
    setConfirmReplace(false);
    if (needsVerification)
      setNotice(
        "La version affichée peut être périmée. Lisez la dernière version.",
      );
  }

  return (
    <section>
      <div className="page-header">
        <span className="eyebrow">ORGANISATION</span>
        <h1 tabIndex={-1}>Profil du laboratoire</h1>
        <p className="page-lead">Identité, localisation et paramètres de votre laboratoire.</p>
      </div>
      {loading && <p role="status">Chargement du profil…</p>}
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
      {!loading && !version && (
        <Button
          type="button"
          variant="secondary"
          onClick={() => {
            setLoading(true);
            setReload((value) => value + 1);
          }}
        >
          Réessayer
        </Button>
      )}
      {version && (
        <>
          {!version.etag && (
            <p className="error" role="alert">
              Version ETag absente ou inaccessible : la sauvegarde est
              désactivée. Vérifiez CORS et rechargez le profil.
            </p>
          )}
          {!editing || user.role !== "Admin" ? (
            <div className="panel profile-panel profile-view">
              <Details
                version={version}
                action={user.role === "Admin" && (
                  <Button
                    type="button"
                    className="profile-edit"
                    disabled={busy || needsVerification}
                    onClick={() => {
                      setEditing(true);
                      setError("");
                      setNotice("");
                    }}
                  >
                    Modifier le profil
                  </Button>
                )}
              />
            </div>
          ) : (
            <form className="panel profile-panel profile-form" onSubmit={save} noValidate>
              <p>
                Les champs facultatifs peuvent être effacés. Les champs
                obligatoires sont indiqués.
              </p>
              {draft &&
                fields.map((field) => (
                  <div key={field.key}>
                    <label htmlFor={`lab-${field.key}`}>
                      {field.label}{" "}
                      {field.required ? "(obligatoire)" : "(facultatif)"}
                    </label>
                    <input
                      id={`lab-${field.key}`}
                      value={draft[field.key]}
                      required={field.required}
                      maxLength={field.max}
                      disabled={busy}
                      aria-invalid={!!fieldErrors[field.key]}
                      aria-describedby={
                        fieldErrors[field.key]
                          ? `lab-error-${field.key}`
                          : undefined
                      }
                      onChange={(event) =>
                        setDraft({ ...draft, [field.key]: event.target.value })
                      }
                    />
                    {fieldErrors[field.key] && (
                      <p className="field-error" id={`lab-error-${field.key}`}>
                        {fieldErrors[field.key]}
                      </p>
                    )}
                  </div>
                ))}
              <p className="field-help">
                Le fuseau doit correspondre exactement à un nom reconnu par le
                SQL Server de l’installation.
              </p>
              <div className="actions">
                <Button
                  type="submit"
                  disabled={busy || !version.etag || needsVerification}
                >
                  {busy ? "En cours…" : "Enregistrer"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={cancelEditing}
                >
                  Annuler
                </Button>
              </div>
            </form>
          )}
          {needsVerification && (
            <div className="panel recovery">
              <p>
                {editing && user.role === "Admin"
                  ? "Votre brouillon reste intact pendant la lecture de vérification."
                  : "La version affichée peut être périmée."}
              </p>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={checkLatest}
              >
                Lire la dernière version
              </Button>
              {latest && editing && user.role === "Admin" && (
                <>
                  <h2>Dernière version du serveur</h2>
                  <Details version={latest} />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => setConfirmReplace(true)}
                  >
                    Utiliser cette version
                  </Button>
                  {confirmReplace && (
                    <div>
                      <p>
                        Cette action abandonnera votre brouillon. Confirmer ?
                      </p>
                      <div className="actions">
                        <Button
                          type="button"
                          variant="danger"
                          onClick={() => {
                            setVersion(latest);
                            setDraft(toDraft(latest));
                            setLatest(null);
                            setNeedsVerification(false);
                            setConfirmReplace(false);
                            setError("");
                            setFieldErrors({});
                          }}
                        >
                          Abandonner le brouillon
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => setConfirmReplace(false)}
                        >
                          Conserver mon brouillon
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
