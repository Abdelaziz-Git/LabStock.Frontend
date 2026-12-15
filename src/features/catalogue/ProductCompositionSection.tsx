import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  ApiError,
  createProductCompositionDraft,
  getProductCompositionVersion,
  listProductCompositions,
  listProducts,
  normalizeProductCompositionQuantity,
  publishProductComposition,
  updateProductCompositionDraft,
} from '../../services/api'
import type {
  Product,
  ProductCompositionCatalog,
  ProductCompositionLine,
  ProductCompositionLineWrite,
  ProductCompositionVersionWithEtag,
  User,
} from '../../services/api'

type Props = {
  product: Product
  user: User
  isAdmin: boolean
  onAuthFailure: (failure: ApiError) => Promise<unknown>
  onPendingChangesChange: (pending: boolean) => void
}

type EditorMode = 'create' | 'edit' | null
type ProductLabel = Pick<Product, 'product_code' | 'name' | 'base_unit_code' | 'base_unit_name'>

function message(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0 || error.status >= 500)
    return 'Résultat incertain : aucune mutation ne sera rejouée automatiquement. Relisez les versions avant toute nouvelle décision.'
  if (error.status === 412) return 'La composition a changé depuis sa lecture. Votre brouillon local est conservé.'
  if (error.status === 428) return 'Le serveur exige un ETag. Votre brouillon local est conservé.'
  if (error.code === 'nested_composition_not_supported') return 'Un coffret composé ne peut pas être utilisé comme composant.'
  if (error.code === 'product_is_composition_component') return 'Un produit déjà utilisé dans une composition ne peut pas devenir un coffret.'
  if (error.code === 'composition_immutable') return 'Une version publiée est immuable.'
  if (error.code === 'composition_conflict') return 'Un autre brouillon existe déjà. Relisez les versions sans renvoyer la mutation.'
  if (error.code === 'invalid_product_compositions') return 'Les références produit ne sont pas disponibles.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Seul Admin peut modifier ou publier une composition.'
  if (error.status === 404) return 'Le produit ou la version n’existe plus.'
  if (error.status === 400) {
    const errors = Object.values(error.errors).flat()
    return errors.length ? errors.join(' ') : 'La composition est invalide.'
  }
  return `La demande a été refusée (${error.code || error.status}).`
}

function sameLines(left: ProductCompositionLineWrite[], right: ProductCompositionLineWrite[]): boolean {
  return left.length === right.length && left.every((line, index) =>
    line.component_product_id === right[index].component_product_id &&
    line.unit_of_measure_id === right[index].unit_of_measure_id &&
    line.quantity === right[index].quantity)
}

function lineFromVersion(line: ProductCompositionLine): ProductCompositionLineWrite {
  return {
    component_product_id: line.component_product_id,
    unit_of_measure_id: line.unit_of_measure_id,
    quantity: line.quantity,
  }
}

