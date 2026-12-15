import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import ActionDialog from '../../components/ActionDialog'
import {
  ApiError,
  createSupplier,
  createSupplierContact,
  getSupplier,
  listSupplierContacts,
  listSuppliers,
  updateSupplier,
  updateSupplierContact,
} from '../../services/api'
import type {
  Supplier,
  SupplierContact,
  SupplierContactFields,
  SupplierContactPatch,
  SupplierFields,
  SupplierVersion,
  User,
} from '../../services/api'
import SupplierProductsSection from './SupplierProductsSection'

type Props = {
  user: User
  onAuthFailure: (failure: ApiError) => Promise<User | null>
  onBusyChange: (busy: boolean) => void
  onPendingChangesChange: (pending: boolean) => void
}

const pageSize = 20
const blankSupplier: SupplierFields = {
  supplier_code: '',
  legal_name: '',
  trade_name: null,
  tax_identifier: null,
  registration_identifier: null,
  email: null,
  phone: null,
  website: null,
  address_line: null,
  city: null,
  country_code: null,
  payment_terms: null,
}
const blankContact: SupplierContactFields = {
  name: '',
  role: null,
  email: null,
  phone: null,
  is_primary: false,
}

function supplierFields(supplier: Supplier): SupplierFields {
  const { supplier_code, legal_name, trade_name, tax_identifier, registration_identifier, email, phone,
    website, address_line, city, country_code, payment_terms } = supplier
  return { supplier_code, legal_name, trade_name, tax_identifier, registration_identifier, email, phone,
    website, address_line, city, country_code, payment_terms }
}

function contactFields(contact: SupplierContact): SupplierContactFields & { is_active: boolean } {
  return {
    name: contact.name,
    role: contact.role,
    email: contact.email,
    phone: contact.phone,
    is_primary: contact.is_primary,
    is_active: contact.is_active,
  }
}

function readableError(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Une erreur inattendue est survenue.'
  if (error.status === 0 || error.status >= 500) return 'Résultat incertain : le serveur a peut-être traité la demande. Aucune mutation ne sera rejouée automatiquement. Relisez les données avant toute nouvelle tentative.'
  if (error.status === 412) return 'Cette fiche a été modifiée depuis sa lecture. Votre brouillon est conservé ; relisez la version serveur avant de décider.'
  if (error.status === 428) return 'Le serveur exige une relecture avant la sauvegarde. Votre brouillon est conservé.'
  if (error.code === 'duplicate_supplier_code') return 'Ce code fournisseur existe déjà. Choisissez un code distinct.'
  if (error.code === 'validation_failed') return 'Certains champs sont invalides. Vérifiez les erreurs indiquées.'
  if (error.status === 401) return 'Votre session n’est plus valide. Reconnectez-vous.'
  if (error.status === 403) return 'Le serveur a refusé cette action. Vérifiez votre rôle et la session.'
  if (error.status === 404) return 'Ce fournisseur ou contact n’existe plus ou n’est pas accessible.'
  return `La demande a été refusée (${error.code || error.status}).`
}

function validateSupplier(fields: SupplierFields): string {
  if (!fields.supplier_code.trim() || fields.supplier_code.length > 40 || fields.supplier_code.trim() !== fields.supplier_code)
    return 'Le code est obligatoire, limité à 40 caractères et sans espaces périphériques.'
  if (!fields.legal_name.trim() || fields.legal_name.length > 240 || fields.legal_name.trim() !== fields.legal_name)
    return 'La raison sociale est obligatoire, limitée à 240 caractères et sans espaces périphériques.'
  const lengths: [keyof SupplierFields, number][] = [
    ['trade_name', 240], ['tax_identifier', 80], ['registration_identifier', 80], ['email', 254],
    ['phone', 40], ['website', 500], ['address_line', 300], ['city', 120], ['country_code', 2], ['payment_terms', 300],
  ]
  for (const [field, maximum] of lengths) {
    const value = fields[field]
    if (value !== null && (value.length > maximum || !value.trim() || value.trim() !== value))
      return `${field.replaceAll('_', ' ')} : au plus ${maximum} caractères, sans valeur blanche ni espaces périphériques.`
  }
  if (fields.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email))
    return 'Renseignez une adresse e-mail valide.'
  if (fields.website) {
    try {
      const url = new URL(fields.website)
      if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname || url.username || url.password ||
          /\s|\p{Cc}/u.test(fields.website)) return 'Le site doit être une URL HTTP ou HTTPS valide, sans identifiants.'
    } catch { return 'Le site doit être une URL HTTP ou HTTPS absolue valide.' }
  }
  if (fields.country_code && !/^[A-Z]{2}$/.test(fields.country_code))
    return 'Le pays doit contenir deux lettres ASCII majuscules.'
  return ''
}

