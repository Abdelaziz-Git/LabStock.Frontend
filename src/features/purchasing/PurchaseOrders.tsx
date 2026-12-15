import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  ApiError,
  cancelPurchaseOrder,
  createPurchaseOrder,
  getPurchaseOrder,
  getPurchaseOrderReadiness,
  getPurchaseOrderSource,
  listPurchaseOrders,
  listSuppliers,
  submitPurchaseOrder,
  updatePurchaseOrder,
} from '../../services/api'
import type {
  PurchaseOrderCreateFields,
  PurchaseOrderComposition,
  PurchaseOrderLine,
  PurchaseOrderReadiness,
  PurchaseOrderSource,
  PurchaseOrderUpdateFields,
  PurchaseOrderVersion,
  PurchaseOrderReadinessIssue,
  Supplier,
  User,
} from '../../services/api'
import ActionDialog from '../../components/ActionDialog'

type Props = {
  user: User
  initialRequestId: string | null
  onInitialRequestHandled: () => void
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
  onOpenPurchaseRequest?: (purchaseRequestId: string) => void
}

type DialogMode = 'view' | 'create' | 'edit' | null
type PageResult = Awaited<ReturnType<typeof listPurchaseOrders>>
type Draft = {
  purchaseRequestId: string
  supplierId: string
  expectedDeliveryDate: string
  notes: string
  lines: Record<string, string>
}

const pageSize = 10
const statusNames: Record<string, string> = {
  Draft: 'Brouillon',
  Submitted: 'Envoyée',
  Approved: 'Approuvée',
  Closed: 'Clôturée',
  Cancelled: 'Annulée',
  Received: 'Reçue',
  PartiallyReceived: 'Partiellement reçue',
}

function statusLabel(status: string): string {
  return statusNames[status] ?? status
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0) return 'Impossible de joindre le serveur.'
  if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous avant de continuer.'
  if (error.status === 403) return 'Accès refusé pour cette action.'
  if (error.status === 404) return 'Cette commande, demande ou offre n’existe plus.'
  if (error.status === 412) return 'La commande a changé depuis sa lecture. Votre brouillon est conservé ; relisez la dernière version.'
  if (error.status === 428) return 'Le serveur exige un ETag. Votre brouillon est conservé ; relisez le détail avant toute nouvelle sauvegarde.'
  if (error.code === 'purchase_request_not_approved') return 'La demande source n’est plus approuvée.'
  if (error.code === 'purchase_request_line_allocated') return 'Une ligne de demande a déjà été allouée à une autre commande.'
  if (error.code === 'purchase_order_quantity_not_representable') return 'La quantité complète ne peut pas être représentée exactement dans l’unité d’achat.'
  if (error.code === 'purchase_order_currency_conflict') return 'Toutes les offres doivent utiliser la même devise.'
  if (error.code === 'purchase_order_composition_unavailable') return 'Aucune composition publiée courante, non vide et exploitable n’est disponible pour ce coffret.'
  if (error.code === 'purchase_order_composition_snapshot_required') return 'La composition de cette ligne historique n’est pas enregistrée et ne peut pas être devinée.'
  if (error.code === 'purchase_order_not_ready') return 'La préparation a échoué au dernier contrôle serveur. Examinez les blocages avant toute nouvelle décision.'
  if (error.code === 'purchase_order_invalid_transition') return 'Cette commande a déjà changé d’état. Relisez le détail avant toute nouvelle décision.'
  if (error.code === 'supplier_offer_price_unavailable' || error.code === 'supplier_offer_currency_unavailable')
    return 'L’offre doit fournir un prix et une devise valides avant la création.'
  if (error.status === 400) {
    const fields = Object.values(error.errors).flat()
    return fields.length ? fields.join(' ') : 'La commande a été refusée. Vérifiez les champs et le jeton CSRF.'
  }
  if (error.status === 409) return 'La commande ou sa demande source n’est plus modifiable. Relisez le détail.'
  return `Le serveur a refusé la commande (${error.status}).`
}

function uncertainResult(error: unknown): boolean {
  return !(error instanceof ApiError) ||
    error.status === 0 && error.code !== 'api_configuration' ||
    error.status >= 500
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date)
}

function initialDraft(purchaseRequestId: string): Draft {
  return {
    purchaseRequestId,
    supplierId: '',
    expectedDeliveryDate: '',
    notes: '',
    lines: {},
  }
}

function CompositionSummary({
  composition,
  label,
}: {
  composition: PurchaseOrderComposition
  label: string
}) {
  return <section className="mt-2 rounded-lg border border-slate-200 bg-white p-3 text-sm"
    aria-label={`${label} : ${composition.product_name}, version ${composition.version_number}`}>
    <h4 className="font-semibold">{label} · {composition.product_name} ({composition.product_code}) · version {composition.version_number}</h4>
    <ul className="mt-1 list-disc space-y-1 pl-5">
      {composition.components.map(component => <li key={component.component_product_id}>
        {component.product_name} ({component.product_code}) : {component.quantity_per_kit} {component.unit_name} par coffret
      </li>)}
    </ul>
  </section>
}

function LineCompositionDetails({ line }: { line: PurchaseOrderLine }) {
  const saved = line.composition_snapshot
  const current = line.current_composition
  if (!saved && !line.has_composition_history) return null

  if (!saved) {
    return <div className="space-y-2" role="note">
      <p className="text-sm font-medium text-amber-900">Composition historique non enregistrée. Elle ne peut pas être reconstituée à partir du Catalogue actuel.</p>
      {current
        ? <CompositionSummary composition={current} label="Composition actuelle du Catalogue — non figée dans cette ligne" />
        : <p className="text-sm text-red-800">Aucune composition publiée courante exploitable ; cette ligne historique reste sans snapshot.</p>}
    </div>
  }

  return <div className="space-y-2">
    <CompositionSummary composition={saved} label="Composition enregistrée dans la commande" />
    {current && current.version_number !== saved.version_number
      ? <CompositionSummary composition={current} label="Composition actuelle du Catalogue — différente du snapshot" />
      : current
        ? <p className="text-sm text-slate-600">La version actuellement publiée est identique au snapshot enregistré.</p>
        : <p className="text-sm text-slate-600">Le snapshot de la commande reste consultable même si le Catalogue n’a plus de version courante exploitable.</p>}
  </div>
}

