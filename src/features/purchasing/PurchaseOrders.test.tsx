import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '../../services/api'
import PurchaseOrders from './PurchaseOrders'
import type {
  PurchaseOrderComposition,
  PurchaseOrderReadiness,
  PurchaseOrderSource,
  PurchaseOrderVersion,
  Supplier,
  User,
} from '../../services/api'

const api = vi.hoisted(() => ({
  listPurchaseOrders: vi.fn(),
  listSuppliers: vi.fn(),
  getPurchaseOrderSource: vi.fn(),
  getPurchaseOrder: vi.fn(),
  getPurchaseOrderReadiness: vi.fn(),
  createPurchaseOrder: vi.fn(),
  updatePurchaseOrder: vi.fn(),
  submitPurchaseOrder: vi.fn(),
  cancelPurchaseOrder: vi.fn(),
}))

vi.mock('../../services/api', () => ({
  ApiError: class ApiError extends Error {
    status = 0
    code = ''
    errors = {}
    blockingIssues: { code: string; message: string }[] = []
  },
  ...api,
}))

const user: User = {
  id: '42',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'Admin',
  password_change_required: false,
}

const supplier: Supplier = {
  supplier_id: '15',
  supplier_code: 'SUP-15',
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
  created_at_utc: '2026-12-10T00:00:00Z',
  created_by_user_id: null,
  updated_at_utc: null,
  updated_by_user_id: null,
}

const source: PurchaseOrderSource = {
  purchase_request_id: '12',
  request_number: 'DA-20261210-0000000012',
  status_code: 'Approved',
  supplier_id: '15',
  supplier_name: supplier.legal_name,
  lines: [{
    purchase_request_line_id: '501',
    product_id: '20',
    product_code: 'REAGENT-20',
    product_name: 'Réactif de test',
    requested_quantity: '2.5000',
    unit_of_measure_id: '3',
    unit_code: 'EA',
    unit_name: 'Unité',
    is_allocated: false,
  }],
  offers: [{
    purchase_request_line_id: '501',
    product_id: '20',
    supplier_product_id: '700',
    supplier_product_code: 'REF-700',
    purchase_unit_of_measure_id: '3',
    purchase_unit_code: 'EA',
    purchase_unit_name: 'Unité',
    packaging_code: null,
    packaging_name: null,
    requested_base_units_per_unit: '1',
    base_units_per_purchase_unit: '1',
    ordered_quantity: '2.5000',
    unit_price: '4.1250',
    currency_code: 'EUR',
    standard_lead_time_days: null,
    minimum_order_quantity: null,
    block_reason: null,
    has_composition_history: false,
    current_composition: null,
  }],
}

const composition: PurchaseOrderComposition = {
  product_id: '20',
  product_code: 'KIT-20',
  product_name: 'Coffret DEMO',
  version_number: 3,
  published_at_utc: '2026-12-10T12:00:00Z',
  components: [{
    component_product_id: '9007199254740995',
    product_code: 'R1',
    product_name: 'Réactif R1',
    quantity_per_kit: '4.00000001',
    unit_of_measure_id: '9007199254740997',
    unit_code: 'ML',
    unit_name: 'Millilitre',
  }, {
    component_product_id: '9007199254740999',
    product_code: 'CAL',
    product_name: 'Calibrateur',
    quantity_per_kit: '1',
    unit_of_measure_id: '3',
    unit_code: 'EA',
    unit_name: 'Unité',
  }],
}

