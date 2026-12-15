import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import ProductCompositionSection from './ProductCompositionSection'
import { ApiError } from '../../services/api'
import type {
  Product,
  ProductCompositionCatalog,
  ProductCompositionVersionWithEtag,
  User,
} from '../../services/api'
import * as api from '../../services/api'

vi.mock('../../services/api', async () => {
  const actual = await vi.importActual<typeof import('../../services/api')>('../../services/api')
  return {
    ...actual,
    listProductCompositions: vi.fn(),
    getProductCompositionVersion: vi.fn(),
    listProducts: vi.fn(),
    createProductCompositionDraft: vi.fn(),
    updateProductCompositionDraft: vi.fn(),
    publishProductComposition: vi.fn(),
  }
})

const admin: User = {
  id: 'admin-id', email: 'admin@example.test', name: 'Admin', role: 'Admin', password_change_required: false,
}
const user: User = { ...admin, id: 'user-id', role: 'User' }
const product: Product = {
  product_id: '9007199254740993',
  product_code: 'KIT-01',
  name: 'Coffret',
  description: null,
  product_type_code: 'REAGENT',
  product_type_name: 'Réactif',
  product_category_id: '1',
  product_category_code: 'KIT',
  product_category_name: 'Coffrets',
  base_unit_of_measure_id: '9007199254740997',
  base_unit_code: 'EA',
  base_unit_name: 'Coffret',
  base_unit_decimal_places: 0,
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

const makeVersion = (quantity: string, etag: string): ProductCompositionVersionWithEtag => ({
  etag,
  version: {
    product_id: product.product_id,
    version_number: 1,
    status_code: 'Draft',
    is_current: false,
    created_at_utc: '2026-01-01T00:00:00Z',
    created_by_user_id: admin.id,
    updated_at_utc: null,
    updated_by_user_id: null,
    published_at_utc: null,
    published_by_user_id: null,
    lines: [{
      component_product_id: '9007199254740995',
      product_code: 'R1',
      product_name: 'Réactif R1',
      quantity,
      unit_of_measure_id: '9007199254740997',
      unit_code: 'EA',
      unit_name: 'Flacon',
    }],
  },
})

const initialVersion = makeVersion('4', '"AAAAAAAAAAA="')
const latestVersion = makeVersion('5', '"BBBBBBBBBBB="')
const catalog: ProductCompositionCatalog = {
  product_id: product.product_id,
  current_version_number: null,
  versions: [{
    version_number: 1,
    status_code: 'Draft',
    is_current: false,
    created_at_utc: '2026-01-01T00:00:00Z',
    created_by_user_id: admin.id,
    updated_at_utc: null,
    updated_by_user_id: null,
    published_at_utc: null,
    published_by_user_id: null,
  }],
}

const props = (role: 'Admin' | 'User' = 'Admin') => ({
  product,
  user: role === 'Admin' ? admin : user,
  isAdmin: role === 'Admin',
  onAuthFailure: vi.fn(async () => null),
  onPendingChangesChange: vi.fn(),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.mocked(api.listProductCompositions).mockResolvedValue(catalog)
  vi.mocked(api.getProductCompositionVersion).mockResolvedValue(initialVersion)
  vi.mocked(api.listProducts).mockResolvedValue({ items: [], page: 1, page_size: 100, total_count: 0 })
  vi.mocked(api.updateProductCompositionDraft).mockResolvedValue(initialVersion)
})

it('permet à User de consulter les versions sans actions d’écriture', async () => {
  render(<ProductCompositionSection {...props('User')} />)

  expect(await screen.findByText('Réactif R1 (R1)')).toBeInTheDocument()
  expect(screen.getByText((_, element) =>
    element?.tagName === 'LI' && /4\s+Flacon \(EA\)/.test(element.textContent ?? ''))).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Modifier le brouillon' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Publier cette version' })).not.toBeInTheDocument()
  expect(api.updateProductCompositionDraft).not.toHaveBeenCalled()
})

it('conserve le brouillon sur 412 et n’enregistre qu’après décision explicite avec le nouvel ETag', async () => {
  vi.mocked(api.getProductCompositionVersion)
    .mockResolvedValueOnce(initialVersion)
    .mockResolvedValueOnce(latestVersion)
  vi.mocked(api.updateProductCompositionDraft)
    .mockRejectedValueOnce(new ApiError(412, 'etag_mismatch'))
    .mockResolvedValueOnce(latestVersion)
  render(<ProductCompositionSection {...props()} />)

  fireEvent.click(await screen.findByRole('button', { name: 'Modifier le brouillon' }))
  const quantity = await screen.findByLabelText('Quantité — Réactif R1')
  fireEvent.change(quantity, { target: { value: '6.00000001' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }))

  expect(await screen.findByText(/La composition a changé depuis sa lecture/)).toBeInTheDocument()
  expect(api.updateProductCompositionDraft).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText('Quantité — Réactif R1')).toHaveValue('6.00000001')

  fireEvent.click(screen.getByRole('button', { name: 'Relire la version serveur sans renvoyer la mutation' }))
  expect(await screen.findByText(/Version serveur relue : 1, état Draft/)).toBeInTheDocument()
  expect(api.updateProductCompositionDraft).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Utiliser cet ETag avec mon brouillon' }))
  expect(screen.getByLabelText('Quantité — Réactif R1')).toHaveValue('6.00000001')
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le brouillon' }))

  await waitFor(() => expect(api.updateProductCompositionDraft).toHaveBeenCalledTimes(2))
  expect(api.updateProductCompositionDraft).toHaveBeenLastCalledWith(product.product_id, 1, [{
    component_product_id: '9007199254740995',
    unit_of_measure_id: '9007199254740997',
    quantity: '6.00000001',
  }], latestVersion.etag, admin.id)
})
