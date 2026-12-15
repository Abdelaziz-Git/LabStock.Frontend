import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  ApiError,
  compareProductQuantities,
  createProduct,
  getProduct,
  listProductReferences,
  listProducts,
  normalizeProductQuantity,
  updateProduct,
} from '../../services/api'
import type {
  Product,
  ProductCategoryReference,
  ProductFields,
  ProductReferences,
  User,
} from '../../services/api'
import ActionDialog from '../../components/ActionDialog'
import ProductCompositionSection from './ProductCompositionSection'
import ProductUnitsSection from './ProductUnitsSection'

type Props = {
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
  referenceVersion?: number
}

type ProductFilters = { search: string; productTypeCode: string; productCategoryId: string; isActive: string }
type ProductVersionState = Awaited<ReturnType<typeof getProduct>>
type CategoryOption = { item: ProductCategoryReference; depth: number }

const pageSize = 50
const emptyFilters: ProductFilters = { search: '', productTypeCode: '', productCategoryId: '', isActive: '' }
const emptyCategories: ProductCategoryReference[] = []

function blankProduct(): ProductFields {
  return {
    product_code: '',
    name: '',
    description: null,
    product_type_code: '',
    product_category_id: '',
    base_unit_of_measure_id: '',
    manufacturer_id: null,
    manufacturer_reference: null,
    minimum_stock_quantity: '0',
    maximum_stock_quantity: null,
    alert_threshold_quantity: null,
    shelf_life_days: null,
    storage_conditions: null,
    safety_data_sheet_uri: null,
    is_critical: false,
    requires_special_storage: false,
  }
}

function fieldsFromProduct(product: Product): ProductFields {
  return {
    product_code: product.product_code,
    name: product.name,
    description: product.description,
    product_type_code: product.product_type_code,
    product_category_id: product.product_category_id,
    base_unit_of_measure_id: product.base_unit_of_measure_id,
    manufacturer_id: product.manufacturer_id,
    manufacturer_reference: product.manufacturer_reference,
    minimum_stock_quantity: product.minimum_stock_quantity,
    maximum_stock_quantity: product.maximum_stock_quantity,
    alert_threshold_quantity: product.alert_threshold_quantity,
    shelf_life_days: product.shelf_life_days,
    storage_conditions: product.storage_conditions,
    safety_data_sheet_uri: product.safety_data_sheet_uri,
    is_critical: product.is_critical,
    requires_special_storage: product.requires_special_storage,
  }
}

function categoriesInTree(categories: ProductCategoryReference[]): CategoryOption[] {
  const sorted = [...categories].sort((a, b) => a.code.localeCompare(b.code))
  const children = new Map<string | null, ProductCategoryReference[]>()
  for (const category of sorted) {
    const siblings = children.get(category.parent_category_id) ?? []
    siblings.push(category)
    children.set(category.parent_category_id, siblings)
  }
  const result: CategoryOption[] = []
  const visited = new Set<string>()
  const visit = (category: ProductCategoryReference, depth: number) => {
    if (visited.has(category.product_category_id)) return
    visited.add(category.product_category_id)
    result.push({ item: category, depth })
    for (const child of children.get(category.product_category_id) ?? []) visit(child, depth + 1)
  }
  for (const root of children.get(null) ?? []) visit(root, 0)
  for (const category of sorted) visit(category, 0)
  return result
}

function categoryBreadcrumb(id: string, categories: ProductCategoryReference[]): string {
  const byId = new Map(categories.map(item => [item.product_category_id, item]))
  const parts: string[] = []
  const visited = new Set<string>()
  let current = byId.get(id)
  while (current && !visited.has(current.product_category_id)) {
    visited.add(current.product_category_id)
    parts.unshift(current.name)
    current = current.parent_category_id ? byId.get(current.parent_category_id) : undefined
  }
  return parts.join(' / ') || 'Catégorie inconnue'
}

function productCategoryLabel(
  id: string, name: string, code: string, categories: ProductCategoryReference[],
): string {
  const path = categoryBreadcrumb(id, categories)
  return path === 'Catégorie inconnue' ? `${name} (${code})` : path
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0) return 'Résultat incertain : le serveur n’a peut-être pas reçu ou terminé la demande. Aucune mutation ne sera rejouée automatiquement.'
  if (error.status === 412) return 'Cette fiche a été modifiée depuis sa lecture. Votre brouillon est conservé ; relisez la version serveur avant de décider.'
  if (error.status === 428) return 'Le serveur exige une nouvelle lecture avant la sauvegarde. Votre brouillon est conservé.'
  if (error.code === 'duplicate_product_code') return 'Ce code produit est déjà utilisé.'
  if (error.code === 'duplicate_manufacturer_reference') return 'Cette référence fabricant est déjà utilisée pour ce fabricant.'
  if (error.code === 'base_unit_immutable') return 'L’unité de base ne peut plus être modifiée après la création.'
  if (error.code.endsWith('_inactive')) return 'Une référence inactive ne peut pas être nouvellement affectée. Conservez l’association existante ou choisissez une référence active.'
  if (error.code === 'reference_conflict') return 'Une référence a changé pendant l’enregistrement. Relisez les référentiels et conservez votre brouillon.'
  if (error.code === 'validation_failed') return 'Certains champs sont invalides. Vérifiez les erreurs indiquées.'
  if (error.status >= 500) return 'Résultat incertain : le serveur a peut-être traité la demande. Aucune mutation ne sera rejouée automatiquement.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Le serveur a refusé cette action. Vérifiez votre rôle et la session.'
  return `La demande a été refusée (${error.code || error.status}).`
}

