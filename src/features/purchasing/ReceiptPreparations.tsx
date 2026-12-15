import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  abandonReceiptPreparation,
  ApiError,
  createReceiptPreparation,
  findReceiptPreparationBarcode,
  getPurchaseOrder,
  getReceiptPreparation,
  listPurchaseOrders,
  listReceiptPreparations,
  listStorageLocations,
  listWarehouses,
  updateReceiptPreparation,
  validateReceiptPreparation,
} from '../../services/api'
import type {
  PurchaseOrder,
  StorageLocation,
  ReceiptPreparationSummary,
  ReceiptPreparationVersion,
  ReceiptPreparationWriteFields,
  User,
  Warehouse,
} from '../../services/api'
import ActionDialog from '../../components/ActionDialog'

type Props = {
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
}

type DraftLine = ReceiptPreparationWriteFields['lines'][number]
type DraftGroup = DraftLine['groups'][number]
type DialogMode = 'detail' | 'create' | 'edit' | null

const pageSize = 10

function message(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0) return 'Impossible de joindre le serveur.'
  if (error.status === 401) return 'Votre session a expiré. Reconnectez-vous avant de continuer.'
  if (error.status === 403) return 'Accès refusé pour cette action.'
  if (error.status === 404) return 'La commande ou la préparation n’existe plus.'
  if (error.status === 412) return 'La préparation a changé. Votre brouillon est conservé ; relisez la version serveur.'
  if (error.status === 428) return 'L’ETag est requis. Relisez le détail avant toute nouvelle sauvegarde.'
  if (error.code === 'receipt_preparation_quantity_exceeded')
    return 'Les quantités acceptées et préparées dépasseraient la quantité commandée.'
  if (error.code === 'purchase_order_composition_snapshot_unavailable')
    return 'Le snapshot de composition est absent ou incompatible. Aucune composition actuelle n’a été substituée.'
  if (error.code === 'active_receipt_preparation_exists')
    return 'Cette commande possède déjà une préparation active.'
  if (error.code === 'receipt_preparation_idempotency_conflict')
    return 'Cette clé de signalement est déjà utilisée pour un autre ticket.'
  if (error.code === 'quarantined_quantity_not_supported')
    return 'Validation bloquée : la quarantaine ne peut pas encore être enregistrée sans risque de la rendre disponible.'
  if (error.code === 'storage_requirements_not_supported')
    return 'Les conditions de stockage du produit ne peuvent pas encore être rapprochées de façon fiable d’un emplacement.'
  if (error.code === 'invalid_acceptance_location')
    return 'L’entrepôt ou l’un des emplacements a changé. Sélectionnez de nouveau des emplacements actifs et réels.'
  if (error.code === 'purchase_unit_conversion_changed')
    return 'La conversion de l’unité d’achat a changé ou ne permet pas une quantité de stock exacte. Aucune réception n’a été créée.'
  if (error.code === 'lot_number_required')
    return 'Un numéro de lot fournisseur valide est requis pour chaque groupe conforme.'
  if (error.code === 'duplicate_lot_number')
    return 'Ce numéro de lot existe déjà pour le produit ou est répété dans plusieurs groupes.'
  if (error.code === 'official_receipt_draft_exists')
    return 'Une réception officielle brouillon existe déjà pour cette commande. Résolvez-la avant de continuer.'
  if (error.code === 'receipt_preparation_not_ready')
    return 'Aucune quantité conforme ou refusée active n’est prête à être enregistrée.'
  if (error.status === 400) {
    const fields = Object.values(error.errors).flat()
    return fields.length ? fields.join(' ') : 'La préparation a été refusée. Vérifiez les champs et le jeton CSRF.'
  }
  if (error.status === 409) return 'La commande ou la préparation n’est plus modifiable. Relisez le détail.'
  return `Le serveur a refusé la demande (${error.status}).`
}

function uncertainWrite(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.status >= 500
}

function newGroup(line: PurchaseOrder['lines'][number]): DraftGroup {
  return {
    group_key: crypto.randomUUID(),
    is_active: true,
    conforming_quantity: '0',
    quarantined_quantity: '0',
    rejected_quantity: '0',
    group_condition_code: null,
    declared_lot_number: null,
    declared_expiration_date: null,
    intended_location_label: null,
    quality_description: null,
    components: (line.composition_snapshot?.components ?? []).map(component => ({
      component_product_id: component.component_product_id,
      declared_lot_number_override: null,
      declared_expiration_date_override: null,
    })),
  }
}

function newLine(line: PurchaseOrder['lines'][number]): DraftLine {
  return { purchase_order_line_id: line.purchase_order_line_id, groups: [newGroup(line)] }
}

function draftFromOrder(order: PurchaseOrder): ReceiptPreparationWriteFields {
  return {
    package_temperature_c: null,
    package_condition_code: 'Intact',
    supplier_delivery_reference: null,
    lines: order.lines.map(newLine),
    tickets: [],
  }
}

function draftFromPreparation(
  order: PurchaseOrder, version: ReceiptPreparationVersion,
): ReceiptPreparationWriteFields {
  const saved = new Map(version.preparation.lines.map(line => [line.purchase_order_line_id, line]))
  const lines = order.lines.map(orderLine => {
    const line = saved.get(orderLine.purchase_order_line_id)
    if (!line) return newLine(orderLine)
    return {
      purchase_order_line_id: line.purchase_order_line_id,
      groups: line.groups.filter(group => group.is_current).map(group => ({
        group_key: group.group_key,
        is_active: group.is_active,
        conforming_quantity: group.conforming_quantity,
        quarantined_quantity: group.quarantined_quantity,
        rejected_quantity: group.rejected_quantity,
        group_condition_code: group.group_condition_code,
        declared_lot_number: group.declared_lot_number,
        declared_expiration_date: group.declared_expiration_date,
        intended_location_label: group.intended_location_label,
        quality_description: group.quality_description,
        components: group.components.map(component => ({
          component_product_id: component.component_product_id,
          declared_lot_number_override: component.declared_lot_number_override,
          declared_expiration_date_override: component.declared_expiration_date_override,
        })),
      })),
    }
  })
  for (const line of lines) {
    if (line.groups.length === 0) {
      const orderLine = order.lines.find(item => item.purchase_order_line_id === line.purchase_order_line_id)!
      line.groups.push(newGroup(orderLine))
    }
  }
  return {
    package_temperature_c: version.preparation.package_temperature_c,
    package_condition_code: version.preparation.package_condition_code,
    supplier_delivery_reference: version.preparation.supplier_delivery_reference,
    lines,
    tickets: [],
  }
}

function dateLabel(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date)
}

function invalidateSequence(sequence: { current: number }) {
  sequence.current++
}

function sumQuantities(values: string[]): string | null {
  if (values.some(value => !/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/u.test(value))) return null
  const scaled = values.reduce((total, value) => {
    const [whole, fraction = ''] = value.split('.')
    return total + BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0'))
  }, 0n)
  const whole = scaled / 10000n
  const fraction = String(scaled % 10000n).padStart(4, '0').replace(/0+$/u, '')
  return fraction ? `${whole}.${fraction}` : String(whole)
}

