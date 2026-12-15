import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import SupplierProductsSection from './SupplierProductsSection'
import { ApiError } from '../../services/api'
import type { Product, Supplier, SupplierProduct, SupplierProductVersion, User } from '../../services/api'
import * as api from '../../services/api'

vi.mock('../../services/api', async () => {
  const actual = await vi.importActual<typeof import('../../services/api')>('../../services/api')
  return {
    ...actual,
    listSupplierProducts: vi.fn(),
    getSupplierProduct: vi.fn(),
    createSupplierProduct: vi.fn(),
    updateSupplierProduct: vi.fn(),
    listProducts: vi.fn(),
    getProduct: vi.fn(),
    listProductReferences: vi.fn(),
    listProductUnitConversions: vi.fn(),
    listProductPackagings: vi.fn(),
  }
})

const admin: User = {
  id: 'admin-id', email: 'admin@example.test', name: 'Admin', role: 'Admin', password_change_required: false,
}
const user: User = { ...admin, id: 'user-id', role: 'User' }
const supplier: Supplier = {
  supplier_id: '9007199254740993',
  supplier_code: 'SUP-01',
  legal_name: 'Fournisseur de test',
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
  is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z',
  created_by_user_id: null,
  updated_at_utc: null,
  updated_by_user_id: null,
}
const product: Product = {
  product_id: '9007199254740995',
  product_code: 'PRODUCT-01',
  name: 'Produit de test',
  description: null,
  product_type_code: 'REAGENT',
  product_type_name: 'Réactif',
  product_category_id: '1',
  product_category_code: 'CHEM',
  product_category_name: 'Chimie',
  base_unit_of_measure_id: '9007199254740997',
  base_unit_code: 'EA',
  base_unit_name: 'Unité',
  base_unit_decimal_places: 4,
  manufacturer_id: null,
  manufacturer_name: null,
  manufacturer_reference: null,
  minimum_stock_quantity: '0',
  maximum_stock_quantity: null,
  alert_threshold_quantity: null,
  shelf_life_days: null,
  storage_conditions: null,
  safety_data_sheet_uri: null,
  is_critical: false,
  requires_special_storage: false,
  is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z',
  created_by_user_id: null,
  updated_at_utc: null,
  updated_by_user_id: null,
}
const offer: SupplierProduct = {
  supplier_product_id: '9223372036854775807',
  supplier_id: supplier.supplier_id,
  product_id: product.product_id,
  product_code: product.product_code,
  product_name: product.name,
  supplier_product_code: 'SUP-REF-01',
  purchase_unit_of_measure_id: product.base_unit_of_measure_id,
  purchase_unit_code: product.base_unit_code,
  purchase_unit_name: product.base_unit_name,
  product_packaging_id: null,
  packaging_code: null,
  packaging_name: null,
  unit_price: '123456789012345.6789',
  currency_code: 'EUR',
  standard_lead_time_days: '5',
  minimum_order_quantity: '0.0001',
  valid_from: '2026-01-01',
  valid_to: null,
  is_preferred: false,
  is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z',
  created_by_user_id: null,
  updated_at_utc: null,
  updated_by_user_id: null,
}
const version: SupplierProductVersion = { supplier_product: offer, etag: '"AAAAAAAAAAA="' }
const freshVersion: SupplierProductVersion = {
  supplier_product: { ...offer, supplier_product_code: 'REFERENCE-SERVEUR' },
  etag: '"BBBBBBBBBBB="',
}
const baseProps = (role: 'Admin' | 'User' = 'Admin') => ({
  supplier,
  user: role === 'Admin' ? admin : user,
  onAuthFailure: vi.fn(async () => null),
  onBusyChange: vi.fn(),
  onPendingChangesChange: vi.fn(),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.mocked(api.listSupplierProducts).mockResolvedValue({
    items: [offer], page: 1, page_size: 20, total_count: 1,
  })
  vi.mocked(api.getSupplierProduct).mockResolvedValue(version)
  vi.mocked(api.listProducts).mockResolvedValue({
    items: [product], page: 1, page_size: 30, total_count: 1,
  })
  vi.mocked(api.getProduct).mockResolvedValue({ product, etag: null })
  vi.mocked(api.listProductReferences).mockResolvedValue({
    types: [], categories: [], units: [{
      unit_of_measure_id: product.base_unit_of_measure_id,
      code: product.base_unit_code,
      name: product.base_unit_name,
      dimension_code: 'COUNT',
      decimal_places: 4,
      is_active: true,
    }], manufacturers: [],
  })
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([])
  vi.mocked(api.listProductPackagings).mockResolvedValue([])
})

