import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import ActionDialog from '../../components/ActionDialog'
import { formatDecimal, isDecimalRounded } from '../../utils/formatDecimal'
import {
  ApiError,
  compareProductQuantities,
  createSupplierProduct,
  getProduct,
  getSupplierProduct,
  listProductPackagings,
  listProductReferences,
  listProductUnitConversions,
  listProducts,
  listSupplierProducts,
  normalizeProductQuantity,
  updateSupplierProduct,
} from '../../services/api'
import type {
  Product,
  ProductPackaging,
  ProductUnitConversion,
  Supplier,
  SupplierProduct,
  SupplierProductCreateFields,
  SupplierProductFields,
  SupplierProductVersion,
  UnitOfMeasureReference,
  User,
} from '../../services/api'

type Props = {
  supplier: Supplier
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
}

type Draft = SupplierProductCreateFields
type ProductContext = {
  product: Product
  units: UnitOfMeasureReference[]
  conversions: ProductUnitConversion[]
  packagings: ProductPackaging[]
}

const pageSize = 20
const blankDraft: Draft = {
  product_id: '',
  supplier_product_code: '',
  purchase_unit_of_measure_id: '',
  product_packaging_id: null,
  unit_price: null,
  currency_code: null,
  standard_lead_time_days: null,
  minimum_order_quantity: null,
  valid_from: null,
  valid_to: null,
}

function draftFrom(item: SupplierProduct): Draft {
  return {
    product_id: item.product_id,
    supplier_product_code: item.supplier_product_code,
    purchase_unit_of_measure_id: item.purchase_unit_of_measure_id,
    product_packaging_id: item.product_packaging_id,
    unit_price: item.unit_price,
    currency_code: item.currency_code,
    standard_lead_time_days: item.standard_lead_time_days,
    minimum_order_quantity: item.minimum_order_quantity,
    valid_from: item.valid_from,
    valid_to: item.valid_to,
  }
}

function writeFields(draft: Draft): SupplierProductFields {
  const { product_id: _productId, ...fields } = draft
  return fields
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.code === 'duplicate_supplier_product_reference')
    return 'Cette référence fournisseur existe déjà chez ce fournisseur.'
  if (error.code === 'supplier_product_in_use')
    return 'Cette offre est déjà référencée par une ligne de commande ou un lot ; ses informations ne peuvent plus être modifiées.'
  if (error.code === 'product_unit_conversion_inactive' || error.code === 'unit_of_measure_inactive' ||
      error.code === 'product_packaging_inactive' || error.code === 'supplier_inactive' ||
      error.code === 'product_inactive')
    return 'Une référence inactive ne peut pas être affectée à une offre active.'
  if (error.code === 'validation_failed') return 'Certains champs sont invalides. Vérifiez les erreurs indiquées.'
  if (error.status === 412) return 'Cette offre a changé depuis sa lecture. Votre brouillon est conservé ; relisez la version serveur.'
  if (error.status === 428) return 'Le serveur exige une relecture avant la sauvegarde. Votre brouillon est conservé.'
  if (error.status === 0 || error.status >= 500)
    return 'Résultat incertain : le serveur a peut-être traité la demande. Aucune mutation ne sera rejouée automatiquement. Relisez les données avant toute nouvelle tentative.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Le serveur a refusé cette action. Vérifiez votre rôle et la session.'
  if (error.status === 404) return 'Ce fournisseur, produit ou offre n’existe plus ou n’est pas accessible.'
  return `La demande a été refusée (${error.code || error.status}).`
}

function isUncertain(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500)
}

function trimExtraDecimalZeros(value: string): string {
  return value.replace(/([.,]\d{4})0+$/, '$1')
}

