import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import ReceiptPreparations from './ReceiptPreparations'
import type { PurchaseOrder, User } from '../../services/api'

const api = vi.hoisted(() => ({
  listReceiptPreparations: vi.fn(),
  listPurchaseOrders: vi.fn(),
  getReceiptPreparation: vi.fn(),
  getPurchaseOrder: vi.fn(),
  findReceiptPreparationBarcode: vi.fn(),
  createReceiptPreparation: vi.fn(),
  updateReceiptPreparation: vi.fn(),
  abandonReceiptPreparation: vi.fn(),
  listWarehouses: vi.fn(),
  listStorageLocations: vi.fn(),
  validateReceiptPreparation: vi.fn(),
}))

vi.mock('../../services/api', () => ({
  ApiError: class ApiError extends Error {
    status = 0
    code = ''
    errors = {}
  },
  ...api,
}))

vi.mock('../../components/ActionDialog', () => ({
  default: ({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) =>
    <section
      role="dialog"
      aria-label={title}
      onKeyDown={event => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <h2>{title}</h2>{children}
    </section>,
}))

const user: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'Admin',
  password_change_required: false,
}

const order: PurchaseOrder = {
  purchase_order_id: '91',
  order_number: 'PO-91',
  supplier_id: '15',
  supplier_name: 'Fournisseur test',
  purchase_request_id: '12',
  request_number: 'PR-12',
  status_code: 'Submitted',
  expected_delivery_date: null,
  currency_code: 'EUR',
  line_count: 1,
  total_amount: '2.5',
  created_at_utc: '2026-01-01T00:00:00Z',
  ordered_at_utc: '2026-01-01T00:00:00Z',
  notes: null,
  created_by_user_id: user.id,
  updated_at_utc: null,
  updated_by_user_id: null,
  status_history: [],
  lines: [{
    purchase_order_line_id: '9007199254740995',
    purchase_request_line_id: '22',
    product_id: '20',
    product_code: 'REAGENT-20',
    product_name: 'Réactif de test',
    requested_quantity: '2.5',
    requested_unit_of_measure_id: '3',
    requested_unit_code: 'EA',
    requested_unit_name: 'Unité',
    supplier_product_id: '700',
    supplier_product_code: 'REF-700',
    ordered_quantity: '2.5000',
    unit_of_measure_id: '3',
    unit_code: 'EA',
    unit_name: 'Unité',
    has_purchase_unit_snapshot: true,
    product_packaging_id_snapshot: null,
    packaging_code: null,
    packaging_name: null,
    has_packaging_snapshot: false,
    requested_base_units_per_unit: '1',
    base_units_per_purchase_unit: '1',
    unit_price: '1',
    currency_code: 'EUR',
    standard_lead_time_days: null,
    minimum_order_quantity: null,
    line_total: '2.5',
    has_composition_history: false,
    composition_snapshot: null,
    current_composition: null,
  }],
}

const kitOrder: PurchaseOrder = {
  ...order,
  lines: [{
    ...order.lines[0],
    has_composition_history: true,
    composition_snapshot: {
      product_id: '20',
      product_code: 'KIT-20',
      product_name: 'Coffret de test',
      version_number: 3,
      published_at_utc: '2026-01-01T00:00:00Z',
      components: [
        {
          component_product_id: '31',
          product_code: 'R1',
          product_name: 'R1',
          quantity_per_kit: '4',
          unit_of_measure_id: '3',
          unit_code: 'EA',
          unit_name: 'Unité',
        },
        {
          component_product_id: '32',
          product_code: 'R2',
          product_name: 'R2',
          quantity_per_kit: '1',
          unit_of_measure_id: '3',
          unit_code: 'EA',
          unit_name: 'Unité',
        },
      ],
    },
  }],
}

const partiallyReceivedOrder: PurchaseOrder = {
  ...order,
  purchase_order_id: '92',
  order_number: 'PO-92',
  status_code: 'PartiallyReceived',
}

beforeEach(() => {
  vi.clearAllMocks()
  api.listReceiptPreparations.mockResolvedValue({
    items: [], page: 1, page_size: 10, total_count: 0,
  })
  api.listPurchaseOrders.mockImplementation((
    _page: number, _pageSize: number, _search: string, statusCode: string,
  ) => {
    const item = statusCode === 'PartiallyReceived' ? partiallyReceivedOrder : order
    return Promise.resolve({
      items: [{
        purchase_order_id: item.purchase_order_id,
        order_number: item.order_number,
        supplier_id: item.supplier_id,
        supplier_name: item.supplier_name,
        purchase_request_id: item.purchase_request_id,
        request_number: item.request_number,
        status_code: item.status_code,
        expected_delivery_date: null,
        currency_code: item.currency_code,
        line_count: 1,
        total_amount: item.total_amount,
        created_at_utc: item.created_at_utc,
      }],
      page: 1,
      page_size: 100,
      total_count: 1,
    })
  })
  api.getPurchaseOrder.mockResolvedValue({ order, etag: '"AAAAAAAAAAA="' })
  api.findReceiptPreparationBarcode.mockResolvedValue({
    match_status: 'Matched',
    purchase_order_line_id: '9007199254740995',
    product_name: 'Réactif de test',
  })
})

it('propose les commandes Submitted et PartiallyReceived à préparer', async () => {
  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Aucune préparation enregistrée.')
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle préparation' }))

  expect(await screen.findByRole('option', {
    name: /PO-92 · Fournisseur test · Partiellement reçue/,
  })).toBeInTheDocument()
  expect(screen.getByRole('option', {
    name: /PO-91 · Fournisseur test · Envoyée/,
  })).toBeInTheDocument()
  expect(api.listPurchaseOrders).toHaveBeenCalledWith(1, 100, '', 'Submitted')
  expect(api.listPurchaseOrders).toHaveBeenCalledWith(1, 100, '', 'PartiallyReceived')
})

it('recherche un code exact sans incrémenter la quantité préparée', async () => {
  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Aucune préparation enregistrée.')
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle préparation' }))
  fireEvent.change(screen.getByLabelText('Commande ouverte à préparer'), { target: { value: order.purchase_order_id } })
  await screen.findByText('Réactif de test · REAGENT-20')
  fireEvent.change(screen.getByLabelText(/Recherche exacte par code-barres/), { target: { value: 'CODE-001' } })
  fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))
  await screen.findByText(/La quantité n’a pas été modifiée/)

  await waitFor(() => {
    expect(screen.getByLabelText(/Quantité conforme déclarée/).getAttribute('value')).toBe('0')
  })
  expect(api.findReceiptPreparationBarcode).toHaveBeenCalledWith(order.purchase_order_id, 'CODE-001')
  expect(api.createReceiptPreparation).not.toHaveBeenCalled()
})