it('permet à User de consulter les offres fournisseur sans action d’écriture', async () => {
  render(<SupplierProductsSection {...baseProps('User')} />)
  expect(await screen.findByText('SUP-REF-01')).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: '≈ 123456789012345.68 EUR / EA' })).toHaveAttribute('title', 'Prix exact : 123456789012345.6789 EUR')
  fireEvent.click(screen.getByRole('button', { name: 'Détail' }))
  expect(await screen.findByRole('dialog', { name: 'Détail de l’offre' })).toBeInTheDocument()
  expect(await screen.findByRole('heading', { name: /Détail de l’offre ·/ })).toBeInTheDocument()
  expect(screen.getByText('123456789012345.6789 EUR')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Ajouter une référence' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Modifier' })).not.toBeInTheDocument()
  expect(api.createSupplierProduct).not.toHaveBeenCalled()
  expect(api.updateSupplierProduct).not.toHaveBeenCalled()
})

it('ouvre le détail et la modification dans un second dialogue et rend le focus', async () => {
  render(<dialog open aria-label="Fiche fournisseur"><SupplierProductsSection {...baseProps()} /></dialog>)
  const outer = screen.getByRole('dialog', { name: 'Fiche fournisseur' })
  const detailButton = await within(outer).findByRole('button', { name: 'Détail' })
  fireEvent.click(detailButton)
  let editor = screen.getByRole('dialog', { name: 'Détail de l’offre' })
  expect(editor).toHaveAttribute('open')
  expect(editor).toHaveAttribute('aria-modal', 'true')
  expect(await within(editor).findByText('123456789012345.6789 EUR')).toBeInTheDocument()
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Détail de l’offre' })).not.toBeInTheDocument()
  await waitFor(() => expect(detailButton).toHaveFocus())
  expect(outer).toHaveAttribute('open')

  const editButton = within(outer).getByRole('button', { name: 'Modifier' })
  fireEvent.click(editButton)
  editor = screen.getByRole('dialog', { name: 'Modifier la référence fournisseur' })
  expect(editor).toHaveAttribute('aria-modal', 'true')
  expect(await within(editor).findByLabelText('Référence produit chez le fournisseur (obligatoire)')).toHaveValue(offer.supplier_product_code)
  fireEvent.click(within(editor).getByRole('button', { name: 'Annuler' }))
  expect(screen.queryByRole('dialog', { name: 'Modifier la référence fournisseur' })).not.toBeInTheDocument()
  await waitFor(() => expect(editButton).toHaveFocus())
})

it('conserve le brouillon dans le dialogue si la fermeture est refusée', async () => {
  vi.mocked(window.confirm).mockReturnValue(false)
  render(<dialog open aria-label="Fiche fournisseur"><SupplierProductsSection {...baseProps()} /></dialog>)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const editor = screen.getByRole('dialog', { name: 'Modifier la référence fournisseur' })
  const reference = await within(editor).findByLabelText('Référence produit chez le fournisseur (obligatoire)')
  fireEvent.change(reference, { target: { value: 'BROUILLON' } })
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(window.confirm).toHaveBeenCalledOnce()
  expect(editor).toHaveAttribute('open')
  expect(reference).toHaveValue('BROUILLON')
})

