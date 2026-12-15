import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../services/api'
import type {
  Product,
  PurchaseRequest,
  PurchaseRequestSummary,
  PurchaseRequestVersion,
  User,
} from '../../services/api'
import PurchaseRequests from './PurchaseRequests'

const admin: User = {
  id: 'admin-1',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'Admin',
  password_change_required: false,
}

const regularUser: User = { ...admin, id: 'user-1', role: 'User' }

const product: Product = {
  product_id: '9007199254740993',
  product_code: 'DEMO-1',
  name: 'Réactif DEMO',
  description: null,
  product_type_code: 'REAGENT',
  product_type_name: 'Réactif',
  product_category_id: '9007199254740995',
  product_category_code: 'SOL',
  product_category_name: 'Solutions',
  base_unit_of_measure_id: '9007199254740997',
  base_unit_code: 'BOX',
  base_unit_name: 'Boîte',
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

const summary: PurchaseRequestSummary = {
  purchase_request_id: '9007199254740999',
  request_number: 'DA-20260601-9007199254740999',
  status_code: 'Draft',
  requested_at_utc: '2026-06-01T12:00:00Z',
  needed_by_date: null,
  reason: 'Besoin de laboratoire',
  line_count: 1,
}

const request: PurchaseRequest = {
  ...summary,
  requested_by_user_id: admin.id,
  laboratory_id: '9007199254741001',
  history: [],
  can_cancel: true,
  lines: [{
    purchase_request_line_id: '9007199254741003',
    product_id: product.product_id,
    product_code: product.product_code,
    product_name: product.name,
    unit_of_measure_id: product.base_unit_of_measure_id,
    unit_code: product.base_unit_code,
    unit_name: product.base_unit_name,
    requested_quantity: '0.0001',
    justification: null,
  }],
}

function version(etag: string, value: PurchaseRequest = request): PurchaseRequestVersion {
  return { request: value, etag }
}

function renderPage(user = admin) {
  return render(<PurchaseRequests
    user={user}
    onAuthFailure={vi.fn(async () => null)}
    onBusyChange={vi.fn()}
    onPendingChangesChange={vi.fn()}
  />)
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'listPurchaseRequests').mockResolvedValue({
    items: [summary], page: 1, page_size: 10, total_count: 1,
  })
  vi.spyOn(api, 'listProducts').mockResolvedValue({
    items: [product], page: 1, page_size: 100, total_count: 1,
  })
})

