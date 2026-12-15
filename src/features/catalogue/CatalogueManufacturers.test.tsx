import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import CatalogueManufacturers from './CatalogueManufacturers'
import { ApiError } from '../../services/api'
import type { Manufacturer, ManufacturerReference, ManufacturerVersion, User } from '../../services/api'
import * as api from '../../services/api'

vi.mock('../../services/api', async () => {
  const actual = await vi.importActual<typeof import('../../services/api')>('../../services/api')
  return {
    ...actual,
    listManufacturers: vi.fn(),
    getManufacturer: vi.fn(),
    createManufacturer: vi.fn(),
    updateManufacturer: vi.fn(),
  }
})

const admin: User = { id: 'admin-id', email: 'admin@example.test', name: 'Admin', role: 'Admin', password_change_required: false }
const user: User = { ...admin, id: 'user-id', role: 'User' }
const manufacturer: Manufacturer = {
  manufacturer_id: '9007199254740999',
  name: 'Fabricant Demo',
  country_code: 'FR',
  website: 'https://example.test',
  is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z',
  created_by_user_id: 'admin-id',
  updated_at_utc: null,
  updated_by_user_id: null,
}
const reference: ManufacturerReference = {
  manufacturer_id: manufacturer.manufacturer_id,
  name: manufacturer.name,
  country_code: manufacturer.country_code,
  website: manufacturer.website,
  is_active: manufacturer.is_active,
}
const version: ManufacturerVersion = { manufacturer, etag: '"AAAAAAAAAAA="' }
const props = (role: 'Admin' | 'User' = 'Admin') => ({
  user: role === 'Admin' ? admin : user,
  onAuthFailure: vi.fn(async () => null),
  onBusyChange: vi.fn(),
  onPendingChangesChange: vi.fn(),
  onManufacturerCreated: vi.fn(),
})

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(api.listManufacturers).mockResolvedValue([])
  vi.mocked(api.getManufacturer).mockResolvedValue(version)
  vi.mocked(api.createManufacturer).mockResolvedValue(version)
  vi.mocked(api.updateManufacturer).mockResolvedValue(version)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  if (!HTMLDialogElement.prototype.showModal) {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value() { this.setAttribute('open', '') },
    })
  }
})

it('gère un référentiel vide et réserve toute écriture au rôle Admin', async () => {
  const adminView = render(<CatalogueManufacturers {...props('Admin')} />)
  expect(await screen.findByText('Aucun fabricant')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Créer un fabricant' })).toBeInTheDocument()
  adminView.unmount()

  vi.mocked(api.listManufacturers).mockResolvedValue([reference])
  render(<CatalogueManufacturers {...props('User')} />)
  expect(await screen.findByRole('button', { name: 'Consulter' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Créer un fabricant' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Consulter' }))
  expect(await screen.findByRole('heading', { name: manufacturer.name })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Modifier la fiche' })).not.toBeInTheDocument()
})

it('garde la recherche et la liste visibles derrière le dialogue de consultation', async () => {
  vi.mocked(api.listManufacturers).mockResolvedValue([reference])
  render(<CatalogueManufacturers {...props('User')} />)
  const search = await screen.findByLabelText('Rechercher un fabricant')
  fireEvent.change(search, { target: { value: 'Demo' } })
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))

  const dialog = await screen.findByRole('dialog', { name: manufacturer.name })
  expect(screen.getByLabelText('Rechercher un fabricant')).toHaveValue('Demo')
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Retour à la liste' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Rechercher un fabricant')).toHaveValue('Demo')
})

it('crée et modifie un fabricant avec les champs facultatifs et l’ETag courant', async () => {
  const handlers = props()
  render(<CatalogueManufacturers {...handlers} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un fabricant' }))
  fireEvent.change(screen.getByLabelText('Nom du fabricant (obligatoire)'), { target: { value: manufacturer.name } })
  fireEvent.change(screen.getByLabelText('Pays (facultatif)'), { target: { value: 'FR' } })
  fireEvent.change(screen.getByLabelText('Site web (facultatif)'), { target: { value: manufacturer.website } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche fabricant' }))

  expect(await screen.findByRole('heading', { name: manufacturer.name })).toBeInTheDocument()
  await waitFor(() => expect(api.createManufacturer).toHaveBeenCalledWith({
    name: manufacturer.name, country_code: 'FR', website: manufacturer.website,
  }, admin.id))
  expect(handlers.onManufacturerCreated).toHaveBeenCalledOnce()

  fireEvent.click(screen.getByRole('button', { name: 'Modifier la fiche' }))
  fireEvent.change(await screen.findByLabelText('Nom du fabricant (obligatoire)'), { target: { value: 'Nom modifié' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
  await waitFor(() => expect(api.updateManufacturer).toHaveBeenCalledWith(
    manufacturer.manufacturer_id,
    { name: 'Nom modifié', country_code: 'FR', website: manufacturer.website },
    version.etag,
    admin.id,
  ))
})

it('conserve le brouillon après un ETag périmé et exige une décision avant la suite', async () => {
  const latest: ManufacturerVersion = {
    manufacturer: { ...manufacturer, name: 'Nom serveur récent' },
    etag: '"BBBBBBBBBBB="',
  }
  vi.mocked(api.listManufacturers).mockResolvedValue([reference])
  vi.mocked(api.updateManufacturer).mockRejectedValueOnce(new ApiError(412, 'etag_mismatch')).mockResolvedValueOnce(latest)
  vi.mocked(api.getManufacturer).mockResolvedValueOnce(version).mockResolvedValueOnce(latest)
  render(<CatalogueManufacturers {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Consulter' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Modifier la fiche' }))
  fireEvent.change(await screen.findByLabelText('Nom du fabricant (obligatoire)'), { target: { value: 'Brouillon conservé' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('brouillon est conservé')
  expect(screen.getByLabelText('Nom du fabricant (obligatoire)')).toHaveValue('Brouillon conservé')
  expect(screen.getByRole('button', { name: 'Enregistrer les modifications' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Relire la version serveur' }))
  expect(await screen.findByText(/Version relue/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Utiliser cet ETag avec mon brouillon' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer les modifications' }))
  await waitFor(() => expect(api.updateManufacturer).toHaveBeenLastCalledWith(
    manufacturer.manufacturer_id,
    { name: 'Brouillon conservé', country_code: 'FR', website: manufacturer.website },
    latest.etag,
    admin.id,
  ))
})

it('ne rejoue pas une création incertaine sans vérification et confirmation explicites', async () => {
  vi.mocked(api.createManufacturer).mockRejectedValueOnce(new ApiError(0))
  render(<CatalogueManufacturers {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un fabricant' }))
  fireEvent.change(screen.getByLabelText('Nom du fabricant (obligatoire)'), { target: { value: 'Résultat incertain' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche fabricant' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Résultat incertain')
  expect(api.createManufacturer).toHaveBeenCalledTimes(1)

  fireEvent.click(screen.getByRole('button', { name: 'Relire la liste sans renvoyer la création' }))
  expect(await screen.findByRole('status')).toHaveTextContent('Liste relue')
  expect(api.createManufacturer).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Autoriser un nouvel essai manuel' }))
  expect(window.confirm).toHaveBeenCalled()
  expect(api.createManufacturer).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText('Nom du fabricant (obligatoire)')).toHaveValue('Résultat incertain')
})
