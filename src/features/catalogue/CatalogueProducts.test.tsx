import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import CatalogueProducts from './CatalogueProducts'
import { ApiError } from '../../services/api'
import type { Product, ProductFields, ProductReferences, ProductVersion, User } from '../../services/api'
import * as api from '../../services/api'

vi.mock('../../services/api', async () => {
  const actual = await vi.importActual<typeof import('../../services/api')>('../../services/api')
  return {
    ...actual,
    listProductReferences: vi.fn(),
    listProducts: vi.fn(),
    getProduct: vi.fn(),
    createProduct: vi.fn(),
    updateProduct: vi.fn(),
    listProductUnitConversions: vi.fn(),
    listProductPackagings: vi.fn(),
  }
})

const admin: User = { id: 'admin-id', email: 'admin@example.test', name: 'Admin', role: 'Admin', password_change_required: false }
const user: User = { ...admin, id: 'user-id', role: 'User' }
const references: ProductReferences = {
  types: [{ product_type_code: 'REAGENT', name: 'Réactif', description: null, is_active: true }],
  categories: [
    { product_category_id: '9007199254740993', parent_category_id: null, code: 'CHEM', name: 'Chimie', description: null, is_active: true },
    { product_category_id: '9007199254740995', parent_category_id: '9007199254740993', code: 'SOL', name: 'Solutions', description: null, is_active: true },
  ],
  units: [{ unit_of_measure_id: '9007199254740997', code: 'ML', name: 'Millilitre', dimension_code: 'VOLUME', decimal_places: 3, is_active: true }],
  manufacturers: [],
}
const fields: ProductFields = {
  product_code: 'DEMO-PROD-1', name: 'Produit de démonstration', description: null,
  product_type_code: 'REAGENT', product_category_id: '9007199254740995',
  base_unit_of_measure_id: '9007199254740997', manufacturer_id: null, manufacturer_reference: null,
  minimum_stock_quantity: '999999999999999.9999', maximum_stock_quantity: '999999999999999.9999',
  alert_threshold_quantity: '0.0001', shelf_life_days: 14, storage_conditions: null,
  safety_data_sheet_uri: null, is_critical: false, requires_special_storage: true,
}
const product: Product = {
  ...fields, product_id: '9007199254740999', product_type_name: 'Réactif',
  product_category_code: 'SOL', product_category_name: 'Solutions', base_unit_code: 'ML',
  base_unit_name: 'Millilitre', base_unit_decimal_places: 3, manufacturer_name: null,
  is_active: true, created_at_utc: '2026-01-01T00:00:00Z', created_by_user_id: null,
  updated_at_utc: null, updated_by_user_id: null,
}
const version: ProductVersion = { product, etag: '"AAAAAAAAAAA="' }
const emptyPage = { items: [], page: 1, page_size: 50, total_count: 0 }

const props = (role: 'Admin' | 'User' = 'Admin') => ({
  user: role === 'Admin' ? admin : user,
  onAuthFailure: vi.fn(async () => null),
  onBusyChange: vi.fn(),
  onPendingChangesChange: vi.fn(),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listProductReferences).mockResolvedValue(references)
  vi.mocked(api.listProducts).mockResolvedValue(emptyPage)
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([])
  vi.mocked(api.listProductPackagings).mockResolvedValue([])
  vi.mocked(api.getProduct).mockResolvedValue(version)
  vi.mocked(api.createProduct).mockResolvedValue(version)
  vi.mocked(api.updateProduct).mockResolvedValue(version)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  if (!HTMLDialogElement.prototype.showModal) {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value() { this.setAttribute('open', '') },
    })
  }
})