describe('Demandes d’achat', () => {
  it('permet la lecture et la recherche paginée à User sans modification des demandes des autres', async () => {
    const user = userEvent.setup()
    const submitted = { ...summary, status_code: 'Submitted' }
    vi.spyOn(api, 'listPurchaseRequests').mockResolvedValue({
      items: [submitted], page: 1, page_size: 10, total_count: 11,
    })
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', {
      ...request, status_code: 'Submitted', can_cancel: false,
    }))
    renderPage(regularUser)

    await screen.findByText(summary.request_number)
    expect(screen.getByRole('button', { name: 'Créer une demande' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('Recherche'), 'DA-2026')
    await user.click(screen.getByRole('button', { name: 'Rechercher' }))
    await waitFor(() => expect(api.listPurchaseRequests).toHaveBeenLastCalledWith(1, 10, 'DA-2026', ''))
    await user.click(screen.getByRole('button', { name: 'Suivant' }))
    await waitFor(() => expect(api.listPurchaseRequests).toHaveBeenLastCalledWith(2, 10, 'DA-2026', ''))

    const consultButton = screen.getByRole('button', { name: 'Consulter' })
    await user.click(consultButton)
    expect(await screen.findAllByText('Soumise')).toHaveLength(3)
    expect(screen.getByText('Réactif DEMO')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Modifier le brouillon' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Annuler' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Créer une demande' })).toBeInTheDocument()
    expect(screen.getByText(/ne constitue pas une commande/)).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(consultButton).toHaveFocus())
  })

  it('crée un brouillon avec plusieurs lignes dans l’unité de base du produit', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'createPurchaseRequest').mockResolvedValue(version('"BBBBBBBBBBB="', {
      ...request,
      lines: [request.lines[0], { ...request.lines[0], purchase_request_line_id: '9007199254741005' }],
    }))
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Créer une demande' }))
    const firstProduct = await screen.findByLabelText('Produit')
    await user.selectOptions(firstProduct, product.product_id)
    fireEvent.change(screen.getByLabelText('Quantité (strictement positive)'), {
      target: { value: '999999999999999.9999' },
    })
    await user.click(screen.getByRole('button', { name: 'Ajouter une ligne' }))
    await user.selectOptions(screen.getAllByLabelText('Produit')[1], product.product_id)
    const quantities = screen.getAllByLabelText('Quantité (strictement positive)')
    fireEvent.change(quantities[1], { target: { value: '0.0001' } })
    await user.click(screen.getByRole('button', { name: 'Créer le brouillon' }))

    await waitFor(() => expect(api.createPurchaseRequest).toHaveBeenCalledWith({
      reason: null,
      needed_by_date: null,
      lines: [
        { product_id: product.product_id, unit_of_measure_id: product.base_unit_of_measure_id, requested_quantity: '999999999999999.9999', justification: null },
        { product_id: product.product_id, unit_of_measure_id: product.base_unit_of_measure_id, requested_quantity: '0.0001', justification: null },
      ],
    }, admin.id))
    expect((await screen.findAllByText('Réactif DEMO')).length).toBeGreaterThan(1)
    expect(screen.getByText('Cette demande exprime un besoin interne. Elle ne constitue pas une commande et n’a aucun effet sur le stock.')).toBeInTheDocument()
  })

  it('conserve le brouillon et le focus du dialogue si la fermeture est refusée', async () => {
    const user = userEvent.setup()
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderPage(regularUser)
    const create = await screen.findByRole('button', { name: 'Créer une demande' })
    await user.click(create)
    const reason = screen.getByLabelText('Motif (facultatif, 500 caractères maximum)')
    expect(reason).toHaveFocus()
    await user.type(reason, 'Ne pas perdre')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(window.confirm).toHaveBeenCalledTimes(1)
    expect(reason).toHaveValue('Ne pas perdre')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('garde une demande non Draft en lecture seule même pour Admin', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', {
      ...request, status_code: 'Approved',
    }))
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    expect((await screen.findAllByText('Approuvée')).length).toBeGreaterThan(1)
    expect(screen.queryByRole('button', { name: 'Modifier le brouillon' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Soumettre' })).not.toBeInTheDocument()
  })

  it('ne propose pas l’annulation si le serveur la refuse à cause d’une commande associée', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', {
      ...request, status_code: 'Approved', can_cancel: false,
    }))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    await screen.findByText(/Aucune transition enregistrée/)
    expect(screen.queryByRole('button', { name: 'Annuler' })).not.toBeInTheDocument()
  })

  it('propose la soumission et l’annulation de sa propre demande à User', async () => {
    const user = userEvent.setup()
    const ownRequest = { ...request, requested_by_user_id: regularUser.id }
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', ownRequest))
    vi.spyOn(api, 'transitionPurchaseRequest').mockResolvedValue(version('"BBBBBBBBBBB="', {
      ...ownRequest, status_code: 'Submitted',
    }))
    renderPage(regularUser)
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    expect(await screen.findByRole('button', { name: 'Modifier le brouillon' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Soumettre' }))
    expect(api.transitionPurchaseRequest).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Confirmer soumettre' }))
    await waitFor(() => expect(api.transitionPurchaseRequest).toHaveBeenCalledWith(
      summary.purchase_request_id, 'submit', null, '"AAAAAAAAAAA="', regularUser.id))
  })

  it('permet au demandeur de corriger et resoumettre une demande rejetée', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', {
      ...request, requested_by_user_id: regularUser.id, status_code: 'Rejected',
    }))
    renderPage(regularUser)
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    expect(await screen.findByRole('button', { name: 'Soumettre' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Annuler' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Corriger la demande' }))
    expect(screen.getByRole('dialog', { name: 'Modifier la demande' })).toBeInTheDocument()
  })

  it('impose un motif de rejet et affiche les décisions précédentes', async () => {
    const user = userEvent.setup()
    const submitted = { ...request, status_code: 'Submitted', history: [{
      purchase_request_status_history_id: '9007199254741011',
      from_status_code: 'Draft', to_status_code: 'Submitted',
      actor_user_id: regularUser.id, changed_at_utc: '2026-06-01T12:00:00Z', reason: null,
    }] }
    vi.spyOn(api, 'getPurchaseRequest').mockResolvedValue(version('"AAAAAAAAAAA="', submitted))
    vi.spyOn(api, 'transitionPurchaseRequest').mockResolvedValue(version('"BBBBBBBBBBB="', {
      ...submitted, status_code: 'Rejected',
    }))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    expect(await screen.findByText('Brouillon → Soumise')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Rejeter' }))
    await user.click(screen.getByRole('button', { name: 'Confirmer rejeter' }))
    expect(await screen.findByText('Un motif de rejet est obligatoire.')).toBeInTheDocument()
    expect(api.transitionPurchaseRequest).not.toHaveBeenCalled()
    await user.type(screen.getByLabelText('Motif (obligatoire)'), 'Informations manquantes')
    await user.click(screen.getByRole('button', { name: 'Confirmer rejeter' }))
    await waitFor(() => expect(api.transitionPurchaseRequest).toHaveBeenCalledWith(
      summary.purchase_request_id, 'reject', 'Informations manquantes', '"AAAAAAAAAAA="', admin.id))
  })

  it('bloque toute nouvelle décision après résultat incertain jusqu’à la relecture explicite', async () => {
    const user = userEvent.setup()
    const submitted = { ...request, status_code: 'Submitted' }
    vi.spyOn(api, 'getPurchaseRequest')
      .mockResolvedValueOnce(version('"AAAAAAAAAAA="', submitted))
      .mockResolvedValueOnce(version('"BBBBBBBBBBB="', { ...submitted, status_code: 'Approved' }))
    vi.spyOn(api, 'transitionPurchaseRequest').mockRejectedValue(new api.ApiError(0))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    await user.click(await screen.findByRole('button', { name: 'Approuver' }))
    await user.click(screen.getByRole('button', { name: 'Confirmer approuver' }))
    expect(await screen.findByText(/Résultat incertain : relisez le détail/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirmer approuver' })).toBeDisabled()
    expect(api.transitionPurchaseRequest).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'Relire le détail' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Approuver' })).not.toBeInTheDocument())
    expect(api.transitionPurchaseRequest).toHaveBeenCalledTimes(1)
  })

  it('conserve le brouillon après un 412 et exige une relecture explicite avant un nouvel ETag', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPurchaseRequest')
      .mockResolvedValueOnce(version('"AAAAAAAAAAA="'))
      .mockResolvedValueOnce(version('"BBBBBBBBBBB="'))
    vi.spyOn(api, 'updatePurchaseRequest')
      .mockRejectedValueOnce(new api.ApiError(412, 'etag_mismatch'))
      .mockResolvedValueOnce(version('"CCCCCCCCCCC="'))
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    await user.click(await screen.findByRole('button', { name: 'Modifier le brouillon' }))
    const reason = screen.getByLabelText('Motif (facultatif, 500 caractères maximum)')
    await user.clear(reason)
    await user.type(reason, 'Motif modifié')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))

    expect(await screen.findByText(/La demande a changé depuis sa lecture/)).toBeInTheDocument()
    expect(screen.getByLabelText('Motif (facultatif, 500 caractères maximum)')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Relire le détail' }))
    await user.click(await screen.findByRole('button', { name: 'Utiliser cet ETag avec mon brouillon' }))
    expect(screen.getByLabelText('Motif (facultatif, 500 caractères maximum)')).toHaveValue('Motif modifié')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))

    await waitFor(() => expect(api.updatePurchaseRequest).toHaveBeenCalledTimes(2))
    expect(api.updatePurchaseRequest).toHaveBeenNthCalledWith(1, summary.purchase_request_id, expect.objectContaining({ reason: 'Motif modifié' }), '"AAAAAAAAAAA="', admin.id)
    expect(api.updatePurchaseRequest).toHaveBeenNthCalledWith(2, summary.purchase_request_id, expect.objectContaining({ reason: 'Motif modifié' }), '"BBBBBBBBBBB="', admin.id)
  })

  it('conserve le brouillon relu même si la dernière version est approuvée', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'getPurchaseRequest')
      .mockResolvedValueOnce(version('"AAAAAAAAAAA="'))
      .mockResolvedValueOnce(version('"BBBBBBBBBBB="', { ...request, status_code: 'Approved' }))
    vi.spyOn(api, 'updatePurchaseRequest').mockRejectedValue(new api.ApiError(412, 'etag_mismatch'))
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Consulter' }))
    await user.click(await screen.findByRole('button', { name: 'Modifier le brouillon' }))
    const reason = screen.getByLabelText('Motif (facultatif, 500 caractères maximum)')
    await user.clear(reason)
    await user.type(reason, 'Brouillon à conserver')
    await user.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
    await screen.findByText(/La demande a changé depuis sa lecture/)
    await user.click(screen.getByRole('button', { name: 'Relire le détail' }))
    await user.click(await screen.findByRole('button', { name: 'Utiliser cet ETag avec mon brouillon' }))
    expect(await screen.findByText(/Votre brouillon reste conservé/)).toBeInTheDocument()
    expect(reason).toHaveValue('Brouillon à conserver')
    expect(screen.getByRole('button', { name: 'Enregistrer les modifications' })).toBeDisabled()
  })

  it('ne rejoue pas automatiquement une création au résultat réseau incertain', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'createPurchaseRequest').mockRejectedValue(new api.ApiError(0))
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Créer une demande' }))
    await user.selectOptions(await screen.findByLabelText('Produit'), product.product_id)
    await user.click(screen.getByRole('button', { name: 'Créer le brouillon' }))
    expect(await screen.findByText(/Résultat incertain : le serveur a peut-être enregistré/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Créer le brouillon' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Actualiser la liste' }))
    await waitFor(() => expect(api.listPurchaseRequests).toHaveBeenCalledTimes(3))
    expect(api.createPurchaseRequest).toHaveBeenCalledTimes(1)
  })
})