function quantityForGroup(group: DraftGroup): string | null {
  return sumQuantities([group.conforming_quantity, group.quarantined_quantity, group.rejected_quantity])
}

function totalActiveQuantity(groups: DraftGroup[]): string | null {
  const quantities = groups.filter(group => group.is_active).map(quantityForGroup)
  if (quantities.some(quantity => quantity === null)) return null
  return sumQuantities(quantities.filter((quantity): quantity is string => quantity !== null))
}

function positiveQuantity(value: string): boolean {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/u.test(value)) return false
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, '0')) > 0n
}

export default function ReceiptPreparations({
  user,
  onAuthFailure,
  onBusyChange,
  onPendingChangesChange,
}: Props) {
  const [items, setItems] = useState<ReceiptPreparationSummary[]>([])
  const [orders, setOrders] = useState<Awaited<ReturnType<typeof listPurchaseOrders>>['items']>([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [reload, setReload] = useState(0)
  const [mode, setMode] = useState<DialogMode>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [order, setOrder] = useState<PurchaseOrder | null>(null)
  const [version, setVersion] = useState<ReceiptPreparationVersion | null>(null)
  const [draft, setDraft] = useState<ReceiptPreparationWriteFields | null>(null)
  const [saving, setSaving] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [actionError, setActionError] = useState('')
  const [abandonReason, setAbandonReason] = useState('')
  const [barcode, setBarcode] = useState('')
  const [barcodeResult, setBarcodeResult] = useState('')
  const [reviewRequired, setReviewRequired] = useState(false)
  const [latestVersion, setLatestVersion] = useState<ReceiptPreparationVersion | null>(null)
  const [page, setPage] = useState(1)
  const returnFocus = useRef<HTMLElement | null>(null)
  const listSequence = useRef(0)
  const detailSequence = useRef(0)
  const [ticketGroupKey, setTicketGroupKey] = useState('')
  const [ticketComponentId, setTicketComponentId] = useState('')
  const [ticketDescription, setTicketDescription] = useState('')
  const isAdmin = user.role === 'Admin'
  const [validationOpen, setValidationOpen] = useState(false)
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [locations, setLocations] = useState<StorageLocation[]>([])
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('')
  const [locationByGroupKey, setLocationByGroupKey] = useState<Record<string, string>>({})
  const locationSequence = useRef(0)

  const activeGroups = useMemo(
    () => version?.preparation.lines.flatMap(line =>
      line.groups.filter(group => group.is_current && group.is_active)) ?? [],
    [version],
  )
  const conformingGroups = activeGroups.filter(group => positiveQuantity(group.conforming_quantity))
  const conformingTotal = sumQuantities(conformingGroups.map(group => group.conforming_quantity)) ?? '—'
  const quarantinedTotal = sumQuantities(activeGroups.map(group => group.quarantined_quantity)) ?? '—'
  const rejectedTotal = sumQuantities(activeGroups.map(group => group.rejected_quantity)) ?? '—'
  const hasQuarantinedQuantity = activeGroups.some(group => positiveQuantity(group.quarantined_quantity))
  const hasClosedKits = activeGroups.some(group => group.components.length > 0)

  const changedDraft = useMemo(() => {
    if (!draft || !version || mode !== 'edit') return mode === 'create' && draft !== null
    return JSON.stringify(draft) !== JSON.stringify(draftFromPreparation(order!, version))
  }, [draft, mode, order, version])

  const loadPage = useCallback(async () => Promise.all([
    listReceiptPreparations(page, pageSize),
    listPurchaseOrders(1, 100, '', 'Submitted'),
    listPurchaseOrders(1, 100, '', 'PartiallyReceived'),
  ]), [page])

  useEffect(() => {
    let active = true
    const sequence = ++listSequence.current
    void loadPage().then(([preparations, submittedOrders, partiallyReceivedOrders]) => {
      if (!active || sequence !== listSequence.current) return
      setItems(preparations.items)
      setTotalCount(preparations.total_count)
      setOrders([...submittedOrders.items, ...partiallyReceivedOrders.items])
      setListError('')
    }).catch(async error => {
      if (!active || sequence !== listSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await onAuthFailure(error)
      if (active && sequence === listSequence.current) setListError(message(error))
    }).finally(() => {
      if (active && sequence === listSequence.current) setLoading(false)
    })
    return () => {
      active = false
      invalidateSequence(listSequence)
    }
  }, [loadPage, onAuthFailure, reload])

  useEffect(() => {
    onPendingChangesChange(Boolean(changedDraft || reviewRequired))
  }, [changedDraft, onPendingChangesChange, reviewRequired])

  useEffect(() => () => {
    invalidateSequence(listSequence)
    invalidateSequence(detailSequence)
    onPendingChangesChange(false)
  }, [onPendingChangesChange])

  async function handleFailure(error: unknown) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403))
      await onAuthFailure(error)
    setActionError(message(error))
  }

  function closeDialog() {
    if (saving) return
    if (changedDraft && !window.confirm('Abandonner le brouillon de préparation non enregistré ?')) return
    detailSequence.current++
    locationSequence.current++
    setMode(null)
    setSelectedId(null)
    setOrder(null)
    setVersion(null)
    setLatestVersion(null)
    setDraft(null)
    setActionError('')
    setDetailLoading(false)
    setAbandonReason('')
    setBarcode('')
    setBarcodeResult('')
    setTicketGroupKey('')
    setTicketComponentId('')
    setTicketDescription('')
    setReviewRequired(false)
    setValidationOpen(false)
    setWarehouses([])
    setLocations([])
    setSelectedWarehouseId('')
    setLocationByGroupKey({})
  }

  async function openDetail(id: string, event: MouseEvent<HTMLButtonElement>) {
    returnFocus.current = event.currentTarget
    const sequence = ++detailSequence.current
    setMode('detail')
    setSelectedId(id)
    setValidationOpen(false)
    setWarehouses([])
    setLocations([])
    setSelectedWarehouseId('')
    setLocationByGroupKey({})
    setDetailLoading(true)
    setActionError('')
    setVersion(null)
    try {
      const result = await getReceiptPreparation(id)
      const orderVersion = await getPurchaseOrder(result.preparation.purchase_order_id)
      if (sequence === detailSequence.current) {
        setVersion(result)
        setOrder(orderVersion.order)
      }
    } catch (error) {
      if (sequence === detailSequence.current) await handleFailure(error)
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false)
    }
  }

  function beginCreate(event: MouseEvent<HTMLButtonElement>) {
    detailSequence.current++
    locationSequence.current++
    returnFocus.current = event.currentTarget
    setMode('create')
    setSelectedId(null)
    setOrder(null)
    setVersion(null)
    setDraft(null)
    setActionError('')
    setReviewRequired(false)
    setTicketGroupKey('')
    setTicketComponentId('')
    setTicketDescription('')
    setDetailLoading(false)
  }

  async function beginValidation() {
    if (!selectedId || !version?.etag || version.preparation.status_code !== 'Draft' ||
        !isAdmin || detailLoading || reviewRequired) return
    const sequence = ++locationSequence.current
    setValidationOpen(true)
    setActionError('')
    setDetailLoading(true)
    setWarehouses([])
    setLocations([])
    setSelectedWarehouseId('')
    setLocationByGroupKey({})
    try {
      const active: Warehouse[] = []
      let page = 1
      let total = 0
      do {
        const result = await listWarehouses(page, 100, '')
        active.push(...result.items.filter(item => item.is_active))
        total = result.total_count
        page++
      } while ((page - 1) * 100 < total)
      if (sequence === locationSequence.current) setWarehouses(active)
    } catch (error) {
      if (sequence === locationSequence.current) {
        setValidationOpen(false)
        await handleFailure(error)
      }
    } finally {
      if (sequence === locationSequence.current) setDetailLoading(false)
    }
  }

  async function selectValidationWarehouse(warehouseId: string) {
    const sequence = ++locationSequence.current
    setSelectedWarehouseId(warehouseId)
    setLocations([])
    setLocationByGroupKey({})
    setActionError('')
    if (!warehouseId) return
    const parsedId = Number(warehouseId)
    if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
      setActionError('L’identifiant de cet entrepôt n’est pas représentable de façon sûre.')
      return
    }
    setDetailLoading(true)
    try {
      const active: StorageLocation[] = []
      let page = 1
      let total = 0
      do {
        const result = await listStorageLocations(parsedId, page, 100, '')
        active.push(...result.items.filter(item =>
          item.is_active && item.storage_type_code !== 'QUARANTINE'))
        total = result.total_count
        page++
      } while ((page - 1) * 100 < total)
      if (sequence === locationSequence.current) setLocations(active)
    } catch (error) {
      if (sequence === locationSequence.current) await handleFailure(error)
    } finally {
      if (sequence === locationSequence.current) setDetailLoading(false)
    }
  }

  async function validatePreparation() {
    if (!selectedId || !version?.etag || !isAdmin || saving || reviewRequired) return
    if (hasQuarantinedQuantity) {
      setActionError('Validation bloquée : la quarantaine ne peut pas encore être enregistrée sans risque de la rendre disponible.')
      return
    }
    const warehouseId = Number(selectedWarehouseId)
    if (!Number.isSafeInteger(warehouseId) || warehouseId <= 0 ||
        conformingGroups.some(group => !locationByGroupKey[group.group_key])) {
      setActionError('Choisissez un entrepôt actif et un emplacement réel pour chaque groupe conforme.')
      return
    }
    if (!window.confirm(
      `Valider cette préparation comme réception officielle ?\n\nConforme : ${conformingTotal}\nQuarantaine : ${quarantinedTotal}\nRefusé et restant dû : ${rejectedTotal}\n\nCette action créera les lots et mouvements conformes dans les emplacements sélectionnés. Elle ne peut pas être annulée depuis l’application.`,
    )) return

    setSaving(true)
    onBusyChange(true)
    setActionError('')
    try {
      const result = await validateReceiptPreparation(
        selectedId,
        warehouseId,
        conformingGroups.map(group => ({
          group_key: group.group_key,
          storage_location_id: Number(locationByGroupKey[group.group_key]),
        })),
        version.etag,
        user.id,
      )
      setVersion(result)
      setValidationOpen(false)
      setSelectedWarehouseId('')
      setLocations([])
      setLocationByGroupKey({})
      setLoading(true)
      setReload(value => value + 1)
    } catch (error) {
      await handleFailure(error)
      if (uncertainWrite(error) || error instanceof ApiError && error.status === 412)
        setReviewRequired(true)
    } finally {
      setSaving(false)
      onBusyChange(false)
    }
  }

  async function selectOrder(orderId: string) {
    const sequence = ++detailSequence.current
    if (!orderId) {
      setOrder(null)
      setDraft(null)
      setDetailLoading(false)
      return
    }
    setDetailLoading(true)
    setActionError('')
    try {
      const result = await getPurchaseOrder(orderId)
      if (sequence === detailSequence.current) {
        setOrder(result.order)
        setDraft(draftFromOrder(result.order))
      }
    } catch (error) {
      if (sequence === detailSequence.current) await handleFailure(error)
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false)
    }
  }

  async function beginEdit() {
    if (!version) return
    const sequence = ++detailSequence.current
    setDetailLoading(true)
    setActionError('')
    try {
      const orderVersion = await getPurchaseOrder(version.preparation.purchase_order_id)
      if (sequence !== detailSequence.current) return
      setOrder(orderVersion.order)
      setDraft(draftFromPreparation(orderVersion.order, version))
      setMode('edit')
      setReviewRequired(false)
    } catch (error) {
      if (sequence === detailSequence.current) await handleFailure(error)
    } finally {
      if (sequence === detailSequence.current) setDetailLoading(false)
    }
  }

  function patchDraft(patch: Partial<ReceiptPreparationWriteFields>) {
    setDraft(current => current ? { ...current, ...patch } : current)
  }

  function patchLine(lineId: string, patch: Partial<DraftLine>) {
    setDraft(current => current ? {
      ...current,
      lines: current.lines.map(line => line.purchase_order_line_id === lineId
        ? { ...line, ...patch }
        : line),
    } : current)
  }

  function patchGroup(lineId: string, groupKey: string, patch: Partial<DraftGroup>) {
    setDraft(current => current ? {
      ...current,
      lines: current.lines.map(line => line.purchase_order_line_id === lineId
        ? {
          ...line,
          groups: line.groups.map(group => group.group_key === groupKey
            ? { ...group, ...patch }
            : group),
        }
        : line),
    } : current)
  }

  function patchComponent(
    lineId: string, groupKey: string, componentId: string,
    patch: Partial<DraftGroup['components'][number]>,
  ) {
    const line = draft?.lines.find(item => item.purchase_order_line_id === lineId)
    const group = line?.groups.find(item => item.group_key === groupKey)
    if (!group) return
    patchGroup(lineId, groupKey, {
      components: group.components.map(component => component.component_product_id === componentId
        ? { ...component, ...patch }
        : component),
    })
  }

  function addGroup(line: PurchaseOrder['lines'][number]) {
    const existing = draft?.lines.find(item => item.purchase_order_line_id === line.purchase_order_line_id)
    if (!existing) return
    patchLine(line.purchase_order_line_id, { groups: [...existing.groups, newGroup(line)] })
  }

  function toggleGroup(lineId: string, group: DraftGroup) {
    if (group.is_active) {
      if (draft?.tickets.some(ticket => ticket.group_key === group.group_key)) return
      const saved = version?.preparation.lines.some(line =>
        line.groups.some(item => item.group_key === group.group_key && item.is_current))
      if (saved) {
        patchGroup(lineId, group.group_key, { is_active: false })
        return
      }
      const line = draft?.lines.find(item => item.purchase_order_line_id === lineId)
      if (line) patchLine(lineId, { groups: line.groups.filter(item => item.group_key !== group.group_key) })
      return
    }
    patchGroup(lineId, group.group_key, { is_active: true })
  }

  async function findBarcode() {
    if (!order || !barcode.trim()) return
    setBarcodeResult('')
    try {
      const result = await findReceiptPreparationBarcode(order.purchase_order_id, barcode)
      if (result.match_status === 'Matched') {
        setBarcodeResult(`Correspondance exacte : ${result.product_name}. La quantité n’a pas été modifiée.`)
        const groupKey = draft?.lines.find(line =>
          line.purchase_order_line_id === result.purchase_order_line_id)?.groups[0]?.group_key
        if (groupKey) document.getElementById(`conforming-${result.purchase_order_line_id}-${groupKey}`)?.focus()
      } else if (result.match_status === 'Ambiguous') {
        setBarcodeResult('Ce code correspond à plusieurs lignes de la commande. Aucune quantité n’a été modifiée.')
      } else if (result.match_status === 'SnapshotUnavailable') {
        setBarcodeResult('Scan bloqué : cette commande ne conserve pas le code-barres historique du conditionnement. Aucun code actuel du Catalogue n’est utilisé.')
      } else {
        setBarcodeResult('Aucune correspondance exacte dans les conditionnements des lignes de cette commande.')
      }
    } catch (error) {
      await handleFailure(error)
    }
  }

  function addTicket() {
    if (!draft || !ticketGroupKey || !ticketDescription.trim()) return
    patchDraft({
      tickets: [...draft.tickets, {
        issue_idempotency_key: crypto.randomUUID(),
        group_key: ticketGroupKey,
        component_product_id: ticketComponentId || null,
        description: ticketDescription.trim(),
      }],
    })
    setTicketGroupKey('')
    setTicketDescription('')
    setTicketComponentId('')
  }

  async function saveDraft(event: FormEvent) {
    event.preventDefault()
    if (!draft || !order || saving || reviewRequired) return
    if (mode === 'edit' && (!selectedId || !version?.etag)) {
      setActionError('La sauvegarde est bloquée : relisez le détail pour obtenir un ETag fort.')
      return
    }
    setSaving(true)
    onBusyChange(true)
    setActionError('')
    try {
      const saved = mode === 'create'
        ? await createReceiptPreparation(order.purchase_order_id, draft, user.id)
        : await updateReceiptPreparation(selectedId!, draft, version!.etag!, user.id)
      setVersion(saved)
      setSelectedId(saved.preparation.receipt_preparation_id)
      setDraft(null)
      setMode('detail')
      setLoading(true)
      setReload(value => value + 1)
    } catch (error) {
      await handleFailure(error)
      if (uncertainWrite(error)) {
        setReviewRequired(true)
        setActionError(`${message(error)} Aucun renvoi automatique n’a été effectué. Actualisez la liste et vérifiez le résultat avant une nouvelle action.`)
      } else if (error instanceof ApiError && (error.status === 412 || error.status === 428)) {
        setReviewRequired(true)
      }
    } finally {
      setSaving(false)
      onBusyChange(false)
    }
  }

  async function reviewServerVersion() {
    if (!selectedId) {
      setLoading(true)
      setReload(value => value + 1)
      setActionError('La liste a été actualisée. Vérifiez si une préparation a été créée avant de recommencer.')
      return
    }
    setDetailLoading(true)
    try {
      const latest = await getReceiptPreparation(selectedId)
      setLatestVersion(latest)
      setActionError('')
      if (!draft) {
        setVersion(latest)
        setLatestVersion(null)
        setReviewRequired(false)
        setLoading(true)
        setReload(value => value + 1)
      }
    } catch (error) {
      await handleFailure(error)
    } finally {
      setDetailLoading(false)
    }
  }

  function useLatestEtag() {
    if (!latestVersion) return
    setVersion(latestVersion)
    setReviewRequired(false)
    setLatestVersion(null)
    setActionError('Version serveur relue. Votre brouillon est conservé et ne sera envoyé qu’après votre prochaine action explicite.')
  }

  async function abandon(event: FormEvent) {
    event.preventDefault()
    if (!version?.etag || !selectedId || !abandonReason.trim() || saving || reviewRequired) return
    if (!window.confirm('Abandonner cette préparation ? Elle restera consultable et ne créera aucun stock.')) return
    setSaving(true)
    onBusyChange(true)
    setActionError('')
    try {
      const saved = await abandonReceiptPreparation(
        selectedId, abandonReason.trim(), version.etag, user.id,
      )
      setVersion(saved)
      setAbandonReason('')
      setLoading(true)
      setReload(value => value + 1)
    } catch (error) {
      await handleFailure(error)
      if (uncertainWrite(error) || error instanceof ApiError && error.status === 412)
        setReviewRequired(true)
    } finally {
      setSaving(false)
      onBusyChange(false)
    }
  }

  const title = mode === 'create'
    ? 'Préparer une réception fournisseur'
    : mode === 'edit' ? 'Modifier le brouillon de préparation' : 'Préparation fournisseur'
  const selectedTicketGroup = draft?.lines.flatMap(line => line.groups)
    .find(group => group.group_key === ticketGroupKey)
  const pageCount = Math.max(1, Math.ceil(totalCount / pageSize))

  return <section className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <span className="eyebrow">ACHATS · CONTRÔLE À LA RÉCEPTION</span>
        <h1 id="receipt-preparations-title" tabIndex={-1}>Préparations de réception</h1>
        <p className="mt-1 text-slate-600">Les préparations restent des contrôles en brouillon. Une entrée en stock n’existe qu’après validation explicite de la réception.</p>
      </div>
      {isAdmin && <button type="button" className="primary" onClick={beginCreate}>Nouvelle préparation</button>}
    </header>

    {listError && <p className="error" role="alert">{listError}</p>}
    <div className="panel receipt-preparations-panel overflow-x-auto" role="region" aria-label="Préparations enregistrées">
      <div className="receipt-preparations-heading">
        <div>
          <h2>Préparations enregistrées</h2>
          <p>Suivez l’état et le contenu de vos contrôles de réception.</p>
        </div>
        <div className="receipt-preparations-toolbar">
          <span className="receipt-preparations-total">
            {totalCount} préparation{totalCount === 1 ? '' : 's'}
          </span>
          <button type="button" className="secondary" disabled={loading} onClick={() => {
            setLoading(true)
            setReload(value => value + 1)
          }}>
            Actualiser
          </button>
        </div>
      </div>
      {loading ? <p className="receipt-preparations-empty" role="status">Chargement des préparations…</p> : items.length === 0
        ? <p className="receipt-preparations-empty">Aucune préparation enregistrée.</p>
        : <table className="w-full min-w-[780px] text-left text-sm receipt-preparations-table">
          <caption className="visually-hidden">Préparations enregistrées et leur état</caption>
          <thead><tr>
            <th scope="col" className="p-2">Commande</th>
            <th scope="col" className="p-2">Fournisseur</th>
            <th scope="col" className="p-2">État</th>
            <th scope="col" className="p-2">Volumes</th>
            <th scope="col" className="p-2">Créée</th>
            <th scope="col" aria-label="Action" className="p-2" />
          </tr></thead>
          <tbody>{items.map(item => <tr key={item.receipt_preparation_id}>
            <td className="p-2"><span className="receipt-order-number">{item.order_number}</span></td>
            <td className="p-2">{item.supplier_name}</td>
            <td className="p-2">
              <span className={`receipt-preparation-status ${item.status_code === 'Draft' ? 'is-draft' : item.status_code === 'Accepted' ? 'is-accepted' : 'is-abandoned'}`}>
                {item.status_code === 'Draft' ? 'Brouillon actif' : item.status_code === 'Accepted' ? 'Réception validée' : 'Abandonnée'}
              </span>
            </td>
            <td className="p-2">
              <div className="receipt-preparation-counts" aria-label={`${item.line_count} ligne${item.line_count === 1 ? '' : 's'}, ${item.group_count} groupe${item.group_count === 1 ? '' : 's'}, ${item.ticket_count} ticket${item.ticket_count === 1 ? '' : 's'}`}>
                <span><strong>{item.line_count}</strong><small>{item.line_count === 1 ? 'Ligne' : 'Lignes'}</small></span>
                <span><strong>{item.group_count}</strong><small>{item.group_count === 1 ? 'Groupe' : 'Groupes'}</small></span>
                <span><strong>{item.ticket_count}</strong><small>{item.ticket_count === 1 ? 'Ticket' : 'Tickets'}</small></span>
              </div>
            </td>
            <td className="p-2">{dateLabel(item.created_at_utc)}</td>
            <td className="p-2">
              <button type="button" className="catalogue-compact-action-button" onClick={event => void openDetail(item.receipt_preparation_id, event)}>
                Consulter
              </button>
            </td>
          </tr>)}</tbody>
        </table>}
      <div className="receipt-preparations-pagination">
        <button type="button" className="quiet" disabled={page <= 1 || loading} onClick={() => {
          setLoading(true)
          setPage(value => value - 1)
        }}>Précédent</button>
        <span>Page {page} sur {pageCount}</span>
        <button type="button" className="quiet" disabled={page * pageSize >= totalCount || loading} onClick={() => {
          setLoading(true)
          setPage(value => value + 1)
        }}>Suivant</button>
      </div>
    </div>

    {mode && <ActionDialog
      title={title}
      busy={saving}
      onClose={closeDialog}
      returnFocus={returnFocus}
      className="w-[min(96vw,64rem)] max-h-[90vh] overflow-y-auto"
    >
      {actionError && <p className="error my-3" role="alert">{actionError}</p>}
      {detailLoading && <p role="status">Chargement…</p>}
      {reviewRequired && <section className="my-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
        <p className="font-semibold">Résultat ou version à vérifier</p>
        <p className="mt-1 text-sm">La mutation ne sera pas rejouée automatiquement. Relisez la version serveur avant de décider.</p>
        <button type="button" className="secondary mt-3" disabled={detailLoading} onClick={() => void reviewServerVersion()}>
          Relire la version serveur
        </button>
        {latestVersion && <div className="mt-3 space-y-2">
          <p>Version relue, état {latestVersion.preparation.status_code}, ETag {latestVersion.etag ?? 'indisponible'}.</p>
          {draft && latestVersion.etag && <button type="button" className="secondary" onClick={useLatestEtag}>
            Utiliser cet ETag avec mon brouillon
          </button>}
        </div>}
      </section>}

      {mode === 'detail' && version && <div className="space-y-4">
        <div className="grid gap-2 sm:grid-cols-2">
          <p><strong>Commande :</strong> {version.preparation.purchase_order_id}</p>
          <p><strong>État :</strong> {version.preparation.status_code === 'Draft'
            ? 'Brouillon actif'
            : version.preparation.status_code === 'Accepted' ? 'Réception validée' : 'Abandonnée'}</p>
          <p><strong>Conditionnement :</strong> {version.preparation.package_condition_code === 'Intact' ? 'Intact' : 'Endommagé'}</p>
          <p><strong>Température :</strong> {version.preparation.package_temperature_c ?? 'Non renseignée'} °C</p>
          <p><strong>Référence fournisseur :</strong> {version.preparation.supplier_delivery_reference ?? 'Non renseignée'}</p>
          {version.preparation.abandon_reason && <p><strong>Motif d’abandon :</strong> {version.preparation.abandon_reason}</p>}
        </div>
        {version.etag
          ? <p className="text-sm text-slate-600">Version ETag disponible pour une modification concurrentielle protégée.</p>
          : <p className="error" role="alert">ETag absent ou inaccessible : toute mutation est désactivée.</p>}
        <div className="space-y-3">
          {version.preparation.lines.map(line => {
            const orderLine = order?.lines.find(item => item.purchase_order_line_id === line.purchase_order_line_id)
            return <article key={line.purchase_order_line_id} className="rounded-lg border p-3">
              <h3 className="font-semibold">{orderLine?.product_name ?? `Ligne ${line.purchase_order_line_id}`}</h3>
              <p className="text-sm text-slate-600">Commandée {orderLine?.ordered_quantity ?? '—'} {orderLine?.unit_name ?? ''}</p>
              <div className="mt-3 space-y-3">
                {line.groups.map((group, index) => <section key={`${group.group_key}-${group.group_revision_number}`}
                  className={`rounded border p-3 ${group.is_current && group.is_active ? 'border-slate-300' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                  <h4 className="font-semibold">
                    Groupe {index + 1} · révision {group.group_revision_number}
                    {!group.is_current ? ' · historique' : group.is_active ? ' · actif' : ' · retiré'}
                  </h4>
                  <p>Préparée {group.prepared_quantity} / commandée {orderLine?.ordered_quantity ?? '—'} {orderLine?.unit_name ?? ''}</p>
                  <div className="mt-1 flex flex-wrap gap-2 text-sm">
                    <span className="rounded bg-emerald-100 px-2 py-1">Conforme déclaré : {group.conforming_quantity}</span>
                    <span className="rounded bg-amber-100 px-2 py-1">Quarantaine : {group.quarantined_quantity}</span>
                    <span className="rounded bg-rose-100 px-2 py-1">Refusé : {group.rejected_quantity}</span>
                  </div>
                  <p className="mt-1">État : {group.group_condition_code ?? 'Non renseigné'} · lot parent : {group.declared_lot_number ?? 'Non renseigné'} · péremption : {group.declared_expiration_date ?? 'Non renseignée'}</p>
                  {group.intended_location_label && <p>Emplacement envisagé : {group.intended_location_label}</p>}
                  {group.quality_description && <p>Observations : {group.quality_description}</p>}
                  {group.components.length > 0 && <div className="mt-2">
                    <h5 className="font-medium">Composition figée · lots et péremptions effectifs</h5>
                    <ul className="mt-1 space-y-1 text-sm">
                      {group.components.map(component => <li key={component.component_product_id}>
                        {component.product_name} ({component.product_code}) · {component.quantity_per_kit} {component.unit_name} / coffret
                        {' '}· lot {component.effective_lot_number ?? 'non renseigné'} ({component.lot_number_source === 'Declared' ? 'dérogation saisie' : component.lot_number_source === 'Inherited' ? 'hérité du parent' : 'sans valeur'})
                        {' '}· péremption {component.effective_expiration_date ?? 'non renseignée'} ({component.expiration_date_source === 'Declared' ? 'dérogation saisie' : component.expiration_date_source === 'Inherited' ? 'héritée du parent' : 'sans valeur'})
                      </li>)}
                    </ul>
                  </div>}
                  {group.components_not_representable_in_future_stock.length > 0 && <p className="mt-2 text-amber-900" role="status">
                    Attention : les quantités déclarées des composants {group.components_not_representable_in_future_stock.join(', ')}
                    {' '}ne sont pas représentables exactement en decimal(19,4) pour un futur stock.
                  </p>}
                </section>)}
              </div>
            </article>
          })}
        </div>
        {version.preparation.tickets.length > 0 && <section>
          <h3 className="font-semibold">Tickets de non-conformité</h3>
          <ul className="mt-2 space-y-2">{version.preparation.tickets.map(ticket =>
            <li key={ticket.supplier_nonconformity_ticket_id} className="rounded border p-3">
              <strong>{ticket.ticket_number}</strong> · ligne {ticket.purchase_order_line_id}
              {' '}· groupe {ticket.group_key.slice(0, 8)} révision {ticket.group_revision_number}
              {ticket.component_product_id && ` · composant ${ticket.component_product_id}`} — {ticket.description}
            </li>)}
          </ul>
        </section>}
        {version.preparation.official_receipt && <section className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4">
          <h3 className="font-semibold">Réception officielle {version.preparation.official_receipt.receipt_number}</h3>
          <p>
            État : {version.preparation.official_receipt.status_code} · entrepôt :
            {' '}{version.preparation.official_receipt.warehouse_code}
          </p>
          <p className="text-sm">Validée le {dateLabel(version.preparation.official_receipt.received_at_utc)}.
            {' '}Les refusés restent dus par le fournisseur.
            {hasClosedKits && ' Les coffrets reçus restent fermés; leurs composants ne sont pas créés en stock.'}
          </p>
          <ul className="space-y-2">{version.preparation.official_receipt.groups.map(group =>
            <li key={group.group_key} className="rounded border border-emerald-200 bg-white p-3">
              <strong>Groupe {group.group_key.slice(0, 8)}</strong>
              {' '}· conforme enregistré : {group.accepted_quantity}
              {' '}· quarantaine : {group.quarantined_quantity}
              {' '}· refusé et dû : {group.rejected_quantity}
              {group.lot_number && ` · lot ${group.lot_number}`}
              {group.storage_location_code && ` · emplacement ${group.storage_location_code}`}
            </li>)}
          </ul>
        </section>}
        {version.preparation.status_code === 'Draft' && isAdmin && !validationOpen &&
          <button type="button" className="primary" disabled={!version.etag || detailLoading || reviewRequired}
            onClick={() => void beginValidation()}>
            Valider la réception
          </button>}
        {validationOpen && version.preparation.status_code === 'Draft' && isAdmin && <section
          className="space-y-4 rounded-lg border border-indigo-200 bg-indigo-50 p-4"
          aria-label="Validation de la réception"
        >
          <div>
            <h3 className="font-semibold">Vérification avant entrée en stock</h3>
            <p className="text-sm">Seuls les groupes courants et actifs sont pris en compte. Le libellé libre d’emplacement saisi lors de la préparation n’est pas utilisé.</p>
          </div>
          <dl className="grid gap-2 sm:grid-cols-3">
            <div><dt>Conforme à recevoir</dt><dd className="font-semibold">{conformingTotal}</dd></div>
            <div><dt>En quarantaine</dt><dd className="font-semibold">{quarantinedTotal}</dd></div>
            <div><dt>Refusé et restant dû</dt><dd className="font-semibold">{rejectedTotal}</dd></div>
          </dl>
          {hasQuarantinedQuantity && <p className="error" role="alert">
            Validation indisponible : la quarantaine ne peut pas être représentée par ce parcours sans risque de disponibilité. Aucune quantité ne sera classée conforme ou refusée pour contourner cette limite.
          </p>}
          <label className="grid max-w-xl gap-1 font-medium">Entrepôt réel
            <select value={selectedWarehouseId} onChange={event => void selectValidationWarehouse(event.target.value)}
              disabled={detailLoading || saving}>
              <option value="">Choisir un entrepôt actif</option>
              {warehouses.map(item => <option key={item.warehouse_id} value={item.warehouse_id}>
                {item.code} · {item.name}
              </option>)}
            </select>
          </label>
          {warehouses.length === 0 && !detailLoading &&
            <p className="text-sm">Aucun entrepôt actif n’est disponible.</p>}
          {conformingGroups.length > 0 && <div className="space-y-3">
            <h4 className="font-medium">Emplacement de chaque groupe conforme</h4>
            {conformingGroups.map(group => {
              const line = version.preparation.lines.find(item =>
                item.groups.some(candidate => candidate.group_key === group.group_key))
              const product = order?.lines.find(item =>
                item.purchase_order_line_id === line?.purchase_order_line_id)
              return <label key={group.group_key} className="grid gap-1">
                {product?.product_name ?? `Groupe ${group.group_key.slice(0, 8)}`} · lot {group.declared_lot_number ?? 'manquant'}
                <select
                  value={locationByGroupKey[group.group_key] ?? ''}
                  onChange={event => setLocationByGroupKey(current => ({
                    ...current,
                    [group.group_key]: event.target.value,
                  }))}
                  disabled={!selectedWarehouseId || detailLoading || saving}
                >
                  <option value="">Choisir un emplacement actif</option>
                  {locations.map(item => <option key={item.storage_location_id} value={item.storage_location_id}>
                    {item.code} · {item.name} ({item.storage_type_code})
                  </option>)}
                </select>
              </label>
            })}
            {selectedWarehouseId && locations.length === 0 && !detailLoading &&
              <p className="text-sm">Aucun emplacement actif non-quarantaine n’est disponible dans cet entrepôt.</p>}
          </div>}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="secondary" disabled={saving} onClick={() => setValidationOpen(false)}>
              Annuler
            </button>
            <button type="button" className="primary"
              disabled={saving || detailLoading || reviewRequired || !version.etag ||
                hasQuarantinedQuantity || !selectedWarehouseId ||
                conformingGroups.some(group => !locationByGroupKey[group.group_key])}
              onClick={() => void validatePreparation()}>
              {saving ? 'Validation…' : 'Confirmer et créer la réception'}
            </button>
          </div>
        </section>}
        {version.preparation.status_code === 'Draft' && isAdmin && <div className="flex flex-wrap gap-2">
          <button type="button" className="primary" disabled={!version.etag || detailLoading} onClick={() => void beginEdit()}>
            Modifier le brouillon
          </button>
          <form onSubmit={event => void abandon(event)} className="flex flex-wrap items-end gap-2">
            <label className="grid gap-1 text-sm">Motif d’abandon
              <input value={abandonReason} maxLength={500} onChange={event => setAbandonReason(event.target.value)} />
            </label>
            <button type="submit" className="secondary" disabled={!version.etag || !abandonReason.trim() || saving || reviewRequired}>
              Abandonner
            </button>
          </form>
        </div>}
      </div>}

      {(mode === 'create' || mode === 'edit') && <form onSubmit={event => void saveDraft(event)} className="space-y-4">
        {mode === 'create' && <label className="grid gap-1 font-medium">Commande ouverte à préparer
          <select value={order?.purchase_order_id ?? ''} disabled={detailLoading} onChange={event => void selectOrder(event.target.value)} required>
            <option value="">Choisir une commande</option>
            {orders.map(item => <option key={item.purchase_order_id} value={item.purchase_order_id}>
              {item.order_number} · {item.supplier_name} · {
                item.status_code === 'PartiallyReceived' ? 'Partiellement reçue' : 'Envoyée'
              }
            </option>)}
          </select>
        </label>}
        {order && draft && <>
          <p className="rounded bg-slate-50 p-3">
            <strong>{order.order_number}</strong> · {order.supplier_name}
            <span className="ml-2">Cette étape ne valide pas la réception et ne crée aucun mouvement ni solde.</span>
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">Température (°C)
              <input inputMode="decimal" value={draft.package_temperature_c ?? ''} onChange={event =>
                patchDraft({ package_temperature_c: event.target.value || null })} />
              <span className="text-sm text-slate-600">Valeur déclarative; aucune conformité thermique n’est conclue.</span>
            </label>
            <label className="grid gap-1">État des colis
              <select value={draft.package_condition_code} onChange={event =>
                patchDraft({ package_condition_code: event.target.value as 'Intact' | 'Damaged' })}>
                <option value="Intact">Intact</option><option value="Damaged">Endommagé</option>
              </select>
            </label>
            <label className="grid gap-1">Référence du bordereau
              <input maxLength={120} value={draft.supplier_delivery_reference ?? ''} onChange={event =>
                patchDraft({ supplier_delivery_reference: event.target.value || null })} />
            </label>
          </div>

          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
            <label htmlFor="receipt-barcode" className="font-medium">Recherche exacte par code-barres (sans GS1)</label>
            <div className="mt-2 flex flex-wrap gap-2">
              <input id="receipt-barcode" value={barcode} maxLength={80} onChange={event => setBarcode(event.target.value)} />
              <button type="button" className="secondary" onClick={() => void findBarcode()}>Rechercher</button>
            </div>
            <p className="mt-1 text-sm">La recherche ne modifie et n’incrémente aucune quantité.</p>
            {barcodeResult && <p className="mt-2" role="status">{barcodeResult}</p>}
          </div>

          <div className="space-y-4">
            {order.lines.map(line => {
              const value = draft.lines.find(item => item.purchase_order_line_id === line.purchase_order_line_id)!
              const composition = line.composition_snapshot
              return <article key={line.purchase_order_line_id} className="space-y-3 rounded-lg border p-4">
                <div>
                  <h3 className="font-semibold">{line.product_name} · {line.product_code}</h3>
                  <p className="text-sm text-slate-600">
                    Commandée : {line.ordered_quantity} {line.unit_name}
                    {line.packaging_name ? ` · ${line.packaging_name}` : ''}
                  </p>
                  <p className="text-sm font-medium">
                    Préparée au total (groupes actifs) : {totalActiveQuantity(value.groups) ?? '—'} {line.unit_name}
                  </p>
                  {line.has_composition_history && !composition && <p className="text-amber-900" role="note">
                    Snapshot de composition historique absent. La composition actuelle du Catalogue ne sera pas substituée.
                  </p>}
                  {composition && <p className="text-sm text-slate-600">
                    Composition figée version {composition.version_number}
                    {line.base_units_per_purchase_unit
                      ? ` · ${line.base_units_per_purchase_unit} coffret(s) par unité commandée`
                      : ' · conversion physique indisponible'}
                  </p>}
                </div>
                <div className="space-y-3">
                  {value.groups.map((group, groupIndex) => {
                    const hasPendingTicket = draft.tickets.some(ticket => ticket.group_key === group.group_key)
                    return <section key={group.group_key} className="space-y-3 rounded-lg border border-slate-200 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="font-semibold">Groupe de lots {groupIndex + 1}</h4>
                          <p className="text-sm text-slate-600">
                            Préparée : {quantityForGroup(group) ?? '—'} {line.unit_name}
                            {!group.is_active && ' · retiré'}
                          </p>
                        </div>
                        <button type="button" className="quiet" disabled={hasPendingTicket}
                          onClick={() => toggleGroup(line.purchase_order_line_id, group)}>
                          {group.is_active ? 'Retirer ce groupe' : 'Réactiver ce groupe'}
                        </button>
                      </div>
                      {!group.is_active && <p className="text-sm text-slate-600">
                        Ce groupe reste dans l’historique, mais ses quantités ne sont plus comptées.
                      </p>}
                      <fieldset disabled={!group.is_active} className="space-y-3">
                        <div className="grid gap-3 sm:grid-cols-3">
                          <label className="grid gap-1">Quantité conforme déclarée ({line.unit_code})
                            <input id={`conforming-${line.purchase_order_line_id}-${group.group_key}`}
                              inputMode="decimal" value={group.conforming_quantity}
                              onChange={event => patchGroup(line.purchase_order_line_id, group.group_key,
                                { conforming_quantity: event.target.value })} required />
                          </label>
                          <label className="grid gap-1">Quantité en quarantaine ({line.unit_code})
                            <input inputMode="decimal" value={group.quarantined_quantity}
                              onChange={event => patchGroup(line.purchase_order_line_id, group.group_key,
                                { quarantined_quantity: event.target.value })} required />
                          </label>
                          <label className="grid gap-1">Quantité refusée ({line.unit_code})
                            <input inputMode="decimal" value={group.rejected_quantity}
                              onChange={event => patchGroup(line.purchase_order_line_id, group.group_key,
                                { rejected_quantity: event.target.value })} required />
                          </label>
                          <label className="grid gap-1">État qualité du groupe
                            <select value={group.group_condition_code ?? ''} onChange={event =>
                              patchGroup(line.purchase_order_line_id, group.group_key, {
                                group_condition_code: event.target.value === '' ? null : event.target.value as 'Intact' | 'Damaged',
                              })}>
                              <option value="">Non renseigné</option>
                              <option value="Intact">Intact</option>
                              <option value="Damaged">Endommagé</option>
                            </select>
                          </label>
                          <label className="grid gap-1">Lot du produit ou coffret
                            <input maxLength={100} value={group.declared_lot_number ?? ''} onChange={event =>
                              patchGroup(line.purchase_order_line_id, group.group_key,
                                { declared_lot_number: event.target.value || null })} />
                          </label>
                          <label className="grid gap-1">Péremption du produit ou coffret
                            <input type="date" value={group.declared_expiration_date ?? ''} onChange={event =>
                              patchGroup(line.purchase_order_line_id, group.group_key,
                                { declared_expiration_date: event.target.value || null })} />
                          </label>
                          <label className="grid gap-1">Emplacement envisagé
                            <input maxLength={160} value={group.intended_location_label ?? ''} onChange={event =>
                              patchGroup(line.purchase_order_line_id, group.group_key,
                                { intended_location_label: event.target.value || null })} />
                          </label>
                          <label className="grid gap-1 sm:col-span-3">Observations qualité
                            <textarea maxLength={500} value={group.quality_description ?? ''} onChange={event =>
                              patchGroup(line.purchase_order_line_id, group.group_key,
                                { quality_description: event.target.value || null })} />
                          </label>
                        </div>
                        {composition && <fieldset className="space-y-3 rounded border p-3">
                          <legend className="px-1 font-medium">Composants du snapshot · lot et péremption par groupe</legend>
                          {composition.components.map(component => {
                            const declaration = group.components.find(item =>
                              item.component_product_id === component.component_product_id)
                            const ownLot = declaration?.declared_lot_number_override ?? null
                            const ownExpiration = declaration?.declared_expiration_date_override ?? null
                            const effectiveLot = ownLot ?? group.declared_lot_number
                            const effectiveExpiration = ownExpiration ?? group.declared_expiration_date
                            return <div key={component.component_product_id} className="grid gap-2 rounded bg-slate-50 p-3 sm:grid-cols-2">
                              <p className="sm:col-span-2">
                                <strong>{component.product_name} ({component.product_code})</strong>
                                {' '}· {component.quantity_per_kit} {component.unit_name} / coffret
                              </p>
                              <label className="grid gap-1">Lot propre au composant
                                <input maxLength={100} value={ownLot ?? ''} aria-label={`Lot propre — ${component.product_name}`}
                                  onChange={event => patchComponent(line.purchase_order_line_id, group.group_key,
                                    component.component_product_id, { declared_lot_number_override: event.target.value || null })} />
                              </label>
                              <p className="self-end text-sm">
                                Valeur effective : {effectiveLot ?? 'non renseignée'}
                                {ownLot ? ' · dérogation saisie' : group.declared_lot_number ? ' · héritée du parent' : ' · aucune valeur héritée'}
                              </p>
                              <label className="grid gap-1">Péremption propre au composant
                                <input type="date" value={ownExpiration ?? ''} aria-label={`Péremption propre — ${component.product_name}`}
                                  onChange={event => patchComponent(line.purchase_order_line_id, group.group_key,
                                    component.component_product_id, { declared_expiration_date_override: event.target.value || null })} />
                              </label>
                              <p className="self-end text-sm">
                                Valeur effective : {effectiveExpiration ?? 'non renseignée'}
                                {ownExpiration ? ' · dérogation saisie' : group.declared_expiration_date ? ' · héritée du parent' : ' · aucune valeur héritée'}
                              </p>
                            </div>
                          })}
                          <p className="text-sm text-slate-600">L’héritage ne crée aucun lot physique et ne déclenche pas de stabilité après ouverture.</p>
                        </fieldset>}
                      </fieldset>
                    </section>
                  })}
                </div>
                <button type="button" className="secondary" disabled={saving} onClick={() => addGroup(line)}>
                  Ajouter un groupe de lots identiques
                </button>
              </article>
            })}
          </div>

          <section className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
            <h3 className="font-semibold">Nouveau ticket de non-conformité</h3>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="grid gap-1">Groupe concerné
                <select value={ticketGroupKey} onChange={event => { setTicketGroupKey(event.target.value); setTicketComponentId('') }}>
                  <option value="">Choisir un groupe actif</option>
                  {draft.lines.flatMap(draftLine => draftLine.groups
                    .filter(group => group.is_active)
                    .map((group, index) => {
                      const orderLine = order.lines.find(item =>
                        item.purchase_order_line_id === draftLine.purchase_order_line_id)
                      return <option key={group.group_key} value={group.group_key}>
                        {orderLine?.product_name ?? draftLine.purchase_order_line_id} · groupe {index + 1}
                      </option>
                    }))}
                </select>
              </label>
              <label className="grid gap-1">Composant (facultatif)
                <select value={ticketComponentId} onChange={event => setTicketComponentId(event.target.value)} disabled={!selectedTicketGroup}>
                  <option value="">Produit commandé</option>
                  {(selectedTicketGroup?.components ?? []).map(component => {
                    const product = order.lines.flatMap(line => line.composition_snapshot?.components ?? [])
                      .find(item => item.component_product_id === component.component_product_id)
                    return <option key={component.component_product_id} value={component.component_product_id}>
                      {product?.product_name ?? component.component_product_id}
                    </option>
                  })}
                </select>
              </label>
              <label className="grid gap-1">Description
                <input maxLength={1000} value={ticketDescription} onChange={event => setTicketDescription(event.target.value)} />
              </label>
            </div>
            <button type="button" className="secondary" disabled={!ticketGroupKey || !ticketDescription.trim()} onClick={addTicket}>
              Ajouter au brouillon
            </button>
            {draft.tickets.length > 0 && <ul className="space-y-1">
              {draft.tickets.map(ticket => <li key={ticket.issue_idempotency_key} className="flex items-center justify-between gap-2">
                Groupe {ticket.group_key.slice(0, 8)}: {ticket.description}
                <button type="button" className="quiet" aria-label={`Retirer le signalement ${ticket.description}`}
                  onClick={() => patchDraft({ tickets: draft.tickets.filter(item =>
                    item.issue_idempotency_key !== ticket.issue_idempotency_key) })}>Retirer</button>
              </li>)}
            </ul>}
            {mode === 'edit' && version?.preparation.tickets.length ? <p className="text-sm">
              Les {version.preparation.tickets.length} tickets déjà créés resteront conservés lors de la modification.
            </p> : null}
          </section>

          <div className="flex flex-wrap justify-end gap-2">
            {mode === 'edit' && !version?.etag && <p className="error w-full" role="alert">ETag absent : la modification est désactivée.</p>}
            <button type="button" className="secondary" disabled={saving} onClick={closeDialog}>Fermer sans enregistrer</button>
            <button type="submit" className="primary" disabled={saving || reviewRequired || mode === 'edit' && !version?.etag}>
              {saving ? 'Enregistrement…' : mode === 'create' ? 'Créer le brouillon' : 'Enregistrer le brouillon'}
            </button>
          </div>
        </>}
      </form>}
    </ActionDialog>}
  </section>
}