const existingOrder: PurchaseOrderVersion = {
  etag: '"AQID"',
  order: {
    purchase_order_id: '91',
    order_number: 'PO-91',
    supplier_id: supplier.supplier_id,
    supplier_name: supplier.legal_name,
    purchase_request_id: source.purchase_request_id,
    request_number: source.request_number,
    status_code: 'Draft',
    expected_delivery_date: null,
    currency_code: 'MAD',
    line_count: 1,
    total_amount: '160',
    created_at_utc: '2026-12-10T00:00:00Z',
    ordered_at_utc: null,
    notes: null,
    created_by_user_id: user.id,
    updated_at_utc: null,
    updated_by_user_id: null,
    status_history: [],
    lines: [{
      purchase_order_line_id: '901',
      purchase_request_line_id: '501',
      product_id: '20',
      product_code: 'DEMO-PRODUCT',
      product_name: 'Produit DEMO',
      requested_quantity: '1',
      requested_unit_of_measure_id: '3',
      requested_unit_code: 'BOX',
      requested_unit_name: 'Boîte',
      supplier_product_id: '700',
      supplier_product_code: 'DEMO-REF',
      ordered_quantity: '0.2000',
      unit_of_measure_id: '5',
      unit_code: 'KIT',
      unit_name: 'Trousse',
      has_purchase_unit_snapshot: true,
      product_packaging_id_snapshot: '88',
      packaging_code: 'DEMO-PACK',
      packaging_name: 'Trousse de 5',
      has_packaging_snapshot: true,
      requested_base_units_per_unit: '1',
      base_units_per_purchase_unit: '5',
      unit_price: '800',
      currency_code: 'MAD',
      standard_lead_time_days: null,
      minimum_order_quantity: '5',
      line_total: '160',
      has_composition_history: false,
      composition_snapshot: null,
      current_composition: null,
    }],
  },
}

beforeEach(() => {
  vi.clearAllMocks()
  api.listPurchaseOrders.mockResolvedValue({ items: [], page: 1, page_size: 10, total_count: 0 })
  api.listSuppliers.mockResolvedValue({ items: [supplier], page: 1, page_size: 100, total_count: 1 })
  api.getPurchaseOrderSource.mockResolvedValue(source)
  api.getPurchaseOrder.mockResolvedValue(existingOrder)
  api.getPurchaseOrderReadiness.mockResolvedValue({
    is_ready: true,
    minimum_source: 'current_supplier_offer',
    validity_check_date: '2027-01-15',
    validity_check_basis: 'expected_delivery_date',
    blocking_issues: [],
    warnings: [],
    lines: [],
  })
})

function listDraftOrder() {
  api.listPurchaseOrders.mockResolvedValue({
    items: [{
      purchase_order_id: existingOrder.order.purchase_order_id,
      order_number: existingOrder.order.order_number,
      supplier_id: existingOrder.order.supplier_id,
      supplier_name: existingOrder.order.supplier_name,
      purchase_request_id: existingOrder.order.purchase_request_id,
      request_number: existingOrder.order.request_number,
      status_code: 'Draft',
      expected_delivery_date: '2027-01-15',
      currency_code: existingOrder.order.currency_code,
      line_count: 1,
      total_amount: existingOrder.order.total_amount,
      created_at_utc: existingOrder.order.created_at_utc,
    }],
    page: 1,
    page_size: 10,
    total_count: 1,
  })
}

function renderOrderPage(role = 'Admin') {
  return render(<PurchaseOrders
    user={{ ...user, role }}
    initialRequestId={null}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
    onOpenPurchaseRequest={vi.fn()}
  />)
}