function validateContact(fields: SupplierContactFields): string {
  if (!fields.name.trim() || fields.name.length > 180 || fields.name.trim() !== fields.name)
    return 'Le nom est obligatoire, limité à 180 caractères et sans espaces périphériques.'
  if (fields.role !== null && (fields.role.length > 100 || !fields.role.trim() || fields.role.trim() !== fields.role))
    return 'Le rôle doit contenir au plus 100 caractères et ne pas être blanc.'
  if (fields.email !== null && (fields.email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email)))
    return 'Renseignez une adresse e-mail valide de 254 caractères maximum.'
  if (fields.phone !== null && (fields.phone.length > 40 || !fields.phone.trim() || fields.phone.trim() !== fields.phone))
    return 'Le téléphone doit contenir au plus 40 caractères et ne pas être blanc.'
  return ''
}

function OptionalText({
  id, label, value, maxLength, type = 'text', onChange,
}: {
  id: string
  label: string
  value: string | null
  maxLength: number
  type?: string
  onChange: (value: string | null) => void
}) {
  return <div>
    <label htmlFor={id} className="mb-1 block text-sm font-semibold text-slate-700">{label}</label>
    <input id={id} type={type} maxLength={maxLength} value={value ?? ''} onChange={event => onChange(event.target.value || null)} />
  </div>
}

