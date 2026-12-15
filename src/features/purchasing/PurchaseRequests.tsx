import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  ApiError,
  compareProductQuantities,
  createPurchaseRequest,
  getPurchaseRequest,
  listProducts,
  listPurchaseRequests,
  normalizeProductQuantity,
  transitionPurchaseRequest,
  updatePurchaseRequest,
} from '../../services/api'
import type {
  Product,
  PurchaseRequest,
  PurchaseRequestFields,
  PurchaseRequestAction,
  PurchaseRequestVersion,
  User,
} from '../../services/api'
import ActionDialog from '../../components/ActionDialog'

type Props = {
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
  onCreatePurchaseOrder?: (purchaseRequestId: string) => void
  initialRequestId?: string | null
  onInitialRequestHandled?: () => void
}

type DialogMode = 'view' | 'create' | 'edit' | null
type PageResult = Awaited<ReturnType<typeof listPurchaseRequests>>
type LineDraft = PurchaseRequestFields['lines'][number]

const pageSize = 10
const statuses = [
  { code: 'Draft', label: 'Brouillon' },
  { code: 'Submitted', label: 'Soumise' },
  { code: 'Approved', label: 'Approuvée' },
  { code: 'Rejected', label: 'Rejetée' },
  { code: 'Cancelled', label: 'Annulée' },
  { code: 'Ordered', label: 'Commandée' },
]

function blankFields(): PurchaseRequestFields {
  return {
    reason: null,
    needed_by_date: null,
    lines: [{ product_id: '', unit_of_measure_id: '', requested_quantity: '1', justification: null }],
  }
}

function fieldsFromRequest(request: PurchaseRequest): PurchaseRequestFields {
  return {
    reason: request.reason,
    needed_by_date: request.needed_by_date,
    lines: request.lines.map(line => ({
      product_id: line.product_id,
      unit_of_measure_id: line.unit_of_measure_id,
      requested_quantity: line.requested_quantity,
      justification: line.justification,
    })),
  }
}

function statusLabel(statusCode: string): string {
  return statuses.find(status => status.code === statusCode)?.label ?? statusCode
}

function editable(statusCode: string): boolean {
  return statusCode === 'Draft' || statusCode === 'Rejected'
}

const actionLabels: Record<PurchaseRequestAction, string> = {
  submit: 'Soumettre', approve: 'Approuver', reject: 'Rejeter', cancel: 'Annuler',
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0) return 'Impossible de joindre le serveur.'
  if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous avant de continuer.'
  if (error.status === 403) return 'Accès refusé pour cette action.'
  if (error.status === 404) return 'Cette demande n’existe plus. Actualisez la liste.'
  if (error.status === 412) return 'La demande a changé depuis sa lecture. Votre brouillon est conservé ; relisez la dernière version.'
  if (error.status === 428) return 'Le serveur exige un ETag. Votre brouillon est conservé ; relisez le détail avant toute nouvelle sauvegarde.'
  if (error.code === 'purchase_request_not_draft') return 'Cette demande n’est plus un brouillon et ne peut pas être modifiée.'
  if (error.code === 'invalid_purchase_request_transition') return 'Cette transition n’est plus autorisée. Relisez le détail.'
  if (error.code === 'purchase_request_has_order') return 'Une commande est déjà associée à cette demande ; elle ne peut pas être annulée.'
  if (error.code === 'draft_status_unavailable') return 'Le statut Draft est indisponible. Aucune demande n’a été créée.'
  if (error.code === 'laboratory_unavailable') return 'Aucun laboratoire actif unique n’est disponible. Aucune demande n’a été créée.'
  if (error.status === 400) {
    const fields = Object.values(error.errors).flat()
    return fields.length ? fields.join(' ') : 'La demande a été refusée. Vérifiez les champs et le jeton CSRF.'
  }
  return `Le serveur a refusé la demande (${error.status}).`
}

function uncertainResult(error: unknown): boolean {
  return !(error instanceof ApiError) ||
    error.status === 0 && error.code !== 'api_configuration' ||
    error.status >= 500
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date)
}