it('modifie depuis le détail et affiche la version enregistrée dans le même dialogue', async () => {
  vi.mocked(api.updateSupplierProduct).mockResolvedValue(freshVersion)
  render(<dialog open aria-label="Fiche fournisseur"><SupplierProductsSection {...baseProps()} /></dialog>)
  fireEvent.click(await screen.findByRole('button', { name: 'Détail' }))
  const detail = screen.getByRole('dialog', { name: 'Détail de l’offre' })
  fireEvent.click(await within(detail).findByRole('button', { name: 'Modifier' }))
  const editor = screen.getByRole('dialog', { name: 'Modifier la référence fournisseur' })
  const reference = await within(editor).findByLabelText('Référence produit chez le fournisseur (obligatoire)')
  fireEvent.change(reference, { target: { value: 'REFERENCE-SERVEUR' } })
  await within(editor).findByText(/Unité de base/)
  fireEvent.click(within(editor).getByRole('button', { name: 'Enregistrer la référence' }))
  await waitFor(() => expect(api.updateSupplierProduct).toHaveBeenCalledOnce())
  const saved = await screen.findByRole('dialog', { name: 'Détail de l’offre' })
  expect(within(saved).getByRole('heading', { name: 'Détail de l’offre · REFERENCE-SERVEUR' })).toBeInTheDocument()
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
})

it('affiche les erreurs de lecture dans le dialogue et ignore une réponse après fermeture', async () => {
  let resolveDetail!: (value: SupplierProductVersion) => void
  const request = new Promise<SupplierProductVersion>(resolve => { resolveDetail = resolve })
  vi.mocked(api.getSupplierProduct).mockReturnValueOnce(request).mockRejectedValueOnce(new ApiError(503))
  render(<SupplierProductsSection {...baseProps()} />)
  const button = await screen.findByRole('button', { name: 'Détail' })
  fireEvent.click(button)
  const editor = screen.getByRole('dialog', { name: 'Détail de l’offre' })
  expect(within(editor).getByRole('status')).toHaveTextContent('Chargement')
  fireEvent.click(within(editor).getByRole('button', { name: 'Fermer le dialogue' }))
  await act(async () => { resolveDetail(version); await request })
  expect(screen.queryByRole('dialog', { name: 'Détail de l’offre' })).not.toBeInTheDocument()
  expect(screen.queryByText('123456789012345.6789 EUR')).not.toBeInTheDocument()
  fireEvent.click(button)
  const reopened = screen.getByRole('dialog', { name: 'Détail de l’offre' })
  expect(await within(reopened).findByRole('alert')).toHaveTextContent('Résultat incertain')
})

it('formate les prix de la liste sans modifier les valeurs exactes', async () => {
  const prices = ['1000.0000', '2.5000', '1.9999', '0.0001', '0.0000', null]
  vi.mocked(api.listSupplierProducts).mockResolvedValue({
    items: prices.map((price, index) => ({
      ...offer,
      supplier_product_id: String(index + 1),
      unit_price: price,
      currency_code: price === null ? null : 'EUR',
    })),
    page: 1, page_size: 20, total_count: prices.length,
  })
  render(<SupplierProductsSection {...baseProps('User')} />)

  expect(await screen.findByRole('cell', { name: '1000 EUR / EA' })).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: '2.50 EUR / EA' })).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: '≈ 2.00 EUR / EA' })).toHaveAttribute('title', 'Prix exact : 1.9999 EUR')
  expect(screen.getByRole('cell', { name: '≈ 0.00 EUR / EA' })).toHaveAttribute('title', 'Prix exact : 0.0001 EUR')
  expect(screen.getByRole('cell', { name: '0 EUR / EA' })).toBeInTheDocument()
  expect(screen.getByRole('cell', { name: 'Non renseigné' })).toBeInTheDocument()
  expect(screen.getByText(/prix arrondi à l’affichage/)).toBeInTheDocument()
})

