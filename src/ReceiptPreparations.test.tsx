import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import ReceiptPreparations from './ReceiptPreparations'
import type { PurchaseOrder, User } from './api'

const api = vi.hoisted(() => ({
  listReceiptPreparations: vi.fn(),
  listPurchaseOrders: vi.fn(),
  getReceiptPreparation: vi.fn(),
  getPurchaseOrder: vi.fn(),
  findReceiptPreparationBarcode: vi.fn(),
  createReceiptPreparation: vi.fn(),
  updateReceiptPreparation: vi.fn(),
  abandonReceiptPreparation: vi.fn(),
}))

vi.mock('./api', () => ({
  ApiError: class ApiError extends Error {
    status = 0
    code = ''
    errors = {}
  },
  ...api,
}))

vi.mock('./ActionDialog', () => ({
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