function optionalText(value: string): string | null {
  return value.trim() ? value : null
}

export default function CatalogueProducts({
  user, onAuthFailure, onBusyChange, onPendingChangesChange, referenceVersion = 0,
}: Props) {
  const [references, setReferences] = useState<ProductReferences | null>(null)
  const [referencesError, setReferencesError] = useState('')
  const [referencesReload, setReferencesReload] = useState(0)
  const [referencesLoadedKey, setReferencesLoadedKey] = useState<string | null>(null)
  const [filters, setFilters] = useState<ProductFilters>(emptyFilters)
  const [searchInput, setSearchInput] = useState('')
  const [page, setPage] = useState(1)
  const [listState, setListState] = useState<{ key: string; data?: { items: Product[]; total_count: number }; error?: string } | null>(null)
  const [reload, setReload] = useState(0)
  const [detail, setDetail] = useState<ProductVersionState | null>(null)
  const [editorId, setEditorId] = useState<string | null>(null)
  const [fields, setFields] = useState<ProductFields | null>(null)
  const [etag, setEtag] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [serverVersion, setServerVersion] = useState<ProductVersionState | null>(null)
  const [uncertainCreate, setUncertainCreate] = useState(false)
  const [conflictLocked, setConflictLocked] = useState(false)
  const [checkingCreate, setCheckingCreate] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const [unitManagementPending, setUnitManagementPending] = useState(false)
  const [compositionPending, setCompositionPending] = useState(false)
  const sequence = useRef(0)
  const detailSequence = useRef(0)
  const returnFocus = useRef<HTMLElement | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const isAdmin = user.role === 'Admin'
  const referenceRequestKey = `${referenceVersion}:${referencesReload}`
  const referencesLoading = referencesLoadedKey !== referenceRequestKey
  const categories = references?.categories ?? emptyCategories
  const categoryOptions = useMemo(() => categoriesInTree(categories), [categories])
  const queryKey = JSON.stringify([page, pageSize, filters, reload])
  const activeListState = listState?.key === queryKey ? listState : null
  const listLoading = activeListState === null
  const listError = activeListState?.error ?? ''
  const result = activeListState?.data ?? null

  useEffect(() => {
    let active = true
    const requestKey = `${referenceVersion}:${referencesReload}`
    void listProductReferences().then(value => {
      if (!active) return
      setReferences(value)
      setReferencesError('')
    }).catch(error => {
      if (!active) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setReferencesError(readableError(error))
    }).finally(() => {
      if (active) setReferencesLoadedKey(requestKey)
    })
    return () => { active = false }
  }, [onAuthFailure, referenceVersion, referencesReload])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters(current => current.search === searchInput ? current : { ...current, search: searchInput })
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let active = true
    const requestId = ++sequence.current
    const key = JSON.stringify([page, pageSize, filters, reload])
    void listProducts(page, pageSize, filters).then(value => {
      if (!active || requestId !== sequence.current) return
      setListState({ key, data: { items: value.items, total_count: value.total_count } })
    }).catch(error => {
      if (!active || requestId !== sequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setListState({ key, error: readableError(error) })
    })
    return () => { active = false }
  }, [page, filters, reload, onAuthFailure])

  useEffect(() => {
    onPendingChangesChange(Boolean(fields && dirty) || unitManagementPending || compositionPending)
  }, [fields, dirty, unitManagementPending, compositionPending, onPendingChangesChange])

  const changeFilter = (key: keyof Omit<ProductFilters, 'search'>, value: string) => {
    setFilters(current => ({ ...current, [key]: value }))
    setPage(1)
  }

  const loadDetail = async (id: string) => {
    const requestId = ++detailSequence.current
    setDetailLoading(true)
    setFormError('')
    setFieldErrors({})
    try {
      const current = await getProduct(id)
      if (requestId !== detailSequence.current) return
      setDetail(current)
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setServerVersion(null)
      setUncertainCreate(false)
    } catch (error) {
      if (requestId !== detailSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      if (requestId === detailSequence.current) setDetailLoading(false)
    }
  }

  const openNew = (event: MouseEvent<HTMLButtonElement>) => {
    returnFocus.current = event.currentTarget
    detailSequence.current++
    setDetailLoading(false)
    setDetail(null)
    setEditorId('new')
    setFields(blankProduct())
    setEtag(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainCreate(false)
    setConflictLocked(false)
    setNotice('')
  }

  const openEdit = () => {
    if (!detail) return
    if ((unitManagementPending || compositionPending) &&
      !window.confirm('Abandonner un brouillon non enregistré du catalogue ?')) return
    detailSequence.current++
    setDetailLoading(false)
    setEditorId(detail.product.product_id)
    setFields(fieldsFromProduct(detail.product))
    setEtag(detail.etag)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainCreate(false)
    setConflictLocked(false)
  }

  const closeEditor = () => {
    if (dirty && !window.confirm('Abandonner le brouillon non enregistré ?')) return
    setEditorId(null)
    setFields(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainCreate(false)
    if (detail) void loadDetail(detail.product.product_id)
  }

  const updateField = <K extends keyof ProductFields>(key: K, value: ProductFields[K]) => {
    setFields(current => current ? { ...current, [key]: value } : current)
    setDirty(true)
    setFormError('')
    setFieldErrors({})
  }

  const quantityError = (value: string | null, required: boolean): string => {
    if (value === null || value === '') return required ? 'Ce seuil est obligatoire.' : ''
    return normalizeProductQuantity(value) === null ? 'Saisissez une quantité de 0 à 999999999999999,9999, avec une virgule ou un point décimal et au plus 4 décimales.' : ''
  }

  const validateFields = (value: ProductFields): string => {
    if (!value.product_code.trim() || value.product_code.length > 48 || value.product_code.trim() !== value.product_code) return 'Le code est obligatoire, limité à 48 caractères et sans espaces périphériques.'
    if (!value.name.trim() || value.name.length > 240 || value.name.trim() !== value.name) return 'Le nom est obligatoire, limité à 240 caractères et sans espaces périphériques.'
    if (value.description && (value.description.length > 1000 || value.description.trim() !== value.description)) return 'La description est limitée à 1000 caractères et sans espaces périphériques.'
    if (!value.product_type_code || !value.product_category_id || !value.base_unit_of_measure_id) return 'Sélectionnez un type, une catégorie et une unité de base.'
    if (quantityError(value.minimum_stock_quantity, true)) return quantityError(value.minimum_stock_quantity, true)
    if (quantityError(value.maximum_stock_quantity, false)) return quantityError(value.maximum_stock_quantity, false)
    if (quantityError(value.alert_threshold_quantity, false)) return quantityError(value.alert_threshold_quantity, false)
    const minimum = normalizeProductQuantity(value.minimum_stock_quantity)
    const maximum = value.maximum_stock_quantity === null ? null : normalizeProductQuantity(value.maximum_stock_quantity)
    if (minimum !== null && maximum !== null && compareProductQuantities(maximum, minimum) < 0) return 'Le seuil maximum doit être supérieur ou égal au minimum.'
    if (value.shelf_life_days !== null && (!Number.isSafeInteger(value.shelf_life_days) || value.shelf_life_days <= 0 || value.shelf_life_days > 2147483647)) return 'La durée de conservation doit être un entier positif inférieur ou égal à 2147483647.'
    const limits: [string | null, number, string][] = [
      [value.manufacturer_reference, 100, 'La référence fabricant est limitée à 100 caractères.'],
      [value.storage_conditions, 500, 'Les conditions de conservation sont limitées à 500 caractères.'],
      [value.safety_data_sheet_uri, 1000, 'Le lien de sécurité est limité à 1000 caractères.'],
    ]
    for (const [text, limit, error] of limits) {
      if (text !== null && (text.length > limit || !text.trim() || text.trim() !== text)) return error
    }
    return ''
  }

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!fields || !editorId) return
    const validation = validateFields(fields)
    if (validation) {
      setFormError(validation)
      setFieldErrors({})
      return
    }
    if (editorId !== 'new' && !etag) {
      setFormError('Sauvegarde bloquée : l’ETag fort de cette fiche n’est pas accessible. Vérifiez l’exposition CORS de l’en-tête ETag.')
      return
    }
    const payload: ProductFields = {
      ...fields,
      description: optionalText(fields.description ?? ''),
      manufacturer_reference: optionalText(fields.manufacturer_reference ?? ''),
      storage_conditions: optionalText(fields.storage_conditions ?? ''),
      safety_data_sheet_uri: optionalText(fields.safety_data_sheet_uri ?? ''),
    }
    setBusy(true)
    onBusyChange(true)
    setFormError('')
    setFieldErrors({})
    setNotice('')
    try {
      const saved = editorId === 'new'
        ? await createProduct(payload, user.id)
        : await updateProduct(editorId, payload, etag!, user.id)
      setDetail(saved)
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setServerVersion(null)
      setUncertainCreate(false)
      setConflictLocked(false)
      setNotice(editorId === 'new' ? 'Produit créé.' : 'Modifications enregistrées.')
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
      setFieldErrors(error instanceof ApiError ? error.errors : {})
      setConflictLocked(error instanceof ApiError && (error.status === 412 || error.status === 428))
      setUncertainCreate(editorId === 'new' && error instanceof ApiError && (error.status === 0 || error.status >= 500))
    } finally {
      setBusy(false)
      onBusyChange(false)
    }
  }

  const rereadForConflict = async () => {
    if (!editorId || editorId === 'new') return
    try {
      const current = await getProduct(editorId)
      setServerVersion(current)
      setFormError('Version serveur relue. Votre brouillon est conservé.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    }
  }

  const replaceDraftWithServer = () => {
    if (!serverVersion || !window.confirm('Remplacer entièrement le brouillon par la version serveur relue ?')) return
    setDetail(serverVersion)
    setFields(fieldsFromProduct(serverVersion.product))
    setEtag(serverVersion.etag)
    setDirty(false)
    setServerVersion(null)
    setFormError('')
    setFieldErrors({})
    setConflictLocked(false)
  }

  const verifyUncertainCreate = async () => {
    if (!fields) return
    setCheckingCreate(true)
    try {
      const checked = await listProducts(1, pageSize, { ...emptyFilters, search: fields.product_code })
      const match = checked.items.find(item => item.product_code === fields.product_code)
      if (match) {
        setNotice(`Le code ${match.product_code} existe dans le catalogue. Le formulaire n’a pas été renvoyé.`)
      } else {
        setNotice(`Aucune fiche portant exactement le code ${fields.product_code} n’a été trouvée dans cette lecture. Le brouillon est conservé ; vérifiez à nouveau avant toute nouvelle tentative.`)
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      setCheckingCreate(false)
    }
  }

  const showList = () => {
    if ((dirty || unitManagementPending || compositionPending) &&
      !window.confirm('Abandonner le brouillon non enregistré et revenir à la liste ?')) return
    detailSequence.current++
    setDetail(null)
    setEditorId(null)
    setFields(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setServerVersion(null)
    setUncertainCreate(false)
    setNotice('')
  }

  const activeTypes = references?.types.filter(item => item.is_active) ?? []
  const activeCategories = categories.filter(item => item.is_active)
  const activeUnits = references?.units.filter(item => item.is_active) ?? []
  const activeManufacturers = references?.manufacturers.filter(item => item.is_active) ?? []
  const currentCategory = fields?.product_category_id ? categories.find(item => item.product_category_id === fields.product_category_id) : undefined
  const currentType = fields?.product_type_code ? references?.types.find(item => item.product_type_code === fields.product_type_code) : undefined
  const currentUnit = fields?.base_unit_of_measure_id ? references?.units.find(item => item.unit_of_measure_id === fields.base_unit_of_measure_id) : undefined
  const currentManufacturer = fields?.manufacturer_id ? references?.manufacturers.find(item => item.manufacturer_id === fields.manufacturer_id) : undefined
  const canKeepReferences = Boolean(references &&
    (activeTypes.length > 0 || (editorId !== 'new' && currentType && !currentType.is_active)) &&
    (activeCategories.length > 0 || (editorId !== 'new' && currentCategory && !currentCategory.is_active)) &&
    (activeUnits.length > 0 || (editorId !== 'new' && currentUnit && !currentUnit.is_active)))
  const pageCount = result ? Math.max(1, Math.ceil(result.total_count / pageSize)) : 1

  const textField = (
    label: string, key: 'product_code' | 'name' | 'description' | 'manufacturer_reference' | 'storage_conditions' | 'safety_data_sheet_uri',
    maxLength: number, optional = false, multiline = false,
  ) => {
    const value = fields?.[key] ?? ''
    const controlId = `product-${key}`
    return <div key={key}>
      <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={controlId}>{label} {optional && <span className="font-normal text-slate-500">(facultatif)</span>}</label>
      {multiline
        ? <textarea id={controlId} maxLength={maxLength} value={value} onChange={event => updateField(key, optionalText(event.target.value) ?? '')} className="min-h-24 w-full rounded-lg border border-slate-500 bg-white px-3 py-2 text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700" />
        : <input id={controlId} maxLength={maxLength} value={value} onChange={event => updateField(key, event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2 text-slate-800" />}
      <p className="mt-1 text-xs text-slate-600">{maxLength} caractères maximum.</p>
    </div>
  }

  const quantityField = (label: string, key: 'minimum_stock_quantity' | 'maximum_stock_quantity' | 'alert_threshold_quantity', required = false) => {
    const value = fields?.[key] ?? ''
    const error = value ? quantityError(value, required) : required ? 'Ce seuil est obligatoire.' : ''
    return <div key={key}>
      <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`product-${key}`}>{label} {required ? '(obligatoire)' : '(facultatif)'}</label>
      <input id={`product-${key}`} type="text" inputMode="decimal" value={value} aria-invalid={Boolean(error)} onChange={event => {
        const next = event.target.value
        if (key === 'minimum_stock_quantity') updateField('minimum_stock_quantity', next)
        else updateField(key, next || null)
      }} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2 text-slate-800" />
      {error && <p className="mt-1 text-sm text-red-800">{error}</p>}
    </div>
  }

  return <section className="catalogue-page space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[.12em] text-blue-700">Catalogue</p>
        <h1 ref={heading} tabIndex={-1} className="mt-1 text-3xl font-bold text-slate-900">Produits</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">Consultez les fiches produits. La recherche, les filtres et la pagination sont traités par le serveur.</p>
      </div>
      {isAdmin && <button type="button" className="shrink-0 rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800" onClick={openNew}>Créer un produit</button>}
    </div>
    {notice && <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-green-900">{notice}</p>}
    {referencesLoading && <p role="status" className="rounded-lg bg-white p-4 text-slate-700">Chargement des référentiels…</p>}
    {referencesError && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{referencesError}</p><button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={() => setReferencesReload(value => value + 1)}>Réessayer le chargement des référentiels</button>
    </div>}

    <>
      <div className="grid gap-3 rounded-xl border border-slate-300 bg-white p-4 shadow-sm md:grid-cols-4">
        <div className="md:col-span-2">
          <label htmlFor="products-search" className="mb-1 block text-sm font-semibold text-slate-700">Recherche par code ou nom</label>
          <input id="products-search" type="search" maxLength={100} value={searchInput} onChange={event => setSearchInput(event.target.value)} placeholder="Code ou nom du produit" className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2" />
        </div>
        <div>
          <label htmlFor="products-type-filter" className="mb-1 block text-sm font-semibold text-slate-700">Type</label>
          <select id="products-type-filter" value={filters.productTypeCode} onChange={event => changeFilter('productTypeCode', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
            <option value="">Tous les types</option>
            {references?.types.map(item => <option key={item.product_type_code} value={item.product_type_code}>{item.name}{item.is_active ? '' : ' — inactive'}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="products-category-filter" className="mb-1 block text-sm font-semibold text-slate-700">Catégorie</label>
          <select id="products-category-filter" value={filters.productCategoryId} onChange={event => changeFilter('productCategoryId', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
            <option value="">Toutes les catégories</option>
            {categoryOptions.map(({ item, depth }) => <option key={item.product_category_id} value={item.product_category_id}>{'\u00a0\u00a0'.repeat(depth)}{depth ? '↳ ' : ''}{item.name}{item.is_active ? '' : ' — inactive'}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="products-state-filter" className="mb-1 block text-sm font-semibold text-slate-700">État</label>
          <select id="products-state-filter" value={filters.isActive} onChange={event => changeFilter('isActive', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
            <option value="">Tous les états</option><option value="true">Actif</option><option value="false">Inactif</option>
          </select>
        </div>
      </div>
      {referencesLoading && <p role="status" className="text-sm text-slate-600">Chargement des listes de filtres…</p>}
      {detailLoading && !detail && !editorId && <p role="status" className="rounded-lg bg-white p-3 text-slate-700">Chargement du détail du produit…</p>}
      {formError && !detail && !editorId && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      {listLoading && <p role="status" className="rounded-lg bg-white p-4 text-slate-700">Chargement des produits…</p>}
      {listError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{listError}</p>}
      {!listLoading && !listError && result && !result.total_count && <div className="rounded-xl border border-slate-300 bg-white p-8 text-center">
        <h2 className="text-lg font-bold text-slate-800">{filters.search || filters.productTypeCode || filters.productCategoryId || filters.isActive ? 'Aucun résultat' : 'Aucun produit'}</h2>
        <p className="mt-2 text-sm text-slate-600">{filters.search || filters.productTypeCode || filters.productCategoryId || filters.isActive ? 'Modifiez la recherche ou les filtres.' : 'Aucune fiche produit n’est encore disponible.'}</p>
      </div>}
      {!listLoading && result && result.items.length > 0 && <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white shadow-sm" role="region" aria-label="Liste des produits, défilement horizontal disponible" tabIndex={0}>
        <table className="min-w-[900px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr>
            <th scope="col" className="px-4 py-3">Code</th><th scope="col" className="px-4 py-3">Produit</th><th scope="col" className="px-4 py-3">Type</th><th scope="col" className="px-4 py-3">Catégorie</th><th scope="col" className="px-4 py-3">Unité</th><th scope="col" className="px-4 py-3">État</th><th scope="col" className="px-4 py-3">Action</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-200">{result.items.map(item => <tr key={item.product_id} className="hover:bg-blue-50">
            <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">{item.product_code}</td>
            <td className="px-4 py-3">{item.name}</td>
            <td className="px-4 py-3">{item.product_type_name}</td>
            <td className="px-4 py-3">{productCategoryLabel(item.product_category_id, item.product_category_name, item.product_category_code, categories)}</td>
            <td className="whitespace-nowrap px-4 py-3">{item.base_unit_code}</td>
            <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.is_active ? 'bg-green-100 text-green-900' : 'bg-slate-200 text-slate-700'}`}>{item.is_active ? 'Actif' : 'Inactif'}</span></td>
            <td className="px-4 py-3"><button type="button" className="catalogue-action-button rounded-md border border-blue-700 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50" onClick={event => {
              returnFocus.current = event.currentTarget
              void loadDetail(item.product_id)
            }}>Consulter</button></td>
          </tr>)}</tbody>
        </table>
      </div>}
      {result && result.total_count > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-300 bg-white p-3">
        <span className="text-sm text-slate-700">{result.total_count} fiche(s) — page {page} sur {pageCount}</span>
        <div className="flex gap-2">
          <button type="button" disabled={page <= 1 || listLoading} className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50" onClick={() => setPage(current => current - 1)}>Précédent</button>
          <button type="button" disabled={page >= pageCount || listLoading} className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50" onClick={() => setPage(current => current + 1)}>Suivant</button>
        </div>
      </div>}
      {(editorId && fields || detail) && <ActionDialog title={editorId ? editorId === 'new' ? 'Créer un produit' : 'Modifier la fiche produit' : detail!.product.name} busy={busy} onClose={editorId ? closeEditor : showList} returnFocus={returnFocus}>
        <div className="max-h-[calc(100dvh-8rem)] overflow-y-auto pr-1">
          {editorId && fields ? <div className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
      <form className="space-y-7" onSubmit={submit} noValidate>
        <fieldset className="grid min-w-0 gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
          <legend className="mb-1 px-2 text-lg font-bold text-slate-800 sm:col-span-2">Identification</legend>
          {textField('Code produit (obligatoire)', 'product_code', 48)}
          {textField('Nom (obligatoire)', 'name', 240)}
          <div className="sm:col-span-2">{textField('Description', 'description', 1000, true, true)}</div>
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="product-type">Type (obligatoire)</label>
            <select id="product-type" value={fields.product_type_code} onChange={event => updateField('product_type_code', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
              <option value="">Choisir un type</option>
              {activeTypes.map(item => <option key={item.product_type_code} value={item.product_type_code}>{item.name} ({item.product_type_code})</option>)}
              {currentType && !currentType.is_active && <option value={currentType.product_type_code}>{currentType.name} — inactive, association conservée</option>}
            </select>
            {!activeTypes.length && editorId === 'new' && <p className="mt-1 text-sm text-amber-800">Aucun type actif n’est disponible. Une nouvelle fiche ne peut pas être créée.</p>}
          </div>
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="product-category">Catégorie (obligatoire)</label>
            <select id="product-category" value={fields.product_category_id} onChange={event => updateField('product_category_id', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
              <option value="">Choisir une catégorie</option>
              {categoryOptions.filter(option => option.item.is_active).map(({ item, depth }) => <option key={item.product_category_id} value={item.product_category_id}>{'\u00a0\u00a0'.repeat(depth)}{depth ? '↳ ' : ''}{item.name} ({item.code})</option>)}
              {currentCategory && !currentCategory.is_active && <option value={currentCategory.product_category_id}>{categoryBreadcrumb(currentCategory.product_category_id, categories)} — inactive, association conservée</option>}
            </select>
            {!activeCategories.length && editorId === 'new' && <p className="mt-1 text-sm text-amber-800">Aucune catégorie active n’est disponible. Une nouvelle fiche ne peut pas être créée.</p>}
          </div>
        </fieldset>

        <fieldset className="grid min-w-0 gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
          <legend className="mb-1 px-2 text-lg font-bold text-slate-800 sm:col-span-2">Unité et seuils de catalogue</legend>
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="product-unit">Unité de base (obligatoire)</label>
            <select id="product-unit" value={fields.base_unit_of_measure_id} disabled={editorId !== 'new'} onChange={event => updateField('base_unit_of_measure_id', event.target.value)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2 disabled:bg-slate-100">
              <option value="">Choisir une unité</option>
              {activeUnits.map(item => <option key={item.unit_of_measure_id} value={item.unit_of_measure_id}>{item.name} ({item.code})</option>)}
              {currentUnit && !currentUnit.is_active && <option value={currentUnit.unit_of_measure_id}>{currentUnit.name} — inactive, association conservée</option>}
            </select>
            <p className="mt-1 text-sm text-slate-600">{editorId === 'new' ? 'Après la création, l’unité de base ne pourra plus être changée.' : 'L’unité de base ne peut plus être changée après la création.'}</p>
            {!activeUnits.length && editorId === 'new' && <p className="mt-1 text-sm text-amber-800">Aucune unité active n’est disponible. Une nouvelle fiche ne peut pas être créée.</p>}
          </div>
          <div className="sm:col-span-1">
            <p className="mb-2 text-sm font-semibold text-slate-700">Quantités</p>
            <p className="text-sm text-slate-600">Les seuils minimum, maximum et d’alerte sont des seuils de catalogue, pas le stock réel. Précision conservée jusqu’à 4 décimales.</p>
          </div>
          {quantityField('Seuil minimum', 'minimum_stock_quantity', true)}
          {quantityField('Seuil maximum', 'maximum_stock_quantity')}
          {quantityField('Seuil d’alerte', 'alert_threshold_quantity')}
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="product-shelf-life">Durée de conservation en jours (facultatif)</label>
            <input id="product-shelf-life" type="number" min="1" max="2147483647" step="1" value={fields.shelf_life_days ?? ''} onChange={event => updateField('shelf_life_days', event.target.value === '' ? null : Number(event.target.value))} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2" />
          </div>
        </fieldset>

        <fieldset className="grid min-w-0 gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
          <legend className="mb-1 px-2 text-lg font-bold text-slate-800 sm:col-span-2">Fabricant (facultatif)</legend>
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="product-manufacturer">Fabricant</label>
            <select id="product-manufacturer" value={fields.manufacturer_id ?? ''} onChange={event => updateField('manufacturer_id', event.target.value || null)} className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2">
              <option value="">Aucun fabricant</option>
              {activeManufacturers.map(item => <option key={item.manufacturer_id} value={item.manufacturer_id}>{item.name}</option>)}
              {currentManufacturer && !currentManufacturer.is_active && <option value={currentManufacturer.manufacturer_id}>{currentManufacturer.name} — inactive, association conservée</option>}
            </select>
            {references && references.manufacturers.length === 0 && <p className="mt-1 text-sm text-slate-600">Aucun fabricant référencé. Le produit peut être créé sans fabricant.</p>}
          </div>
          <div>{textField('Référence fabricant', 'manufacturer_reference', 100, true)}</div>
        </fieldset>

        <fieldset className="grid min-w-0 gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
          <legend className="mb-1 px-2 text-lg font-bold text-slate-800 sm:col-span-2">Conservation et sécurité</legend>
          <div>{textField('Conditions de conservation', 'storage_conditions', 500, true, true)}</div>
          <div>{textField('Lien vers la fiche de sécurité', 'safety_data_sheet_uri', 1000, true)}</div>
          <label className="flex items-center gap-3 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={fields.is_critical} onChange={event => updateField('is_critical', event.target.checked)} className="h-5 w-5 accent-blue-700" />
            Produit critique
          </label>
          <label className="flex items-center gap-3 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={fields.requires_special_storage} onChange={event => updateField('requires_special_storage', event.target.checked)} className="h-5 w-5 accent-blue-700" />
            Stockage particulier requis
          </label>
        </fieldset>

        {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
        {Object.keys(fieldErrors).length > 0 && <ul className="list-inside list-disc text-sm text-red-900">
          {Object.entries(fieldErrors).map(([key, messages]) => <li key={key}>{key.replaceAll('_', ' ')} : {messages.join(', ')}</li>)}
        </ul>}
        {serverVersion && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p>Version serveur relue : « {serverVersion.product.name} », ETag {serverVersion.etag ?? 'indisponible'}.</p>
          <button type="button" className="mt-3 rounded-lg bg-amber-800 px-3 py-2 text-white hover:bg-amber-900" onClick={replaceDraftWithServer}>Remplacer mon brouillon par la version serveur</button>
        </div>}
        {!isAdmin && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">Votre rôle Admin n’est plus actif. Le brouillon est conservé, mais sa sauvegarde est désactivée.</p>}
        {uncertainCreate && <button type="button" disabled={checkingCreate} className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-50 disabled:opacity-50" onClick={() => void verifyUncertainCreate()}>{checkingCreate ? 'Vérification…' : 'Vérifier le code dans le catalogue sans renvoyer la création'}</button>}
        {editorId !== 'new' && <div className="flex flex-wrap gap-3">
          <button type="button" className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100" onClick={() => void rereadForConflict()}>Relire la version serveur</button>
          {!etag && <p className="self-center text-sm text-red-800">ETag inaccessible : sauvegarde bloquée.</p>}
        </div>}
        <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4">
          <button type="submit" disabled={busy || !isAdmin || referencesLoading || !canKeepReferences || (editorId !== 'new' && (!etag || conflictLocked))} className="rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Enregistrement…' : editorId === 'new' ? 'Créer la fiche' : 'Enregistrer les modifications'}</button>
          <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-100" onClick={closeEditor}>Annuler</button>
        </div>
      </form>
    </div> : detail ? <div className="space-y-4">
      <div className="flex flex-wrap gap-3">
        <button type="button" className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100" onClick={showList}>Retour à la liste</button>
        {isAdmin && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800" onClick={openEdit}>Modifier la fiche</button>}
      </div>
      {detailLoading && <p role="status">Relecture de la fiche…</p>}
      {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      <article className="product-sheet">
        <div className="product-sheet__summary">
          <p className="product-sheet__code">{detail.product.product_code}</p>
          <p className="product-sheet__name">{detail.product.name}</p>
          <div className="product-sheet__badges">
            <span className={`product-sheet__badge ${detail.product.is_active ? 'product-sheet__badge--ok' : 'product-sheet__badge--muted'}`}>{detail.product.is_active ? 'Actif' : 'Inactif'}</span>
            <span className="product-sheet__badge">{detail.product.product_type_name}</span>
            {detail.product.is_critical && <span className="product-sheet__badge product-sheet__badge--danger">Critique</span>}
            {detail.product.requires_special_storage && <span className="product-sheet__badge product-sheet__badge--warn">Stockage particulier</span>}
          </div>
        </div>
        <section className="product-sheet__section">
          <h3>Identification</h3>
          <dl>
            <Detail label="Code produit" value={detail.product.product_code} />
            <Detail label="Nom" value={detail.product.name} />
            <Detail label="Type" value={`${detail.product.product_type_name} (${detail.product.product_type_code})`} />
            <Detail label="Catégorie" value={productCategoryLabel(detail.product.product_category_id, detail.product.product_category_name, detail.product.product_category_code, categories)} />
            <Detail label="Unité de base" value={`${detail.product.base_unit_name} (${detail.product.base_unit_code})`} />
            <Detail label="Description" value={detail.product.description} wide />
          </dl>
        </section>
        <section className="product-sheet__section">
          <h3>Seuils de stock</h3>
          <dl className="product-sheet__stats">
            <Detail label="Seuil minimum" value={`${detail.product.minimum_stock_quantity} ${detail.product.base_unit_code}`} />
            <Detail label="Seuil maximum" value={detail.product.maximum_stock_quantity === null ? 'Non défini' : `${detail.product.maximum_stock_quantity} ${detail.product.base_unit_code}`} />
            <Detail label="Seuil d’alerte" value={detail.product.alert_threshold_quantity === null ? 'Non défini' : `${detail.product.alert_threshold_quantity} ${detail.product.base_unit_code}`} />
          </dl>
          <p className="product-sheet__note">Les seuils présentés sont des paramètres catalogue et ne représentent pas un stock réel.</p>
        </section>
        <section className="product-sheet__section">
          <h3>Fabricant</h3>
          <dl>
            <Detail label="Fabricant" value={detail.product.manufacturer_name} />
            <Detail label="Référence fabricant" value={detail.product.manufacturer_reference} />
          </dl>
        </section>
        <section className="product-sheet__section">
          <h3>Conservation et sécurité</h3>
          <dl>
            <Detail label="Durée de conservation" value={detail.product.shelf_life_days === null ? null : `${detail.product.shelf_life_days} jours`} />
            <Detail label="Stockage particulier" value={detail.product.requires_special_storage ? 'Requis' : 'Non requis'} />
            <Detail label="Criticité" value={detail.product.is_critical ? 'Critique' : 'Normale'} />
            <Detail label="Fiche de sécurité" value={detail.product.safety_data_sheet_uri} />
            <Detail label="Conditions de conservation" value={detail.product.storage_conditions} wide />
          </dl>
        </section>
      </article>
      <ProductUnitsSection
        product={detail.product}
        units={references?.units ?? []}
        userId={user.id}
        isAdmin={isAdmin}
        onAuthFailure={onAuthFailure}
        onPendingChangesChange={setUnitManagementPending}
      />
      <ProductCompositionSection
        product={detail.product}
        user={user}
        isAdmin={isAdmin}
        onAuthFailure={onAuthFailure}
        onPendingChangesChange={setCompositionPending}
      />
    </div> : null}
        </div>
      </ActionDialog>}
    </>
  </section>
}

function Detail({ label, value, wide }: { label: string; value: string | null; wide?: boolean }) {
  return <div className={`product-sheet__field${wide ? ' product-sheet__field--wide' : ''}`}>
    <dt>{label}</dt>
    <dd>{value || 'Non renseigné'}</dd>
  </div>
}