it('affiche les valeurs arrondies dans les champs mais enregistre les valeurs exactes non modifiées', async () => {
  vi.mocked(api.updateSupplierProduct).mockResolvedValue(version)
  const handlers = baseProps()
  render(<SupplierProductsSection {...handlers} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const price = await screen.findByLabelText('Prix unitaire (facultatif)')
  const minimum = screen.getByLabelText('Quantité minimale d’achat')
  expect(price).toHaveValue('123456789012345.68')
  expect(minimum).toHaveValue('0.00')
  expect(price).toHaveAccessibleDescription(/Valeur arrondie/)
  expect(minimum).toHaveAccessibleDescription(/Valeur arrondie/)
  await waitFor(() => expect(handlers.onPendingChangesChange).toHaveBeenLastCalledWith(false))

  fireEvent.focus(price)
  expect(price).toHaveValue('123456789012345.6789')
  fireEvent.blur(price)
  expect(price).toHaveValue('123456789012345.68')
  fireEvent.focus(minimum)
  expect(minimum).toHaveValue('0.0001')
  fireEvent.blur(minimum)
  expect(minimum).toHaveValue('0.00')
  await screen.findByText(/Unité de base/)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  await waitFor(() => expect(api.updateSupplierProduct).toHaveBeenCalledWith(
    supplier.supplier_id, offer.supplier_product_id,
    expect.objectContaining({ unit_price: '123456789012345.6789', minimum_order_quantity: '0.0001' }),
    version.etag, admin.id,
  ))
})

it('formate les entiers et les décimales saisies sans perturber la saisie', async () => {
  const integerVersion = {
    ...version,
    supplier_product: { ...offer, unit_price: '1000.0000', minimum_order_quantity: '10.5000' },
  }
  vi.mocked(api.getSupplierProduct).mockResolvedValue(integerVersion)
  vi.mocked(api.updateSupplierProduct).mockResolvedValue(integerVersion)
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const price = await screen.findByLabelText('Prix unitaire (facultatif)')
  const minimum = screen.getByLabelText('Quantité minimale d’achat')
  expect(price).toHaveValue('1000')
  expect(minimum).toHaveValue('10.50')
  fireEvent.focus(price)
  expect(price).toHaveValue('1000')
  fireEvent.change(price, { target: { value: '2,' } })
  expect(price).toHaveValue('2,')
  fireEvent.change(price, { target: { value: '2,5' } })
  fireEvent.blur(price)
  expect(price).toHaveValue('2.50')
  fireEvent.focus(minimum)
  fireEvent.change(minimum, { target: { value: '0.0001' } })
  fireEvent.blur(minimum)
  expect(minimum).toHaveValue('0.00')
  await screen.findByText(/Unité de base/)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  await waitFor(() => expect(api.updateSupplierProduct).toHaveBeenCalledWith(
    supplier.supplier_id, offer.supplier_product_id,
    expect.objectContaining({ unit_price: '2,5', minimum_order_quantity: '0.0001' }),
    version.etag, admin.id,
  ))
})

it('accepte les zéros au-delà de quatre décimales sans modifier la valeur numérique', async () => {
  vi.mocked(api.updateSupplierProduct).mockResolvedValue(version)
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const price = await screen.findByLabelText('Prix unitaire (facultatif)')
  const minimum = screen.getByLabelText('Quantité minimale d’achat')
  fireEvent.focus(price)
  fireEvent.change(price, { target: { value: '1000.00000' } })
  fireEvent.blur(price)
  fireEvent.focus(minimum)
  fireEvent.change(minimum, { target: { value: '10.70000' } })
  fireEvent.blur(minimum)
  expect(price).toHaveValue('1000')
  expect(minimum).toHaveValue('10.70')
  await screen.findByText(/Unité de base/)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  await waitFor(() => expect(api.updateSupplierProduct).toHaveBeenCalledWith(
    supplier.supplier_id, offer.supplier_product_id,
    expect.objectContaining({ unit_price: '1000.0000', minimum_order_quantity: '10.7000' }),
    version.etag, admin.id,
  ))
})

it('laisse visibles les décimales invalides et refuse les quantités non positives', async () => {
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const minimum = await screen.findByLabelText('Quantité minimale d’achat')
  await screen.findByText(/Unité de base/)
  fireEvent.focus(minimum)
  fireEvent.change(minimum, { target: { value: '10.70001' } })
  fireEvent.blur(minimum)
  expect(minimum).toHaveValue('10.70001')
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  expect(screen.getByRole('alert')).toHaveTextContent('quantité minimale doit être strictement positive')
  expect(api.updateSupplierProduct).not.toHaveBeenCalled()

  fireEvent.focus(minimum)
  fireEvent.change(minimum, { target: { value: '0.00000' } })
  fireEvent.blur(minimum)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  expect(screen.getByRole('alert')).toHaveTextContent('quantité minimale doit être strictement positive')
  expect(api.updateSupplierProduct).not.toHaveBeenCalled()
})

it('conserve le brouillon de création dans un dialogue modal lorsque la fermeture est refusée', async () => {
  vi.mocked(window.confirm).mockReturnValue(false)
  render(<SupplierProductsSection {...baseProps()} />)
  const addButton = await screen.findByRole('button', { name: 'Ajouter une référence' })
  fireEvent.click(addButton)
  const dialog = await screen.findByRole('dialog', { name: 'Nouvelle référence fournisseur' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  fireEvent.change(await within(dialog).findByLabelText('Produit'), { target: { value: product.product_id } })
  const reference = within(dialog).getByLabelText('Référence produit chez le fournisseur (obligatoire)')
  fireEvent.change(reference, { target: { value: 'BROUILLON' } })
  fireEvent.keyDown(reference, { key: 'Escape' })
  expect(dialog).toBeInTheDocument()
  expect(reference).toHaveValue('BROUILLON')
  expect(api.createSupplierProduct).not.toHaveBeenCalled()
  vi.mocked(window.confirm).mockReturnValue(true)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Annuler' }))
  await waitFor(() => expect(dialog).not.toBeInTheDocument())
  await waitFor(() => expect(addButton).toHaveFocus())
})

it('crée une offre Admin avec IDs bigint et décimaux conservés comme chaînes exactes', async () => {
  vi.mocked(api.createSupplierProduct).mockResolvedValue(version)
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une référence' }))
  fireEvent.change(await screen.findByLabelText('Produit'), { target: { value: product.product_id } })
  expect(await screen.findByText(/Unité de base :/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Référence produit chez le fournisseur (obligatoire)'), {
    target: { value: 'SUP-EXACT-001' },
  })
  fireEvent.change(screen.getByLabelText('Prix unitaire (facultatif)'), {
    target: { value: '999999999999999.9999' },
  })
  fireEvent.change(screen.getByLabelText('Devise'), { target: { value: 'EUR' } })
  fireEvent.change(screen.getByLabelText('Quantité minimale d’achat'), { target: { value: '0.0001' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la référence' }))

  await waitFor(() => expect(api.createSupplierProduct).toHaveBeenCalledWith(
    supplier.supplier_id,
    {
      product_id: product.product_id,
      supplier_product_code: 'SUP-EXACT-001',
      purchase_unit_of_measure_id: product.base_unit_of_measure_id,
      product_packaging_id: null,
      unit_price: '999999999999999.9999',
      currency_code: 'EUR',
      standard_lead_time_days: null,
      minimum_order_quantity: '0.0001',
      valid_from: null,
      valid_to: null,
    },
    admin.id,
  ))
})

it('ne rejoue pas une création incertaine et exige une relecture avant la nouvelle tentative', async () => {
  vi.mocked(api.listSupplierProducts).mockImplementation(async (_supplierId, _page, _pageSize, search) =>
    search === 'NEW-REF'
      ? { items: [], page: 1, page_size: 20, total_count: 0 }
      : { items: [offer], page: 1, page_size: 20, total_count: 1 })
  vi.mocked(api.createSupplierProduct)
    .mockRejectedValueOnce(new ApiError(0, 'network_error'))
    .mockResolvedValue(version)
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une référence' }))
  fireEvent.change(await screen.findByLabelText('Produit'), { target: { value: product.product_id } })
  await screen.findByText(/Unité de base :/)
  fireEvent.change(screen.getByLabelText('Référence produit chez le fournisseur (obligatoire)'), {
    target: { value: 'NEW-REF' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la référence' }))
  expect(await screen.findByText(/Résultat incertain/)).toBeInTheDocument()
  expect(screen.getByLabelText('Référence produit chez le fournisseur (obligatoire)')).toHaveValue('NEW-REF')
  expect(screen.getByRole('button', { name: 'Créer la référence' })).toBeDisabled()
  expect(api.createSupplierProduct).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Relire sans renvoyer la mutation' }))
  expect(await screen.findByText(/La liste a été relue sans cette référence/)).toBeInTheDocument()
  expect(api.createSupplierProduct).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'J’ai vérifié, autoriser une nouvelle tentative' }))
  expect(api.createSupplierProduct).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Créer la référence' }))
  await waitFor(() => expect(api.createSupplierProduct).toHaveBeenCalledTimes(2))
})

it('conserve le brouillon après 412 et exige relecture et confirmation avant tout nouvel envoi', async () => {
  vi.mocked(api.getSupplierProduct).mockResolvedValueOnce(version).mockResolvedValue(freshVersion)
  vi.mocked(api.updateSupplierProduct)
    .mockRejectedValueOnce(new ApiError(412, 'etag_mismatch'))
    .mockResolvedValue(freshVersion)
  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }))
  const reference = await screen.findByLabelText('Référence produit chez le fournisseur (obligatoire)')
  fireEvent.change(reference, { target: { value: 'MON-BROUILLON' } })
  await screen.findByText(/Unité de base/)
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  expect(await screen.findByText(/a changé depuis sa lecture/)).toBeInTheDocument()
  expect(screen.getByLabelText('Référence produit chez le fournisseur (obligatoire)')).toHaveValue('MON-BROUILLON')
  expect(screen.getByRole('button', { name: 'Enregistrer la référence' })).toBeDisabled()
  expect(api.updateSupplierProduct).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Relire sans renvoyer la mutation' }))
  expect(await screen.findByText(/REFERENCE-SERVEUR/)).toBeInTheDocument()
  expect(screen.getByLabelText('Référence produit chez le fournisseur (obligatoire)')).toHaveValue('MON-BROUILLON')
  fireEvent.click(screen.getByRole('button', { name: 'J’ai vérifié, autoriser une nouvelle tentative' }))
  expect(screen.getByRole('button', { name: 'Enregistrer la référence' })).toBeEnabled()
  expect(api.updateSupplierProduct).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la référence' }))
  await waitFor(() => expect(api.updateSupplierProduct).toHaveBeenCalledTimes(2))
  expect(api.updateSupplierProduct).toHaveBeenLastCalledWith(
    supplier.supplier_id,
    offer.supplier_product_id,
    expect.objectContaining({ supplier_product_code: 'MON-BROUILLON' }),
    '"BBBBBBBBBBB="',
    admin.id,
  )
})

it('ignore le contexte produit reçu après un changement de produit', async () => {
  const secondProduct: Product = {
    ...product,
    product_id: '9007199254740996',
    product_code: 'PRODUCT-02',
    name: 'Deuxième produit',
    base_unit_of_measure_id: '9007199254740998',
    base_unit_code: 'BX',
    base_unit_name: 'Boîte',
  }
  let resolveFirstProduct!: (value: { product: Product; etag: null }) => void
  const firstProductRequest = new Promise<{ product: Product; etag: null }>((resolve) => {
    resolveFirstProduct = resolve
  })
  vi.mocked(api.listProducts).mockResolvedValue({
    items: [product, secondProduct], page: 1, page_size: 30, total_count: 2,
  })
  vi.mocked(api.getProduct).mockImplementation((id) =>
    id === product.product_id
      ? firstProductRequest
      : Promise.resolve({ product: secondProduct, etag: null }),
  )
  vi.mocked(api.listProductReferences).mockResolvedValue({
    types: [], categories: [], units: [
      {
        unit_of_measure_id: product.base_unit_of_measure_id,
        code: product.base_unit_code,
        name: product.base_unit_name,
        dimension_code: 'COUNT',
        decimal_places: 4,
        is_active: true,
      },
      {
        unit_of_measure_id: secondProduct.base_unit_of_measure_id,
        code: secondProduct.base_unit_code,
        name: secondProduct.base_unit_name,
        dimension_code: 'COUNT',
        decimal_places: 4,
        is_active: true,
      },
    ], manufacturers: [],
  })

  render(<SupplierProductsSection {...baseProps()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une référence' }))
  const productSelect = await screen.findByLabelText('Produit')
  fireEvent.change(productSelect, { target: { value: product.product_id } })
  fireEvent.change(productSelect, { target: { value: secondProduct.product_id } })
  expect(await screen.findByText('Boîte (BX)')).toBeInTheDocument()

  await act(async () => {
    resolveFirstProduct({ product, etag: null })
    await firstProductRequest
  })
  expect(screen.getByText('Boîte (BX)')).toBeInTheDocument()
  expect(screen.queryByText(/Unité \(EA\)/)).not.toBeInTheDocument()
})