export default function ProductCompositionSection({
  product, user, isAdmin, onAuthFailure, onPendingChangesChange,
}: Props) {
  const [catalog, setCatalog] = useState<ProductCompositionCatalog | null>(null)
  const [selected, setSelected] = useState<ProductCompositionVersionWithEtag | null>(null)
  const [editor, setEditor] = useState<EditorMode>(null)
  const [draftLines, setDraftLines] = useState<ProductCompositionLineWrite[]>([])
  const [baseline, setBaseline] = useState<ProductCompositionLineWrite[]>([])
  const [labels, setLabels] = useState<Record<string, ProductLabel>>({})
  const [productQuery, setProductQuery] = useState('')
  const [candidates, setCandidates] = useState<Product[]>([])
  const [candidateId, setCandidateId] = useState('')
  const [quantityInput, setQuantityInput] = useState('1')
  const [errorText, setErrorText] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [conflictLocked, setConflictLocked] = useState(false)
  const [serverVersion, setServerVersion] = useState<ProductCompositionVersionWithEtag | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [reload, setReload] = useState(0)
  const sequence = useRef(0)
  const productSearchSequence = useRef(0)
  const focusOnEditor = useRef<HTMLHeadingElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const changed = editor === 'create' || (editor === 'edit' && dirty && !sameLines(draftLines, baseline))
  const currentSummary = catalog?.versions.find(version => version.version_number === catalog.current_version_number)
  const currentDraft = catalog?.versions.find(version => version.status_code === 'Draft')
  const componentProducts = useMemo(() => new Map(
    candidates.map(candidate => [candidate.product_id, candidate]),
  ), [candidates])
  const uniquePending = changed || uncertain

  useEffect(() => {
    let active = true
    queueMicrotask(() => {
      if (active) onPendingChangesChange(uniquePending)
    })
    return () => { active = false }
  }, [onPendingChangesChange, uniquePending])

  useEffect(() => () => onPendingChangesChange(false), [onPendingChangesChange])

  useEffect(() => {
    let active = true
    const request = ++sequence.current
    void listProductCompositions(product.product_id).then(async value => {
      if (!active || request !== sequence.current) return
      setCatalog(value)
      const preferred = value.versions.find(version => version.status_code === 'Draft') ??
        value.versions.find(version => version.is_current) ?? value.versions[0]
      if (preferred) {
        const detail = await getProductCompositionVersion(product.product_id, preferred.version_number)
        if (!active || request !== sequence.current) return
        setSelected(detail)
        setLabels(current => ({
          ...current,
          ...Object.fromEntries(detail.version.lines.map(line => [
            line.component_product_id,
            {
              product_code: line.product_code,
              name: line.product_name,
              base_unit_code: line.unit_code,
              base_unit_name: line.unit_name,
            },
          ])),
        }))
      }
    }).catch(error => {
      if (!active || request !== sequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
    }).finally(() => {
      if (active && request === sequence.current) setLoading(false)
    })
    return () => { active = false }
  }, [onAuthFailure, product.product_id, reload])

  useEffect(() => {
    let active = true
    const request = ++productSearchSequence.current
    const timer = window.setTimeout(() => {
      void listProducts(1, 100, {
        search: productQuery,
        productTypeCode: '',
        productCategoryId: '',
        isActive: 'true',
      }).then(result => {
        if (active && request === productSearchSequence.current)
          setCandidates(result.items.filter(item => item.product_id !== product.product_id))
      }).catch(error => {
        if (!active || request !== productSearchSequence.current) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setErrorText(message(error))
      })
    }, 200)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [onAuthFailure, product.product_id, productQuery])

  useEffect(() => {
    if (editor) focusOnEditor.current?.focus()
  }, [editor])

  const loadVersion = async (versionNumber: number) => {
    const request = ++sequence.current
    setLoading(true)
    setErrorText('')
    try {
      const result = await getProductCompositionVersion(product.product_id, versionNumber)
      if (request !== sequence.current) return
      setSelected(result)
      setLabels(current => ({
        ...current,
        ...Object.fromEntries(result.version.lines.map(line => [
          line.component_product_id,
          {
            product_code: line.product_code,
            name: line.product_name,
            base_unit_code: line.unit_code,
            base_unit_name: line.unit_name,
          },
        ])),
      }))
    } catch (error) {
      if (request !== sequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }

  const startNew = async () => {
    if (!isAdmin) return
    let source = selected?.version.version_number === catalog?.current_version_number ? selected : null
    if (!source && currentSummary) {
      try {
        source = await getProductCompositionVersion(product.product_id, currentSummary.version_number)
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setErrorText(message(error))
        return
      }
    }
    const lines = source?.version.lines.map(lineFromVersion) ?? []
    setDraftLines(lines)
    setBaseline([])
    if (source) {
      setLabels(current => ({
        ...current,
        ...Object.fromEntries(source.version.lines.map(line => [
          line.component_product_id,
          {
            product_code: line.product_code,
            name: line.product_name,
            base_unit_code: line.unit_code,
            base_unit_name: line.unit_name,
          },
        ])),
      }))
    }
    setEditor('create')
    setDirty(true)
    setConflictLocked(false)
    setUncertain(false)
    setErrorText('')
  }

  const startEdit = () => {
    if (!isAdmin || selected?.version.status_code !== 'Draft') return
    const lines = selected.version.lines.map(lineFromVersion)
    setDraftLines(lines)
    setBaseline(lines)
    setDirty(false)
    setEditor('edit')
    setConflictLocked(false)
    setUncertain(false)
    setErrorText('')
  }

  const closeEditor = () => {
    if (changed && !window.confirm('Abandonner le brouillon de composition non enregistré ?')) return
    setEditor(null)
    setDraftLines([])
    setBaseline([])
    setDirty(false)
    setConflictLocked(false)
    setUncertain(false)
    setServerVersion(null)
    setErrorText('')
    window.setTimeout(() => returnFocus.current?.focus(), 0)
  }

  const addLine = () => {
    const candidate = componentProducts.get(candidateId)
    const quantity = normalizeProductCompositionQuantity(quantityInput)
    if (!candidate) {
      setFieldError('Sélectionnez un composant actif.')
      return
    }
    if (draftLines.some(line => line.component_product_id === candidate.product_id)) {
      setFieldError('Un composant ne peut apparaître qu’une fois dans une version.')
      return
    }
    if (!quantity) {
      setFieldError('Saisissez une quantité positive exacte, jusqu’à 8 décimales.')
      return
    }
    setLabels(current => ({
      ...current,
      [candidate.product_id]: {
        product_code: candidate.product_code,
        name: candidate.name,
        base_unit_code: candidate.base_unit_code,
        base_unit_name: candidate.base_unit_name,
      },
    }))
    setDraftLines(current => [...current, {
      component_product_id: candidate.product_id,
      unit_of_measure_id: candidate.base_unit_of_measure_id,
      quantity,
    }])
    setDirty(true)
    setFieldError('')
    setCandidateId('')
    setQuantityInput('1')
  }

  const updateQuantity = (productId: string, value: string) => {
    setDraftLines(current => current.map(line => line.component_product_id === productId
      ? { ...line, quantity: value }
      : line))
    setDirty(true)
    setFieldError('')
  }

  const removeLine = (productId: string) => {
    setDraftLines(current => current.filter(line => line.component_product_id !== productId))
    setDirty(true)
  }

  const reread = async () => {
    try {
      const updatedCatalog = await listProductCompositions(product.product_id)
      const versionNumber = selected?.version.version_number ??
        updatedCatalog.versions.find(version => version.status_code === 'Draft')?.version_number
      setCatalog(updatedCatalog)
      if (!versionNumber) {
        setUncertain(false)
        setConflictLocked(false)
        setServerVersion(null)
        setErrorText('Versions relues : aucun brouillon serveur trouvé. Votre brouillon local est conservé ; aucune mutation n’a été renvoyée.')
        return
      }
      const current = await getProductCompositionVersion(product.product_id, versionNumber)
      setServerVersion(current)
      setUncertain(false)
      if (editor) {
        const changedOnServer = editor === 'create' || current.version.status_code !== 'Draft' ||
          Boolean(selected?.etag && selected.etag !== current.etag)
        setConflictLocked(changedOnServer)
        setErrorText('Version serveur relue. Votre brouillon local reste conservé ; aucune mutation n’a été renvoyée.')
      } else {
        setSelected(current)
        setConflictLocked(false)
        setErrorText('Version relue. Aucune mutation n’a été renvoyée.')
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
    }
  }

  const continueWithLocalDraft = () => {
    if (!serverVersion?.etag || serverVersion.version.status_code !== 'Draft' ||
        !window.confirm('Utiliser l’ETag relu avec mon brouillon local ?')) return
    if (editor === 'create') {
      setEditor('edit')
      setBaseline(serverVersion.version.lines.map(lineFromVersion))
      setDirty(true)
    }
    setSelected(serverVersion)
    setServerVersion(null)
    setConflictLocked(false)
    setUncertain(false)
    setErrorText('')
  }

  const saveDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editor || !isAdmin || busy || conflictLocked || uncertain) return
    if (draftLines.length < 1 || draftLines.some(line =>
      normalizeProductCompositionQuantity(line.quantity) === null)) {
      setFieldError('Ajoutez au moins un composant et vérifiez chaque quantité.')
      return
    }
    if (editor === 'edit' && !selected?.etag) {
      setErrorText('Sauvegarde bloquée : l’ETag fort de cette version est absent ou inaccessible.')
      return
    }
    setBusy(true)
    setErrorText('')
    setFieldError('')
    try {
      const saved = editor === 'create'
        ? await createProductCompositionDraft(product.product_id, draftLines, user.id)
        : await updateProductCompositionDraft(
          product.product_id, selected!.version.version_number, draftLines, selected!.etag!, user.id)
      setSelected(saved)
      setEditor(null)
      setDraftLines([])
      setBaseline([])
      setDirty(false)
      setLoading(true)
      setReload(value => value + 1)
      setErrorText('')
      setServerVersion(null)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
      setConflictLocked(error instanceof ApiError && (error.status === 412 || error.status === 428))
      setUncertain(error instanceof ApiError && (error.status === 0 || error.status >= 500))
    } finally {
      setBusy(false)
    }
  }

  const publish = async () => {
    if (!isAdmin || busy || !selected || selected.version.status_code !== 'Draft' ||
        !selected.etag || conflictLocked || uncertain) return
    if (!window.confirm(`Publier la version ${selected.version.version_number} ? Elle deviendra immuable.`)) return
    setBusy(true)
    setPublishing(true)
    setErrorText('')
    try {
      const saved = await publishProductComposition(
        product.product_id, selected.version.version_number, selected.etag, user.id)
      setSelected(saved)
      setLoading(true)
      setReload(value => value + 1)
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setErrorText(message(error))
      setConflictLocked(error instanceof ApiError && (error.status === 412 || error.status === 428))
      setUncertain(error instanceof ApiError && (error.status === 0 || error.status >= 500))
    } finally {
      setBusy(false)
      setPublishing(false)
    }
  }

  return <section className="product-sheet__section space-y-3" aria-labelledby={`composition-title-${product.product_id}`}>
    <div>
      <h3 id={`composition-title-${product.product_id}`}>Composition du coffret</h3>
      <p className="mt-1 text-sm text-slate-600">
        Version de produits distincte des conversions d’unités et des conditionnements d’achat.
        Les quantités sont exprimées dans l’unité de base de chaque composant.
      </p>
    </div>
    {loading && <p role="status">Chargement des versions de composition…</p>}
    {errorText && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{errorText}</p>}
    {!editor && (conflictLocked || uncertain) && <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <button type="button" disabled={busy} className="rounded-lg border border-amber-800 px-3 py-2 font-semibold" onClick={() => void reread()}>
        Relire les versions sans renvoyer la mutation
      </button>
      {serverVersion && <p>Version relue : {serverVersion.version.version_number}, état {serverVersion.version.status_code}, ETag {serverVersion.etag ?? 'indisponible'}.</p>}
    </div>}
    {!loading && catalog && catalog.versions.length === 0 && (
      <p className="text-sm text-slate-700">Aucune composition définie pour ce produit.</p>
    )}
    {!loading && catalog && catalog.versions.length > 0 && !editor && (
      <>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-52 flex-1">
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`composition-version-${product.product_id}`}>
              Versions enregistrées
            </label>
            <select
              id={`composition-version-${product.product_id}`}
              value={selected?.version.version_number ?? ''}
              onChange={event => {
                const next = Number(event.target.value)
                if (Number.isSafeInteger(next) && next > 0) void loadVersion(next)
              }}
              className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2"
            >
              {catalog.versions.map(version => (
                <option key={version.version_number} value={version.version_number}>
                  Version {version.version_number} — {version.status_code === 'Draft' ? 'Brouillon' : 'Publiée'}
                  {version.is_current ? ' — courante' : ''}
                </option>
              ))}
            </select>
          </div>
          {isAdmin && !currentDraft && <button
            type="button"
            className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800"
            onClick={event => { returnFocus.current = event.currentTarget; void startNew() }}
          >Préparer une nouvelle version</button>}
        </div>
        {selected && <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-slate-800">
              Version {selected.version.version_number} — {selected.version.status_code === 'Draft' ? 'Brouillon' : 'Publiée'}
              {selected.version.is_current ? ' — version courante utilisable pour un nouveau parcours' : ''}
            </p>
            {isAdmin && selected.version.status_code === 'Draft' && <button
              type="button"
              className="rounded-lg border border-blue-700 bg-white px-3 py-2 font-semibold text-blue-800 hover:bg-blue-50"
              onClick={event => { returnFocus.current = event.currentTarget; startEdit() }}
            >Modifier le brouillon</button>}
          </div>
          {selected.version.lines.length === 0
            ? <p className="text-sm text-slate-700">Aucun composant.</p>
            : <ul className="divide-y divide-slate-200">
              {selected.version.lines.map(line => (
                <li key={line.component_product_id} className="py-2 text-sm text-slate-800">
                  <span className="font-semibold">{line.product_name} ({line.product_code})</span>
                  {' — '}{line.quantity} {line.unit_name} ({line.unit_code})
                </li>
              ))}
            </ul>}
          {isAdmin && selected.version.status_code === 'Draft' && <>
            <button
              type="button"
              disabled={!selected.etag || conflictLocked || uncertain || busy || selected.version.lines.length === 0}
              className="rounded-lg bg-green-700 px-3 py-2 font-semibold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void publish()}
            >{publishing ? 'Publication…' : 'Publier cette version'}</button>
            {!selected.etag && <p role="alert" className="text-sm text-red-800">ETag absent ou inaccessible : publication désactivée.</p>}
          </>}
        </div>}
      </>
    )}
    {!loading && catalog?.versions.length === 0 && isAdmin && !editor && (
      <button
        type="button"
        className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800"
        onClick={event => { returnFocus.current = event.currentTarget; void startNew() }}
      >Définir la première composition</button>
    )}
    {editor && <form className="space-y-3 rounded-lg border border-blue-200 bg-blue-50 p-3" onSubmit={saveDraft}>
      <h4 ref={focusOnEditor} tabIndex={-1} className="font-bold text-slate-900">
        {editor === 'create' ? 'Préparer une nouvelle version' : `Modifier le brouillon ${selected?.version.version_number ?? ''}`}
      </h4>
      {editor === 'create' && currentSummary && <p className="text-sm text-slate-700">
        La composition courante a été copiée comme point de départ. L’ancienne version ne sera pas modifiée.
      </p>}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_auto]">
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`composition-product-search-${product.product_id}`}>
            Rechercher un composant actif
          </label>
          <input
            id={`composition-product-search-${product.product_id}`}
            value={productQuery}
            onChange={event => setProductQuery(event.target.value)}
            className="mb-2 w-full rounded-lg border border-slate-500 bg-white px-3 py-2"
            placeholder="Code ou nom"
          />
          <select
            value={candidateId}
            onChange={event => setCandidateId(event.target.value)}
            className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2"
            aria-label="Composant"
          >
            <option value="">Sélectionner un composant</option>
            {candidates.map(candidate => <option key={candidate.product_id} value={candidate.product_id}>
              {candidate.name} ({candidate.product_code}) — {candidate.base_unit_code}
            </option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor={`composition-quantity-${product.product_id}`}>
            Quantité
          </label>
          <input
            id={`composition-quantity-${product.product_id}`}
            inputMode="decimal"
            value={quantityInput}
            onChange={event => setQuantityInput(event.target.value)}
            className="w-full rounded-lg border border-slate-500 bg-white px-3 py-2"
          />
        </div>
        <button type="button" className="self-end rounded-lg border border-blue-700 bg-white px-3 py-2 font-semibold text-blue-800 hover:bg-blue-50" onClick={addLine}>
          Ajouter
        </button>
      </div>
      <p className="text-xs text-slate-600">L’unité est toujours l’unité de base du composant ; aucune conversion n’est appliquée. Les coffrets imbriqués ne sont pas pris en charge.</p>
      {draftLines.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-100"><tr><th className="px-3 py-2">Composant</th><th className="px-3 py-2">Quantité en unité de base</th><th className="px-3 py-2">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-200">
            {draftLines.map(line => {
              const label = labels[line.component_product_id]
              const candidate = componentProducts.get(line.component_product_id)
              const name = label ?? (candidate ? {
                product_code: candidate.product_code,
                name: candidate.name,
                base_unit_code: candidate.base_unit_code,
                base_unit_name: candidate.base_unit_name,
              } : null)
              return <tr key={line.component_product_id}>
                <td className="px-3 py-2">{name ? `${name.name} (${name.product_code}) — ${name.base_unit_code}` : line.component_product_id}</td>
                <td className="px-3 py-2">
                  <label className="sr-only" htmlFor={`composition-line-${product.product_id}-${line.component_product_id}`}>Quantité — {name?.name ?? 'composant'}</label>
                  <input
                    id={`composition-line-${product.product_id}-${line.component_product_id}`}
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={event => updateQuantity(line.component_product_id, event.target.value)}
                    className="w-40 rounded-lg border border-slate-500 px-2 py-1"
                  /> {name?.base_unit_code}
                </td>
                <td className="px-3 py-2"><button type="button" className="font-semibold text-red-800 underline" onClick={() => removeLine(line.component_product_id)}>Retirer</button></td>
              </tr>
            })}
          </tbody>
        </table>
      </div>}
      {fieldError && <p role="alert" className="text-sm text-red-800">{fieldError}</p>}
      {!isAdmin && <p role="status">Votre rôle Admin n’est plus actif. Le brouillon local est conservé.</p>}
      {errorText && (conflictLocked || uncertain) && <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <button type="button" disabled={busy} className="rounded-lg border border-amber-800 px-3 py-2 font-semibold" onClick={() => void reread()}>
          Relire la version serveur sans renvoyer la mutation
        </button>
        {serverVersion && <p>Version serveur relue : {serverVersion.version.version_number}, état {serverVersion.version.status_code}, ETag {serverVersion.etag ?? 'indisponible'}.</p>}
        {serverVersion?.etag && serverVersion.version.status_code === 'Draft' && conflictLocked && <button type="button" className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white" onClick={continueWithLocalDraft}>
          Utiliser cet ETag avec mon brouillon
        </button>}
      </div>}
      <div className="flex flex-wrap gap-2 border-t border-blue-200 pt-3">
        <button
          type="submit"
          disabled={!isAdmin || busy || conflictLocked || uncertain || (editor === 'edit' && !selected?.etag)}
          className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
        >{busy ? 'Enregistrement…' : editor === 'create' ? 'Créer le brouillon' : 'Enregistrer le brouillon'}</button>
        <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2 font-semibold text-slate-800" onClick={closeEditor}>
          Annuler
        </button>
        {editor === 'edit' && !selected?.etag && <span role="alert" className="self-center text-sm text-red-800">ETag inaccessible : sauvegarde bloquée.</span>}
      </div>
    </form>}
  </section>
}
