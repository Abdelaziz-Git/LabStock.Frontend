import { useEffect, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  ApiError,
  createManufacturer,
  getManufacturer,
  listManufacturers,
  updateManufacturer,
} from '../../services/api'
import ActionDialog from '../../components/ActionDialog'
import type { Manufacturer, ManufacturerFields, ManufacturerReference, ManufacturerVersion, User } from '../../services/api'

type Props = {
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
  onManufacturerCreated: () => void
}

const blankFields: ManufacturerFields = { name: '', country_code: null, website: null }

function fieldsFromManufacturer(manufacturer: Manufacturer): ManufacturerFields {
  return {
    name: manufacturer.name,
    country_code: manufacturer.country_code,
    website: manufacturer.website,
  }
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0 || error.status >= 500) return 'Résultat incertain : le serveur a peut-être traité la demande. Aucune mutation ne sera rejouée automatiquement.'
  if (error.status === 412) return 'Cette fiche a été modifiée depuis sa lecture. Votre brouillon est conservé ; relisez la version serveur avant de décider.'
  if (error.status === 428) return 'Le serveur exige une nouvelle lecture avant la sauvegarde. Votre brouillon est conservé.'
  if (error.code === 'validation_failed') return 'Certains champs sont invalides. Vérifiez les erreurs indiquées.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Le serveur a refusé cette action. Vérifiez votre rôle et la session.'
  if (error.status === 404) return 'Ce fabricant n’existe plus ou n’est pas accessible.'
  return `La demande a été refusée (${error.code || error.status}).`
}

function parseForm(fields: ManufacturerFields): string {
  if (!fields.name.trim() || fields.name.length > 200 || fields.name.trim() !== fields.name)
    return 'Le nom est obligatoire, limité à 200 caractères et sans espaces périphériques.'
  if (fields.country_code !== null && !/^[A-Z]{2}$/.test(fields.country_code))
    return 'Le pays doit être un code ISO 3166-1 alpha-2 de deux lettres majuscules.'
  if (fields.website !== null) {
    try {
      const url = new URL(fields.website)
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password ||
          fields.website.length > 1000 || fields.website.trim() !== fields.website || /\s|\p{Cc}/u.test(fields.website))
        return 'Le site doit être une URL HTTP ou HTTPS valide, sans identifiants, limitée à 1000 caractères.'
    } catch {
      return 'Le site doit être une URL HTTP ou HTTPS absolue valide.'
    }
  }
  return ''
}