it('présente les préparations enregistrées avec leur état et leurs volumes', async () => {
  api.listReceiptPreparations.mockResolvedValue({
    items: [{
      receipt_preparation_id: 'prep-1',
      purchase_order_id: order.purchase_order_id,
      order_number: order.order_number,
      supplier_name: order.supplier_name,
      status_code: 'Draft',
      created_at_utc: '2026-01-01T00:00:00Z',
      created_by_user_id: user.id,
      updated_at_utc: null,
      line_count: 2,
      group_count: 3,
      ticket_count: 1,
    }],
    page: 1,
    page_size: 10,
    total_count: 1,
  })

  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)

  expect(await screen.findByRole('region', { name: 'Préparations enregistrées' })).toBeInTheDocument()
  expect(screen.getByText('Brouillon actif')).toBeInTheDocument()
  expect(screen.getByLabelText('2 lignes, 3 groupes, 1 ticket')).toBeInTheDocument()
  expect(screen.getByText('Page 1 sur 1')).toBeInTheDocument()
})

it('bloque le scan quand la commande ne conserve pas de code-barres historique', async () => {
  api.findReceiptPreparationBarcode.mockResolvedValue({
    match_status: 'SnapshotUnavailable',
    purchase_order_line_id: null,
    product_name: null,
  })
  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Aucune préparation enregistrée.')
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle préparation' }))
  fireEvent.change(screen.getByLabelText('Commande ouverte à préparer'), { target: { value: order.purchase_order_id } })
  await screen.findByText('Réactif de test · REAGENT-20')
  fireEvent.change(screen.getByLabelText(/Recherche exacte par code-barres/), { target: { value: 'CODE-001' } })
  fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))
  await screen.findByText(/Scan bloqué : cette commande ne conserve pas le code-barres historique/)

  expect(api.createReceiptPreparation).not.toHaveBeenCalled()
})