export default function PurchaseOrders({
  user,
  initialRequestId,
  onInitialRequestHandled,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
  onOpenPurchaseRequest,
}: Props) {
  const [result, setResult] = useState<PageResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [statusCode, setStatusCode] = useState('')
  const [page, setPage] = useState(1)
  const [reload, setReload] = useState(0)
  const [mode, setMode] = useState<DialogMode>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [version, setVersion] = useState<PurchaseOrderVersion | null>(null)
  const [readiness, setReadiness] = useState<PurchaseOrderReadiness | null>(null)
  const [readinessLoading, setReadinessLoading] = useState(false)
  const [readinessError, setReadinessError] = useState('')
  const [latestVersion, setLatestVersion] = useState<PurchaseOrderVersion | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [initialDraftValue, setInitialDraftValue] = useState<Draft | null>(null)
  const [draftKind, setDraftKind] = useState<'create' | 'edit' | null>(null)
  const [source, setSource] = useState<PurchaseOrderSource | null>(null)
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [saving, setSaving] = useState(false)
  const [actionError, setActionError] = useState('')
  const [decisionStage, setDecisionStage] = useState<'none' | 'submit' | 'cancel'>('none')
  const [cancelReason, setCancelReason] = useState('')
  const [serverBlockers, setServerBlockers] = useState<PurchaseOrderReadinessIssue[]>([])
  const [sourceError, setSourceError] = useState('')
  const [needsVerification, setNeedsVerification] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const returnFocus = useRef<HTMLElement | null>(null)
  const listSequence = useRef(0)
  const detailSequence = useRef(0)
  const mounted = useRef(false)
  const handledInitialRequest = useRef<string | null>(null)

  const changedDraft = useMemo(
    () => draft !== null && initialDraftValue !== null &&
      JSON.stringify(draft) !== JSON.stringify(initialDraftValue),
    [draft, initialDraftValue],
  )

  useEffect(() => {
    const requestId = ++listSequence.current
    let active = true
    void listPurchaseOrders(page, pageSize, search, statusCode).then(data => {
      if (active && requestId === listSequence.current) setResult(data)
    }).catch(async error => {
      if (!active || requestId !== listSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active && requestId === listSequence.current) setListError(readableError(error))
    }).finally(() => {
      if (active && requestId === listSequence.current) setLoading(false)
    })
    return () => { active = false }
  }, [onAuthFailure, page, reload, search, statusCode])

  useEffect(() => {
    mounted.current = true
    const mountedRef = mounted
    const detailSequenceRef = detailSequence
    return () => {
      mountedRef.current = false
      detailSequenceRef.current++
      onPendingChangesChange(false)
    }
  }, [onPendingChangesChange])

  useEffect(() => {
    onPendingChangesChange(Boolean(
      mode === 'create' || mode === 'edit'
        ? changedDraft || needsVerification || uncertain
        : draft !== null || mode === 'view' && (needsVerification || uncertain),
    ))
  }, [changedDraft, draft, mode, needsVerification, onPendingChangesChange, uncertain])

  useEffect(() => {
    if (!initialRequestId) {
      handledInitialRequest.current = null
      return
    }
    if (handledInitialRequest.current === initialRequestId) return
    handledInitialRequest.current = initialRequestId
    beginCreate(initialRequestId)
    onInitialRequestHandled()
  }, [initialRequestId, onInitialRequestHandled])

  useEffect(() => {
    if (mode !== 'create' && mode !== 'edit') return
    let active = true
    void listSuppliers(1, 100, '').then(data => {
      if (active) setSuppliers(data.items.filter(supplier => supplier.is_active))
    }).catch(async error => {
      if (!active) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active) setSourceError(readableError(error))
    })
    return () => { active = false }
  }, [mode, onAuthFailure])

  useEffect(() => {
    if (!draft?.supplierId || (mode !== 'create' && mode !== 'edit')) {
      return
    }
    let active = true
    void getPurchaseOrderSource(draft.purchaseRequestId, draft.supplierId).then(data => {
      if (active) setSource(data)
    }).catch(async error => {
      if (!active) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active) setSourceError(readableError(error))
    })
    return () => { active = false }
  }, [draft?.purchaseRequestId, draft?.supplierId, mode, onAuthFailure])

  useEffect(() => {
    if (mode !== 'view') return
    const requestId = ++detailSequence.current
    let active = true
    void getPurchaseOrder(selectedId ?? '').then(data => {
      if (active && requestId === detailSequence.current) {
        setVersion(data)
        setActionError('')
        setDecisionStage('none')
        setCancelReason('')
        setServerBlockers([])
        if (data.order.status_code !== 'Draft') {
          setReadinessLoading(false)
          return
        }
        void getPurchaseOrderReadiness(data.order.purchase_order_id).then(report => {
          if (active && requestId === detailSequence.current) setReadiness(report)
        }).catch(async error => {
          if (!active || requestId !== detailSequence.current) return
          if (error instanceof ApiError && (error.status === 401 || error.status === 403))
            await onAuthFailure(error)
          if (active && requestId === detailSequence.current)
            setReadinessError(readableError(error))
        }).finally(() => {
          if (active && requestId === detailSequence.current) setReadinessLoading(false)
        })
      }
    }).catch(async error => {
      if (!active || requestId !== detailSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active && requestId === detailSequence.current) {
        setActionError(readableError(error))
        setReadinessLoading(false)
      }
    }).finally(() => {
      if (active && requestId === detailSequence.current) setDetailLoading(false)
    })
    return () => { active = false }
  }, [mode, onAuthFailure, selectedId])

  function openView(orderId: string, event: MouseEvent<HTMLElement>) {
    returnFocus.current = event.currentTarget
    setDetailLoading(true)
    setMode('view')
    setSelectedId(orderId)
    setVersion(null)
    setLatestVersion(null)
    setReadiness(null)
    setReadinessError('')
    setReadinessLoading(true)
    setActionError('')
    setDecisionStage('none')
    setCancelReason('')
    setServerBlockers([])
    setNeedsVerification(false)
    setUncertain(false)
  }

  function beginCreate(purchaseRequestId: string) {
    const next = initialDraft(purchaseRequestId)
    returnFocus.current = document.querySelector<HTMLElement>('#purchase-orders-title')
    setDraft(next)
    setInitialDraftValue(next)
    setDraftKind('create')
    setMode('create')
    setSelectedId(null)
    setVersion(null)
    setSource(null)
    setSourceError('')
    setActionError('')
    setReviewing(false)
    setNeedsVerification(false)
    setUncertain(false)
  }

  function beginEdit() {
    if (!version || version.order.status_code !== 'Draft' || !version.order.purchase_request_id ||
        version.order.lines.some(line => line.purchase_request_line_id === null)) return
    const next: Draft = {
      purchaseRequestId: version.order.purchase_request_id,
      supplierId: version.order.supplier_id,
      expectedDeliveryDate: version.order.expected_delivery_date ?? '',
      notes: version.order.notes ?? '',
      lines: Object.fromEntries(version.order.lines
        .filter(line => line.purchase_request_line_id !== null)
        .map(line => [line.purchase_request_line_id!, line.supplier_product_id])),
    }
    setDraft(next)
    setInitialDraftValue(next)
    setDraftKind('edit')
    setMode('edit')
    setSource(null)
    setSourceError('')
    setActionError('')
    setReviewing(false)
    setNeedsVerification(false)
    setUncertain(false)
  }

  function closeDialog() {
    if (saving) return
    detailSequence.current++
    setSource(null)
    const preserveDraft = draft !== null
    const keepEditSnapshot = mode === 'edit' && draftKind === 'edit'
    setMode(null)
    setDecisionStage('none')
    if (!keepEditSnapshot) {
      setSelectedId(null)
      setVersion(null)
      setLatestVersion(null)
    }
    if (!preserveDraft) {
      setActionError('')
      setNeedsVerification(false)
      setUncertain(false)
      setReviewing(false)
    }
  }

  function discardDraft() {
    if (!draft || !window.confirm('Supprimer ce brouillon de commande non enregistré ?')) return
    setDraft(null)
    setInitialDraftValue(null)
    setDraftKind(null)
    setSource(null)
    setMode(null)
    setActionError('')
    setSourceError('')
    setNeedsVerification(false)
    setUncertain(false)
  }

  function patchDraft(patch: Partial<Draft>) {
    setDraft(current => current ? { ...current, ...patch } : current)
  }

  function toggleLine(sourceLineId: string, selected: boolean) {
    setDraft(current => {
      if (!current) return current
      const lines = { ...current.lines }
      if (selected) {
        if (source) {
          const options = source.offers.filter(offer =>
            offer.purchase_request_line_id === sourceLineId && offer.block_reason === null)
          if (options.length === 1) lines[sourceLineId] = options[0].supplier_product_id
          else lines[sourceLineId] = ''
        }
      } else delete lines[sourceLineId]
      return { ...current, lines }
    })
  }

  function storedLine(sourceLineId: string, offerId: string) {
    const order = version?.order
    if (mode !== 'edit' || !order || order.supplier_id !== draft?.supplierId) return undefined
    return order.lines.find(line =>
      line.purchase_request_line_id === sourceLineId && line.supplier_product_id === offerId)
  }

  const selectedCurrencies = new Set(Object.entries(draft?.lines ?? {}).map(([sourceLineId, offerId]) => {
    const activeOffer = source?.offers.find(offer =>
      offer.purchase_request_line_id === sourceLineId && offer.supplier_product_id === offerId)
    return storedLine(sourceLineId, offerId)?.currency_code ?? activeOffer?.currency_code ?? null
  }).filter((currency): currency is string => currency !== null))
  const selectionsValid = Boolean(draft && source &&
    (source.status_code === 'Approved' || source.status_code === 'Ordered') &&
    Object.keys(draft.lines).length > 0 &&
    Object.entries(draft.lines).every(([sourceLineId, offerId]) =>
      offerId !== '' && (storedLine(sourceLineId, offerId) !== undefined ||
        source.offers.some(offer =>
          offer.purchase_request_line_id === sourceLineId &&
          offer.supplier_product_id === offerId &&
          offer.block_reason === null))) &&
    selectedCurrencies.size === 1)

  function searchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = searchInput.trim()
    setPage(1)
    setListError('')
    setLoading(true)
    if (next === search) setReload(value => value + 1)
    else setSearch(next)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft || !selectionsValid || uncertain || needsVerification) return
    if (mode === 'edit' && (!version?.etag || !selectedId)) {
      setActionError('La sauvegarde est bloquée : relisez le détail pour obtenir un ETag fort.')
      return
    }
    if (!reviewing) {
      setReviewing(true)
      return
    }
    setSaving(true)
    onBusyChange(true)
    setActionError('')
    try {
      const lines = Object.entries(draft.lines).map(([purchaseRequestLineId, supplierProductId]) => ({
        purchase_request_line_id: purchaseRequestLineId,
        supplier_product_id: supplierProductId,
      }))
      const saved = mode === 'create'
        ? await createPurchaseOrder({
          purchase_request_id: draft.purchaseRequestId,
          supplier_id: draft.supplierId,
          expected_delivery_date: draft.expectedDeliveryDate || null,
          notes: draft.notes || null,
          lines,
        } satisfies PurchaseOrderCreateFields, user.id)
        : await updatePurchaseOrder(selectedId!, {
          supplier_id: draft.supplierId,
          expected_delivery_date: draft.expectedDeliveryDate || null,
          notes: draft.notes || null,
          lines,
        } satisfies PurchaseOrderUpdateFields, version!.etag!, user.id)
      setVersion(saved)
      setSelectedId(saved.order.purchase_order_id)
      setReadiness(null)
      setReadinessError('')
      setReadinessLoading(true)
      setDraft(null)
      setInitialDraftValue(null)
      setDraftKind(null)
      setMode('view')
      setNeedsVerification(false)
      setUncertain(false)
      setReviewing(false)
      setLoading(true)
      setListError('')
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (!mounted.current) return
      if (mode === 'edit' && error instanceof ApiError && (error.status === 412 || error.status === 428)) {
        setNeedsVerification(true)
        setLatestVersion(null)
      } else if (uncertainResult(error)) {
        setUncertain(true)
      }
      setActionError(uncertainResult(error)
        ? 'Résultat incertain : aucune nouvelle mutation ne sera envoyée automatiquement. Actualisez la liste ou relisez le détail avant toute décision.'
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
      return
    }
    setDetailLoading(true)
    try {
      const latest = await getPurchaseOrder(selectedId)
      setLatestVersion(latest)
      setActionError('Détail relu. Vérifiez les dernières données avant de réactiver la sauvegarde.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      setActionError(readableError(error))
    } finally {
      setDetailLoading(false)
    }
  }

  function acceptLatestVersion() {
    if (!latestVersion?.etag) {
      setActionError('La version relue ne contient pas d’ETag fort. La modification reste bloquée.')
      return
    }
    setVersion(latestVersion)
    setLatestVersion(null)
    setNeedsVerification(false)
    setUncertain(false)
    setDecisionStage('none')
    setServerBlockers([])
    setReadiness(null)
    if (latestVersion.order.status_code === 'Draft') {
      setReadinessLoading(true)
      void getPurchaseOrderReadiness(latestVersion.order.purchase_order_id).then(report => {
        setReadiness(report)
      }).catch(async error => {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403))
          await onAuthFailure(error)
        setReadinessError(readableError(error))
      }).finally(() => setReadinessLoading(false))
    } else {
      setReadinessLoading(false)
    }
    setActionError('Version relue. Vérifiez son état et relancez manuellement une nouvelle décision si elle est encore en brouillon.')
  }

  async function applyDecision(action: 'submit' | 'cancel') {
    if (!selectedId || !version) return
    if (needsVerification || uncertain || !version.etag) {
      setActionError('Relisez la commande et choisissez explicitement une nouvelle décision avant toute mutation.')
      return
    }
    if (action === 'submit' && (!readiness?.is_ready || serverBlockers.length > 0)) return
    if (action === 'cancel' &&
        (!cancelReason.trim() || cancelReason !== cancelReason.trim() || cancelReason.length > 500)) return

    setSaving(true)
    onBusyChange(true)
    setActionError('')
    try {
      const updated = action === 'submit'
        ? await submitPurchaseOrder(selectedId, version.etag, user.id)
        : await cancelPurchaseOrder(selectedId, cancelReason, version.etag, user.id)
      setVersion(updated)
      setDecisionStage('none')
      setCancelReason('')
      setReadiness(null)
      setReadinessLoading(false)
      setReadinessError('')
      setServerBlockers([])
      setNeedsVerification(false)
      setUncertain(false)
      setLoading(true)
      setListError('')
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (!mounted.current) return
      if (error instanceof ApiError && (error.status === 412 || error.status === 428)) {
        setNeedsVerification(true)
        setLatestVersion(null)
      } else if (uncertainResult(error)) {
        setUncertain(true)
      }
      if (error instanceof ApiError && error.code === 'purchase_order_not_ready')
        setServerBlockers(error.blockingIssues)
      setActionError(uncertainResult(error)
        ? 'Résultat incertain : aucune nouvelle mutation ne sera envoyée automatiquement. Relisez la commande pour vérifier son état.'
        : readableError(error))
    } finally {
      if (mounted.current) {
        setSaving(false)
        onBusyChange(false)
      }
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total_count / pageSize)) : 1
  const order = version?.order
  const dialogTitle = mode === 'create'
    ? 'Créer une commande brouillon'
    : mode === 'edit'
      ? 'Modifier le brouillon'
      : order?.order_number ?? 'Commande fournisseur'

  return (
    <section aria-labelledby="purchase-orders-title">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="eyebrow">ACHATS · FOURNISSEURS</span>
          <h1 id="purchase-orders-title" tabIndex={-1}>Commandes</h1>
          <p className="max-w-3xl text-sm text-slate-600">
            Préparez des brouillons à partir de demandes approuvées. Aucun brouillon n’est envoyé au fournisseur ni modifie le stock.
          </p>
        </div>
        {draft && mode === null && <div className="flex gap-2">
          <button type="button" onClick={() => setMode(draftKind)}>
            Reprendre le brouillon
          </button>
          <button type="button" className="quiet" onClick={discardDraft}>Supprimer le brouillon</button>
        </div>}
      </div>

      <form className="mb-5 flex flex-wrap items-end gap-3" onSubmit={searchSubmit}>
        <div className="min-w-[220px] flex-1">
          <label htmlFor="purchase-order-search">Recherche</label>
          <input id="purchase-order-search" value={searchInput} maxLength={100}
            placeholder="Numéro, fournisseur ou demande"
            onChange={event => setSearchInput(event.target.value)} />
        </div>
        <div className="min-w-[190px]">
          <label htmlFor="purchase-order-status">Statut</label>
          <select id="purchase-order-status" value={statusCode}
            onChange={event => { setLoading(true); setListError(''); setStatusCode(event.target.value); setPage(1) }}>
            <option value="">Tous les statuts</option>
            {Object.entries(statusNames).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </div>
        <button type="submit">Rechercher</button>
      </form>

      {listError && <p className="error" role="alert">{listError}</p>}
      {loading && <p role="status">Chargement des commandes…</p>}
      {!loading && !listError && result?.items.length === 0 &&
        <p className="rounded-xl border border-slate-200 bg-white p-5 text-slate-600">Aucune commande ne correspond à ces critères.</p>}
      <div className="grid gap-3">
        {result?.items.map(item => (
          <article key={item.purchase_order_id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="break-all text-base font-semibold">{item.order_number}</h2>
                <p className="mt-1 text-sm text-slate-600">
                  {item.supplier_name} · {item.request_number ?? 'Sans demande source'} · {item.line_count} ligne{item.line_count === 1 ? '' : 's'}
                </p>
                <p className="mt-1 text-sm font-medium">{item.total_amount} {item.currency_code}</p>
              </div>
              <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-sm font-medium text-slate-700">
                {statusLabel(item.status_code)}
              </span>
              <button type="button" className="quiet w-full sm:ml-auto sm:w-auto"
                onClick={event => openView(item.purchase_order_id, event)}>Consulter</button>
            </div>
          </article>
        ))}
      </div>

      {result && result.total_count > 0 && <nav className="pagination" aria-label="Pagination des commandes">
        <button type="button" className="quiet" disabled={page <= 1 || loading}
          onClick={() => { setLoading(true); setListError(''); setPage(value => value - 1) }}>Précédent</button>
        <span aria-live="polite">Page {page} sur {totalPages} · {result.total_count} commande{result.total_count === 1 ? '' : 's'}</span>
        <button type="button" className="quiet" disabled={page >= totalPages || loading}
          onClick={() => { setLoading(true); setListError(''); setPage(value => value + 1) }}>Suivant</button>
      </nav>}

      {mode && <ActionDialog
        className="purchase-order-dialog"
        title={dialogTitle}
        busy={saving}
        onClose={closeDialog}
        returnFocus={returnFocus}
      >
        <div className="max-h-[calc(100dvh-10rem)] space-y-4 overflow-y-auto pr-1">
          {mode === 'view' && (
            detailLoading && !order ? <p role="status">Chargement du détail…</p> : order && <>
              <dl className="grid grid-cols-1 gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2">
                <div><dt className="text-sm font-semibold text-slate-600">Statut</dt><dd>{statusLabel(order.status_code)}</dd></div>
                <div><dt className="text-sm font-semibold text-slate-600">Fournisseur</dt><dd>{order.supplier_name}</dd></div>
                <div><dt className="text-sm font-semibold text-slate-600">Demande source</dt><dd>{order.request_number ?? 'Aucune'}</dd></div>
                <div><dt className="text-sm font-semibold text-slate-600">Créée le</dt><dd>{formatDate(order.created_at_utc)}</dd></div>
                <div><dt className="text-sm font-semibold text-slate-600">Livraison attendue</dt><dd>{order.expected_delivery_date ?? 'Non précisée'}</dd></div>
                <div><dt className="text-sm font-semibold text-slate-600">Total</dt><dd>{order.total_amount} {order.currency_code}</dd></div>
                <div className="sm:col-span-2"><dt className="text-sm font-semibold text-slate-600">Notes</dt><dd>{order.notes ?? 'Aucune'}</dd></div>
              </dl>
              {order.status_code === 'Draft' && <section aria-labelledby="purchase-order-readiness-title"
                className={`space-y-3 rounded-xl border p-4 ${
                  readiness?.is_ready ? 'border-emerald-300 bg-emerald-50' : 'border-amber-300 bg-amber-50'
                }`}>
                <div>
                  <h3 id="purchase-order-readiness-title" className="font-semibold">Préparation du brouillon</h3>
                  {readinessLoading && <p role="status">Vérification des références actuelles…</p>}
                  {readinessError && <p className="error" role="alert">{readinessError}</p>}
                  {readiness && <p className="font-medium" aria-live="polite">
                    {readiness.is_ready && serverBlockers.length === 0 ? 'Prête à être soumise' : 'Soumission bloquée'}
                  </p>}
                  <p className="text-sm">Contrôle informatif à cet instant. Aucune commande n’a été envoyée au fournisseur.</p>
                </div>
                {readiness && <div className="space-y-3 text-sm">
                  <p>Le minimum est lu depuis l’offre fournisseur actuelle ; le prix affiché dans le brouillon est figé dans la commande.</p>
                  {readiness.warnings.map(warning =>
                    <p key={warning.code} className="text-amber-950">{warning.message}</p>)}
                  {readiness.blocking_issues.map(issue =>
                    <p key={issue.code} className="font-medium text-red-800">{issue.message}</p>)}
                  {serverBlockers.map((issue, index) =>
                    <p key={`${issue.code}-${index}`} className="font-medium text-red-800">{issue.message}</p>)}
                  {readiness.lines.map(line => <div key={line.purchase_order_line_id}
                    className="rounded-lg border border-slate-200 bg-white p-3">
                    <p className="font-medium">{line.product_name} · {line.supplier_product_code}</p>
                    <p>Quantité : {line.ordered_quantity} {line.purchase_unit_code}</p>
                    <p>
                      Minimum actuel de l’offre : {line.current_minimum_order_quantity === null
                        ? 'aucun minimum renseigné'
                        : `${line.current_minimum_order_quantity} ${line.minimum_unit_code}`}
                      {' · '}source : offre actuelle
                    </p>
                    <p>Prix figé dans la commande : {line.snapshot_unit_price} {line.snapshot_currency_code}
                      {line.current_offer_unit_price !== null &&
                        (line.current_offer_unit_price !== line.snapshot_unit_price ||
                          line.current_offer_currency_code !== line.snapshot_currency_code) &&
                        ` · prix actuel de l’offre : ${line.current_offer_unit_price} ${line.current_offer_currency_code ?? ''}`}
                    </p>
                    {line.current_offer_unit_code && line.current_offer_unit_code !== line.purchase_unit_code &&
                      <p>Unité actuelle de l’offre : {line.current_offer_unit_code}</p>}
                    {line.current_packaging_code &&
                      <p>Conditionnement actuel de l’offre : {line.current_packaging_code}</p>}
                    {line.blocking_issues.length > 0 && <ul className="list-disc space-y-1 pl-5 text-red-800">
                      {line.blocking_issues.map(issue => <li key={issue.code}>{issue.message}</li>)}
                    </ul>}
                  </div>)}
                </div>}
              </section>}
              <div>
                <h3 className="mb-2 font-semibold">Lignes ({order.lines.length})</h3>
                <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200">
                  {order.lines.map(line => (
                    <li key={line.purchase_order_line_id} className="space-y-1 p-3">
                      <p className="font-medium">{line.product_name} ({line.product_code})</p>
                      <p className="text-sm text-slate-600">Référence fournisseur : {line.supplier_product_code}
                        {line.packaging_name
                          ? ` · ${line.packaging_name} (${line.packaging_code})${line.has_packaging_snapshot ? '' : ' · snapshot historique absent'}`
                          : line.has_packaging_snapshot ? ' · aucun conditionnement' : ' · conditionnement historique non figé'}</p>
                      <p className="text-sm">
                        {line.requested_quantity !== null
                          ? `${line.requested_quantity} ${line.requested_unit_name} → ${line.ordered_quantity} ${line.unit_name}`
                          : `${line.ordered_quantity} ${line.unit_name}`}
                        {!line.has_purchase_unit_snapshot && ' · snapshot historique d’unité absent'}
                        {line.requested_base_units_per_unit && line.base_units_per_purchase_unit
                          ? ` · conversion : × ${line.requested_base_units_per_unit} base/${line.requested_unit_code}, ÷ ${line.base_units_per_purchase_unit} base/${line.unit_code}`
                          : ''}
                      </p>
                      <p className="text-sm">{line.unit_price} {line.currency_code} / {line.unit_name}
                        {!line.has_purchase_unit_snapshot && ' · unité actuelle, non figée'}
                        {line.standard_lead_time_days !== null ? ` · délai ${line.standard_lead_time_days} j` : ''}
                        {line.minimum_order_quantity !== null ? ` · minimum ${line.minimum_order_quantity}` : ''}</p>
                      <p className="text-sm font-medium">Total ligne : {line.line_total} {line.currency_code}</p>
                      <LineCompositionDetails line={line} />
                    </li>
                  ))}
                </ul>
              </div>
              {order.purchase_request_id && onOpenPurchaseRequest &&
                <button type="button" className="quiet"
                  onClick={() => onOpenPurchaseRequest(order.purchase_request_id!)}>
                  Ouvrir la demande source
                </button>}
              <section aria-labelledby="purchase-order-history-title" className="space-y-2">
                <h3 id="purchase-order-history-title" className="font-semibold">Historique des décisions</h3>
                {order.status_history.length === 0
                  ? <p className="text-sm text-slate-600">Aucune transition enregistrée pour cette commande.</p>
                  : <ol className="space-y-2">
                    {order.status_history.map(item => (
                      <li key={item.purchase_order_status_history_id} className="rounded-lg border border-slate-200 p-3 text-sm">
                        <p className="font-medium">{statusLabel(item.from_status_code)} → {statusLabel(item.to_status_code)}</p>
                        <p>{formatDate(item.changed_at_utc)} · acteur {item.actor_user_id}</p>
                        {item.reason && <p>Motif : {item.reason}</p>}
                      </li>
                    ))}
                  </ol>}
              </section>
              {actionError && <p className="error" role="alert">{actionError}</p>}
              {!version?.etag && <p className="error" role="alert">ETag absent ou inaccessible : la modification est désactivée.</p>}
              {latestVersion && <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                <p>La dernière version est relue. Vérifiez son statut et ses données avant une nouvelle décision.</p>
                <button type="button" className="mt-2" onClick={acceptLatestVersion}>Accepter la version relue</button>
              </div>}
              <div className="actions">
                {user.role === 'Admin' && order.status_code === 'Draft' &&
                  <button type="button" disabled={!version?.etag || needsVerification || uncertain} onClick={beginEdit}>Modifier le brouillon</button>}
                {user.role === 'Admin' && order.status_code === 'Draft' &&
                  <button type="button"
                    disabled={!version?.etag || !readiness?.is_ready || readinessLoading ||
                      readinessError !== '' || serverBlockers.length > 0 || needsVerification || uncertain}
                    onClick={() => setDecisionStage(stage => stage === 'submit' ? 'none' : 'submit')}>
                    Soumettre
                  </button>}
                {user.role === 'Admin' && (order.status_code === 'Draft' || order.status_code === 'Submitted') &&
                  <button type="button" className="quiet"
                    disabled={!version?.etag || needsVerification || uncertain}
                    onClick={() => setDecisionStage(stage => stage === 'cancel' ? 'none' : 'cancel')}>
                    Annuler la commande
                  </button>}
                {(needsVerification || uncertain) && <button type="button" className="quiet" disabled={detailLoading} onClick={() => void verifyLatest()}>
                  {detailLoading ? 'Relecture…' : 'Relire la commande'}
                </button>}
              </div>
              {decisionStage === 'submit' && user.role === 'Admin' && order.status_code === 'Draft' &&
                <section aria-labelledby="purchase-order-submit-title" className="space-y-3 rounded-xl border border-sky-300 bg-sky-50 p-4">
                  <h3 id="purchase-order-submit-title" className="font-semibold">Confirmer la soumission</h3>
                  <p>{order.supplier_name} · {order.lines.length} ligne{order.lines.length === 1 ? '' : 's'} ·
                    {' '}{order.total_amount} {order.currency_code} · livraison attendue le {order.expected_delivery_date}</p>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {order.lines.map(line => <li key={line.purchase_order_line_id}>
                      {line.product_name} · {line.ordered_quantity} {line.unit_name} · {line.unit_price} {line.currency_code}
                    </li>)}
                  </ul>
                  <p className="text-sm">Cette décision enregistre « Envoyée » dans LabStock uniquement. Aucun e-mail, document ou appel externe n’est émis.</p>
                  <div className="actions">
                    <button type="button" disabled={saving || !readiness?.is_ready || serverBlockers.length > 0}
                      onClick={() => void applyDecision('submit')}>
                      {saving ? 'Soumission…' : 'Confirmer la soumission'}
                    </button>
                    <button type="button" className="quiet" disabled={saving}
                      onClick={() => setDecisionStage('none')}>Retour au détail</button>
                  </div>
                </section>}
              {decisionStage === 'cancel' && user.role === 'Admin' &&
                (order.status_code === 'Draft' || order.status_code === 'Submitted') &&
                <section aria-labelledby="purchase-order-cancel-title" className="space-y-3 rounded-xl border border-rose-300 bg-rose-50 p-4">
                  <h3 id="purchase-order-cancel-title" className="font-semibold">Annuler la commande</h3>
                  <label htmlFor="purchase-order-cancel-reason">Motif obligatoire (500 caractères maximum)</label>
                  <textarea id="purchase-order-cancel-reason" maxLength={500} required value={cancelReason}
                    disabled={saving || needsVerification || uncertain}
                    onChange={event => setCancelReason(event.target.value)} />
                  <div className="actions">
                    <button type="button" disabled={saving || !cancelReason.trim() ||
                      cancelReason !== cancelReason.trim() || cancelReason.length > 500}
                      onClick={() => void applyDecision('cancel')}>
                      {saving ? 'Annulation…' : 'Confirmer l’annulation'}
                    </button>
                    <button type="button" className="quiet" disabled={saving}
                      onClick={() => setDecisionStage('none')}>Retour au détail</button>
                  </div>
                </section>}
            </>)}

          {(mode === 'create' || mode === 'edit') && draft && <form className="space-y-4" onSubmit={submit} noValidate>
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950">
              Demande source : <strong>{source?.request_number ?? draft.purchaseRequestId}</strong>
              {source?.status_code && ` · ${statusLabel(source.status_code)}`}
              {' · '}Cette commande reste un brouillon non envoyé.
            </div>

            <div>
              <label htmlFor="purchase-order-supplier">Fournisseur</label>
              <select id="purchase-order-supplier" value={draft.supplierId} required
                disabled={saving || needsVerification || uncertain}
                onChange={event => {
                  setSource(null)
                  setSourceError('')
                  patchDraft({ supplierId: event.target.value, lines: {} })
                  setReviewing(false)
                }}>
                <option value="">Sélectionner un fournisseur actif</option>
                {suppliers.map(supplier => <option key={supplier.supplier_id} value={supplier.supplier_id}>
                  {supplier.trade_name || supplier.legal_name} · {supplier.supplier_code}
                </option>)}
              </select>
            </div>

            {sourceError && <p className="error" role="alert">{sourceError}</p>}
            {!source && draft.supplierId && !sourceError && <p role="status">Chargement des offres compatibles…</p>}
            {source && <>
              {source.status_code !== 'Approved' && source.status_code !== 'Ordered' &&
                <p className="error" role="alert">La demande doit être approuvée ou avoir une commande annulée pour créer une commande de remplacement.</p>}
              {source.lines.length === 0 && <p className="field-help">La demande ne contient aucune ligne active.</p>}
              <div className="space-y-3">
                {source.lines.map(line => {
                  const offers = source.offers.filter(offer => offer.purchase_request_line_id === line.purchase_request_line_id)
                  const selectedOffer = draft.lines[line.purchase_request_line_id]
                  const isSelected = selectedOffer !== undefined
                  const available = offers.filter(offer => offer.block_reason === null)
                  const existingInThisOrder = mode === 'edit' &&
                    version?.order.lines.some(orderLine => orderLine.purchase_request_line_id === line.purchase_request_line_id)
                  const storedSelection = selectedOffer ? storedLine(line.purchase_request_line_id, selectedOffer) : undefined
                  const blocked = line.is_allocated && !existingInThisOrder
                  return <fieldset key={line.purchase_request_line_id} className="rounded-xl border border-slate-300 p-3">
                    <legend className="px-1 font-semibold">{line.product_name} ({line.product_code})</legend>
                    <p className="mb-2 text-sm text-slate-600">Besoin complet : {line.requested_quantity} {line.unit_name}</p>
                    {blocked && <p className="field-error">Cette ligne est déjà affectée à une autre commande.</p>}
                    {offers.filter(offer => offer.block_reason &&
                      !(selectedOffer && storedLine(line.purchase_request_line_id, offer.supplier_product_id)))
                      .map(offer => <p key={offer.supplier_product_id} className="field-error" role="alert">
                        {offer.supplier_product_code} : {offer.block_reason}
                      </p>)}
                    {!blocked && <>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" checked={isSelected}
                          disabled={saving || needsVerification || uncertain ||
                            (source.status_code !== 'Approved' && source.status_code !== 'Ordered')}
                          onChange={event => toggleLine(line.purchase_request_line_id, event.target.checked)} />
                        <span>Inclure la ligne entière</span>
                      </label>
                      {isSelected && <div className="mt-3">
                        <label htmlFor={`purchase-order-offer-${line.purchase_request_line_id}`}>Offre fournisseur-produit</label>
                        <select id={`purchase-order-offer-${line.purchase_request_line_id}`}
                          value={selectedOffer}
                          disabled={saving || needsVerification || uncertain}
                          onChange={event => {
                            patchDraft({ lines: { ...draft.lines, [line.purchase_request_line_id]: event.target.value } })
                            setReviewing(false)
                          }}>
                          <option value="">Sélectionner une offre</option>
                          {offers.map(offer => <option key={offer.supplier_product_id}
                            value={offer.supplier_product_id} disabled={Boolean(offer.block_reason)}>
                            {offer.supplier_product_code} · {offer.purchase_unit_name}
                            {offer.currency_code ? ` · ${offer.currency_code}` : ''}
                            {offer.block_reason ? ` · ${offer.block_reason}` : ''}
                          </option>)}
                          {storedSelection && !offers.some(offer => offer.supplier_product_id === storedSelection.supplier_product_id) &&
                            <option value={storedSelection.supplier_product_id}>
                              Snapshot existant · {storedSelection.supplier_product_code}
                            </option>}
                        </select>
                        {offers.filter(offer => offer.supplier_product_id === selectedOffer).map(offer => (
                          <div key={offer.supplier_product_id} className="mt-2 rounded-lg bg-slate-50 p-3 text-sm">
                            <p>{offer.packaging_name
                              ? `Conditionnement : ${offer.packaging_name} (${offer.packaging_code})`
                              : 'Aucun conditionnement indiqué'}</p>
                            <p>Conversion : {offer.requested_base_units_per_unit ?? 'indisponible'} base/{line.unit_code}
                              {' → '}{offer.base_units_per_purchase_unit ?? 'indisponible'} base/{offer.purchase_unit_code}</p>
                            <p>Quantité commandée : {offer.ordered_quantity ?? 'non représentable'} {offer.purchase_unit_name}</p>
                            <p>Prix de référence : {offer.unit_price ?? 'absent'} {offer.currency_code ?? ''}
                              {offer.currency_code ? ` / ${offer.purchase_unit_name}` : ''}</p>
                            {offer.standard_lead_time_days !== null && <p>Délai : {offer.standard_lead_time_days} jours</p>}
                            {offer.minimum_order_quantity !== null && <p>Quantité minimale : {offer.minimum_order_quantity}</p>}
                            {offer.current_composition &&
                              <CompositionSummary composition={offer.current_composition}
                                label="Composition actuelle du Catalogue — sera figée à la création" />}
                          </div>
                        ))}
                        {storedSelection &&
                          <div className="mt-2 rounded-lg bg-slate-50 p-3 text-sm">
                            Snapshot de la commande conservé : {storedSelection.ordered_quantity} {storedSelection.unit_name}
                            {' · '}{storedSelection.unit_price} {storedSelection.currency_code} / {storedSelection.unit_name}
                            <LineCompositionDetails line={storedSelection} />
                          </div>}
                        {available.length === 0 && !storedSelection &&
                          <p className="field-help">Aucune offre exploitable pour cette ligne.</p>}
                      </div>}
                    </>}
                  </fieldset>
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="purchase-order-delivery-date">Date de livraison attendue (facultative)</label>
                  <input id="purchase-order-delivery-date" type="date" value={draft.expectedDeliveryDate}
                    disabled={saving || needsVerification || uncertain}
                    onChange={event => patchDraft({ expectedDeliveryDate: event.target.value })} />
                </div>
                <div>
                  <label htmlFor="purchase-order-notes">Notes (facultatives, 1000 caractères maximum)</label>
                  <textarea id="purchase-order-notes" maxLength={1000} value={draft.notes}
                    disabled={saving || needsVerification || uncertain}
                    onChange={event => patchDraft({ notes: event.target.value })} />
                </div>
              </div>
              {selectedCurrencies.size > 1 && <p className="error" role="alert">Les offres sélectionnées ont des devises différentes.</p>}
              {selectedCurrencies.size === 1 && <p className="field-help">Devise de la commande : {Array.from(selectedCurrencies)[0]}</p>}
            </>}

            {actionError && <p className="error" role="alert">{actionError}</p>}
            {(needsVerification || uncertain) && <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm">Votre brouillon est conservé. Aucune mutation ne sera rejouée automatiquement.</p>
              <div className="actions">
                {mode === 'edit' && <button type="button" className="quiet" disabled={detailLoading} onClick={() => void verifyLatest()}>
                  {detailLoading ? 'Relecture…' : 'Relire la commande'}
                </button>}
                {mode === 'create' && <button type="button" className="quiet" onClick={() => {
                  setLoading(true); setListError(''); setReload(value => value + 1)
                }}>Actualiser la liste avant toute nouvelle tentative</button>}
                <button type="button" className="quiet" onClick={discardDraft}>Abandonner ce brouillon</button>
              </div>
              {latestVersion && <button type="button" onClick={acceptLatestVersion}>Utiliser la version relue et garder mon brouillon</button>}
            </div>}
            <div className="actions">
              {reviewing && <button type="button" className="quiet" disabled={saving}
                onClick={() => setReviewing(false)}>Retour aux lignes</button>}
              {reviewing && <div className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3">
                <h3 className="font-semibold">Récapitulatif avant création</h3>
                <p>Demande : {source?.request_number} · Fournisseur : {source?.supplier_name}</p>
                <p>{Object.keys(draft.lines).length} ligne{Object.keys(draft.lines).length === 1 ? '' : 's'} complète{Object.keys(draft.lines).length === 1 ? '' : 's'} · Devise : {Array.from(selectedCurrencies)[0]}</p>
                {Object.entries(draft.lines).map(([sourceLineId, offerId]) => {
                  const stored = storedLine(sourceLineId, offerId)
                  const offer = source?.offers.find(item =>
                    item.purchase_request_line_id === sourceLineId && item.supplier_product_id === offerId)
                  const productName = source?.lines.find(line =>
                    line.purchase_request_line_id === sourceLineId)?.product_name
                  return stored
                    ? <p key={`${sourceLineId}-${offerId}`} className="text-sm">
                      {productName} · Snapshot conservé : {stored.ordered_quantity} {stored.unit_name} · {stored.unit_price} {stored.currency_code}
                      {stored.composition_snapshot && ` · Composition figée version ${stored.composition_snapshot.version_number}`}
                    </p>
                    : offer ? <p key={`${sourceLineId}-${offerId}`} className="text-sm">
                      {productName} · {offer.ordered_quantity} {offer.purchase_unit_name} · {offer.unit_price} {offer.currency_code}
                      {offer.current_composition && ` · Composition Catalogue version ${offer.current_composition.version_number} (quantités par coffret)`}
                    </p> : null
                })}
              </div>}
              <button type="submit" disabled={!selectionsValid || saving || needsVerification || uncertain}>
                {saving ? 'Enregistrement…' : reviewing ? mode === 'create' ? 'Créer le brouillon' : 'Enregistrer les modifications' : 'Vérifier le récapitulatif'}
              </button>
              <button type="button" className="quiet" disabled={saving} onClick={closeDialog}>Fermer et garder le brouillon</button>
            </div>
          </form>}
        </div>
      </ActionDialog>}
    </section>
  )
}