it('affiche les quantités par coffret séparément de la quantité commandée', async () => {
  api.getPurchaseOrderSource.mockResolvedValue({
    ...source,
    offers: source.offers.map(offer => ({
      ...offer,
      has_composition_history: true,
      current_composition: composition,
    })),
  })

  render(<PurchaseOrders
    user={user}
    initialRequestId={source.purchase_request_id}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByRole('heading', { name: 'Créer une commande brouillon' })
  fireEvent.change(screen.getByLabelText('Fournisseur'), { target: { value: supplier.supplier_id } })
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Inclure la ligne entière' }))

  expect(await screen.findByText(/Composition actuelle du Catalogue — sera figée à la création/)).toBeInTheDocument()
  expect(await screen.findByText(/Réactif R1 \(R1\) : 4\.00000001 Millilitre par coffret/)).toBeInTheDocument()
  expect(screen.getByText('Quantité commandée : 2.5000 Unité')).toBeInTheDocument()
})

it('explique clairement l’absence de composition publiée exploitable', async () => {
  api.getPurchaseOrderSource.mockResolvedValue({
    ...source,
    offers: source.offers.map(offer => ({
      ...offer,
      has_composition_history: true,
      current_composition: null,
      block_reason: 'Aucune composition publiée courante, non vide et exploitable n’est disponible pour ce coffret.',
    })),
  })

  render(<PurchaseOrders
    user={user}
    initialRequestId={source.purchase_request_id}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
  await screen.findByRole('heading', { name: 'Créer une commande brouillon' })
  fireEvent.change(screen.getByLabelText('Fournisseur'), { target: { value: supplier.supplier_id } })
  expect(await screen.findByRole('alert')).toHaveTextContent('Aucune composition publiée courante')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Inclure la ligne entière' }))
  expect(screen.getByRole('button', { name: 'Vérifier le récapitulatif' })).toBeDisabled()
})

it('sépare le snapshot enregistré de la version actuelle dans le dialogue de consultation', async () => {
  listDraftOrder()
  api.getPurchaseOrder.mockResolvedValue({
    ...existingOrder,
    order: {
      ...existingOrder.order,
      lines: [{
        ...existingOrder.order.lines[0],
        has_composition_history: true,
        composition_snapshot: {
          ...composition,
          version_number: 2,
          product_name: 'Coffret version 2',
          components: composition.components.map((component, index) =>
            index === 0 ? { ...component, quantity_per_kit: '3.00000001' } : component),
        },
        current_composition: { ...composition, version_number: 3, product_name: 'Coffret version 3' },
      }],
    },
  })

  renderOrderPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))

  expect(await screen.findByText(/Composition enregistrée dans la commande/)).toBeInTheDocument()
  expect(screen.getByText(/Composition actuelle du Catalogue — différente du snapshot/)).toBeInTheDocument()
  expect(screen.getByText(/3\.00000001 Millilitre par coffret/)).toBeInTheDocument()
  expect(screen.getByText(/4\.00000001 Millilitre par coffret/)).toBeInTheDocument()
})

it('reprend un brouillon de création avec son fournisseur et ses lignes, puis réaccepte la même demande', async () => {
  function Harness() {
    const [requestId, setRequestId] = useState<string | null>('12')
    return <>
      <button type="button" onClick={() => setRequestId('12')}>Relancer la même demande</button>
      <PurchaseOrders
        user={user}
        initialRequestId={requestId}
        onInitialRequestHandled={() => setRequestId(null)}
        onAuthFailure={vi.fn(async () => user)}
        onBusyChange={vi.fn()}
        onPendingChangesChange={vi.fn()}
      />
    </>
  }

  render(<Harness />)
  await screen.findByRole('heading', { name: 'Créer une commande brouillon' })

  fireEvent.change(screen.getByLabelText('Fournisseur'), { target: { value: supplier.supplier_id } })
  await screen.findByText('Besoin complet : 2.5000 Unité')
  fireEvent.click(screen.getByRole('checkbox', { name: 'Inclure la ligne entière' }))
  expect(screen.getByLabelText('Offre fournisseur-produit')).toHaveValue('700')

  fireEvent.click(screen.getByRole('button', { name: 'Fermer et garder le brouillon' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Reprendre le brouillon' }))
  await screen.findByRole('heading', { name: 'Créer une commande brouillon' })
  expect(screen.getByLabelText('Fournisseur')).toHaveValue('15')
  expect(screen.getByRole('checkbox', { name: 'Inclure la ligne entière' })).toBeChecked()
  expect(screen.getByLabelText('Offre fournisseur-produit')).toHaveValue('700')

  fireEvent.click(screen.getByRole('button', { name: 'Fermer et garder le brouillon' }))
  await screen.findByRole('button', { name: 'Supprimer le brouillon' })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Supprimer le brouillon' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Reprendre le brouillon' })).not.toBeInTheDocument())
  fireEvent.click(screen.getByRole('button', { name: 'Relancer la même demande' }))
  await screen.findByRole('heading', { name: 'Créer une commande brouillon' })
})