export default function CatalogueManufacturers({
  user, onAuthFailure, onBusyChange, onPendingChangesChange, onManufacturerCreated,
}: Props) {
  const [items, setItems] = useState<ManufacturerReference[] | null>(null)
  const [listError, setListError] = useState('')
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [detail, setDetail] = useState<ManufacturerVersion | null>(null)
  const [editorId, setEditorId] = useState<string | null>(null)
  const [fields, setFields] = useState<ManufacturerFields | null>(null)
  const [etag, setEtag] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [notice, setNotice] = useState('')
  const [uncertainWrite, setUncertainWrite] = useState(false)
  const [conflictLocked, setConflictLocked] = useState(false)
  const [serverVersion, setServerVersion] = useState<ManufacturerVersion | null>(null)
  const [manualRetryAllowed, setManualRetryAllowed] = useState(false)
  const sequence = useRef(0)
  const detailSequence = useRef(0)
  const heading = useRef<HTMLHeadingElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const isAdmin = user.role === 'Admin'

  useEffect(() => {
    let active = true
    const requestId = ++sequence.current
    void listManufacturers().then(value => {
      if (!active || requestId !== sequence.current) return
      setItems(value)
      setListError('')
    }).catch(error => {
      if (!active || requestId !== sequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setListError(readableError(error))
    })
    return () => { active = false }
  }, [reload, onAuthFailure])

  useEffect(() => {
    onPendingChangesChange(Boolean(fields && dirty))
  }, [fields, dirty, onPendingChangesChange])

  const loadDetail = async (id: string) => {
    const requestId = ++detailSequence.current
    setLoadingDetail(true)
    setFormError('')
    setFieldErrors({})
    try {
      const current = await getManufacturer(id)
      if (requestId !== detailSequence.current) return
      setDetail(current)
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setServerVersion(null)
      setUncertainWrite(false)
      setConflictLocked(false)
      setManualRetryAllowed(false)
    } catch (error) {
      if (requestId !== detailSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      if (requestId === detailSequence.current) setLoadingDetail(false)
    }
  }

  const openNew = (event: MouseEvent<HTMLButtonElement>) => {
    returnFocus.current = event.currentTarget
    detailSequence.current++
    setLoadingDetail(false)
    setDetail(null)
    setEditorId('new')
    setFields({ ...blankFields })
    setEtag(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainWrite(false)
    setConflictLocked(false)
    setManualRetryAllowed(false)
    setNotice('')
  }

  const openEdit = () => {
    if (!detail) return
    detailSequence.current++
    setLoadingDetail(false)
    setEditorId(detail.manufacturer.manufacturer_id)
    setFields(fieldsFromManufacturer(detail.manufacturer))
    setEtag(detail.etag)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainWrite(false)
    setConflictLocked(false)
    setManualRetryAllowed(false)
  }

  const updateField = <K extends keyof ManufacturerFields>(key: K, value: ManufacturerFields[K]) => {
    setFields(current => current ? { ...current, [key]: value } : current)
    setDirty(true)
    setFormError('')
    setFieldErrors({})
  }

  const cancelEditor = () => {
    if (dirty && !window.confirm('Abandonner le brouillon non enregistré ?')) return
    setEditorId(null)
    setFields(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainWrite(false)
    setConflictLocked(false)
    setManualRetryAllowed(false)
    if (detail) void loadDetail(detail.manufacturer.manufacturer_id)
  }

  const closeDetail = () => {
    detailSequence.current++
    setDetail(null)
    setLoadingDetail(false)
    setFormError('')
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!fields || !editorId) return
    const validation = parseForm(fields)
    if (validation) {
      setFormError(validation)
      setFieldErrors({})
      return
    }
    if (editorId !== 'new' && !etag) {
      setFormError('Sauvegarde bloquée : l’ETag fort de cette fiche n’est pas accessible.')
      return
    }
    if (uncertainWrite && !manualRetryAllowed) {
      setFormError('Relisez la fiche ou vérifiez la liste avant toute nouvelle tentative manuelle.')
      return
    }
    setBusy(true)
    onBusyChange(true)
    setFormError('')
    setFieldErrors({})
    setNotice('')
    const payload = {
      name: fields.name,
      country_code: fields.country_code || null,
      website: fields.website || null,
    }
    try {
      const saved = editorId === 'new'
        ? await createManufacturer(payload, user.id)
        : await updateManufacturer(editorId, payload, etag!, user.id)
      const wasCreate = editorId === 'new'
      setDetail(saved)
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setServerVersion(null)
      setUncertainWrite(false)
      setConflictLocked(false)
      setManualRetryAllowed(false)
      setNotice(wasCreate ? 'Fabricant créé.' : 'Modifications enregistrées.')
      setReload(value => value + 1)
      if (wasCreate) onManufacturerCreated()
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
      setFieldErrors(error instanceof ApiError ? error.errors : {})
      setUncertainWrite(error instanceof ApiError && (error.status === 0 || error.status >= 500))
      setConflictLocked(error instanceof ApiError && (error.status === 412 || error.status === 428))
      setManualRetryAllowed(false)
    } finally {
      setBusy(false)
      onBusyChange(false)
    }
  }

  const verifyListBeforeRetry = async () => {
    try {
      const current = await listManufacturers()
      setItems(current)
      setListError('')
      setManualRetryAllowed(true)
      setNotice('Liste relue. Vérifiez si votre fabricant a été créé avant d’autoriser un nouvel essai manuel.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    }
  }

  const rereadForConflict = async () => {
    if (!editorId || editorId === 'new') {
      await verifyListBeforeRetry()
      return
    }
    try {
      const current = await getManufacturer(editorId)
      setServerVersion(current)
      setFormError('Version serveur relue. Votre brouillon est conservé.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    }
  }

  const continueWithDraft = () => {
    if (!serverVersion || !window.confirm('Utiliser l’ETag relu pour tenter explicitement de sauvegarder votre brouillon ?')) return
    setDetail(serverVersion)
    setEtag(serverVersion.etag)
    setServerVersion(null)
    setUncertainWrite(false)
    setConflictLocked(false)
    setFormError('')
  }

  const filtered = (items ?? []).filter(item =>
    `${item.name} ${item.country_code ?? ''} ${item.website ?? ''}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()),
  )
  const detailItem = detail?.manufacturer

  return <section className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[.12em] text-blue-700">Catalogue</p>
        <h1 ref={heading} tabIndex={-1} className="mt-1 text-3xl font-bold text-slate-900">Fabricants</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">
          {editorId ? 'Le nom n’est pas unique ; vérifiez la liste avant de créer une entrée.' : detailItem ? 'Détail du référentiel fabricant.' : 'Consultez et recherchez les fabricants du catalogue.'}
        </p>
      </div>
      {isAdmin && <button type="button" className="shrink-0 rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800" onClick={openNew}>Créer un fabricant</button>}
    </header>
    {notice && <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-green-900">{notice}</p>}
    {listError && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{listError}</p><button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={() => setReload(value => value + 1)}>Réessayer le chargement</button>
    </div>}

    <>
      <div className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm">
        <label htmlFor="manufacturers-search" className="mb-1 block text-sm font-semibold text-slate-700">Rechercher un fabricant</label>
        <input id="manufacturers-search" type="search" maxLength={200} value={search} onChange={event => setSearch(event.target.value)} placeholder="Nom, pays ou site web" />
      </div>
      {loadingDetail && !detail && !editorId && <p role="status" className="rounded-lg bg-white p-3 text-slate-700">Chargement du détail du fabricant…</p>}
      {formError && !detail && !editorId && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      {items === null && !listError && <p role="status" className="rounded-lg bg-white p-4 text-slate-700">Chargement des fabricants…</p>}
      {items !== null && filtered.length === 0 && <div className="rounded-xl border border-slate-300 bg-white p-8 text-center">
        <h2 className="text-lg font-bold text-slate-800">{search.trim() ? 'Aucun résultat' : 'Aucun fabricant'}</h2>
        <p className="mt-2 text-sm text-slate-600">{search.trim() ? 'Modifiez votre recherche.' : 'Le référentiel est vide. Un produit peut être enregistré sans fabricant.'}</p>
      </div>}
      {filtered.length > 0 && <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white shadow-sm" role="region" aria-label="Liste des fabricants, défilement horizontal disponible" tabIndex={0}>
        <table className="min-w-[620px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr><th scope="col" className="px-4 py-3">Fabricant</th><th scope="col" className="px-4 py-3">Pays</th><th scope="col" className="px-4 py-3">État</th><th scope="col" className="px-4 py-3">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-200">{filtered.map(item => <tr key={item.manufacturer_id} className="hover:bg-blue-50">
            <td className="px-4 py-3"><span className="font-semibold text-slate-900">{item.name}</span>{item.website && <span className="block break-all text-xs text-slate-600">{item.website}</span>}</td>
            <td className="whitespace-nowrap px-4 py-3">{item.country_code ?? '—'}</td>
            <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.is_active ? 'bg-green-100 text-green-900' : 'bg-slate-200 text-slate-700'}`}>{item.is_active ? 'Actif' : 'Inactif'}</span></td>
            <td className="px-4 py-3"><button type="button" className="catalogue-action-button rounded-md border border-blue-700 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50" onClick={event => {
              returnFocus.current = event.currentTarget
              void loadDetail(item.manufacturer_id)
            }}>Consulter</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {(editorId && fields || detailItem) && <ActionDialog title={editorId ? editorId === 'new' ? 'Créer un fabricant' : 'Modifier le fabricant' : detailItem!.name} busy={busy} onClose={editorId ? cancelEditor : closeDetail} returnFocus={returnFocus}>
        <div className="max-h-[calc(100dvh-8rem)] overflow-y-auto pr-1">
          {editorId && fields ? <div className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
      <form className="max-w-3xl space-y-5" onSubmit={submit} noValidate>
        <div>
          <label htmlFor="manufacturer-name" className="mb-1 block text-sm font-semibold text-slate-700">Nom du fabricant (obligatoire)</label>
          <input id="manufacturer-name" maxLength={200} required value={fields.name} onChange={event => updateField('name', event.target.value)} />
          <p className="mt-1 text-xs text-slate-600">200 caractères maximum ; doublons permis par le référentiel actuel.</p>
        </div>
        <div>
          <label htmlFor="manufacturer-country" className="mb-1 block text-sm font-semibold text-slate-700">Pays (facultatif)</label>
          <input id="manufacturer-country" maxLength={2} autoCapitalize="characters" placeholder="FR" value={fields.country_code ?? ''} onChange={event => updateField('country_code', event.target.value || null)} aria-describedby="manufacturer-country-help" />
          <p id="manufacturer-country-help" className="mt-1 text-xs text-slate-600">Code ISO 3166-1 alpha-2 : deux lettres ASCII majuscules (ex. FR).</p>
        </div>
        <div>
          <label htmlFor="manufacturer-website" className="mb-1 block text-sm font-semibold text-slate-700">Site web (facultatif)</label>
          <input id="manufacturer-website" type="url" maxLength={1000} autoComplete="url" placeholder="https://exemple.fr" value={fields.website ?? ''} onChange={event => updateField('website', event.target.value || null)} aria-describedby="manufacturer-website-help" />
          <p id="manufacturer-website-help" className="mt-1 text-xs text-slate-600">URL absolue HTTP ou HTTPS, sans identifiants, 1000 caractères maximum.</p>
        </div>
        {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
        {Object.keys(fieldErrors).length > 0 && <ul className="list-inside list-disc text-sm text-red-900">
          {Object.entries(fieldErrors).map(([key, messages]) => <li key={key}>{key.replaceAll('_', ' ')} : {messages.join(', ')}</li>)}
        </ul>}
        {serverVersion && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p>Version relue : « {serverVersion.manufacturer.name} », ETag {serverVersion.etag ?? 'indisponible'}.</p>
          <button type="button" className="mt-3 rounded-lg bg-amber-800 px-3 py-2 text-white hover:bg-amber-900" onClick={continueWithDraft}>Utiliser cet ETag avec mon brouillon</button>
        </div>}
        {uncertainWrite && editorId === 'new' && <>
          <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-50" onClick={() => void verifyListBeforeRetry()}>Relire la liste sans renvoyer la création</button>
          {manualRetryAllowed && <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-50" onClick={() => {
            if (window.confirm('Avez-vous vérifié que la création précédente n’a pas abouti ? Autoriser une nouvelle tentative manuelle ?')) {
              setUncertainWrite(false)
              setManualRetryAllowed(false)
              setFormError('')
            }
          }}>Autoriser un nouvel essai manuel</button>}
        </>}
        {uncertainWrite && editorId !== 'new' && <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-50" onClick={() => void rereadForConflict()}>Relire la version serveur</button>}
        {!isAdmin && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">Votre rôle Admin n’est plus actif. Le brouillon est conservé, mais sa sauvegarde est désactivée.</p>}
        <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4">
          <button type="submit" disabled={busy || !isAdmin || (editorId !== 'new' && !etag) || uncertainWrite || conflictLocked} className="rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Enregistrement…' : editorId === 'new' ? 'Créer la fiche fabricant' : 'Enregistrer les modifications'}</button>
          <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-100" onClick={cancelEditor}>Annuler</button>
          {editorId !== 'new' && <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-100" onClick={() => void rereadForConflict()}>Relire la version serveur</button>}
        </div>
      </form>
    </div> : detailItem ? <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <button type="button" className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100" onClick={closeDetail}>Retour à la liste</button>
        {isAdmin && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800" onClick={openEdit}>Modifier la fiche</button>}
      </div>
      {loadingDetail && <p role="status">Relecture de la fiche fabricant…</p>}
      {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      <article className="grid gap-4 rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:grid-cols-2 sm:p-6">
        <Detail label="Nom" value={detailItem.name} />
        <Detail label="État" value={detailItem.is_active ? 'Actif' : 'Inactif'} />
        <Detail label="Pays" value={detailItem.country_code} />
        <Detail label="Site web" value={detailItem.website} />
        <Detail label="Créé le (UTC)" value={detailItem.created_at_utc} />
        <Detail label="Créé par" value={detailItem.created_by_user_id} />
        <Detail label="Modifié le (UTC)" value={detailItem.updated_at_utc} />
        <Detail label="Modifié par" value={detailItem.updated_by_user_id} />
      </article>
    </div> : null}
        </div>
      </ActionDialog>}
    </>
  </section>
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return <div className="min-w-0 border-b border-slate-100 pb-3">
    <dt className="text-xs font-bold uppercase tracking-wide text-slate-600">{label}</dt>
    <dd className="mt-1 break-words text-sm text-slate-900">{value || 'Non renseigné'}</dd>
  </div>
}