export default function Suppliers({ user, onAuthFailure, onBusyChange, onPendingChangesChange }: Props) {
  const [items, setItems] = useState<Supplier[] | null>(null)
  const [listError, setListError] = useState('')
  const [listLoading, setListLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [reload, setReload] = useState(0)
  const [selected, setSelected] = useState<SupplierVersion | null>(null)
  const [contacts, setContacts] = useState<SupplierContact[] | null>(null)
  const [editorId, setEditorId] = useState<string | null>(null)
  const [fields, setFields] = useState<SupplierFields | null>(null)
  const [etag, setEtag] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [notice, setNotice] = useState('')
  const [writeGuard, setWriteGuard] = useState<'conflict' | 'uncertain' | null>(null)
  const [freshVersion, setFreshVersion] = useState<SupplierVersion | null>(null)
  const [retryReady, setRetryReady] = useState(false)
  const [contactEditorId, setContactEditorId] = useState<string | null>(null)
  const [contactDraft, setContactDraft] = useState<(SupplierContactFields & { is_active: boolean }) | null>(null)
  const [contactDirty, setContactDirty] = useState(false)
  const [contactBusy, setContactBusy] = useState(false)
  const [contactError, setContactError] = useState('')
  const [contactGuard, setContactGuard] = useState(false)
  const [contactRetryReady, setContactRetryReady] = useState(false)
  const [supplierProductsPending, setSupplierProductsPending] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  const contactReturnFocus = useRef<HTMLElement | null>(null)
  const detailSequence = useRef(0)
  const contactSequence = useRef(0)
  const supplierSelectionId = useRef<string | null>(null)
  const [detailTargetId, setDetailTargetId] = useState<string | null>(null)
  const isAdmin = user.role === 'Admin'

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      void listSuppliers(page, pageSize, search.trim()).then(result => {
        if (!active) return
        setItems(result.items)
        setTotalCount(result.total_count)
        setListError('')
        setListLoading(false)
        if (result.items.length === 0 && result.page > 1 && (result.page - 1) * result.page_size >= result.total_count) {
          setListLoading(true)
          setPage(Math.max(1, result.page - 1))
        }
      }).catch(error => {
        if (!active) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setListError(readableError(error))
        setListLoading(false)
      })
    }, search ? 220 : 0)
    return () => {
      window.clearTimeout(timer)
      active = false
    }
  }, [page, search, reload, onAuthFailure])

  useEffect(() => {
    onPendingChangesChange(Boolean((fields && dirty) || (contactDraft && contactDirty) || supplierProductsPending))
  }, [fields, dirty, contactDraft, contactDirty, supplierProductsPending, onPendingChangesChange])

  const loadList = () => {
    setListLoading(true)
    setListError('')
    setReload(value => value + 1)
  }

  const loadDetail = async (supplierId: string) => {
    const requestId = ++detailSequence.current
    ++contactSequence.current
    supplierSelectionId.current = supplierId
    setDetailTargetId(supplierId)
    setSelected(null)
    setContacts(null)
    setLoadingDetail(true)
    setFormError('')
    setContactError('')
    setContactEditorId(null)
    setContactDraft(null)
    setContactDirty(false)
    try {
      const version = await getSupplier(supplierId)
      if (requestId !== detailSequence.current) return
      setSelected(version)
      setDetailTargetId(null)
      setContacts(null)
      try {
        const contactRequestId = ++contactSequence.current
        const loadedContacts = await listSupplierContacts(supplierId)
        if (requestId !== detailSequence.current ||
            contactRequestId !== contactSequence.current ||
            supplierSelectionId.current !== supplierId) return
        setContacts(loadedContacts)
        setContactError('')
      } catch (error) {
        if (requestId !== detailSequence.current || supplierSelectionId.current !== supplierId) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setContactError(readableError(error))
      }
      if (requestId !== detailSequence.current) return
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setWriteGuard(null)
      setFreshVersion(null)
      setRetryReady(false)
      setContactGuard(false)
      setContactRetryReady(false)
    } catch (error) {
      if (requestId !== detailSequence.current) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    } finally {
      if (requestId === detailSequence.current) setLoadingDetail(false)
    }
  }

  const openNew = () => {
    ++detailSequence.current
    ++contactSequence.current
    supplierSelectionId.current = null
    setDetailTargetId(null)
    setSelected(null)
    setContacts(null)
    setEditorId('new')
    setFields({ ...blankSupplier })
    setEtag(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
    setNotice('')
  }

  const openEdit = () => {
    if (!selected) return
    setEditorId(selected.supplier.supplier_id)
    setFields(supplierFields(selected.supplier))
    setEtag(selected.etag)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
  }

  const changeField = <K extends keyof SupplierFields>(key: K, value: SupplierFields[K]) => {
    setFields(current => current ? { ...current, [key]: value } : current)
    setDirty(true)
    setFormError('')
    setFieldErrors({})
  }

  const cancelEditor = () => {
    if (dirty && !window.confirm('Abandonner le brouillon fournisseur non enregistré ?')) return
    setEditorId(null)
    setFields(null)
    setDirty(false)
    setFormError('')
    setFieldErrors({})
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
  }

  const submitSupplier = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!fields || !editorId || writeGuard) return
    const validation = validateSupplier(fields)
    if (validation) { setFormError(validation); setFieldErrors({}); return }
    if (editorId !== 'new' && !etag) {
      setFormError('Sauvegarde bloquée : l’ETag fort de cette fiche n’est pas accessible.')
      return
    }
    setBusy(true)
    onBusyChange(true)
    setFormError('')
    setFieldErrors({})
    setNotice('')
    try {
      const saved = editorId === 'new'
        ? await createSupplier(fields, user.id)
        : await updateSupplier(editorId, fields, etag!, user.id)
      const wasCreate = editorId === 'new'
      setSelected(saved)
      if (wasCreate) {
        supplierSelectionId.current = saved.supplier.supplier_id
        setContacts([])
      }
      setEditorId(null)
      setFields(null)
      setDirty(false)
      setWriteGuard(null)
      setFreshVersion(null)
      setRetryReady(false)
      setNotice(wasCreate ? 'Fournisseur créé.' : 'Modifications enregistrées.')
      loadList()
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
      setFieldErrors(error instanceof ApiError ? error.errors : {})
      const guard = error instanceof ApiError && (error.status === 412 || error.status === 428)
        ? 'conflict'
        : error instanceof ApiError && (error.status === 0 || error.status >= 500) ? 'uncertain' : null
      setWriteGuard(guard)
      setRetryReady(false)
      setFreshVersion(null)
    } finally {
      setBusy(false)
      onBusyChange(false)
    }
  }

  const rereadSupplier = async () => {
    const requestId = detailSequence.current
    const supplierId = supplierSelectionId.current
    if (!editorId || editorId === 'new') {
      try {
        const result = await listSuppliers(page, pageSize, search.trim())
        if (requestId !== detailSequence.current || supplierSelectionId.current !== supplierId) return
        setItems(result.items)
        setTotalCount(result.total_count)
        setListError('')
        setRetryReady(true)
        setFormError('La liste a été relue. Vérifiez si ce code fournisseur a déjà été créé avant toute nouvelle tentative.')
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setFormError(readableError(error))
      }
      return
    }
    try {
      const current = await getSupplier(editorId)
      if (requestId !== detailSequence.current || supplierSelectionId.current !== supplierId) return
      setFreshVersion(current)
      setSelected(current)
      setRetryReady(false)
      setFormError('Version serveur relue. Votre brouillon est conservé ; confirmez explicitement avant de le renvoyer.')
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setFormError(readableError(error))
    }
  }

  const approveSupplierRetry = () => {
    if (!window.confirm('Avez-vous vérifié le résultat de la demande précédente ? Autoriser explicitement une nouvelle tentative avec les données relues ?')) return
    if (freshVersion) setEtag(freshVersion.etag)
    setWriteGuard(null)
    setFreshVersion(null)
    setRetryReady(false)
    setFormError('')
  }

  const openNewContact = () => {
    if (!isAdmin) return
    setContactEditorId('new')
    setContactDraft({ ...blankContact, is_active: true })
    setContactDirty(false)
    setContactError('')
    setContactGuard(false)
    setContactRetryReady(false)
  }

  const openEditContact = (contact: SupplierContact) => {
    if (!isAdmin) return
    setContactEditorId(contact.supplier_contact_id)
    setContactDraft(contactFields(contact))
    setContactDirty(false)
    setContactError('')
    setContactGuard(false)
    setContactRetryReady(false)
  }

  const changeContact = <K extends keyof (SupplierContactFields & { is_active: boolean })>(
    key: K, value: (SupplierContactFields & { is_active: boolean })[K],
  ) => {
    setContactDraft(current => current ? { ...current, [key]: value } : current)
    setContactDirty(true)
    setContactError('')
  }

  const rereadContacts = async () => {
    if (!selected) return
    const supplierId = selected.supplier.supplier_id
    const requestId = ++contactSequence.current
    try {
      const loadedContacts = await listSupplierContacts(supplierId)
      if (requestId !== contactSequence.current || supplierSelectionId.current !== supplierId) return
      setContacts(loadedContacts)
      setContactError(contactGuard
        ? 'Les contacts ont été relus. Vérifiez si votre modification est déjà présente avant toute nouvelle tentative.'
        : '')
      setContactRetryReady(contactGuard)
    } catch (error) {
      if (requestId !== contactSequence.current || supplierSelectionId.current !== supplierId) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setContactError(readableError(error))
    }
  }

  const submitContact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selected || !contactEditorId || !contactDraft || contactGuard) return
    const validation = validateContact(contactDraft)
    if (validation) { setContactError(validation); return }
    const supplierId = selected.supplier.supplier_id
    const requestId = ++contactSequence.current
    setContactBusy(true)
    onBusyChange(true)
    setContactError('')
    try {
      if (contactEditorId === 'new') {
        await createSupplierContact(supplierId, {
          name: contactDraft.name,
          role: contactDraft.role,
          email: contactDraft.email,
          phone: contactDraft.phone,
          is_primary: contactDraft.is_primary,
        }, user.id)
      } else {
        const original = contacts?.find(item => item.supplier_contact_id === contactEditorId)
        if (!original) throw new ApiError(404, 'supplier_contact_not_found')
        const patch: SupplierContactPatch = {}
        if (contactDraft.name !== original.name) patch.name = contactDraft.name
        if (contactDraft.role !== original.role) patch.role = contactDraft.role
        if (contactDraft.email !== original.email) patch.email = contactDraft.email
        if (contactDraft.phone !== original.phone) patch.phone = contactDraft.phone
        if (contactDraft.is_primary !== original.is_primary) patch.is_primary = contactDraft.is_primary
        if (contactDraft.is_active !== original.is_active) patch.is_active = contactDraft.is_active
        if (!Object.keys(patch).length) {
          setContactError('Aucune modification à enregistrer.')
          return
        }
        await updateSupplierContact(supplierId, contactEditorId, patch, user.id)
      }
      if (requestId !== contactSequence.current || supplierSelectionId.current !== supplierId) return
      setContactEditorId(null)
      setContactDraft(null)
      setContactDirty(false)
      setContactGuard(false)
      setContactRetryReady(false)
      setNotice('Contact enregistré.')
      try {
        const loadedContacts = await listSupplierContacts(supplierId)
        if (requestId !== contactSequence.current || supplierSelectionId.current !== supplierId) return
        setContacts(loadedContacts)
        setContactError('')
      } catch (error) {
        if (requestId !== contactSequence.current || supplierSelectionId.current !== supplierId) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
        setContacts(null)
        setContactError(`Contact enregistré. Impossible de relire la liste : ${readableError(error)}`)
      }
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) void onAuthFailure(error)
      setContactError(readableError(error))
      setContactGuard(error instanceof ApiError && (error.status === 0 || error.status >= 500))
      setContactRetryReady(false)
    } finally {
      setContactBusy(false)
      onBusyChange(false)
    }
  }

  const cancelContact = () => {
    if (contactDirty && !window.confirm('Abandonner le brouillon de contact non enregistré ?')) return
    setContactEditorId(null)
    setContactDraft(null)
    setContactDirty(false)
    setContactGuard(false)
    setContactRetryReady(false)
    setContactError('')
  }

  const closeSupplierDialog = () => {
    if (busy || contactBusy) return
    if ((dirty || contactDirty || supplierProductsPending || writeGuard || contactGuard) &&
        !window.confirm('Abandonner les modifications fournisseur non enregistrées ?')) return
    ++detailSequence.current
    ++contactSequence.current
    supplierSelectionId.current = null
    setDetailTargetId(null)
    setSelected(null)
    setContacts(null)
    setEditorId(null)
    setFields(null)
    setDirty(false)
    setContactEditorId(null)
    setContactDraft(null)
    setContactDirty(false)
    setWriteGuard(null)
    setContactGuard(false)
    setFormError('')
    setContactError('')
    setLoadingDetail(false)
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const supplier = selected?.supplier

  return <section className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div>
        <p className="text-xs font-bold uppercase tracking-[.12em] text-blue-700">Organisation</p>
        <h1 ref={heading} tabIndex={-1} className="mt-1 text-3xl font-bold text-slate-900">Fournisseurs</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">Gérez les fiches fournisseurs, leurs contacts et leurs références produit. Les commandes et achats restent hors périmètre.</p>
      </div>
      {isAdmin && <button type="button" className="shrink-0 rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800" onClick={event => {
        returnFocus.current = event.currentTarget
        openNew()
      }}>Créer un fournisseur</button>}
    </header>
    {notice && <p role="status" className="rounded-lg border border-green-300 bg-green-50 p-3 text-green-900">{notice}</p>}

    {listError && <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{listError}</p><button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={loadList}>Relire la liste</button>
    </div>}
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-300 bg-white p-4 shadow-sm">
      <div className="min-w-0 flex-1">
        <label htmlFor="suppliers-search" className="mb-1 block text-sm font-semibold text-slate-700">Rechercher un fournisseur</label>
        <input id="suppliers-search" type="search" maxLength={100} value={search} onChange={event => { setListLoading(true); setSearch(event.target.value); setPage(1) }} placeholder="Code, raison sociale ou nom commercial" />
        <p className="mt-1 text-xs text-slate-600">La recherche porte sur le code et les noms du fournisseur.</p>
      </div>
    </div>
    {listLoading && <p role="status" aria-live="polite" className="rounded-lg bg-white p-4 text-slate-700">{search.trim() ? 'Recherche des fournisseurs…' : 'Chargement des fournisseurs…'}</p>}
    {!listLoading && items !== null && items.length === 0 && <div className="rounded-xl border border-slate-300 bg-white p-8 text-center">
      <h2 className="text-lg font-bold text-slate-800">{search.trim() ? 'Aucun résultat' : 'Aucun fournisseur'}</h2>
      <p className="mt-2 text-sm text-slate-600">{search.trim() ? 'Modifiez votre recherche.' : 'Aucun fournisseur n’est encore enregistré.'}</p>
    </div>}
    {!listLoading && items && items.length > 0 && <>
      <div className="overflow-x-auto rounded-xl border border-slate-300 bg-white shadow-sm" role="region" aria-label="Liste des fournisseurs, défilement horizontal disponible" aria-busy={listLoading} tabIndex={0}>
        <table className="min-w-[700px] w-full border-collapse text-left text-sm">
          <thead className="bg-slate-100 text-slate-700"><tr><th scope="col" className="px-4 py-3">Code</th><th scope="col" className="px-4 py-3">Fournisseur</th><th scope="col" className="px-4 py-3">Ville</th><th scope="col" className="px-4 py-3">État</th><th scope="col" className="px-4 py-3">Action</th></tr></thead>
          <tbody className="divide-y divide-slate-200">{items.map(item => <tr key={item.supplier_id} className="hover:bg-blue-50">
            <td className="px-4 py-3 font-mono">{item.supplier_code}</td>
            <td className="px-4 py-3"><span className="font-semibold text-slate-900">{item.legal_name}</span>{item.trade_name && <span className="block text-xs text-slate-600">{item.trade_name}</span>}</td>
            <td className="px-4 py-3">{item.city || '—'}</td>
            <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${item.is_active ? 'bg-green-100 text-green-900' : 'bg-slate-200 text-slate-700'}`}>{item.is_active ? 'Actif' : 'Inactif'}</span></td>
            <td className="px-4 py-3"><button type="button" className="catalogue-action-button rounded-md border border-blue-700 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50" onClick={event => {
              returnFocus.current = event.currentTarget
              void loadDetail(item.supplier_id)
            }}>Consulter</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <nav className="pagination" aria-label="Pagination des fournisseurs">
        <button type="button" className="quiet" disabled={page <= 1} onClick={() => { setListLoading(true); setPage(current => Math.max(1, current - 1)) }}>Page précédente</button>
        <span>Page {page} sur {totalPages} · {totalCount} fournisseur{totalCount === 1 ? '' : 's'}</span>
        <button type="button" className="quiet" disabled={page >= totalPages} onClick={() => { setListLoading(true); setPage(current => current + 1) }}>Page suivante</button>
      </nav>
    </>}

    {(supplier || editorId === 'new' || detailTargetId !== null) && <ActionDialog
      title={editorId === 'new' ? 'Créer un fournisseur' : editorId ? 'Modifier le fournisseur' : supplier?.legal_name ?? 'Consulter le fournisseur'}
      className={!editorId && supplier ? 'supplier-detail-dialog' : undefined}
      busy={busy || contactBusy}
      onClose={closeSupplierDialog}
      returnFocus={returnFocus}
    >
    {editorId && fields ? <div className="rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
      <form className="space-y-6" onSubmit={submitSupplier} noValidate>
        <section aria-labelledby="supplier-identity-heading">
          <h2 id="supplier-identity-heading" className="text-lg font-bold text-slate-800">Identification</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="supplier-code" className="mb-1 block text-sm font-semibold text-slate-700">Code fournisseur (obligatoire)</label>
              <input id="supplier-code" maxLength={40} required value={fields.supplier_code} onChange={event => changeField('supplier_code', event.target.value)} />
              <p className="mt-1 text-xs text-slate-600">40 caractères maximum ; le code doit être unique.</p>
            </div>
            <div>
              <label htmlFor="supplier-legal-name" className="mb-1 block text-sm font-semibold text-slate-700">Raison sociale (obligatoire)</label>
              <input id="supplier-legal-name" maxLength={240} required value={fields.legal_name} onChange={event => changeField('legal_name', event.target.value)} />
            </div>
            <OptionalText id="supplier-trade-name" label="Nom commercial" value={fields.trade_name} maxLength={240} onChange={value => changeField('trade_name', value)} />
            <OptionalText id="supplier-tax-id" label="Identifiant fiscal" value={fields.tax_identifier} maxLength={80} onChange={value => changeField('tax_identifier', value)} />
            <OptionalText id="supplier-registration-id" label="Identifiant d’enregistrement" value={fields.registration_identifier} maxLength={80} onChange={value => changeField('registration_identifier', value)} />
          </div>
        </section>
        <section aria-labelledby="supplier-contact-heading">
          <h2 id="supplier-contact-heading" className="text-lg font-bold text-slate-800">Coordonnées</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <OptionalText id="supplier-email" label="Adresse e-mail" value={fields.email} type="email" maxLength={254} onChange={value => changeField('email', value)} />
            <OptionalText id="supplier-phone" label="Téléphone" value={fields.phone} maxLength={40} onChange={value => changeField('phone', value)} />
            <OptionalText id="supplier-website" label="Site web (HTTP/HTTPS)" value={fields.website} type="url" maxLength={500} onChange={value => changeField('website', value)} />
          </div>
        </section>
        <section aria-labelledby="supplier-address-heading">
          <h2 id="supplier-address-heading" className="text-lg font-bold text-slate-800">Adresse</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <OptionalText id="supplier-address" label="Adresse" value={fields.address_line} maxLength={300} onChange={value => changeField('address_line', value)} />
            <OptionalText id="supplier-city" label="Ville" value={fields.city} maxLength={120} onChange={value => changeField('city', value)} />
            <div>
              <OptionalText id="supplier-country" label="Code pays (deux lettres majuscules)" value={fields.country_code} maxLength={2} onChange={value => changeField('country_code', value)} />
            </div>
          </div>
        </section>
        <section aria-labelledby="supplier-terms-heading">
          <h2 id="supplier-terms-heading" className="text-lg font-bold text-slate-800">Conditions de paiement</h2>
          <div className="mt-3 max-w-2xl">
            <label htmlFor="supplier-terms" className="mb-1 block text-sm font-semibold text-slate-700">Conditions convenues</label>
            <textarea id="supplier-terms" maxLength={300} rows={3} className="w-full rounded-lg border border-slate-500 bg-white p-3 text-slate-900" value={fields.payment_terms ?? ''} onChange={event => changeField('payment_terms', event.target.value || null)} />
          </div>
        </section>
        {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
        {Object.keys(fieldErrors).length > 0 && <ul className="list-inside list-disc text-sm text-red-900">
          {Object.entries(fieldErrors).map(([key, messages]) => <li key={key}>{key.replaceAll('_', ' ')} : {messages.join(', ')}</li>)}
        </ul>}
        {freshVersion && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p>Version relue : « {freshVersion.supplier.legal_name} » ({freshVersion.supplier.supplier_code}), ETag {freshVersion.etag ?? 'indisponible'}.</p>
          {freshVersion.etag && <button type="button" className="mt-3 rounded-lg bg-amber-800 px-3 py-2 text-white hover:bg-amber-900" onClick={approveSupplierRetry}>Conserver mon brouillon et le retenter avec cette version</button>}
        </div>}
        {writeGuard && <div className="flex flex-wrap gap-3">
          <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900 hover:bg-amber-50" onClick={() => void rereadSupplier()}>
            {editorId === 'new' ? 'Relire la liste sans renvoyer la création' : 'Relire la fiche serveur'}
          </button>
          {editorId === 'new' && retryReady && <button type="button" className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white" onClick={approveSupplierRetry}>J’ai vérifié le code, autoriser une nouvelle tentative</button>}
        </div>}
        {!isAdmin && <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">Votre rôle Admin n’est plus actif. Le brouillon est conservé, mais sa sauvegarde est désactivée.</p>}
        <div className="flex flex-wrap gap-3 border-t border-slate-200 pt-4">
          <button type="submit" disabled={busy || !isAdmin || writeGuard !== null || (editorId !== 'new' && !etag)} className="rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Enregistrement…' : editorId === 'new' ? 'Créer la fiche fournisseur' : 'Enregistrer les modifications'}</button>
          <button type="button" disabled={busy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800 hover:bg-slate-100" onClick={cancelEditor}>Annuler</button>
        </div>
      </form>
    </div> : supplier ? <div className="supplier-detail space-y-4">
      <div className="supplier-detail__actions flex flex-wrap gap-3">
        <button type="button" data-dialog-initial-focus className="rounded-lg border border-slate-500 bg-white px-3 py-2 font-semibold text-slate-800 hover:bg-slate-100" onClick={closeSupplierDialog}>Retour à la liste</button>
        {isAdmin && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white hover:bg-blue-800" onClick={openEdit}>Modifier la fiche</button>}
      </div>
      {loadingDetail && <p role="status">Relecture de la fiche fournisseur…</p>}
      {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
      <article className="supplier-detail__section rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-slate-800">Identification</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <Detail label="Code fournisseur" value={supplier.supplier_code} />
          <div className="supplier-detail__field">
            <dt>État</dt>
            <dd><span className={`supplier-detail__status ${supplier.is_active ? 'supplier-detail__status--active' : 'supplier-detail__status--inactive'}`}>{supplier.is_active ? 'Actif' : 'Inactif'}</span></dd>
          </div>
          <Detail label="Raison sociale" value={supplier.legal_name} />
          <Detail label="Nom commercial" value={supplier.trade_name} />
          <Detail label="Identifiant fiscal" value={supplier.tax_identifier} />
          <Detail label="Identifiant d’enregistrement" value={supplier.registration_identifier} />
        </dl>
      </article>
      <article className="supplier-detail__section rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-slate-800">Coordonnées et adresse</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <Detail label="E-mail" value={supplier.email} />
          <Detail label="Téléphone" value={supplier.phone} />
          <Detail label="Site web" value={supplier.website} />
          <Detail label="Adresse" value={supplier.address_line} />
          <Detail label="Ville" value={supplier.city} />
          <Detail label="Pays" value={supplier.country_code} />
          <Detail label="Conditions de paiement" value={supplier.payment_terms} />
        </dl>
      </article>
      <article className="supplier-detail__section rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
        <h2 className="text-lg font-bold text-slate-800">Audit</h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2">
          <Detail label="Créé le (UTC)" value={supplier.created_at_utc} />
          <Detail label="Créé par" value={supplier.created_by_user_id} />
          <Detail label="Modifié le (UTC)" value={supplier.updated_at_utc} />
          <Detail label="Modifié par" value={supplier.updated_by_user_id} />
        </dl>
      </article>
      <article className="supplier-detail__section rounded-xl border border-slate-300 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-bold text-slate-800">Contacts</h2>
            <p className="mt-1 text-sm text-slate-600">Un seul contact principal actif au maximum. Les modifications de contact ne disposent pas d’ETag.</p>
          </div>
          {isAdmin && <button type="button" className="rounded-lg bg-blue-700 px-3 py-2 font-semibold text-white" onClick={event => {
            contactReturnFocus.current = event.currentTarget
            openNewContact()
          }}>Ajouter un contact</button>}
        </div>
        {contacts === null ? <p role="status" className="mt-4">Chargement des contacts…</p> : contacts.length === 0
          ? <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">Aucun contact enregistré.</p>
          : <ul className="mt-4 divide-y divide-slate-200">
            {contacts.map(contact => <li key={contact.supplier_contact_id} className="flex flex-wrap items-start justify-between gap-4 py-4">
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">{contact.name} {contact.is_active && contact.is_primary && <span className="ml-2 rounded-full bg-blue-100 px-2 py-1 text-xs font-bold text-blue-900">Principal</span>}</p>
                <p className="text-sm text-slate-600">{contact.role || 'Rôle non renseigné'} · {contact.is_active ? 'Actif' : 'Inactif'}</p>
                <p className="break-all text-sm text-slate-700">{contact.email || 'E-mail non renseigné'} · {contact.phone || 'Téléphone non renseigné'}</p>
              </div>
              {isAdmin && <button type="button" className="rounded-lg border border-blue-700 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-50" onClick={event => {
                contactReturnFocus.current = event.currentTarget
                openEditContact(contact)
              }}>Modifier</button>}
            </li>)}
          </ul>}
        {contacts === null && contactError && <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">
        <p role="alert">{contactError}</p>
        <button type="button" className="mt-2 rounded-lg bg-blue-700 px-3 py-2 text-white" onClick={() => void rereadContacts()}>Relire les contacts</button>
        </div>}
        {contacts !== null && contactError && !contactEditorId && <p role="alert" className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{contactError}</p>}
      </article>
      <SupplierProductsSection
        key={supplier.supplier_id}
        supplier={supplier}
        user={user}
        onAuthFailure={onAuthFailure}
        onBusyChange={onBusyChange}
        onPendingChangesChange={setSupplierProductsPending}
      />
      {contactEditorId && contactDraft && <ActionDialog
        title={contactEditorId === 'new' ? 'Nouveau contact fournisseur' : 'Modifier le contact fournisseur'}
        busy={contactBusy}
        onClose={cancelContact}
        returnFocus={contactReturnFocus}
      >
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={submitContact} noValidate>
          <div>
            <label htmlFor="supplier-contact-name" className="mb-1 block text-sm font-semibold text-slate-700">Nom du contact (obligatoire)</label>
            <input id="supplier-contact-name" maxLength={180} required value={contactDraft.name} onChange={event => changeContact('name', event.target.value)} />
          </div>
          <OptionalText id="supplier-contact-role" label="Rôle" value={contactDraft.role} maxLength={100} onChange={value => changeContact('role', value)} />
          <OptionalText id="supplier-contact-email" label="E-mail du contact" type="email" value={contactDraft.email} maxLength={254} onChange={value => changeContact('email', value)} />
          <OptionalText id="supplier-contact-phone" label="Téléphone du contact" value={contactDraft.phone} maxLength={40} onChange={value => changeContact('phone', value)} />
          <label className="flex items-center gap-3 text-sm font-semibold text-slate-700">
            <input className="h-5 w-5" type="checkbox" checked={contactDraft.is_primary} onChange={event => changeContact('is_primary', event.target.checked)} />
            Contact principal
          </label>
          {contactEditorId !== 'new' && <label className="flex items-center gap-3 text-sm font-semibold text-slate-700">
            <input className="h-5 w-5" type="checkbox" checked={contactDraft.is_active} onChange={event => changeContact('is_active', event.target.checked)} />
            Contact actif
          </label>}
          {contactGuard && <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="button" className="rounded-lg border border-amber-700 bg-white px-3 py-2 font-semibold text-amber-900" onClick={() => void rereadContacts()}>Relire les contacts sans renvoyer la modification</button>
            {contactRetryReady && <button type="button" className="rounded-lg bg-amber-800 px-3 py-2 font-semibold text-white" onClick={() => {
              if (window.confirm('Avez-vous vérifié si la modification de contact a déjà abouti ? Autoriser explicitement une nouvelle tentative ?')) {
                setContactGuard(false)
                setContactRetryReady(false)
                setContactError('')
              }
            }}>J’ai vérifié, autoriser une nouvelle tentative</button>}
          </div>}
          {!isAdmin && <p role="status" className="sm:col-span-2">Votre rôle Admin n’est plus actif ; enregistrement désactivé.</p>}
          {contactError && <p role="alert" className="sm:col-span-2 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{contactError}</p>}
          <div className="flex flex-wrap gap-3 sm:col-span-2">
            <button type="submit" disabled={contactBusy || !isAdmin || contactGuard} className="rounded-lg bg-blue-700 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{contactBusy ? 'Enregistrement…' : contactEditorId === 'new' ? 'Créer le contact' : 'Enregistrer le contact'}</button>
            <button type="button" disabled={contactBusy} className="rounded-lg border border-slate-500 bg-white px-4 py-2.5 font-semibold text-slate-800" onClick={cancelContact}>Annuler</button>
          </div>
        </form>
      </ActionDialog>}
    </div> : detailTargetId ? <div>
      {loadingDetail && <p role="status">Chargement de la fiche fournisseur…</p>}
      {formError && <p role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-900">{formError}</p>}
    </div> : null}
    </ActionDialog>}
  </section>
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return <div className="supplier-detail__field min-w-0 border-b border-slate-100 pb-3">
    <dt className="text-xs font-bold uppercase tracking-wide text-slate-600">{label}</dt>
    <dd className="ml-0 mt-1 break-words text-sm text-slate-900">{value || 'Non renseigné'}</dd>
  </div>
}
