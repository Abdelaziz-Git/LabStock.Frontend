import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import ActionDialog from '../../components/ActionDialog'
import { formatDecimal as formatFactor, isDecimalRounded as factorIsRounded } from '../../utils/formatDecimal'
import {
  ApiError,
  createProductPackaging,
  createProductUnitConversion,
  listProductPackagings,
  listProductUnitConversions,
  normalizeProductConversionFactor,
  updateProductPackaging,
  updateProductUnitConversion,
} from '../../services/api'
import type {
  Product,
  ProductPackaging,
  ProductPackagingCreateFields,
  ProductPackagingUpdateFields,
  ProductUnitConversion,
  ProductUnitConversionCreateFields,
  ProductUnitConversionUpdateFields,
  UnitOfMeasureReference,
} from '../../services/api'

type Props = {
  product: Product
  units: UnitOfMeasureReference[]
  userId: string
  isAdmin: boolean
  onAuthFailure: (failure: ApiError) => Promise<unknown>
  onPendingChangesChange: (pending: boolean) => void
}

type ConversionDraft = ProductUnitConversionUpdateFields
type PackagingDraft = ProductPackagingUpdateFields

function message(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.code === 'duplicate_product_unit_conversion') return 'Une conversion existe déjà pour cette unité de ce produit.'
  if (error.code === 'duplicate_package_code') return 'Ce code de conditionnement existe déjà pour ce produit.'
  if (error.code === 'unit_of_measure_inactive') return 'Une unité inactive ne peut pas être affectée à une nouvelle conversion.'
  if (error.code === 'product_unit_conversion_inactive') return 'Une conversion ou son unité inactive ne peut pas être nouvellement affectée à un conditionnement actif.'
  if (error.code === 'conversion_in_use') return 'Cette conversion est référencée par un conditionnement ou un fournisseur actif, ou sa signification est conservée dans l’historique ; elle ne peut pas être modifiée ou désactivée.'
  if (error.code === 'packaging_in_use') return 'Un fournisseur actif ou une référence historique utilise ce conditionnement ; son association ne peut pas être modifiée ou désactivée.'
  if (error.code === 'catalog_reference_conflict') return 'Une référence Catalogue a changé pendant l’enregistrement. Relisez les données.'
  if (error.code === 'validation_failed') return 'Certains champs sont invalides. Vérifiez les erreurs indiquées.'
  if (error.status === 0 || error.status >= 500) return 'Résultat incertain : le serveur a peut-être terminé l’écriture. Aucune mutation ne sera rejouée automatiquement ; relisez les données avant toute nouvelle tentative.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Le serveur a refusé cette action. Vérifiez votre rôle et la session.'
  return `La demande a été refusée (${error.code || error.status}).`
}

function isUncertain(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 0 || error.status >= 500)
}

function blankConversion(): ConversionDraft {
  return { unit_of_measure_id: '', base_units_per_unit: '', is_active: true }
}

function blankPackaging(): PackagingDraft {
  return {
    product_unit_conversion_id: '',
    package_code: '',
    name: '',
    barcode: null,
    is_preferred_purchase_package: false,
    is_active: true,
  }
}

function FactorDisplay({ value }: { value: string }) {
  const rounded = factorIsRounded(value)
  return <span title={rounded ? `Valeur exacte : ${value}` : undefined}>{rounded ? '≈ ' : ''}{formatFactor(value)}</span>
}

function sameConversionDraft(left: ConversionDraft, right: ConversionDraft): boolean {
  return left.unit_of_measure_id === right.unit_of_measure_id &&
    left.base_units_per_unit === right.base_units_per_unit &&
    left.is_active === right.is_active
}

function samePackagingDraft(left: PackagingDraft, right: PackagingDraft): boolean {
  return left.product_unit_conversion_id === right.product_unit_conversion_id &&
    left.package_code === right.package_code &&
    left.name === right.name &&
    left.barcode === right.barcode &&
    left.is_preferred_purchase_package === right.is_preferred_purchase_package &&
    left.is_active === right.is_active
}