function validate(draft: Draft): string {
  if (!draft.product_id) return 'Sélectionnez un produit.'
  if (!draft.supplier_product_code.trim() || draft.supplier_product_code.length > 100 ||
      draft.supplier_product_code.trim() !== draft.supplier_product_code)
    return 'La référence fournisseur est obligatoire, limitée à 100 caractères et sans espaces périphériques.'
  if (!draft.purchase_unit_of_measure_id) return 'Sélectionnez une unité d’achat valide.'
  if ((draft.unit_price === null) !== (draft.currency_code === null))
    return 'Le prix et la devise doivent être renseignés ensemble ou laissés tous deux vides.'
  if (draft.unit_price !== null &&
      (normalizeProductQuantity(draft.unit_price) === null ||
       compareProductQuantities(normalizeProductQuantity(draft.unit_price)!, '0') < 0))
    return 'Le prix doit être positif ou nul, avec au plus quatre décimales.'
  if (draft.currency_code !== null && !/^[A-Z]{3}$/.test(draft.currency_code))
    return 'La devise doit être un code ISO 4217 en trois lettres majuscules.'
  if (draft.minimum_order_quantity !== null &&
      (normalizeProductQuantity(draft.minimum_order_quantity) === null ||
       compareProductQuantities(normalizeProductQuantity(draft.minimum_order_quantity)!, '0') <= 0))
    return 'La quantité minimale doit être strictement positive, avec au plus quatre décimales.'
  if (draft.standard_lead_time_days !== null &&
      !/^(0|[1-9]\d*)$/.test(draft.standard_lead_time_days))
    return 'Le délai doit être un nombre entier positif ou nul.'
  if (draft.valid_from && draft.valid_to && draft.valid_from > draft.valid_to)
    return 'La date de début ne peut pas être postérieure à la date de fin.'
  return ''
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return <div>
    <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="mt-1 break-words text-sm text-slate-900">{value || '—'}</dd>
  </div>
}

function DecimalInput({ id, value, onChange }: {
  id: string
  value: string | null
  onChange: (value: string | null) => void
}) {
  const [focusedValue, setFocusedValue] = useState<string | null>(null)
  const valid = value === null || normalizeProductQuantity(trimExtraDecimalZeros(value)) !== null
  const rounded = value !== null && valid && isDecimalRounded(value)
  const displayValue = value === null ? '' : valid ? formatDecimal(value) : value

  return <>
    <input id={id} inputMode="decimal" value={focusedValue ?? displayValue}
      title={rounded ? `Valeur exacte : ${value}` : undefined}
      aria-describedby={rounded ? `${id}-rounding` : undefined}
      onFocus={() => setFocusedValue(rounded ? value : displayValue)}
      onBlur={() => setFocusedValue(null)}
      onChange={event => {
        setFocusedValue(event.target.value)
        onChange(event.target.value || null)
      }} />
    {rounded && <p id={`${id}-rounding`} className="mt-1 text-xs text-slate-600">Valeur arrondie hors du champ. Sélectionnez-le pour voir la valeur exacte.</p>}
  </>
}

function OfferContent({ dialog, title, busy, onClose, returnFocus, children }: {
  dialog: boolean
  title: string
  busy: boolean
  onClose: () => void
  returnFocus: { current: HTMLElement | null }
  children: ReactNode
}) {
  return dialog
    ? <ActionDialog className="supplier-offer-dialog" title={title} busy={busy} onClose={onClose} returnFocus={returnFocus}>{children}</ActionDialog>
    : <>{children}</>
}