it('autorise la consultation aux deux rôles et réserve la création à Admin', async () => {
  const adminView = render(<CatalogueProducts {...props('Admin')} />)
  expect(await screen.findByRole('button', { name: 'Créer un produit' })).toBeInTheDocument()
  adminView.unmount()

  render(<CatalogueProducts {...props('User')} />)
  expect(await screen.findByRole('heading', { name: 'Produits' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Créer un produit' })).not.toBeInTheDocument()
  expect(await screen.findByText('Aucun produit')).toBeInTheDocument()
})

it('présente la hiérarchie des catégories et permet une création sans fabricant', async () => {
  render(<CatalogueProducts {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un produit' }))
  const category = await screen.findByLabelText('Catégorie (obligatoire)')
  expect(screen.getByRole('option', { name: /Solutions \(SOL\)/ })).toBeInTheDocument()
  fireEvent.change(category, { target: { value: '9007199254740995' } })
  fireEvent.change(screen.getByLabelText('Type (obligatoire)'), { target: { value: 'REAGENT' } })
  fireEvent.change(screen.getByLabelText('Unité de base (obligatoire)'), { target: { value: '9007199254740997' } })
  fireEvent.change(screen.getByLabelText('Code produit (obligatoire)'), { target: { value: fields.product_code } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: fields.name } })
  expect(await screen.findByText('Aucun fabricant référencé. Le produit peut être créé sans fabricant.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche' }))

  await waitFor(() => expect(api.createProduct).toHaveBeenCalled())
  const submitted = vi.mocked(api.createProduct).mock.calls[0][0]
  expect(submitted.manufacturer_id).toBeNull()
  expect(submitted.minimum_stock_quantity).toBe('0')
  expect(submitted.description).toBeNull()
  expect(submitted.product_category_id).toBe('9007199254740995')
  expect(await screen.findByRole('heading', { name: product.name })).toBeInTheDocument()
})

it('garde la liste derrière le détail produit et ouvre les unités dans un second dialogue', async () => {
  vi.mocked(api.listProducts).mockResolvedValue({ items: [product], page: 1, page_size: 50, total_count: 1 })
  const handlers = props('Admin')
  render(<CatalogueProducts {...handlers} />)
  fireEvent.change(await screen.findByLabelText('Recherche par code ou nom'), { target: { value: 'DEMO' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))

  const dialog = await screen.findByRole('dialog', { name: product.name })
  expect(screen.getByLabelText('Recherche par code ou nom')).toHaveValue('DEMO')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  expect(dialog).toHaveTextContent('Produit : Produit de démonstration (DEMO-PROD-1)')

  fireEvent.click(within(dialog).getByRole('button', { name: 'Ajouter une unité alternative' }))
  expect(screen.getAllByRole('dialog')).toHaveLength(2)
  const editor = screen.getByRole('dialog', { name: 'Nouvelle unité alternative' })
  expect(within(editor).getByLabelText('Unité alternative')).toBeInTheDocument()
  await waitFor(() => expect(handlers.onPendingChangesChange).toHaveBeenLastCalledWith(false))

  vi.mocked(window.confirm).mockClear()
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: product.name })).toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'Nouvelle unité alternative' })).not.toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Retour à la liste' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(window.confirm).not.toHaveBeenCalled()
})

it('affiche et conserve les références inactives déjà associées sans bloquer la modification', async () => {
  const inactiveReferences: ProductReferences = {
    types: [{ product_type_code: 'REAGENT', name: 'Réactif', description: null, is_active: false }],
    categories: [{ product_category_id: '9007199254740995', parent_category_id: null, code: 'SOL', name: 'Solutions', description: null, is_active: false }],
    units: [{ unit_of_measure_id: '9007199254740997', code: 'ML', name: 'Millilitre', dimension_code: 'VOLUME', decimal_places: 3, is_active: false }],
    manufacturers: [{ manufacturer_id: '9007199254740999', name: 'Fabricant historique', country_code: null, website: null, is_active: false }],
  }
  const inactiveProduct = { ...product, manufacturer_id: '9007199254740999', manufacturer_name: 'Fabricant historique' }
  vi.mocked(api.listProductReferences).mockResolvedValue(inactiveReferences)
  vi.mocked(api.listProducts).mockResolvedValue({ items: [inactiveProduct], page: 1, page_size: 50, total_count: 1 })
  vi.mocked(api.getProduct).mockResolvedValue({ product: inactiveProduct, etag: version.etag })
  render(<CatalogueProducts {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier la fiche' }))

  expect(await screen.findByRole('option', { name: 'Réactif — inactive, association conservée' })).toBeInTheDocument()
  expect(screen.getByLabelText('Unité de base (obligatoire)')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Enregistrer les modifications' })).toBeEnabled()
})

it('ignore les réponses de liste périmées après changement de filtre', async () => {
  let resolveFirst!: (value: typeof emptyPage) => void
  let resolveSecond!: (value: typeof emptyPage) => void
  vi.mocked(api.listProducts)
    .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
    .mockReturnValueOnce(new Promise(resolve => { resolveSecond = resolve }))
  render(<CatalogueProducts {...props('User')} />)
  await screen.findByRole('heading', { name: 'Produits' })
  await waitFor(() => expect(api.listProducts).toHaveBeenCalledTimes(1))
  fireEvent.change(screen.getByLabelText('Type', { selector: 'select' }), { target: { value: 'REAGENT' } })
  await waitFor(() => expect(api.listProducts).toHaveBeenCalledTimes(2))
  resolveSecond(emptyPage)
  await screen.findByText('Aucun résultat')
  resolveFirst({ ...emptyPage, total_count: 1 })
  await waitFor(() => expect(screen.queryByText('Chargement des produits…')).not.toBeInTheDocument())
  expect(screen.getByText('Aucun résultat')).toBeInTheDocument()
})

it('ignore le détail périmé si une sélection plus récente se termine avant lui', async () => {
  const firstProduct = { ...product, product_id: '9007199254741001', name: 'Premier produit' }
  const secondProduct = { ...product, product_id: '9007199254741003', name: 'Deuxième produit' }
  let resolveFirst!: (value: ProductVersion) => void
  let resolveSecond!: (value: ProductVersion) => void
  vi.mocked(api.listProducts).mockResolvedValue({
    items: [firstProduct, secondProduct], page: 1, page_size: 50, total_count: 2,
  })
  vi.mocked(api.getProduct)
    .mockReturnValueOnce(new Promise(resolve => { resolveFirst = resolve }))
    .mockReturnValueOnce(new Promise(resolve => { resolveSecond = resolve }))
  render(<CatalogueProducts {...props('User')} />)
  const consultButtons = await screen.findAllByRole('button', { name: 'Consulter' })

  fireEvent.click(consultButtons[0])
  fireEvent.click(consultButtons[1])
  resolveSecond({ product: secondProduct, etag: version.etag })
  expect(await screen.findByRole('heading', { name: 'Deuxième produit' })).toBeInTheDocument()
  resolveFirst({ product: firstProduct, etag: version.etag })
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Deuxième produit' })).toBeInTheDocument())
})

it('applique filtres, recherche et pagination au serveur', async () => {
  vi.mocked(api.listProducts).mockResolvedValue({ items: [product], page: 1, page_size: 50, total_count: 51 })
  render(<CatalogueProducts {...props('User')} />)
  await screen.findByRole('button', { name: 'Consulter' })
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
  await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith(2, 50, expect.any(Object)))
  fireEvent.change(screen.getByLabelText('Type', { selector: 'select' }), { target: { value: 'REAGENT' } })
  await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith(1, 50, expect.objectContaining({ productTypeCode: 'REAGENT' })))
  fireEvent.change(screen.getByLabelText('Recherche par code ou nom'), { target: { value: 'DEMO-PROD' } })
  await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith(1, 50, expect.objectContaining({ search: 'DEMO-PROD' })), { timeout: 1500 })
})