export default function ProductUnitsSection({
  product, units, userId, isAdmin, onAuthFailure, onPendingChangesChange,
}: Props) {
  const [conversions, setConversions] = useState<ProductUnitConversion[] | null>(null)
  const [packagings, setPackagings] = useState<ProductPackaging[] | null>(null)
  const [reload, setReload] = useState(0)
  const [loadResult, setLoadResult] = useState<{ key: string, error: string } | null>(null)
  const [conversionEditor, setConversionEditor] = useState<string | 'new' | null>(null)
  const [conversionDraft, setConversionDraft] = useState<ConversionDraft | null>(null)
  const [focusedFactor, setFocusedFactor] = useState<string | null>(null)
  const [packagingEditor, setPackagingEditor] = useState<string | 'new' | null>(null)
  const [packagingDraft, setPackagingDraft] = useState<PackagingDraft | null>(null)
  const [errorText, setErrorText] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [verifiedAfterUncertain, setVerifiedAfterUncertain] = useState(false)
  const requestId = useRef(0)
  const returnFocus = useRef<HTMLElement | null>(null)
  const loadKey = `${product.product_id}:${reload}`
  const loading = loadResult?.key !== loadKey
  const loadError = loadResult?.key === loadKey ? loadResult.error : ''
  const conversionBaseline = conversionEditor === 'new'
    ? blankConversion()
    : conversions?.find(item => item.product_unit_conversion_id === conversionEditor)
  const conversionChanged = Boolean(conversionDraft && conversionEditor !== null &&
    (conversionEditor === 'new'
      ? !sameConversionDraft(conversionDraft, blankConversion())
      : !conversionBaseline || !sameConversionDraft(conversionDraft, {
        unit_of_measure_id: conversionBaseline.unit_of_measure_id,
        base_units_per_unit: conversionBaseline.base_units_per_unit,
        is_active: conversionBaseline.is_active,
      })))
  const packagingBaseline = packagingEditor === 'new'
    ? blankPackaging()
    : packagings?.find(item => item.product_packaging_id === packagingEditor)
  const packagingChanged = Boolean(packagingDraft && packagingEditor !== null &&
    (packagingEditor === 'new'
      ? !samePackagingDraft(packagingDraft, blankPackaging())
      : !packagingBaseline || !samePackagingDraft(packagingDraft, {
        product_unit_conversion_id: packagingBaseline.product_unit_conversion_id,
        package_code: packagingBaseline.package_code,
        name: packagingBaseline.name,
        barcode: packagingBaseline.barcode,
        is_preferred_purchase_package: packagingBaseline.is_preferred_purchase_package,
        is_active: packagingBaseline.is_active,
      })))
  const hasUnsavedChanges = conversionChanged || packagingChanged

  useEffect(() => {
    onPendingChangesChange(hasUnsavedChanges || uncertain)
  }, [hasUnsavedChanges, uncertain, onPendingChangesChange])

  useEffect(() => () => onPendingChangesChange(false), [onPendingChangesChange])

  useEffect(() => {
    let active = true
    const currentRequestId = ++requestId.current
    const currentLoadKey = `${product.product_id}:${reload}`
    void Promise.all([
      listProductUnitConversions(product.product_id),
      listProductPackagings(product.product_id),
    ]).then(([conversionItems, packagingItems]) => {
      if (!active || currentRequestId !== requestId.current) return
      setConversions(conversionItems)
      setPackagings(packagingItems)
      setLoadResult({ key: currentLoadKey, error: '' })
      if (uncertain) setVerifiedAfterUncertain(true)
    }).catch(error => {
      if (!active || currentRequestId !== requestId.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setLoadResult({ key: currentLoadKey, error: message(error) })
    })
    return () => { active = false }
  }, [onAuthFailure, product.product_id, reload, uncertain])

  const clearFeedback = () => {
    setErrorText('')
    setFieldErrors({})
  }

  const openNewConversion = () => {
    clearFeedback()
    setFocusedFactor(null)
    setPackagingEditor(null)
    setPackagingDraft(null)
    setConversionEditor('new')
    setConversionDraft(blankConversion())
  }

  const openEditConversion = (item: ProductUnitConversion) => {
    clearFeedback()
    setFocusedFactor(null)
    setPackagingEditor(null)
    setPackagingDraft(null)
    setConversionEditor(item.product_unit_conversion_id)
    setConversionDraft({
      unit_of_measure_id: item.unit_of_measure_id,
      base_units_per_unit: item.base_units_per_unit,
      is_active: item.is_active,
    })
  }

  const openNewPackaging = () => {
    clearFeedback()
    setConversionEditor(null)
    setConversionDraft(null)
    setPackagingEditor('new')
    setPackagingDraft(blankPackaging())
  }

  const openEditPackaging = (item: ProductPackaging) => {
    clearFeedback()
    setConversionEditor(null)
    setConversionDraft(null)
    setPackagingEditor(item.product_packaging_id)
    setPackagingDraft({
      product_unit_conversion_id: item.product_unit_conversion_id,
      package_code: item.package_code,
      name: item.name,
      barcode: item.barcode,
      is_preferred_purchase_package: item.is_preferred_purchase_package,
      is_active: item.is_active,
    })
  }

  const cancelEditor = () => {
    if ((hasUnsavedChanges || uncertain) && !window.confirm('Abandonner ce formulaire Catalogue ?')) return
    setConversionEditor(null)
    setConversionDraft(null)
    setPackagingEditor(null)
    setPackagingDraft(null)
    clearFeedback()
  }

  const updateConversionField = <K extends keyof ConversionDraft>(key: K, value: ConversionDraft[K]) => {
    setConversionDraft(current => current ? { ...current, [key]: value } : current)
    clearFeedback()
  }

  const updatePackagingField = <K extends keyof PackagingDraft>(key: K, value: PackagingDraft[K]) => {
    setPackagingDraft(current => current ? { ...current, [key]: value } : current)
    clearFeedback()
  }

  const refreshAfterUncertain = () => {
    setVerifiedAfterUncertain(false)
    setReload(current => current + 1)
  }

  const allowManualRetry = () => {
    if (!window.confirm('Vous avez relu l’état serveur. Autoriser une nouvelle écriture manuelle ? Elle ne sera pas rejouée automatiquement.')) return
    setUncertain(false)
    setVerifiedAfterUncertain(false)
    clearFeedback()
  }

  const finishMutation = () => {
    setConversionEditor(null)
    setConversionDraft(null)
    setPackagingEditor(null)
    setPackagingDraft(null)
    setUncertain(false)
    setVerifiedAfterUncertain(false)
    setReload(current => current + 1)
  }

  const submitConversion = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!conversionDraft || !conversionEditor || uncertain) return
    const unit = units.find(item => item.unit_of_measure_id === conversionDraft.unit_of_measure_id)
    const original = conversions?.find(item => item.product_unit_conversion_id === conversionEditor)
    const factor = normalizeProductConversionFactor(conversionDraft.base_units_per_unit)
    if (!unit || (!unit.is_active && unit.unit_of_measure_id !== original?.unit_of_measure_id)) {
      setErrorText('Sélectionnez une unité active et référencée.')
      setFieldErrors({ unit_of_measure_id: ['Une unité inactive ne peut pas être nouvellement affectée.'] })
      return
    }
    if (unit.unit_of_measure_id === product.base_unit_of_measure_id) {
      setErrorText('L’unité de base du produit n’est pas une conversion alternative.')
      setFieldErrors({ unit_of_measure_id: ['Choisissez une unité différente de l’unité de base.'] })
      return
    }
    if (unit.dimension_code !== units.find(item => item.unit_of_measure_id === product.base_unit_of_measure_id)?.dimension_code) {
      setErrorText('L’unité alternative doit avoir la même dimension que l’unité de base.')
      setFieldErrors({ unit_of_measure_id: ['La dimension doit correspondre à l’unité de base.'] })
      return
    }
    if (factor === null) {
      setErrorText('Saisissez un facteur positif, au plus 99999999999,99999999 et avec huit décimales maximum.')
      setFieldErrors({ base_units_per_unit: ['Le facteur doit être positif, dans la plage decimal(19,8), sans arrondi.'] })
      return
    }

    setBusy(true)
    clearFeedback()
    try {
      if (conversionEditor === 'new') {
        const fields: ProductUnitConversionCreateFields = {
          unit_of_measure_id: conversionDraft.unit_of_measure_id,
          base_units_per_unit: factor,
        }
        await createProductUnitConversion(product.product_id, fields, userId)
      } else {
        const fields: ProductUnitConversionUpdateFields = {
          ...conversionDraft,
          base_units_per_unit: factor,
        }
        await updateProductUnitConversion(product.product_id, conversionEditor, fields, userId)
      }
      finishMutation()
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
      setFieldErrors(error instanceof ApiError ? error.errors : {})
      if (isUncertain(error)) {
        setUncertain(true)
        setVerifiedAfterUncertain(false)
      }
    } finally {
      setBusy(false)
    }
  }

  const submitPackaging = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!packagingDraft || !packagingEditor || uncertain) return
    const activeConversions = conversions?.filter(item => item.is_active) ?? []
    const original = packagings?.find(item => item.product_packaging_id === packagingEditor)
    const selected = conversions?.find(item => item.product_unit_conversion_id === packagingDraft.product_unit_conversion_id)
    if (!selected || (!selected.is_active && selected.product_unit_conversion_id !== original?.product_unit_conversion_id)) {
      setErrorText('Sélectionnez une conversion active appartenant à ce produit.')
      setFieldErrors({ product_unit_conversion_id: ['Une conversion inactive ou étrangère ne peut pas être nouvellement affectée.'] })
      return
    }
    if (packagingDraft.is_active && !selected.is_active &&
        (selected.product_unit_conversion_id !== original?.product_unit_conversion_id || !original || !original.is_active)) {
      setErrorText('Un conditionnement actif doit utiliser une conversion active.')
      return
    }
    if (!packagingDraft.package_code.trim() || packagingDraft.package_code.length > 40 ||
        !packagingDraft.name.trim() || packagingDraft.name.length > 120 ||
        (packagingDraft.barcode !== null && packagingDraft.barcode.length > 80)) {
      setErrorText('Le code (40), le nom (120) sont obligatoires ; le code-barres facultatif est limité à 80 caractères.')
      return
    }
    if (!packagingDraft.is_active && packagingDraft.is_preferred_purchase_package) {
      setErrorText('Un conditionnement inactif ne peut pas rester préféré.')
      return
    }
    if (activeConversions.length === 0 && !original) {
      setErrorText('Aucune conversion active n’est disponible pour un nouveau conditionnement.')
      return
    }

    setBusy(true)
    clearFeedback()
    try {
      if (packagingEditor === 'new') {
        const fields: ProductPackagingCreateFields = {
          product_unit_conversion_id: packagingDraft.product_unit_conversion_id,
          package_code: packagingDraft.package_code,
          name: packagingDraft.name,
          barcode: packagingDraft.barcode?.trim() ? packagingDraft.barcode : null,
          is_preferred_purchase_package: packagingDraft.is_preferred_purchase_package,
        }
        await createProductPackaging(product.product_id, fields, userId)
      } else {
        const fields: ProductPackagingUpdateFields = {
          ...packagingDraft,
          barcode: packagingDraft.barcode?.trim() ? packagingDraft.barcode : null,
        }
        await updateProductPackaging(product.product_id, packagingEditor, fields, userId)
      }
      finishMutation()
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
      setFieldErrors(error instanceof ApiError ? error.errors : {})
      if (isUncertain(error)) {
        setUncertain(true)
        setVerifiedAfterUncertain(false)
      }
    } finally {
      setBusy(false)
    }
  }

  const baseUnitLabel = `${product.base_unit_name} (${product.base_unit_code})`
  const activeConversions = conversions?.filter(item => item.is_active) ?? []
  const unitOptions = units.filter(item => item.is_active ||
    (conversionEditor !== 'new' && item.unit_of_measure_id === conversionDraft?.unit_of_measure_id))

  const textError = (key: string) => fieldErrors[key]?.[0]
  const fieldClass = (invalid: boolean) =>
    `w-full rounded-lg border ${invalid ? 'border-red-700' : 'border-slate-500'} bg-white px-3 py-2`

  const feedback = <>
    {loading && <p role="status" className="rounded-lg bg-white p-3 text-slate-700">Chargement des conversions et conditionnements…</p>}
    {loadError && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{loadError}</p><button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={() => setReload(value => value + 1)}>Relire les données Catalogue</button>
    </div>}
    {errorText && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{errorText}</p>}
    {uncertain && <div className="rounded-lg border border-amber-400 bg-amber-50 p-3 text-amber-950">
      <p>Résultat d’écriture incertain. Aucun renvoi automatique n’aura lieu. Relisez d’abord les conversions et conditionnements ; il n’existe pas de RowVersion ni de détection ETag pour ces lignes.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={loading} className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white hover:bg-amber-900 disabled:opacity-50" onClick={refreshAfterUncertain}>Relire l’état serveur</button>
        {verifiedAfterUncertain && <button type="button" className="rounded-lg border border-amber-800 bg-white px-3 py-2 font-semibold text-amber-950" onClick={allowManualRetry}>J’ai vérifié, autoriser une tentative manuelle</button>}
      </div>
    </div>}
  </>

  const editorOpen = conversionEditor !== null || packagingEditor !== null
  const editorTitle = conversionEditor !== null
    ? conversionEditor === 'new' ? 'Nouvelle unité alternative' : 'Modifier la conversion'
    : packagingEditor === 'new' ? 'Nouveau conditionnement' : 'Modifier le conditionnement'

  return <section aria-labelledby="product-units-heading" className="space-y-4 rounded-xl border border-slate-300 bg-slate-50 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="product-units-heading" className="text-xl font-bold text-slate-900">Unités alternatives et conditionnements</h2>
        <p className="mt-1 text-sm text-slate-700">Produit : <strong>{product.name}</strong> ({product.product_code})</p>
        <p className="mt-1 text-sm text-slate-700">Unité de base : <strong>{baseUnitLabel}</strong>. Aucune conversion implicite n’est créée pour cette unité.</p>
        <p className="mt-1 text-sm text-slate-700">Une unité alternative est convertie avec « unités de base par unité alternative ». Sens inverse : quantité de base ÷ facteur = quantité alternative.</p>
        <p className="mt-1 text-sm text-slate-700">Les facteurs marqués ≈ sont arrondis à l’affichage ; leur valeur exacte reste conservée.</p>
      </div>
      {isAdmin && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || uncertain} className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50" onClick={event => { returnFocus.current = event.currentTarget; openNewConversion() }}>Ajouter une unité alternative</button>
        <button type="button" disabled={busy || uncertain || activeConversions.length === 0} className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50" onClick={event => { returnFocus.current = event.currentTarget; openNewPackaging() }}>Ajouter un conditionnement</button>
      </div>}
    </div>

    {!editorOpen && feedback}

    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-lg border border-slate-300 bg-white p-4">
        <h3 className="text-lg font-bold text-slate-900">Conversions d’unités</h3>
        {!loading && conversions?.length === 0 && <p className="mt-2 text-sm text-slate-700">Aucune unité alternative. L’unité de base est enregistrée dans la fiche produit, pas dans cette liste.</p>}
        <ul className="mt-3 space-y-3">
          {conversions?.map(item => <li key={item.product_unit_conversion_id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900">{item.unit_name} ({item.unit_code}){!item.is_active && <span className="ml-2 text-sm font-normal text-slate-600">— inactive</span>}</p>
                <p className="mt-1 text-sm text-slate-700">1 {item.unit_code} = <FactorDisplay value={item.base_units_per_unit} /> {product.base_unit_code}</p>
                <p className="text-sm text-slate-700">{formatFactor(item.base_units_per_unit) === '0.00'
                  ? 'Conversion inverse : quantité de base ÷ facteur exact.'
                  : <>1 {product.base_unit_code} = 1 ÷ <FactorDisplay value={item.base_units_per_unit} /> {item.unit_code}</>}</p>
              </div>
              {isAdmin && <button type="button" disabled={busy || uncertain} className="rounded-lg border border-slate-500 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50" onClick={event => { returnFocus.current = event.currentTarget; openEditConversion(item) }}>Modifier</button>}
            </div>
          </li>)}
        </ul>
      </section>

      <section className="rounded-lg border border-slate-300 bg-white p-4">
        <h3 className="text-lg font-bold text-slate-900">Conditionnements</h3>
        {!loading && packagings?.length === 0 && <p className="mt-2 text-sm text-slate-700">Aucun conditionnement enregistré.</p>}
        <ul className="mt-3 space-y-3">
          {packagings?.map(item => <li key={item.product_packaging_id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900">{item.name} ({item.package_code}){item.is_preferred_purchase_package && item.is_active && <span className="ml-2 rounded-full bg-green-100 px-2 py-1 text-xs font-semibold text-green-900">Achat préféré</span>}</p>
                <p className="mt-1 text-sm text-slate-700">Équivalent à <FactorDisplay value={item.base_units_per_unit} /> {product.base_unit_code} via {item.unit_name} ({item.unit_code}).</p>
                <p className="text-sm text-slate-700">Code-barres : {item.barcode || 'Non défini'} · {item.is_active ? 'Actif' : 'Inactif'}</p>
              </div>
              {isAdmin && <button type="button" disabled={busy || uncertain} className="rounded-lg border border-slate-500 bg-white px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50" onClick={event => { returnFocus.current = event.currentTarget; openEditPackaging(item) }}>Modifier</button>}
            </div>
          </li>)}
        </ul>
      </section>
    </div>

    {isAdmin && editorOpen && <ActionDialog title={editorTitle} busy={busy} onClose={cancelEditor} returnFocus={returnFocus}>
    {feedback}
    {conversionEditor !== null && conversionDraft && <form className="rounded-lg border border-blue-200 bg-white p-4" onSubmit={submitConversion} noValidate>
      <p className="mt-1 text-sm text-slate-700">Le facteur signifie combien d’unités de base contient exactement une unité alternative. Il est conservé comme texte décimal et envoyé sans conversion JavaScript Number.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="conversion-unit" className="mb-1 block text-sm font-semibold text-slate-700">Unité alternative</label>
          <select id="conversion-unit" value={conversionDraft.unit_of_measure_id} aria-invalid={Boolean(textError('unit_of_measure_id'))} className={fieldClass(Boolean(textError('unit_of_measure_id')))} onChange={event => updateConversionField('unit_of_measure_id', event.target.value)}>
            <option value="">Choisir une unité</option>
            {unitOptions.filter(item => item.dimension_code === units.find(unit => unit.unit_of_measure_id === product.base_unit_of_measure_id)?.dimension_code && item.unit_of_measure_id !== product.base_unit_of_measure_id)
              .map(item => <option key={item.unit_of_measure_id} value={item.unit_of_measure_id}>{item.name} ({item.code}){!item.is_active ? ' — inactive, association conservée' : ''}</option>)}
          </select>
          {textError('unit_of_measure_id') && <p className="mt-1 text-sm text-red-800">{textError('unit_of_measure_id')}</p>}
        </div>
        <div>
          <label htmlFor="conversion-factor" className="mb-1 block text-sm font-semibold text-slate-700">Unités de base par unité alternative</label>
          <input id="conversion-factor" type="text" inputMode="decimal" value={focusedFactor ?? formatFactor(conversionDraft.base_units_per_unit)} title={factorIsRounded(conversionDraft.base_units_per_unit) ? `Valeur exacte : ${conversionDraft.base_units_per_unit}` : undefined} aria-invalid={Boolean(textError('base_units_per_unit'))} className={fieldClass(Boolean(textError('base_units_per_unit')))} onFocus={() => setFocusedFactor(factorIsRounded(conversionDraft.base_units_per_unit) ? conversionDraft.base_units_per_unit : formatFactor(conversionDraft.base_units_per_unit))} onBlur={() => setFocusedFactor(null)} onChange={event => { setFocusedFactor(event.target.value); updateConversionField('base_units_per_unit', event.target.value) }} />
          {factorIsRounded(conversionDraft.base_units_per_unit) && focusedFactor === null && <p className="mt-1 text-xs text-slate-600">Valeur arrondie à l’affichage. Sélectionnez le champ pour voir la valeur exacte.</p>}
          <p className="mt-1 text-xs text-slate-600">Plage 0 &lt; facteur ≤ 99999999999,99999999 ; au plus 8 décimales, sans arrondi.</p>
          {textError('base_units_per_unit') && <p className="mt-1 text-sm text-red-800">{textError('base_units_per_unit')}</p>}
        </div>
      </div>
      {conversionEditor !== 'new' && <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <input type="checkbox" className="h-5 w-5" checked={conversionDraft.is_active} onChange={event => updateConversionField('is_active', event.target.checked)} />
        Conversion active
      </label>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={busy || uncertain} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50">{busy ? 'Enregistrement…' : 'Enregistrer la conversion'}</button>
        <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2 font-semibold text-slate-800" onClick={cancelEditor}>Annuler</button>
      </div>
    </form>}

    {packagingEditor !== null && packagingDraft && <form className="rounded-lg border border-blue-200 bg-white p-4" onSubmit={submitPackaging} noValidate>
      <p className="mt-1 text-sm text-slate-700">Le conditionnement désigne un colis commercial lié à une conversion d’unité ; il ne remplace ni l’unité de base ni l’unité alternative.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="package-code" className="mb-1 block text-sm font-semibold text-slate-700">Code (obligatoire, 40 caractères maximum)</label>
          <input id="package-code" type="text" maxLength={40} value={packagingDraft.package_code} aria-invalid={Boolean(textError('package_code'))} className={fieldClass(Boolean(textError('package_code')))} onChange={event => updatePackagingField('package_code', event.target.value)} />
          {textError('package_code') && <p className="mt-1 text-sm text-red-800">{textError('package_code')}</p>}
        </div>
        <div>
          <label htmlFor="package-name" className="mb-1 block text-sm font-semibold text-slate-700">Nom (obligatoire, 120 caractères maximum)</label>
          <input id="package-name" type="text" maxLength={120} value={packagingDraft.name} aria-invalid={Boolean(textError('name'))} className={fieldClass(Boolean(textError('name')))} onChange={event => updatePackagingField('name', event.target.value)} />
          {textError('name') && <p className="mt-1 text-sm text-red-800">{textError('name')}</p>}
        </div>
        <div>
          <label htmlFor="package-barcode" className="mb-1 block text-sm font-semibold text-slate-700">Code-barres (facultatif, 80 caractères maximum)</label>
          <input id="package-barcode" type="text" maxLength={80} value={packagingDraft.barcode ?? ''} aria-invalid={Boolean(textError('barcode'))} className={fieldClass(Boolean(textError('barcode')))} onChange={event => updatePackagingField('barcode', event.target.value || null)} />
          {textError('barcode') && <p className="mt-1 text-sm text-red-800">{textError('barcode')}</p>}
        </div>
        <div>
          <label htmlFor="package-conversion" className="mb-1 block text-sm font-semibold text-slate-700">Conversion associée (obligatoire)</label>
          <select id="package-conversion" value={packagingDraft.product_unit_conversion_id} aria-invalid={Boolean(textError('product_unit_conversion_id'))} className={fieldClass(Boolean(textError('product_unit_conversion_id')))} onChange={event => updatePackagingField('product_unit_conversion_id', event.target.value)}>
            <option value="">Choisir une conversion active</option>
            {activeConversions.map(item => <option key={item.product_unit_conversion_id} value={item.product_unit_conversion_id} title={factorIsRounded(item.base_units_per_unit) ? `Valeur exacte : ${item.base_units_per_unit}` : undefined}>{item.unit_name} ({item.unit_code}) — 1 = {factorIsRounded(item.base_units_per_unit) ? '≈ ' : ''}{formatFactor(item.base_units_per_unit)} {product.base_unit_code}</option>)}
            {conversions?.find(item => item.product_unit_conversion_id === packagingDraft.product_unit_conversion_id && !item.is_active) &&
              <option value={packagingDraft.product_unit_conversion_id}>Conversion inactive — association conservée</option>}
          </select>
          {textError('product_unit_conversion_id') && <p className="mt-1 text-sm text-red-800">{textError('product_unit_conversion_id')}</p>}
        </div>
      </div>
      <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <input type="checkbox" className="h-5 w-5" checked={packagingDraft.is_preferred_purchase_package} disabled={!packagingDraft.is_active} onChange={event => updatePackagingField('is_preferred_purchase_package', event.target.checked)} />
        Conditionnement d’achat préféré
      </label>
      <p className="mt-1 text-sm text-slate-600">Au plus un conditionnement actif préféré par produit. Le remplacer est atomique ; aucun ETag de ligne n’existe et une écriture concurrente peut être la dernière appliquée.</p>
      {packagingEditor !== 'new' && <label className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-800">
        <input type="checkbox" className="h-5 w-5" checked={packagingDraft.is_active} onChange={event => {
          const isActive = event.target.checked
          setPackagingDraft(current => current ? {
            ...current,
            is_active: isActive,
            is_preferred_purchase_package: isActive && current.is_preferred_purchase_package,
          } : current)
          clearFeedback()
        }} />
        Conditionnement actif
      </label>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={busy || uncertain} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:opacity-50">{busy ? 'Enregistrement…' : 'Enregistrer le conditionnement'}</button>
        <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2 font-semibold text-slate-800" onClick={cancelEditor}>Annuler</button>
      </div>
    </form>}
    </ActionDialog>}
  </section>
}