export default function SupplierProductsSection({
  supplier, user, onAuthFailure, onBusyChange, onPendingChangesChange,
}: Props) {
  const [items, setItems] = useState<SupplierProduct[] | null>(null)
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [reload, setReload] = useState(0)
  const [listError, setListError] = useState('')
  const [selected, setSelected] = useState<SupplierProductVersion | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [dialogMode, setDialogMode] = useState<'detail' | 'edit' | 'create' | null>(null)
  const [editorId, setEditorId] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [dirty, setDirty] = useState(false)
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [writeGuard, setWriteGuard] = useState<'conflict' | 'uncertain' | null>(null)
  const [freshVersion, setFreshVersion] = useState<SupplierProductVersion | null>(null)
  const [retryReady, setRetryReady] = useState(false)
  const [productSearch, setProductSearch] = useState('')
  const [productPage, setProductPage] = useState(1)
  const [products, setProducts] = useState<Product[] | null>(null)
  const [productCount, setProductCount] = useState(0)
  const [productError, setProductError] = useState('')
  const [contextState, setContextState] = useState<{
    productId: string
    value?: ProductContext
    error?: string
  } | null>(null)
  const detailSequence = useRef(0)
  const returnFocus = useRef<HTMLElement | null>(null)
  const detailSession = useRef<{ active: boolean }>({ active: true })
  const isAdmin = user.role === 'Admin'
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const pending = Boolean((draft && dirty) || writeGuard)
  const context = draft?.product_id && contextState?.productId === draft.product_id
    ? contextState.value ?? null
    : null
  const contextError = draft?.product_id && contextState?.productId === draft.product_id
    ? contextState.error ?? ''
    : ''
  const contextLoading = Boolean(draft?.product_id && contextState?.productId !== draft.product_id)

  useEffect(() => {
    onPendingChangesChange(pending)
  }, [pending, onPendingChangesChange])

  useEffect(() => () => onPendingChangesChange(false), [onPendingChangesChange])

  useEffect(() => {
    const session = { active: true }
    detailSession.current = session
    return () => { session.active = false }
  }, [supplier.supplier_id])

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      void listSupplierProducts(supplier.supplier_id, page, pageSize, search.trim()).then(result => {
        if (!active) return
        setItems(result.items)
        setTotalCount(result.total_count)
        setListError('')
        if (result.items.length === 0 && result.page > 1 &&
            (result.page - 1) * result.page_size >= result.total_count)
          setPage(Math.max(1, result.page - 1))
      }).catch(error => {
        if (!active) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setListError(readableError(error))
      })
    }, search ? 220 : 0)
    return () => {
      window.clearTimeout(timer)
      active = false
    }
  }, [supplier.supplier_id, page, search, reload, onAuthFailure])

  useEffect(() => {
    if (editorId !== 'new' || !supplier.is_active) return
    let active = true
    const timer = window.setTimeout(() => {
      setProducts(null)
      void listProducts(productPage, 30, {
        search: productSearch.trim(), productTypeCode: '', productCategoryId: '', isActive: 'true',
      }).then(result => {
        if (!active) return
        setProducts(result.items)
        setProductCount(result.total_count)
        setProductError('')
      }).catch(error => {
        if (!active) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setProductError(readableError(error))
      })
    }, productSearch ? 220 : 0)
    return () => {
      window.clearTimeout(timer)
      active = false
    }
  }, [editorId, productSearch, productPage, supplier.is_active, onAuthFailure])

  useEffect(() => {
    if (!editorId || !draft?.product_id) return
    const productId = draft.product_id
    let active = true
    void Promise.all([
      getProduct(productId),
      listProductReferences(),
      listProductUnitConversions(productId),
      listProductPackagings(productId),
    ]).then(([version, references, conversions, packagings]) => {
      if (!active) return
      setContextState({
        productId,
        value: {
          product: version.product,
          units: references.units,
          conversions,
          packagings,
        },
      })
    }).catch(error => {
      if (!active) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setContextState({ productId, error: readableError(error) })
    })
    return () => { active = false }
  }, [editorId, draft?.product_id, onAuthFailure])

  const unitChoices = useMemo(() => {
    if (!context) return []
    const ids = new Set([
      context.product.base_unit_of_measure_id,
      ...context.conversions.filter(item => item.is_active).map(item => item.unit_of_measure_id),
    ])
    return context.units.filter(unit => unit.is_active && ids.has(unit.unit_of_measure_id))
  }, [context])

  const packageChoices = useMemo(() => {
    if (!context) return []
    const activeConversionIds = new Set(context.conversions
      .filter(item => item.is_active && context.units.some(unit =>
        unit.unit_of_measure_id === item.unit_of_measure_id && unit.is_active))
      .map(item => item.product_unit_conversion_id))
    return context.packagings.filter(item => item.is_active && activeConversionIds.has(item.product_unit_conversion_id))
  }, [context])

  const loadList = () => setReload(value => value + 1)

  const loadDetail = async (item: SupplierProduct) => {
    const session = detailSession.current
    const requestId = ++detailSequence.current
    const isCurrent = () => session.active && session === detailSession.current &&
      requestId === detailSequence.current
    setDialogMode('detail')
    setSelected(null)
    setDetailLoading(true)
    setFormError('')
    try {
      const version = await getSupplierProduct(supplier.supplier_id, item.supplier_product_id)
      if (!isCurrent()) return
      setSelected(version)
    } catch (error) {
      if (!isCurrent()) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      if (isCurrent()) setDetailLoading(false)
    }
  }

  const loadForEdit = async (item: SupplierProduct) => {
    const session = detailSession.current
    const requestId = ++detailSequence.current
    const isCurrent = () => session.active && session === detailSession.current &&
      requestId === detailSequence.current
    setDialogMode('edit')
    setSelected(null)
    setDetailLoading(true)
    setFormError('')
    try {
      const version = await getSupplierProduct(supplier.supplier_id, item.supplier_product_id)
      if (!isCurrent()) return
      setSelected(version)
      setEditorId(item.supplier_product_id)
      setDraft(draftFrom(version.supplier_product))
      setDirty(false)
      setFormError('')
      setWriteGuard(null)
      setFreshVersion(null)
      setRetryReady(false)
    } catch (error) {
      if (!isCurrent()) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      if (isCurrent()) setDetailLoading(false)
    }
  }

  const openNew = () => {
    ++detailSequence.current
    setDialogMode('create')
    setSelected(null)
    setEditorId('new')
    setDraft({ ...blankDraft })
    setDirty(false)
    setFormError('')
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
    setProductSearch('')
    setProductPage(1)
    setProducts(null)
    setProductError('')
  }

  const openEdit = () => {
    if (!selected || !selected.supplier_product.is_active || !supplier.is_active) return
    ++detailSequence.current
    if (dialogMode !== null) setDialogMode('edit')
    setEditorId(selected.supplier_product.supplier_product_id)
    setDraft(draftFrom(selected.supplier_product))
    setDirty(false)
    setFormError('')
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
  }

  const changeDraft = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft(current => current ? { ...current, [key]: value } : current)
    setDirty(true)
    setFormError('')
  }

  const cancelEditor = () => {
    if ((dirty || writeGuard) && !window.confirm('Abandonner le brouillon de l’offre non enregistrée ?')) return
    ++detailSequence.current
    setEditorId(null)
    setDraft(null)
    setDirty(false)
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
    setFormError('')
    if (dialogMode !== null) {
      setDialogMode(null)
      setSelected(null)
    }
  }

  const closeOfferDialog = () => {
    if (editorId !== null) {
      cancelEditor()
      return
    }
    ++detailSequence.current
    setDetailLoading(false)
    setDialogMode(null)
    setSelected(null)
    setFormError('')
  }

  const rereadAfterWrite = async () => {
    if (!draft || !editorId) return
    try {
      if (editorId === 'new') {
        const pageResult = await listSupplierProducts(supplier.supplier_id, 1, pageSize, draft.supplier_product_code)
        setItems(pageResult.items)
        setTotalCount(pageResult.total_count)
        setPage(1)
        const alreadyPresent = pageResult.items.some(item =>
          item.supplier_product_code.toLocaleLowerCase() === draft.supplier_product_code.toLocaleLowerCase())
        setRetryReady(!alreadyPresent)
        setFormError(alreadyPresent
          ? 'Une offre porte déjà cette référence dans la liste relue. Vérifiez-la avant de fermer ce brouillon ; une nouvelle création n’est pas proposée.'
          : 'La liste a été relue sans cette référence. Vérifiez le résultat avant d’autoriser une nouvelle tentative manuelle.')
        return
      }
      const version = await getSupplierProduct(supplier.supplier_id, editorId)
      setFreshVersion(version)
      setRetryReady(version.etag !== null)
      setFormError('La version serveur a été relue. Comparez-la à votre brouillon avant toute nouvelle tentative.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(`Impossible de vérifier le résultat : ${readableError(error)}`)
    }
  }

  const approveRetry = () => {
    if (!retryReady || !window.confirm(
      'Avez-vous relu les données serveur et vérifié si la mutation a déjà abouti ? Autoriser une nouvelle tentative manuelle ?',
    )) return
    if (editorId !== 'new' && freshVersion) setSelected(freshVersion)
    setWriteGuard(null)
    setRetryReady(false)
    setFormError('')
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!draft || !editorId || writeGuard || busy) return
    const submittedDraft: Draft = {
      ...draft,
      unit_price: draft.unit_price === null ? null : trimExtraDecimalZeros(draft.unit_price),
      minimum_order_quantity: draft.minimum_order_quantity === null ? null : trimExtraDecimalZeros(draft.minimum_order_quantity),
    }
    const validation = validate(submittedDraft)
    if (validation) {
      setFormError(validation)
      return
    }
    if (editorId !== 'new' && !selected?.etag) {
      setFormError('Sauvegarde bloquée : l’ETag fort de cette offre n’est pas accessible.')
      return
    }
    setBusy(true)
    onBusyChange(true)
    setFormError('')
    try {
      const version = editorId === 'new'
        ? await createSupplierProduct(supplier.supplier_id, submittedDraft, user.id)
        : await updateSupplierProduct(supplier.supplier_id, editorId, writeFields(submittedDraft), selected!.etag!, user.id)
      setSelected(dialogMode === 'create' ? null : version)
      setEditorId(null)
      if (dialogMode === 'edit') setDialogMode('detail')
      else if (dialogMode === 'create') setDialogMode(null)
      setDraft(null)
      setDirty(false)
      setWriteGuard(null)
      setFreshVersion(null)
      setRetryReady(false)
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
      if (error instanceof ApiError && (error.status === 412 || error.status === 428))
        setWriteGuard('conflict')
      else if (isUncertain(error))
        setWriteGuard('uncertain')
      setRetryReady(false)
    } finally {
      setBusy(false)
      onBusyChange(false)
    }
  }

  const selectedProduct = context?.product
  const selectedPackage = packageChoices.find(item => item.product_packaging_id === draft?.product_packaging_id)
  const formDisabled = busy || !isAdmin || !supplier.is_active || writeGuard !== null ||
    contextLoading || !draft?.product_id || !context || !context.product.is_active ||
    (editorId !== 'new' && !selected?.etag)

  return <article className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-bold text-slate-800">Références fournisseur</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Une offre relie une référence fournisseur à un produit. Le prix est indiqué par unité d’achat ; il ne crée ni commande ni mouvement de stock.
        </p>
      </div>
      {isAdmin && supplier.is_active && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white disabled:opacity-50" onClick={event => {
        returnFocus.current = event.currentTarget
        openNew()
      }} disabled={editorId !== null}>
        Ajouter une référence
      </button>}
    </div>

    {listError && <div role="alert" className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{listError}</p><button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={loadList}>Relire les références</button>
    </div>}
    <div className="mt-4">
      <label htmlFor="supplier-products-search" className="mb-1 block text-sm font-semibold text-slate-700">Rechercher une référence</label>
      <input id="supplier-products-search" type="search" maxLength={100} value={search}
        onChange={event => { setSearch(event.target.value); setPage(1) }}
        placeholder="Référence fournisseur, code ou nom du produit" />
    </div>

    {items === null && !listError && <p role="status" className="mt-4">Chargement des références fournisseur…</p>}
    {items !== null && items.length === 0 && <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
      {search.trim() ? 'Aucun résultat pour cette recherche.' : 'Aucune référence fournisseur enregistrée.'}
    </div>}
    {items && items.length > 0 && <>
      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200" role="region" aria-label="Références fournisseur, défilement horizontal disponible" tabIndex={0}>
        <table className="min-w-[760px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr>
            <th scope="col" className="px-3 py-3">Produit</th>
            <th scope="col" className="px-3 py-3">Référence fournisseur</th>
            <th scope="col" className="px-3 py-3">Unité d’achat</th>
            <th scope="col" className="px-3 py-3">Prix indicatif / unité</th>
            <th scope="col" className="px-3 py-3">État</th>
            <th scope="col" className="px-3 py-3">Actions</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-200">{items.map(item => <tr key={item.supplier_product_id} className="hover:bg-blue-50">
            <td className="px-3 py-3"><span className="font-mono text-xs">{item.product_code}</span><span className="block font-semibold">{item.product_name}</span></td>
            <td className="px-3 py-3 font-mono">{item.supplier_product_code}</td>
            <td className="px-3 py-3">{item.purchase_unit_name}{item.packaging_name ? <span className="block text-xs text-slate-600">{item.packaging_name}</span> : null}</td>
            <td className="px-3 py-3" title={item.unit_price !== null && isDecimalRounded(item.unit_price) ? `Prix exact : ${item.unit_price} ${item.currency_code}` : undefined}>{item.unit_price === null ? 'Non renseigné' : `${isDecimalRounded(item.unit_price) ? '≈ ' : ''}${formatDecimal(item.unit_price)} ${item.currency_code} / ${item.purchase_unit_code}`}</td>
            <td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-bold ${item.is_active ? 'bg-green-100 text-green-900' : 'bg-slate-200 text-slate-700'}`}>{item.is_active ? 'Actif' : 'Inactif'}</span>{item.is_preferred && <span className="ml-1 rounded-full bg-blue-100 px-2 py-1 text-xs font-bold text-blue-900">Préféré</span>}</td>
            <td className="px-3 py-3">
              <div className="supplier-offer-actions">
                <button type="button" disabled={editorId !== null} className="supplier-offer-actions__button supplier-offer-actions__button--detail" onClick={event => { returnFocus.current = event.currentTarget; void loadDetail(item) }}>
                  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                  Détail
                </button>
                {isAdmin && item.is_active && supplier.is_active && <button type="button" className="supplier-offer-actions__button supplier-offer-actions__button--edit" disabled={editorId !== null} onClick={event => { returnFocus.current = event.currentTarget; void loadForEdit(item) }}>
                  <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" /></svg>
                  Modifier
                </button>}
              </div>
            </td>
          </tr>)}</tbody>
        </table>
      </div>
      {items.some(item => item.unit_price !== null && isDecimalRounded(item.unit_price)) &&
        <p className="mt-2 text-sm text-slate-600">≈ : prix arrondi à l’affichage ; le détail conserve le prix exact.</p>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{totalCount} référence(s) · page {page} sur {totalPages}</p>
        <div className="flex gap-2">
          <button type="button" className="rounded-lg border border-slate-500 px-3 py-2 font-semibold disabled:opacity-50" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Page précédente</button>
          <button type="button" className="rounded-lg border border-slate-500 px-3 py-2 font-semibold disabled:opacity-50" disabled={page >= totalPages} onClick={() => setPage(value => value + 1)}>Page suivante</button>
        </div>
      </div>
    </>}

    <OfferContent dialog={dialogMode !== null} title={dialogMode === 'create' ? 'Nouvelle référence fournisseur' : dialogMode === 'edit' ? 'Modifier la référence fournisseur' : 'Détail de l’offre'} busy={busy} onClose={closeOfferDialog} returnFocus={returnFocus}>
    {detailLoading && <p role="status" className="mt-4">Chargement du détail…</p>}
    {dialogMode !== null && !detailLoading && !editorId && formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
    {selected && editorId === null && <section className="supplier-offer-detail" aria-labelledby="supplier-product-detail-heading">
      <div className="supplier-offer-detail__summary">
        <div>
          <span className="supplier-offer-detail__eyebrow">Référence fournisseur</span>
          <h3 id="supplier-product-detail-heading" aria-label={`Détail de l’offre · ${selected.supplier_product.supplier_product_code}`}>{selected.supplier_product.supplier_product_code}</h3>
          <p className="supplier-offer-detail__product">{selected.supplier_product.product_name}</p>
          <p className="supplier-offer-detail__code">{selected.supplier_product.product_code}</p>
        </div>
        {isAdmin && supplier.is_active && selected.supplier_product.is_active && <button type="button" className="supplier-offer-detail__edit" onClick={openEdit}>Modifier</button>}
      </div>
      <dl className="supplier-offer-detail__fields">
        <Detail label="Unité d’achat" value={`${selected.supplier_product.purchase_unit_name} (${selected.supplier_product.purchase_unit_code})`} />
        <Detail label="Conditionnement" value={selected.supplier_product.packaging_name ? `${selected.supplier_product.packaging_name} (${selected.supplier_product.packaging_code})` : 'Aucun'} />
        <Detail label="Prix par unité d’achat" value={selected.supplier_product.unit_price === null ? null : `${selected.supplier_product.unit_price} ${selected.supplier_product.currency_code}`} />
        <Detail label="Quantité minimale d’achat" value={selected.supplier_product.minimum_order_quantity === null ? null : `${selected.supplier_product.minimum_order_quantity} ${selected.supplier_product.purchase_unit_code}`} />
        <Detail label="Délai standard" value={selected.supplier_product.standard_lead_time_days === null ? null : `${selected.supplier_product.standard_lead_time_days} jour(s)`} />
        <Detail label="Validité" value={selected.supplier_product.valid_from || selected.supplier_product.valid_to ? `${selected.supplier_product.valid_from || '—'} → ${selected.supplier_product.valid_to || '—'}` : null} />
        <Detail label="État" value={selected.supplier_product.is_active ? 'Actif' : 'Inactif'} />
        <Detail label="Préféré" value={selected.supplier_product.is_preferred ? 'Oui (contrôlé par le serveur)' : 'Non'} />
        <Detail label="Créé le (UTC)" value={selected.supplier_product.created_at_utc} />
        <Detail label="Créé par" value={selected.supplier_product.created_by_user_id} />
        <Detail label="Modifié le (UTC)" value={selected.supplier_product.updated_at_utc} />
        <Detail label="Modifié par" value={selected.supplier_product.updated_by_user_id} />
      </dl>
    </section>}

    {editorId && draft && <form className="supplier-offer-form" onSubmit={submit} noValidate>
      {dialogMode === null && <h3 className="supplier-offer-form__title">{editorId === 'new' ? 'Nouvelle référence fournisseur' : 'Modifier la référence fournisseur'}</h3>}
      {editorId === 'new' ? <>
        <div>
          <label htmlFor="supplier-product-product-search" className="mb-1 block text-sm font-semibold text-slate-700">Rechercher un produit actif</label>
          <input id="supplier-product-product-search" type="search" value={productSearch}
            onChange={event => { setProductSearch(event.target.value); setProductPage(1); setProducts(null) }}
            placeholder="Code ou nom du produit" />
          {productError && <p role="alert" className="mt-2 text-sm text-red-800">{productError}</p>}
          {products === null && !productError && <p role="status" className="mt-2 text-sm">Chargement des produits…</p>}
          {products && products.length === 0 && <p className="mt-2 text-sm text-slate-600">Aucun produit actif trouvé.</p>}
          {products && products.length > 0 && <div className="mt-2 flex flex-wrap items-end gap-3">
            <div className="min-w-[16rem] flex-1">
              <label htmlFor="supplier-product-product" className="mb-1 block text-sm font-semibold text-slate-700">Produit</label>
              <select id="supplier-product-product" value={draft.product_id} onChange={event => {
                const product = products.find(item => item.product_id === event.target.value)
                changeDraft('product_id', event.target.value)
                changeDraft('purchase_unit_of_measure_id', product?.base_unit_of_measure_id ?? '')
                changeDraft('product_packaging_id', null)
              }}>
                <option value="">Sélectionner un produit</option>
                {products.map(product => <option key={product.product_id} value={product.product_id}>{product.product_code} · {product.name}</option>)}
              </select>
            </div>
            {productCount > 30 && <div className="flex gap-2">
              <button type="button" className="rounded border border-slate-500 px-3 py-2 disabled:opacity-50" disabled={productPage <= 1} onClick={() => { setProductPage(value => value - 1); setProducts(null) }}>Produits précédents</button>
              <button type="button" className="rounded border border-slate-500 px-3 py-2 disabled:opacity-50" disabled={productPage * 30 >= productCount} onClick={() => { setProductPage(value => value + 1); setProducts(null) }}>Produits suivants</button>
            </div>}
          </div>}
        </div>
      </> : <div className="supplier-offer-form__product">
        <span className="supplier-offer-form__eyebrow">Produit associé · non modifiable</span>
        <strong>{selected?.supplier_product.product_name}</strong>
        <span className="supplier-offer-form__product-code">{selected?.supplier_product.product_code}</span>
      </div>}

      {draft.product_id && <div className="supplier-offer-form__content">
        {contextLoading && <p role="status">Chargement des unités et conditionnements du produit…</p>}
        {contextError && <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-red-900">{contextError}</p>}
        {selectedProduct && <p className="supplier-offer-form__unit-note">
          Unité de base : <strong>{selectedProduct.base_unit_name} ({selectedProduct.base_unit_code})</strong>.
          Une unité alternative n’est proposée que si une conversion active existe pour ce produit.
        </p>}
        <section className="supplier-offer-form__section" aria-labelledby="supplier-offer-reference-heading">
          <h3 id="supplier-offer-reference-heading">Référence et unité d’achat</h3>
          <div className="supplier-offer-form__grid">
          <div>
            <label htmlFor="supplier-product-code" className="mb-1 block text-sm font-semibold text-slate-700">Référence produit chez le fournisseur (obligatoire)</label>
            <input id="supplier-product-code" maxLength={100} required value={draft.supplier_product_code}
              onChange={event => changeDraft('supplier_product_code', event.target.value)} />
          </div>
          <div>
            <label htmlFor="supplier-product-packaging" className="mb-1 block text-sm font-semibold text-slate-700">Conditionnement (facultatif)</label>
            <select id="supplier-product-packaging" value={draft.product_packaging_id ?? ''}
              disabled={!context || contextLoading}
              onChange={event => {
                const selectedPackage = packageChoices.find(item => item.product_packaging_id === event.target.value)
                changeDraft('product_packaging_id', selectedPackage?.product_packaging_id ?? null)
                if (selectedPackage) changeDraft('purchase_unit_of_measure_id', selectedPackage.unit_of_measure_id)
              }}>
              <option value="">Sans conditionnement</option>
              {packageChoices.map(item => <option key={item.product_packaging_id} value={item.product_packaging_id}>{item.package_code} · {item.name} ({item.unit_code})</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="supplier-product-unit" className="mb-1 block text-sm font-semibold text-slate-700">Unité d’achat (obligatoire)</label>
            <select id="supplier-product-unit" value={draft.purchase_unit_of_measure_id}
              disabled={!context || contextLoading || selectedPackage !== undefined}
              onChange={event => changeDraft('purchase_unit_of_measure_id', event.target.value)}>
              <option value="">Sélectionner une unité</option>
              {unitChoices.map(unit => <option key={unit.unit_of_measure_id} value={unit.unit_of_measure_id}>{unit.code} · {unit.name}{unit.unit_of_measure_id === context?.product.base_unit_of_measure_id ? ' (unité de base)' : ''}</option>)}
            </select>
            <p className="mt-1 text-xs text-slate-600">Le prix et la quantité minimale sont exprimés dans cette unité. Avec un conditionnement, l’unité doit correspondre à sa conversion.</p>
          </div>
          </div>
        </section>
        <section className="supplier-offer-form__section" aria-labelledby="supplier-offer-terms-heading">
          <h3 id="supplier-offer-terms-heading">Conditions d’achat</h3>
          <div className="supplier-offer-form__grid">
          <div className="supplier-offer-form__price">
            <div>
              <label htmlFor="supplier-product-price" className="mb-1 block text-sm font-semibold text-slate-700">Prix unitaire (facultatif)</label>
              <DecimalInput id="supplier-product-price" value={draft.unit_price}
                onChange={value => changeDraft('unit_price', value)} />
            </div>
            <div>
              <label htmlFor="supplier-product-currency" className="mb-1 block text-sm font-semibold text-slate-700">Devise</label>
              <input id="supplier-product-currency" maxLength={3} value={draft.currency_code ?? ''}
                onChange={event => changeDraft('currency_code', event.target.value || null)} placeholder="EUR" />
            </div>
          </div>
          <div>
            <label htmlFor="supplier-product-minimum" className="mb-1 block text-sm font-semibold text-slate-700">Quantité minimale d’achat</label>
            <DecimalInput id="supplier-product-minimum" value={draft.minimum_order_quantity}
              onChange={value => changeDraft('minimum_order_quantity', value)} />
          </div>
          <div>
            <label htmlFor="supplier-product-lead-time" className="mb-1 block text-sm font-semibold text-slate-700">Délai standard (jours)</label>
            <input id="supplier-product-lead-time" inputMode="numeric" value={draft.standard_lead_time_days ?? ''}
              onChange={event => changeDraft('standard_lead_time_days', event.target.value || null)} />
          </div>
          </div>
        </section>
        <section className="supplier-offer-form__section" aria-labelledby="supplier-offer-validity-heading">
          <h3 id="supplier-offer-validity-heading">Période de validité</h3>
          <div className="supplier-offer-form__grid">
          <div>
            <label htmlFor="supplier-product-valid-from" className="mb-1 block text-sm font-semibold text-slate-700">Valide à partir du</label>
            <input id="supplier-product-valid-from" type="date" value={draft.valid_from ?? ''}
              onChange={event => changeDraft('valid_from', event.target.value || null)} />
          </div>
          <div>
            <label htmlFor="supplier-product-valid-to" className="mb-1 block text-sm font-semibold text-slate-700">Valide jusqu’au</label>
            <input id="supplier-product-valid-to" type="date" value={draft.valid_to ?? ''}
              onChange={event => changeDraft('valid_to', event.target.value || null)} />
          </div>
          </div>
        </section>
      </div>}

      <p className="supplier-offer-form__disclaimer">Le prix est par unité d’achat, jamais une commande. L’état actif, la préférence, les dates d’audit et l’auteur sont contrôlés par le serveur. La préférence fournisseur ne peut pas être gérée dans cette phase.</p>
      {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      {freshVersion && <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        Version serveur relue : {freshVersion.supplier_product.supplier_product_code}, ETag {freshVersion.etag || 'indisponible'}.
        Le brouillon courant est conservé ; comparez les valeurs avant toute tentative.
      </div>}
      {writeGuard && <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900" onClick={() => void rereadAfterWrite()}>
          Relire sans renvoyer la mutation
        </button>
        {retryReady && <button type="button" className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white" onClick={approveRetry}>
          J’ai vérifié, autoriser une nouvelle tentative
        </button>}
      </div>}
      {!isAdmin && <p role="status" className="text-sm text-amber-900">Votre rôle Admin n’est plus actif ; la sauvegarde est désactivée.</p>}
      {!supplier.is_active && <p role="status" className="text-sm text-amber-900">Ce fournisseur est inactif ; aucune offre active ne peut être modifiée ou créée.</p>}
      <div className="supplier-offer-form__actions">
        <button type="submit" disabled={formDisabled} className="rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Enregistrement…' : editorId === 'new' ? 'Créer la référence' : 'Enregistrer la référence'}</button>
        <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800" onClick={cancelEditor}>Annuler</button>
      </div>
    </form>}
    </OfferContent>
  </article>
}