export default function PurchaseRequests({
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
  onCreatePurchaseOrder,
  initialRequestId = null,
  onInitialRequestHandled,
}: Props) {
  const [result, setResult] = useState<PageResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [listError, setListError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusCode, setStatusCode] = useState('')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [mode, setMode] = useState<DialogMode>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [version, setVersion] = useState<PurchaseRequestVersion | null>(null)
  const [latestVersion, setLatestVersion] = useState<PurchaseRequestVersion | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [draft, setDraft] = useState<PurchaseRequestFields | null>(null)
  const [initialDraft, setInitialDraft] = useState<PurchaseRequestFields | null>(null)
  const [actionError, setActionError] = useState('')
  const [needsVerification, setNeedsVerification] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [transitionAction, setTransitionAction] = useState<PurchaseRequestAction | null>(null)
  const [transitionReason, setTransitionReason] = useState('')
  const [productSearch, setProductSearch] = useState('')
  const [products, setProducts] = useState<Product[]>([])
  const [productsLoading, setProductsLoading] = useState(false)
  const [productsError, setProductsError] = useState('')
  const returnFocus = useRef<HTMLElement | null>(null)
  const listSequence = useRef(0)
  const detailSequence = useRef(0)
  const mounted = useRef(false)
  const transitionHeading = useRef<HTMLHeadingElement>(null)
  const handledInitialRequest = useRef<string | null>(null)

  const readDetail = useCallback(async (requestId: string): Promise<PurchaseRequestVersion | null> => {
    const requestSequence = ++detailSequence.current
    setDetailLoading(true)
    try {
      const current = await getPurchaseRequest(requestId)
      if (requestSequence !== detailSequence.current || !mounted.current) return null
      setVersion(current)
      setLatestVersion(current)
      setActionError('')
      return current
    } catch (error) {
      if (requestSequence !== detailSequence.current || !mounted.current) return null
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (requestSequence !== detailSequence.current || !mounted.current) return null
      setActionError(readableError(error))
      return null
    } finally {
      if (requestSequence === detailSequence.current && mounted.current) setDetailLoading(false)
    }
  }, [onAuthFailure])

  const changedDraft = useMemo(
    () => draft !== null && initialDraft !== null &&
      JSON.stringify(draft) !== JSON.stringify(initialDraft),
    [draft, initialDraft],
  )

  useEffect(() => {
    const requestId = ++listSequence.current
    let active = true
    void listPurchaseRequests(page, pageSize, search, statusCode).then(data => {
      if (!active || requestId !== listSequence.current) return
      setResult(data)
    }).catch(async error => {
      if (!active || requestId !== listSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (!active || requestId !== listSequence.current) return
      setListError(readableError(error))
    }).finally(() => {
      if (active && requestId === listSequence.current) setLoading(false)
    })
    return () => { active = false }
  }, [onAuthFailure, page, reload, search, statusCode])

  useEffect(() => {
    const mountedRef = mounted
    const detailSequenceRef = detailSequence
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      detailSequenceRef.current++
      onPendingChangesChange(false)
    }
  }, [onPendingChangesChange])

  useEffect(() => {
    if (!initialRequestId) {
      handledInitialRequest.current = null
      return
    }
    if (handledInitialRequest.current === initialRequestId) return
    handledInitialRequest.current = initialRequestId
    returnFocus.current = document.querySelector<HTMLElement>('#purchase-requests-title')
    setSelectedId(initialRequestId)
    setVersion(null)
    setLatestVersion(null)
    setMode('view')
    setActionError('')
    setTransitionAction(null)
    setTransitionReason('')
    setNeedsVerification(false)
    setUncertain(false)
    void readDetail(initialRequestId)
    onInitialRequestHandled?.()
  }, [initialRequestId, onInitialRequestHandled, readDetail])

  useEffect(() => {
    const pending = mode === 'create'
      ? changedDraft || uncertain
      : mode === 'edit' && (changedDraft || needsVerification || uncertain)
    onPendingChangesChange(Boolean(pending))
  }, [changedDraft, mode, needsVerification, onPendingChangesChange, uncertain])

  useEffect(() => {
    if (transitionAction) transitionHeading.current?.focus()
  }, [transitionAction])

  useEffect(() => {
    if (mode !== 'create' && mode !== 'edit') return
    let active = true
    void listProducts(1, 100, {
      search: productSearch,
      productTypeCode: '',
      productCategoryId: '',
      isActive: 'true',
    }).then(data => {
      if (active) setProducts(data.items)
    }).catch(async error => {
      if (!active) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active) setProductsError(readableError(error))
    }).finally(() => {
      if (active) setProductsLoading(false)
    })
    return () => { active = false }
  }, [mode, onAuthFailure, productSearch])

  async function openView(requestId: string, event: MouseEvent<HTMLElement>) {
    returnFocus.current = event.currentTarget
    setSelectedId(requestId)
    setVersion(null)
    setLatestVersion(null)
    setMode('view')
    setActionError('')
    setTransitionAction(null)
    setTransitionReason('')
    setNeedsVerification(false)
    setUncertain(false)
    await readDetail(requestId)
  }

  function openCreate(event: MouseEvent<HTMLButtonElement>) {
    returnFocus.current = event.currentTarget
    const empty = blankFields()
    setMode('create')
    setSelectedId(null)
    setVersion(null)
    setLatestVersion(null)
    setDraft(empty)
    setInitialDraft(empty)
    setActionError('')
    setNeedsVerification(false)
    setUncertain(false)
    setProductSearch('')
    setProducts([])
    setProductsLoading(true)
    setProductsError('')
  }

  function beginEdit() {
    if (!version || !editable(version.request.status_code)) return
    if (!version.etag) {
      setActionError('ETag absent ou inaccessible : la modification est désactivée. Relisez le détail et vérifiez l’exposition CORS de l’en-tête ETag.')
      return
    }
    const fields = fieldsFromRequest(version.request)
    setDraft(fields)
    setInitialDraft(fields)
    setMode('edit')
    setActionError('')
    setNeedsVerification(false)
    setUncertain(false)
    setTransitionAction(null)
    setTransitionReason('')
    setLatestVersion(null)
    setProductSearch('')
    setProducts([])
    setProductsLoading(true)
    setProductsError('')
  }

  function closeDialog() {
    if (saving) return
    if ((changedDraft || needsVerification || uncertain) &&
        !window.confirm('Fermer ? Votre brouillon ou le résultat à vérifier sera perdu. Aucune mutation ne sera rejouée.'))
      return
    detailSequence.current++
    setMode(null)
    setVersion(null)
    setLatestVersion(null)
    setDraft(null)
    setInitialDraft(null)
    setProductsLoading(false)
    setActionError('')
    setNeedsVerification(false)
    setUncertain(false)
  }

  function changeLine(index: number, patch: Partial<LineDraft>) {
    setDraft(current => current && ({
      ...current,
      lines: current.lines.map((line, position) => position === index ? { ...line, ...patch } : line),
    }))
  }

  function selectProduct(index: number, productId: string) {
    const product = products.find(item => item.product_id === productId)
    changeLine(index, {
      product_id: product?.product_id ?? '',
      unit_of_measure_id: product?.base_unit_of_measure_id ?? '',
    })
  }

  function removeLine(index: number) {
    setDraft(current => current && current.lines.length > 1
      ? { ...current, lines: current.lines.filter((_, position) => position !== index) }
      : current)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || mode !== 'create' && mode !== 'edit' || uncertain || needsVerification) return
    if (mode === 'edit' && (!version?.etag || !selectedId)) {
      setActionError('La sauvegarde est bloquée : relisez le détail pour obtenir un ETag fort.')
      return
    }
    setActionError('')
    onBusyChange(true)
    setSaving(true)
    try {
      const requestId = selectedId
      const etag = version?.etag
      let saved: PurchaseRequestVersion
      if (mode === 'create')
        saved = await createPurchaseRequest(draft, user.id)
      else if (requestId && etag)
        saved = await updatePurchaseRequest(requestId, draft, etag, user.id)
      else
        throw new ApiError(428, 'if_match_required')
      setVersion(saved)
      setLatestVersion(saved)
      setSelectedId(saved.request.purchase_request_id)
      setDraft(null)
      setInitialDraft(null)
      setMode('view')
      setNeedsVerification(false)
      setUncertain(false)
      setProductsLoading(false)
      setReload(value => value + 1)
      setLoading(true)
      setListError('')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (!mounted.current) return
      if (mode === 'edit' && error instanceof ApiError &&
          (error.status === 412 || error.status === 428 || error.code === 'purchase_request_not_draft')) {
        setNeedsVerification(true)
        setLatestVersion(null)
      } else if (uncertainResult(error)) {
        setUncertain(true)
        setNeedsVerification(mode === 'edit')
        setLatestVersion(null)
        setLoading(true)
        setListError('')
        setReload(value => value + 1)
      }
      setActionError(uncertainResult(error)
        ? 'Résultat incertain : le serveur a peut-être enregistré la demande. Vérifiez la liste ou le détail avant toute nouvelle tentative ; aucune écriture ne sera rejouée.'
        : readableError(error))
    } finally {
      if (mounted.current) {
        setSaving(false)
        onBusyChange(false)
      }
    }
  }

  async function verifyLatest() {
    if (!selectedId) {
      setLoading(true)
      setListError('')
      setReload(value => value + 1)
      setActionError('Liste actualisée : vérifiez si la demande a été créée avant de recommencer. Le formulaire ne sera pas envoyé à nouveau automatiquement.')
      return
    }
    const latest = await readDetail(selectedId)
    if (mode === 'view' && latest) {
      setNeedsVerification(false)
      setUncertain(false)
      setTransitionAction(null)
      setTransitionReason('')
      setActionError('Détail relu. Vérifiez le statut et les décisions avant toute nouvelle action.')
      return
    }
    setNeedsVerification(true)
  }

  function useLatestVersion() {
    if (!latestVersion?.etag) {
      setActionError('La version relue ne contient pas d’ETag fort. La modification reste bloquée.')
      return
    }
    if (!editable(latestVersion.request.status_code)) {
      setActionError('La version relue n’est plus modifiable. Votre brouillon reste conservé dans ce dialogue.')
      return
    }
    setVersion(latestVersion)
    setLatestVersion(null)
    setNeedsVerification(false)
    setUncertain(false)
    setActionError('Version relue. Votre brouillon est conservé ; vérifiez-le avant de choisir une nouvelle sauvegarde.')
  }

  function searchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = searchInput.trim()
    setPage(1)
    setLoading(true)
    setListError('')
    if (next === search) setReload(value => value + 1)
    else setSearch(next)
  }

  async function confirmTransition() {
    if (!transitionAction || !selectedId || !version?.etag || needsVerification || uncertain || saving) return
    const reason = transitionReason.trim() || null
    if (transitionAction === 'reject' && !reason) {
      setActionError('Un motif de rejet est obligatoire.')
      return
    }
    setActionError('')
    setSaving(true)
    onBusyChange(true)
    try {
      const saved = await transitionPurchaseRequest(selectedId, transitionAction, reason, version.etag, user.id)
      if (!mounted.current) return
      setVersion(saved)
      setLatestVersion(saved)
      setTransitionAction(null)
      setTransitionReason('')
      setLoading(true)
      setListError('')
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (!mounted.current) return
      if (uncertainResult(error) || error instanceof ApiError && (error.status === 412 || error.status === 428 || error.status === 409)) {
        setNeedsVerification(true)
        setUncertain(uncertainResult(error))
      }
      setActionError(uncertainResult(error)
        ? 'Résultat incertain : relisez le détail avant toute nouvelle action. La transition ne sera pas rejouée automatiquement.'
        : readableError(error))
    } finally {
      if (mounted.current) {
        setSaving(false)
        onBusyChange(false)
      }
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total_count / pageSize)) : 1
  const request = version?.request
  const isRequester = request?.requested_by_user_id.toLowerCase() === user.id.toLowerCase()
  const canEdit = Boolean(request && editable(request.status_code) && (user.role === 'Admin' || isRequester))
  const canSubmit = Boolean(request && editable(request.status_code) && isRequester)
  const canDecide = user.role === 'Admin' && request?.status_code === 'Submitted'
  const canCancel = Boolean(request?.can_cancel)
  const actionsBlocked = saving || needsVerification || uncertain || !version?.etag

  return (
    <section className="purchase-requests" aria-labelledby="purchase-requests-title">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow">ACHATS · BESOIN INTERNE</span>
          <h1 id="purchase-requests-title" tabIndex={-1}>Demandes d’achat</h1>
          <p className="max-w-3xl text-sm text-slate-600">
            Enregistrez les besoins du laboratoire. Une demande n’est pas une commande et ne réserve ni ne modifie le stock.
          </p>
        </div>
          <button type="button" className="shrink-0" onClick={openCreate}>
            Créer une demande
          </button>
      </div>

      <form className="mb-5 flex flex-wrap items-end gap-3" onSubmit={searchSubmit}>
        <div className="min-w-[220px] flex-1">
          <label htmlFor="purchase-request-search">Recherche</label>
          <input
            id="purchase-request-search"
            value={searchInput}
            maxLength={100}
            placeholder="Numéro ou motif"
            onChange={event => setSearchInput(event.target.value)}
          />
        </div>
        <div className="min-w-[190px]">
          <label htmlFor="purchase-request-status">Statut</label>
          <select
            id="purchase-request-status"
            value={statusCode}
            onChange={event => { setLoading(true); setListError(''); setStatusCode(event.target.value); setPage(1) }}
          >
            <option value="">Tous les statuts</option>
            {statuses.map(status => <option key={status.code} value={status.code}>{status.label}</option>)}
          </select>
        </div>
        <button type="submit">Rechercher</button>
      </form>

      {listError && <p className="error" role="alert">{listError}</p>}
      {loading && <p role="status">Chargement des demandes…</p>}
      {!loading && !listError && result?.items.length === 0 && (
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-slate-600">Aucune demande ne correspond à ces critères.</p>
      )}
      <div className="grid gap-3">
        {result?.items.map(item => (
          <article key={item.purchase_request_id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-all text-base font-semibold">{item.request_number}</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Demandée le {formatDate(item.requested_at_utc)} · {item.line_count} ligne{item.line_count === 1 ? '' : 's'}
                </p>
                {item.reason && <p className="mt-1 break-words text-sm text-slate-700">{item.reason}</p>}
              </div>
              <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-sm font-medium text-slate-700">
                {statusLabel(item.status_code)}
              </span>
              <button
                type="button"
                className="quiet w-full sm:ml-auto sm:w-auto"
                onClick={event => void openView(item.purchase_request_id, event)}
              >
                Consulter
              </button>
            </div>
          </article>
        ))}
      </div>

      {result && result.total_count > 0 && (
        <nav className="pagination" aria-label="Pagination des demandes d’achat">
          <button type="button" className="quiet" disabled={page <= 1 || loading} onClick={() => { setLoading(true); setListError(''); setPage(value => value - 1) }}>
            Précédent
          </button>
          <span aria-live="polite">Page {page} sur {totalPages} · {result.total_count} demande{result.total_count === 1 ? '' : 's'}</span>
          <button type="button" className="quiet" disabled={page >= totalPages || loading} onClick={() => { setLoading(true); setListError(''); setPage(value => value + 1) }}>
            Suivant
          </button>
        </nav>
      )}

      {mode && (
        <ActionDialog
          className="purchase-request-dialog"
          title={mode === 'create' ? 'Créer une demande d’achat' : mode === 'edit' ? 'Modifier la demande' : version?.request.request_number ?? 'Demande d’achat'}
          busy={saving}
          onClose={closeDialog}
          returnFocus={returnFocus}
        >
          <div className="max-h-[calc(100dvh-10rem)] space-y-4 overflow-y-auto pr-1">
            {mode === 'view' && (
              detailLoading && !version ? <p role="status">Chargement du détail…</p> : version && (
                <div className="space-y-4">
                  <dl className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
                    <div><dt className="text-sm font-semibold text-slate-600">Statut</dt><dd>{statusLabel(version.request.status_code)}</dd></div>
                    <div><dt className="text-sm font-semibold text-slate-600">Demandée le</dt><dd>{formatDate(version.request.requested_at_utc)}</dd></div>
                    <div><dt className="text-sm font-semibold text-slate-600">Demandée par</dt><dd className="break-all">{version.request.requested_by_user_id}</dd></div>
                    <div><dt className="text-sm font-semibold text-slate-600">Date de besoin</dt><dd>{version.request.needed_by_date ?? 'Non précisée'}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-sm font-semibold text-slate-600">Motif</dt><dd className="break-words">{version.request.reason ?? 'Non précisé'}</dd></div>
                  </dl>
                  <div>
                    <h3 className="mb-2 font-semibold">Lignes ({version.request.lines.length})</h3>
                    {version.request.lines.length === 0
                      ? <p className="text-sm text-slate-600">Aucune ligne enregistrée.</p>
                      : <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                        {version.request.lines.map(line => (
                          <li key={line.purchase_request_line_id} className="grid gap-1 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
                            <div className="min-w-0">
                              <p className="break-words font-medium">{line.product_name} <span className="text-sm text-slate-500">({line.product_code})</span></p>
                              <p className="text-sm text-slate-600">{line.justification ?? 'Aucune justification'}</p>
                            </div>
                            <p className="font-semibold tabular-nums">{line.requested_quantity} {line.unit_name}</p>
                          </li>
                        ))}
                      </ul>}
                  </div>
                  <p className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
                    Cette demande exprime un besoin interne. Elle ne constitue pas une commande et n’a aucun effet sur le stock.
                  </p>
                  <div>
                    <h3 className="mb-2 font-semibold">Historique des décisions</h3>
                    {version.request.history.length === 0 ? <p>Aucune transition enregistrée.</p> :
                      <ol className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                        {version.request.history.map(event => (
                          <li key={event.purchase_request_status_history_id} className="p-3 text-sm">
                            <p>{statusLabel(event.from_status_code)} → {statusLabel(event.to_status_code)}</p>
                            <p>Par {event.actor_user_id} · {event.changed_at_utc} UTC</p>
                            {event.reason && <p className="break-words">Motif : {event.reason}</p>}
                          </li>
                        ))}
                      </ol>}
                  </div>
                  {!transitionAction && (
                    <div className="actions">
                      {canEdit && <button type="button" disabled={actionsBlocked} onClick={beginEdit}>
                        {version.request.status_code === 'Rejected' ? 'Corriger la demande' : 'Modifier le brouillon'}
                      </button>}
                      {canSubmit && <button type="button" disabled={actionsBlocked} onClick={() => setTransitionAction('submit')}>Soumettre</button>}
                      {canDecide && <button type="button" disabled={actionsBlocked} onClick={() => setTransitionAction('approve')}>Approuver</button>}
                      {canDecide && <button type="button" disabled={actionsBlocked} onClick={() => setTransitionAction('reject')}>Rejeter</button>}
                      {canCancel && <button type="button" disabled={actionsBlocked} onClick={() => setTransitionAction('cancel')}>Annuler</button>}
                      {user.role === 'Admin' &&
                        (version.request.status_code === 'Approved' || version.request.status_code === 'Ordered') &&
                        onCreatePurchaseOrder &&
                        <button type="button" disabled={actionsBlocked}
                          onClick={() => onCreatePurchaseOrder(version.request.purchase_request_id)}>
                          {version.request.status_code === 'Ordered'
                            ? 'Créer une commande de remplacement'
                            : 'Créer une commande fournisseur'}
                        </button>}
                    </div>
                  )}
                  {transitionAction && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4" role="group" aria-label="Confirmer la transition">
                      <h3 ref={transitionHeading} tabIndex={-1} className="font-semibold">
                        Confirmer : {actionLabels[transitionAction].toLowerCase()} cette demande ?
                      </h3>
                      {(transitionAction === 'reject' || transitionAction === 'cancel') && (
                        <div>
                          <label htmlFor="decision-reason">Motif {transitionAction === 'reject' ? '(obligatoire)' : '(facultatif)'}</label>
                          <textarea id="decision-reason" className="w-full rounded-lg border border-slate-400 p-3"
                            maxLength={500} value={transitionReason} disabled={saving || needsVerification || uncertain}
                            onChange={event => setTransitionReason(event.target.value)} />
                        </div>
                      )}
                      <div className="actions">
                        <button type="button" disabled={actionsBlocked} onClick={() => void confirmTransition()}>Confirmer {actionLabels[transitionAction].toLowerCase()}</button>
                        <button type="button" className="quiet" disabled={saving} onClick={() => { setTransitionAction(null); setTransitionReason('') }}>Retour</button>
                      </div>
                    </div>
                  )}
                  {!version.etag && (
                    <p className="error" role="alert">ETag absent ou inaccessible : les actions sont désactivées.</p>
                  )}
                </div>
              )
            )}

            {(mode === 'create' || mode === 'edit') && draft && (
              <form className="space-y-3" onSubmit={submit} noValidate>
                <p className="rounded-lg border border-teal-200 bg-teal-50 p-3 text-sm text-teal-900">
                  Le produit est demandé dans son unité de base ; aucune conversion ni opération de stock n’est effectuée.
                </p>
                <div>
                  <label htmlFor="purchase-request-reason">Motif (facultatif, 500 caractères maximum)</label>
                  <textarea
                    id="purchase-request-reason"
                    className="min-h-24 w-full rounded-lg border border-slate-400 bg-white p-3"
                    maxLength={500}
                    value={draft.reason ?? ''}
                    aria-describedby="purchase-request-reason-help"
                    disabled={saving || needsVerification || uncertain}
                    onChange={event => setDraft(current => current && ({ ...current, reason: event.target.value || null }))}
                  />
                  <p id="purchase-request-reason-help" className="field-help">Les espaces en début ou fin ne sont pas acceptés.</p>
                </div>
                <div>
                  <label htmlFor="purchase-request-needed-date">Date de besoin (facultative)</label>
                  <input
                    id="purchase-request-needed-date"
                    type="date"
                    disabled={saving || needsVerification || uncertain}
                    value={draft.needed_by_date ?? ''}
                    onChange={event => setDraft(current => current && ({ ...current, needed_by_date: event.target.value || null }))}
                  />
                </div>
                <div>
                  <label htmlFor="purchase-product-search">Rechercher un produit actif</label>
                  <input
                    id="purchase-product-search"
                    value={productSearch}
                    maxLength={100}
                    placeholder="Code ou nom du produit"
                    disabled={saving || needsVerification || uncertain}
                    onChange={event => { setProductsLoading(true); setProductsError(''); setProductSearch(event.target.value) }}
                  />
                  {productsLoading && <p role="status">Recherche des produits…</p>}
                  {productsError && <p className="field-error" role="alert">{productsError}</p>}
                  <p className="field-help">L’unité affichée pour chaque ligne est celle de base du produit.</p>
                </div>

                <div className="space-y-3">
                  {draft.lines.map((line, index) => {
                    const selectedProduct = products.find(product => product.product_id === line.product_id)
                    const originalLine = mode === 'edit'
                      ? version?.request.lines.find(item => item.product_id === line.product_id)
                      : undefined
                    return (
                      <fieldset key={`${index}-${line.product_id}`} className="min-w-0 rounded-xl border border-slate-300 p-3">
                        <legend className="px-1 font-semibold">Ligne {index + 1}</legend>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="sm:col-span-2">
                            <label htmlFor={`purchase-line-product-${index}`}>Produit</label>
                            <select
                              id={`purchase-line-product-${index}`}
                              required
                              disabled={saving || needsVerification || uncertain}
                              value={line.product_id}
                              aria-describedby={`purchase-line-unit-${index}`}
                              onChange={event => selectProduct(index, event.target.value)}
                            >
                              <option value="">Sélectionner un produit actif</option>
                              {line.product_id && !selectedProduct && originalLine && (
                                <option value={line.product_id}>{originalLine.product_name} ({originalLine.product_code}) · non présent dans les résultats</option>
                              )}
                              {products.map(product => (
                                <option key={product.product_id} value={product.product_id}>
                                  {product.product_code} · {product.name}
                                </option>
                              ))}
                            </select>
                            <p id={`purchase-line-unit-${index}`} className="field-help">
                              Unité : {selectedProduct
                                ? `${selectedProduct.base_unit_name} (${selectedProduct.base_unit_code})`
                                : originalLine ? `${originalLine.unit_name} (${originalLine.unit_code})` : 'choisie par le produit'}
                            </p>
                          </div>
                          <div>
                            <label htmlFor={`purchase-line-quantity-${index}`}>Quantité (strictement positive)</label>
                            <input
                              id={`purchase-line-quantity-${index}`}
                              required
                              inputMode="decimal"
                              disabled={saving || needsVerification || uncertain}
                              value={line.requested_quantity}
                              aria-describedby={`purchase-line-quantity-help-${index}`}
                              onChange={event => changeLine(index, { requested_quantity: event.target.value })}
                            />
                            <p id={`purchase-line-quantity-help-${index}`} className="field-help">Au plus 4 décimales ; aucune valeur n’est arrondie.</p>
                          </div>
                          <div>
                            <label htmlFor={`purchase-line-justification-${index}`}>Justification (facultative, 300 caractères maximum)</label>
                            <input
                              id={`purchase-line-justification-${index}`}
                              maxLength={300}
                              disabled={saving || needsVerification || uncertain}
                              value={line.justification ?? ''}
                              onChange={event => changeLine(index, { justification: event.target.value || null })}
                            />
                          </div>
                        </div>
                        {draft.lines.length > 1 && (
                          <button type="button" className="quiet mt-3" disabled={saving || needsVerification || uncertain} onClick={() => removeLine(index)}>Retirer cette ligne</button>
                        )}
                      </fieldset>
                    )
                  })}
                </div>
                <button
                  type="button"
                  className="quiet"
                  disabled={draft.lines.length >= 50 || saving || needsVerification || uncertain}
                  onClick={() => setDraft(current => current && ({
                    ...current,
                    lines: [...current.lines, { product_id: '', unit_of_measure_id: '', requested_quantity: '1', justification: null }],
                  }))}
                >
                  Ajouter une ligne
                </button>

                {actionError && <p className="error" role="alert">{actionError}</p>}
                {(needsVerification || uncertain) && (
                  <div className="recovery rounded-xl border border-amber-300 bg-amber-50 p-3">
                    <p className="text-sm text-amber-950">
                      {mode === 'edit'
                        ? 'L’écriture ne sera pas répétée. Relisez le détail, comparez les lignes, puis choisissez explicitement si vous souhaitez conserver votre brouillon.'
                        : 'Résultat de création incertain. Actualisez et vérifiez la liste avant de décider d’ouvrir une nouvelle demande.'}
                    </p>
                    <div className="actions">
                      <button type="button" className="quiet" disabled={detailLoading} onClick={() => void verifyLatest()}>
                        {mode === 'edit' ? 'Relire le détail' : 'Actualiser la liste'}
                      </button>
                      {mode === 'edit' && latestVersion && (
                        <button type="button" onClick={useLatestVersion}>Utiliser cet ETag avec mon brouillon</button>
                      )}
                    </div>
                    {mode === 'edit' && latestVersion && (
                      <p className="mt-2 text-sm text-amber-950">
                        Version relue : statut {statusLabel(latestVersion.request.status_code)}, {latestVersion.request.lines.length} ligne(s).
                        {!editable(latestVersion.request.status_code) && ' Elle n’est plus modifiable.'}
                      </p>
                    )}
                  </div>
                )}
                <div className="actions border-t border-slate-200 pt-3">
                  <button
                    type="submit"
                    disabled={saving || productsLoading || needsVerification || uncertain ||
                      mode === 'edit' && !version?.etag ||
                      draft.lines.some(line => {
                        const quantity = normalizeProductQuantity(line.requested_quantity)
                        return !line.product_id || !line.unit_of_measure_id ||
                          quantity === null || compareProductQuantities(quantity, '0') <= 0
                      })}
                  >
                    {mode === 'create' ? 'Créer le brouillon' : 'Enregistrer les modifications'}
                  </button>
                  <button type="button" className="quiet" disabled={saving} onClick={closeDialog}>Fermer</button>
                </div>
              </form>
            )}

            {actionError && mode === 'view' && <p className="error" role="alert">{actionError}</p>}
            {mode === 'view' && !detailLoading && version && (
              <div className="actions border-t border-slate-200 pt-3">
                {selectedId && <button type="button" className="quiet" disabled={saving} onClick={() => void verifyLatest()}>
                  {needsVerification || uncertain ? 'Relire le détail' : 'Actualiser le détail'}
                </button>}
                <button type="button" className="quiet" onClick={closeDialog}>Fermer</button>
              </div>
            )}
          </div>
        </ActionDialog>
      )}
    </section>
  )
}