it('conserve le brouillon si la fermeture par Échap est refusée', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Aucune préparation enregistrée.')
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle préparation' }))
  fireEvent.change(screen.getByLabelText('Commande ouverte à préparer'), { target: { value: order.purchase_order_id } })
  await screen.findByText('Réactif de test · REAGENT-20')
  const quantity = screen.getByLabelText(/Quantité conforme déclarée/)
  fireEvent.change(quantity, { target: { value: '1' } })
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

  expect(confirm).toHaveBeenCalledOnce()
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(quantity).toHaveValue('1')
  confirm.mockRestore()
})

it('confirme une réception Admin avec un entrepôt et un emplacement réel', async () => {
  const groupKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const draftVersion = {
    etag: '"AAAAAAAAAAA="',
    preparation: {
      receipt_preparation_id: 'prep-1',
      purchase_order_id: order.purchase_order_id,
      supplier_id: '15',
      status_code: 'Draft',
      package_temperature_c: null,
      package_condition_code: 'Intact',
      supplier_delivery_reference: null,
      created_at_utc: '2026-01-01T00:00:00Z',
      created_by_user_id: user.id,
      updated_at_utc: null,
      updated_by_user_id: null,
      abandoned_at_utc: null,
      abandoned_by_user_id: null,
      abandon_reason: null,
      accepted_at_utc: null,
      accepted_by_user_id: null,
      official_receipt: null,
      lines: [{
        purchase_order_line_id: order.lines[0].purchase_order_line_id,
        groups: [{
          receipt_preparation_line_id: '33',
          group_key: groupKey,
          group_revision_number: 1,
          is_current: true,
          is_active: true,
          prepared_quantity: '1',
          conforming_quantity: '1',
          quarantined_quantity: '0',
          rejected_quantity: '0',
          group_condition_code: null,
          declared_lot_number: 'LOT-1',
          declared_expiration_date: null,
          intended_location_label: 'ancienne étiquette libre',
          quality_description: null,
          components: [],
          components_not_representable_in_future_stock: [],
        }],
      }],
      tickets: [],
    },
  }
  const acceptedVersion = {
    ...draftVersion,
    etag: '"BBBBBBBBBBB="',
    preparation: {
      ...draftVersion.preparation,
      status_code: 'Accepted',
      accepted_at_utc: '2026-06-02T12:00:00Z',
      accepted_by_user_id: user.id,
      official_receipt: {
        receipt_id: '91',
        receipt_number: 'RCV-TEST',
        status_code: 'Accepted',
        received_at_utc: '2026-06-02T12:00:00Z',
        warehouse_id: '5',
        warehouse_code: 'WH-5',
        groups: [{
          group_key: groupKey,
          purchase_order_line_id: order.lines[0].purchase_order_line_id,
          accepted_quantity: '1',
          quarantined_quantity: '0',
          rejected_quantity: '0',
          lot_number: 'LOT-1',
          storage_location_id: '7',
          storage_location_code: 'LOC-1',
        }],
      },
    },
  }
  api.listReceiptPreparations.mockResolvedValue({
    items: [{
      receipt_preparation_id: 'prep-1',
      purchase_order_id: order.purchase_order_id,
      order_number: order.order_number,
      supplier_name: order.supplier_name,
      status_code: 'Draft',
      created_at_utc: '2026-01-01T00:00:00Z',
      created_by_user_id: user.id,
      updated_at_utc: null,
      line_count: 1,
      group_count: 1,
      ticket_count: 0,
    }],
    page: 1, page_size: 10, total_count: 1,
  })
  api.getReceiptPreparation.mockResolvedValue(draftVersion)
  api.listWarehouses.mockResolvedValue({
    items: [{
      warehouse_id: 5, laboratory_id: 1, code: 'WH-5', name: 'Entrepôt test',
      is_active: true, created_at_utc: '2026-01-01T00:00:00Z',
      created_by_user_id: null, updated_at_utc: null, updated_by_user_id: null,
    }],
    page: 1, page_size: 100, total_count: 1,
  })
  api.listStorageLocations.mockResolvedValue({
    items: [{
      storage_location_id: 7, warehouse_id: 5, storage_type_code: 'GENERAL',
      code: 'LOC-1', name: 'Rayonnage 1', zone: null,
      temperature_minimum_c: null, temperature_maximum_c: null,
      is_active: true, created_at_utc: '2026-01-01T00:00:00Z',
      created_by_user_id: null, updated_at_utc: null, updated_by_user_id: null,
    }],
    page: 1, page_size: 100, total_count: 1,
  })
  api.validateReceiptPreparation.mockResolvedValue(acceptedVersion)
  vi.spyOn(window, 'confirm').mockReturnValue(true)

  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Fournisseur test')
  fireEvent.click(screen.getByRole('button', { name: 'Consulter' }))
  await screen.findByRole('button', { name: 'Valider la réception' })
  fireEvent.click(screen.getByRole('button', { name: 'Valider la réception' }))
  fireEvent.change(await screen.findByLabelText('Entrepôt réel'), { target: { value: '5' } })
  await screen.findByRole('option', { name: /LOC-1 · Rayonnage 1/ })
  fireEvent.change(screen.getByLabelText(/Réactif de test · lot LOT-1/), { target: { value: '7' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer et créer la réception' }))

  expect(await screen.findByText(/Réception officielle RCV-TEST/)).toBeInTheDocument()
  expect(api.validateReceiptPreparation).toHaveBeenCalledWith(
    'prep-1',
    5,
    [{ group_key: groupKey, storage_location_id: 7 }],
    '"AAAAAAAAAAA="',
    user.id,
  )
})

it('permet plusieurs groupes de coffrets et une dérogation composant distincte', async () => {
  api.getPurchaseOrder.mockResolvedValue({ order: kitOrder, etag: '"AAAAAAAAAAA="' })
  render(<ReceiptPreparations
    user={user}
    onAuthFailure={vi.fn().mockResolvedValue(user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByText('Aucune préparation enregistrée.')
  fireEvent.click(screen.getByRole('button', { name: 'Nouvelle préparation' }))
  fireEvent.change(screen.getByLabelText('Commande ouverte à préparer'), { target: { value: order.purchase_order_id } })
  await screen.findByText('Réactif de test · REAGENT-20')
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un groupe de lots identiques' }))

  const parentLots = screen.getAllByLabelText('Lot du produit ou coffret')
  fireEvent.change(parentLots[0], { target: { value: 'KIT-A' } })
  fireEvent.change(parentLots[1], { target: { value: 'KIT-B' } })
  const r2LotOverrides = screen.getAllByLabelText('Lot propre — R2')
  fireEvent.change(r2LotOverrides[1], { target: { value: 'R2-LOT-B' } })

  expect(screen.getAllByText('Valeur effective : KIT-A · héritée du parent').length).toBeGreaterThan(0)
  expect(screen.getByText('Valeur effective : R2-LOT-B · dérogation saisie')).toBeInTheDocument()
  expect(screen.getAllByText(/aucune valeur héritée/).length).toBeGreaterThan(0)
})