it('ne rejoue pas une création au résultat incertain et conserve le brouillon pendant la vérification', async () => {
  vi.mocked(api.createProduct).mockRejectedValueOnce(new ApiError(0))
  render(<CatalogueProducts {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un produit' }))
  fireEvent.change(await screen.findByLabelText('Code produit (obligatoire)'), { target: { value: 'UNCERTAIN-1' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Fiche incertaine' } })
  fireEvent.change(screen.getByLabelText('Type (obligatoire)'), { target: { value: 'REAGENT' } })
  fireEvent.change(screen.getByLabelText('Catégorie (obligatoire)'), { target: { value: '9007199254740995' } })
  fireEvent.change(screen.getByLabelText('Unité de base (obligatoire)'), { target: { value: '9007199254740997' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Résultat incertain')
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier le code dans le catalogue sans renvoyer la création' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Aucune fiche portant exactement le code UNCERTAIN-1')
  expect(screen.getByLabelText('Code produit (obligatoire)')).toHaveValue('UNCERTAIN-1')
  expect(api.createProduct).toHaveBeenCalledTimes(1)
})

it('conserve le brouillon après 412, bloque la répétition puis demande confirmation avant remplacement', async () => {
  const latest: ProductVersion = { product: { ...product, name: 'Nom serveur récent' }, etag: '"BBBBBBBBBBB="' }
  vi.mocked(api.listProducts).mockResolvedValue({ items: [product], page: 1, page_size: 50, total_count: 1 })
  vi.mocked(api.getProduct).mockResolvedValueOnce(version).mockResolvedValueOnce(latest)
  vi.mocked(api.updateProduct).mockRejectedValueOnce(new ApiError(412, 'etag_mismatch')).mockResolvedValueOnce(latest)
  render(<CatalogueProducts {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier la fiche' }))
  expect(screen.getByLabelText('Unité de base (obligatoire)')).toBeDisabled()
  const name = await screen.findByLabelText('Nom (obligatoire)')
  fireEvent.change(name, { target: { value: 'Brouillon à préserver' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('brouillon est conservé')
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Brouillon à préserver')
  expect(screen.getByRole('button', { name: 'Enregistrer les modifications' })).toBeDisabled()

  fireEvent.click(screen.getByRole('button', { name: 'Relire la version serveur' }))
  expect(await screen.findByRole('button', { name: 'Remplacer mon brouillon par la version serveur' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Remplacer mon brouillon par la version serveur' }))
  expect(window.confirm).toHaveBeenCalled()
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Nom serveur récent')
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
  await waitFor(() => expect(api.updateProduct).toHaveBeenLastCalledWith(product.product_id, expect.objectContaining({ name: 'Nom serveur récent' }), latest.etag, admin.id))
})