it('rouvre un brouillon existant en édition avec ses choix et ses snapshots inchangés', async () => {
  api.listPurchaseOrders.mockResolvedValue({
    items: [{
      purchase_order_id: '91',
      order_number: 'PO-91',
      supplier_id: supplier.supplier_id,
      supplier_name: supplier.legal_name,
      purchase_request_id: source.purchase_request_id,
      request_number: source.request_number,
      status_code: 'Draft',
      expected_delivery_date: '2027-01-20',
      currency_code: 'EUR',
      line_count: 1,
      total_amount: '24.68',
      created_at_utc: '2026-12-10T00:00:00Z',
    }],
    page: 1,
    page_size: 10,
    total_count: 1,
  })
  api.getPurchaseOrder.mockResolvedValue({
    etag: '"AQID"',
    order: {
      purchase_order_id: '91',
      order_number: 'PO-91',
      supplier_id: supplier.supplier_id,
      supplier_name: supplier.legal_name,
      purchase_request_id: source.purchase_request_id,
      request_number: source.request_number,
      status_code: 'Draft',
      expected_delivery_date: '2027-01-20',
      currency_code: 'EUR',
      line_count: 1,
      total_amount: '24.68',
      created_at_utc: '2026-12-10T00:00:00Z',
      ordered_at_utc: null,
      notes: 'Notes conservées',
      created_by_user_id: user.id,
      updated_at_utc: null,
      updated_by_user_id: null,
      status_history: [],
      lines: [{
        purchase_order_line_id: '901',
        purchase_request_line_id: '501',
        product_id: '20',
        product_code: 'REAGENT-20',
        product_name: 'Réactif de test',
        requested_quantity: '24',
        requested_unit_of_measure_id: '1',
        requested_unit_code: 'ML',
        requested_unit_name: 'Millilitre',
        supplier_product_id: '700',
        supplier_product_code: 'REF-700',
        ordered_quantity: '2',
        unit_of_measure_id: '3',
        unit_code: 'BOX',
        unit_name: 'Boîte enregistrée',
        has_purchase_unit_snapshot: true,
        product_packaging_id_snapshot: '88',
        packaging_code: 'PACK-12',
        packaging_name: 'Boîte de 12 enregistrée',
        has_packaging_snapshot: true,
        requested_base_units_per_unit: '1',
        base_units_per_purchase_unit: '12',
        unit_price: '12.34',
        currency_code: 'EUR',
        standard_lead_time_days: null,
        minimum_order_quantity: null,
        line_total: '24.68',
        has_composition_history: false,
        composition_snapshot: null,
        current_composition: null,
      }],
    },
  })
  api.getPurchaseOrderSource.mockResolvedValue({
    ...source,
    lines: source.lines.map(line => ({ ...line, is_allocated: true })),
    offers: source.offers.map(offer => ({ ...offer, unit_price: '99.99' })),
  })

  render(<PurchaseOrders
    user={user}
    initialRequestId={null}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)

  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier le brouillon' }))
  await screen.findByRole('heading', { name: 'Modifier le brouillon' })
  await screen.findByText(/Snapshot de la commande conservé : 2 Boîte enregistrée/)
  expect(screen.getByLabelText('Fournisseur')).toHaveValue(supplier.supplier_id)
  expect(screen.getByRole('checkbox', { name: 'Inclure la ligne entière' })).toBeChecked()
  expect(screen.getByLabelText('Offre fournisseur-produit')).toHaveValue('700')
  expect(screen.getByLabelText('Notes (facultatives, 1000 caractères maximum)')).toHaveValue('Notes conservées')

  fireEvent.click(screen.getByRole('button', { name: 'Fermer et garder le brouillon' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Reprendre le brouillon' }))
  await screen.findByRole('heading', { name: 'Modifier le brouillon' })
  await screen.findByText(/Snapshot de la commande conservé : 2 Boîte enregistrée/)
  expect(screen.getByLabelText('Fournisseur')).toHaveValue(supplier.supplier_id)
  expect(screen.getByLabelText('Notes (facultatives, 1000 caractères maximum)')).toHaveValue('Notes conservées')
  expect(screen.getByText(/12\.34 EUR/)).toBeInTheDocument()
})

it('affiche le blocage de préparation avec le minimum actuel de l’offre', async () => {
  const readiness: PurchaseOrderReadiness = {
    is_ready: false,
    minimum_source: 'current_supplier_offer',
    validity_check_date: null,
    validity_check_basis: 'not_checked_missing_expected_delivery_date',
    blocking_issues: [{
      code: 'expected_delivery_date_missing',
      message: 'Une date de livraison attendue est obligatoire pour soumettre la commande.',
    }],
    warnings: [],
    lines: [{
      purchase_order_line_id: '901',
      product_name: 'Produit DEMO',
      supplier_product_code: 'DEMO-REF',
      ordered_quantity: '0.2000',
      purchase_unit_code: 'KIT',
      purchase_unit_name: 'Trousse',
      current_minimum_order_quantity: '5',
      minimum_unit_code: 'KIT',
      minimum_source: 'current_supplier_offer',
      snapshot_unit_price: '800',
      snapshot_currency_code: 'MAD',
      current_offer_unit_price: '800',
      current_offer_currency_code: 'MAD',
      current_offer_unit_code: 'KIT',
      current_packaging_code: 'DEMO-PACK',
      blocking_issues: [{
        code: 'below_supplier_minimum',
        message: 'La quantité commandée (0.2000) est inférieure au minimum actuel de l’offre (5) KIT.',
      }],
    }],
  }
  api.listPurchaseOrders.mockResolvedValue({
    items: [{
      purchase_order_id: '91',
      order_number: 'PO-91',
      supplier_id: supplier.supplier_id,
      supplier_name: supplier.legal_name,
      purchase_request_id: source.purchase_request_id,
      request_number: source.request_number,
      status_code: 'Draft',
      expected_delivery_date: null,
      currency_code: 'MAD',
      line_count: 1,
      total_amount: '160',
      created_at_utc: '2026-12-10T00:00:00Z',
    }],
    page: 1,
    page_size: 10,
    total_count: 1,
  })
  api.getPurchaseOrderReadiness.mockResolvedValue(readiness)

  render(<PurchaseOrders
    user={user}
    initialRequestId={null}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)

  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  expect(await screen.findByText('Soumission bloquée')).toBeInTheDocument()
  expect(screen.getByText('Quantité : 0.2000 KIT')).toBeInTheDocument()
  expect(screen.getByText(/Minimum actuel de l’offre : 5 KIT/)).toBeInTheDocument()
  expect(screen.getByText(/inférieure au minimum actuel de l’offre/)).toBeInTheDocument()
  expect(screen.getByText(/Aucune commande n’a été envoyée au fournisseur/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Soumettre' })).toBeDisabled()
})

it('affiche la préparation comme prête en l’absence de blocage et de minimum', async () => {
  api.listPurchaseOrders.mockResolvedValue({
    items: [{
      purchase_order_id: '91',
      order_number: 'PO-91',
      supplier_id: supplier.supplier_id,
      supplier_name: supplier.legal_name,
      purchase_request_id: source.purchase_request_id,
      request_number: source.request_number,
      status_code: 'Draft',
      expected_delivery_date: '2027-01-15',
      currency_code: 'MAD',
      line_count: 1,
      total_amount: '160',
      created_at_utc: '2026-12-10T00:00:00Z',
    }],
    page: 1,
    page_size: 10,
    total_count: 1,
  })
  api.getPurchaseOrderReadiness.mockResolvedValue({
    is_ready: true,
    minimum_source: 'current_supplier_offer',
    validity_check_date: '2027-01-15',
    validity_check_basis: 'expected_delivery_date',
    blocking_issues: [],
    warnings: [],
    lines: [{
      purchase_order_line_id: '901',
      product_name: 'Produit DEMO',
      supplier_product_code: 'DEMO-REF',
      ordered_quantity: '0.2000',
      purchase_unit_code: 'KIT',
      purchase_unit_name: 'Trousse',
      current_minimum_order_quantity: null,
      minimum_unit_code: 'KIT',
      minimum_source: 'current_supplier_offer',
      snapshot_unit_price: '800',
      snapshot_currency_code: 'MAD',
      current_offer_unit_price: '800',
      current_offer_currency_code: 'MAD',
      current_offer_unit_code: 'KIT',
      current_packaging_code: 'DEMO-PACK',
      blocking_issues: [],
    }],
  })

  render(<PurchaseOrders
    user={user}
    initialRequestId={null}
    onInitialRequestHandled={vi.fn()}
    onAuthFailure={vi.fn(async () => user)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)

  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  expect(await screen.findByText('Prête à être soumise')).toBeInTheDocument()
  expect(screen.getByText(/aucun minimum renseigné/)).toBeInTheDocument()
})

it('Admin confirme la soumission après le récapitulatif et voit l’historique', async () => {
  listDraftOrder()
  const draft: PurchaseOrderVersion = {
    ...existingOrder,
    order: { ...existingOrder.order, expected_delivery_date: '2027-01-15', status_history: [] },
  }
  api.getPurchaseOrder.mockResolvedValue(draft)
  api.submitPurchaseOrder.mockResolvedValue({
    etag: '"BAUGBwgJCgs="',
    order: {
      ...draft.order,
      status_code: 'Submitted',
      ordered_at_utc: '2026-12-11T12:00:00Z',
      status_history: [{
        purchase_order_status_history_id: '9007199254740993',
        from_status_code: 'Draft',
        to_status_code: 'Submitted',
        actor_user_id: user.id,
        changed_at_utc: '2026-12-11T12:00:00Z',
        reason: null,
      }],
    },
  })

  renderOrderPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  const submit = await screen.findByRole('button', { name: 'Soumettre' })
  expect(submit).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Annuler la commande' })).toBeInTheDocument()
  fireEvent.click(submit)
  expect(await screen.findByRole('heading', { name: 'Confirmer la soumission' })).toBeInTheDocument()
  expect(screen.getByText(/Fournisseur de test · 1 ligne · 160 MAD · livraison attendue le 2027-01-15/)).toBeInTheDocument()
  expect(screen.getByText(/Aucun e-mail, document ou appel externe n’est émis/)).toBeInTheDocument()
  expect(api.submitPurchaseOrder).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la soumission' }))
  await waitFor(() => expect(api.submitPurchaseOrder).toHaveBeenCalledWith('91', '"AQID"', '42'))
  expect(await screen.findByText('Brouillon → Envoyée')).toBeInTheDocument()
  expect(screen.getByText(/acteur 42/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Modifier le brouillon' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Annuler la commande' })).toBeInTheDocument()
})

it('User consulte l’historique sans voir d’action et Échap restitue le focus', async () => {
  listDraftOrder()
  api.getPurchaseOrder.mockResolvedValue({
    ...existingOrder,
    order: {
      ...existingOrder.order,
      status_history: [{
        purchase_order_status_history_id: '1',
        from_status_code: 'Draft',
        to_status_code: 'Cancelled',
        actor_user_id: '8',
        changed_at_utc: '2026-12-11T12:00:00Z',
        reason: 'Erreur de saisie',
      }],
    },
  })
  renderOrderPage('User')
  const openButton = await screen.findByRole('button', { name: 'Consulter' })
  fireEvent.click(openButton)

  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).getByRole('heading', { name: 'PO-91' })).toHaveFocus()
  expect(screen.getByText('Brouillon → Annulée')).toBeInTheDocument()
  expect(screen.getByText('Motif : Erreur de saisie')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Ouvrir la demande source' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Soumettre' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Annuler la commande' })).not.toBeInTheDocument()

  fireEvent.keyDown(dialog, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(openButton).toHaveFocus())
})

it('Admin exige un motif avant annulation et ne perd pas le contenu du formulaire', async () => {
  listDraftOrder()
  const draft: PurchaseOrderVersion = {
    ...existingOrder,
    order: { ...existingOrder.order, expected_delivery_date: '2027-01-15' },
  }
  api.getPurchaseOrder.mockResolvedValue(draft)
  api.cancelPurchaseOrder.mockResolvedValue({
    etag: '"BAUGBwgJCgs="',
    order: {
      ...draft.order,
      status_code: 'Cancelled',
      status_history: [{
        purchase_order_status_history_id: '2',
        from_status_code: 'Draft',
        to_status_code: 'Cancelled',
        actor_user_id: user.id,
        changed_at_utc: '2026-12-11T12:00:00Z',
        reason: 'Commande remplacée',
      }],
    },
  })

  renderOrderPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Annuler la commande' }))
  const reason = screen.getByLabelText('Motif obligatoire (500 caractères maximum)')
  const confirm = screen.getByRole('button', { name: 'Confirmer l’annulation' })
  expect(confirm).toBeDisabled()
  fireEvent.change(reason, { target: { value: 'Commande remplacée' } })
  expect(confirm).toBeEnabled()
  fireEvent.click(confirm)

  await waitFor(() => expect(api.cancelPurchaseOrder)
    .toHaveBeenCalledWith('91', 'Commande remplacée', '"AQID"', '42'))
  expect(await screen.findByText('Brouillon → Annulée')).toBeInTheDocument()
})

it('un résultat incertain impose une relecture explicite sans rejouer la soumission', async () => {
  listDraftOrder()
  const draft: PurchaseOrderVersion = {
    ...existingOrder,
    order: { ...existingOrder.order, expected_delivery_date: '2027-01-15' },
  }
  api.getPurchaseOrder.mockResolvedValueOnce(draft).mockResolvedValueOnce(draft)
  api.submitPurchaseOrder.mockRejectedValue(new Error('network timeout'))

  renderOrderPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Soumettre' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmer la soumission' }))
  expect(await screen.findByText(/Résultat incertain/)).toBeInTheDocument()
  expect(api.submitPurchaseOrder).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Relire la commande' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Accepter la version relue' }))
  await screen.findByText(/Vérifiez son état/)
  expect(api.submitPurchaseOrder).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('button', { name: 'Soumettre' })).toBeEnabled()
})

it.each([412, 428])('une réponse %s exige une relecture explicite sans nouvelle soumission', async status => {
  listDraftOrder()
  const draft: PurchaseOrderVersion = {
    ...existingOrder,
    order: { ...existingOrder.order, expected_delivery_date: '2027-01-15' },
  }
  const latest = { ...draft, etag: '"BAUGBwgJCgs="' }
  api.getPurchaseOrder.mockResolvedValueOnce(draft).mockResolvedValueOnce(latest)
  api.submitPurchaseOrder.mockRejectedValueOnce(Object.assign(new ApiError(status), { status }))

  renderOrderPage()
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Soumettre' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Confirmer la soumission' }))
  expect(await screen.findByRole('button', { name: 'Relire la commande' })).toBeInTheDocument()
  expect(api.submitPurchaseOrder).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Relire la commande' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Accepter la version relue' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Soumettre' })).toBeEnabled())
  expect(api.submitPurchaseOrder).toHaveBeenCalledTimes(1)
  expect(api.getPurchaseOrder).toHaveBeenCalledTimes(2)
})
