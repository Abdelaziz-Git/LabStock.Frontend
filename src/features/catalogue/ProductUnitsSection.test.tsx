import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import ProductUnitsSection from './ProductUnitsSection'
import { ApiError } from '../../services/api'
import type { Product, ProductPackaging, ProductUnitConversion, UnitOfMeasureReference, User } from '../../services/api'
import * as api from '../../services/api'

vi.mock('../../services/api', async () => {
  const actual = await vi.importActual<typeof import('../../services/api')>('../../services/api')
  return {
    ...actual,
    listProductUnitConversions: vi.fn(),
    listProductPackagings: vi.fn(),
    createProductUnitConversion: vi.fn(),
    updateProductUnitConversion: vi.fn(),
    createProductPackaging: vi.fn(),
    updateProductPackaging: vi.fn(),
  }
})

const admin: User = { id: 'admin-id', email: 'admin@example.test', name: 'Admin', role: 'Admin', password_change_required: false }
const user: User = { ...admin, id: 'user-id', role: 'User' }
const product: Product = {
  product_id: '9007199254740993',
  product_code: 'DEMO-UNIT',
  name: 'Produit DEMO',
  description: null,
  product_type_code: 'REAGENT',
  product_type_name: 'Réactif',
  product_category_id: '1',
  product_category_code: 'CHEM',
  product_category_name: 'Chimie',
  base_unit_of_measure_id: '9007199254740995',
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
const units: UnitOfMeasureReference[] = [
  { unit_of_measure_id: product.base_unit_of_measure_id, code: 'EA', name: 'Unité', dimension_code: 'COUNT', decimal_places: 4, is_active: true },
  { unit_of_measure_id: '9007199254740997', code: 'BOX', name: 'Boîte', dimension_code: 'COUNT', decimal_places: 4, is_active: true },
  { unit_of_measure_id: '9007199254740999', code: 'OLD', name: 'Ancienne unité', dimension_code: 'COUNT', decimal_places: 4, is_active: false },
  { unit_of_measure_id: '9007199254741001', code: 'SEC', name: 'Seconde', dimension_code: 'TIME', decimal_places: 4, is_active: true },
]
const conversion: ProductUnitConversion = {
  product_unit_conversion_id: '9007199254741011',
  unit_of_measure_id: '9007199254740997',
  unit_code: 'BOX',
  unit_name: 'Boîte',
  dimension_code: 'COUNT',
  base_units_per_unit: '12.34567890',
  is_active: true,
}
const packaging: ProductPackaging = {
  product_packaging_id: '9007199254741013',
  product_unit_conversion_id: conversion.product_unit_conversion_id,
  package_code: 'CASE-12',
  name: 'Caisse de douze',
  barcode: null,
  unit_of_measure_id: conversion.unit_of_measure_id,
  unit_code: conversion.unit_code,
  unit_name: conversion.unit_name,
  base_units_per_unit: conversion.base_units_per_unit,
  is_preferred_purchase_package: true,
  is_active: true,
}

const props = (role: 'Admin' | 'User' = 'Admin') => ({
  product,
  units,
  userId: role === 'Admin' ? admin.id : user.id,
  isAdmin: role === 'Admin',
  onAuthFailure: vi.fn(async () => null),
  onPendingChangesChange: vi.fn(),
})

const paragraphText = (text: string) => (_content: string, element: Element | null) =>
  element?.tagName === 'P' && element.textContent === text

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([])
  vi.mocked(api.listProductPackagings).mockResolvedValue([])
  vi.mocked(api.createProductUnitConversion).mockResolvedValue(conversion)
  vi.mocked(api.updateProductUnitConversion).mockResolvedValue(conversion)
  vi.mocked(api.createProductPackaging).mockResolvedValue(packaging)
  vi.mocked(api.updateProductPackaging).mockResolvedValue(packaging)
})

it('permet la consultation sans action d’écriture à User et affiche une vraie liste vide', async () => {
  render(<ProductUnitsSection {...props('User')} />)
  expect(await screen.findByText(/Aucune unité alternative/)).toBeInTheDocument()
  expect(screen.getByText('Aucun conditionnement enregistré.')).toBeInTheDocument()
  expect(screen.getByText(/Unité de base/)).toBeInTheDocument()
  expect(screen.getByText('Produit DEMO').parentElement).toHaveTextContent('Produit : Produit DEMO (DEMO-UNIT)')
  expect(screen.queryByRole('button', { name: 'Ajouter une unité alternative' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Ajouter un conditionnement' })).not.toBeInTheDocument()
})

it('ferme un formulaire unité vierge sans confirmation ni brouillon signalé', async () => {
  const handlers = props()
  render(<ProductUnitsSection {...handlers} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une unité alternative' }))

  await waitFor(() => expect(handlers.onPendingChangesChange).toHaveBeenLastCalledWith(false))
  expect(window.confirm).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.queryByRole('button', { name: 'Enregistrer la conversion' })).not.toBeInTheDocument()
  expect(window.confirm).not.toHaveBeenCalled()
})

it('conserve le brouillon unité si la confirmation de fermeture est refusée', async () => {
  const handlers = props()
  const confirm = vi.mocked(window.confirm)
  confirm.mockReturnValue(false)
  render(<ProductUnitsSection {...handlers} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une unité alternative' }))
  fireEvent.change(screen.getByLabelText('Unité alternative'), { target: { value: '9007199254740997' } })
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))

  expect(confirm).toHaveBeenCalledOnce()
  expect(screen.getByLabelText('Unité alternative')).toHaveValue('9007199254740997')
  expect(handlers.onPendingChangesChange).toHaveBeenLastCalledWith(true)
})

it('ouvre les quatre formulaires dans un second dialogue et restitue le focus au bouton', async () => {
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([conversion])
  vi.mocked(api.listProductPackagings).mockResolvedValue([packaging])
  render(<dialog open aria-label="Fiche produit"><ProductUnitsSection {...props()} /></dialog>)
  const outer = screen.getByRole('dialog', { name: 'Fiche produit' })
  const addConversion = await within(outer).findByRole('button', { name: 'Ajouter une unité alternative' })
  fireEvent.click(addConversion)
  let editor = screen.getByRole('dialog', { name: 'Nouvelle unité alternative' })
  expect(editor).toHaveAttribute('open')
  expect(within(editor).getByLabelText('Unité alternative')).toBeInTheDocument()
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Nouvelle unité alternative' })).not.toBeInTheDocument()
  await waitFor(() => expect(addConversion).toHaveFocus())

  const addPackaging = within(outer).getByRole('button', { name: 'Ajouter un conditionnement' })
  fireEvent.click(addPackaging)
  editor = screen.getByRole('dialog', { name: 'Nouveau conditionnement' })
  expect(within(editor).getByLabelText('Code (obligatoire, 40 caractères maximum)')).toBeInTheDocument()
  fireEvent.click(within(editor).getByRole('button', { name: 'Fermer le dialogue' }))
  await waitFor(() => expect(addPackaging).toHaveFocus())

  const editButtons = within(outer).getAllByRole('button', { name: 'Modifier' })
  fireEvent.click(editButtons[0])
  editor = screen.getByRole('dialog', { name: 'Modifier la conversion' })
  expect(within(editor).getByLabelText('Unité alternative')).toHaveValue(conversion.unit_of_measure_id)
  fireEvent.click(within(editor).getByRole('button', { name: 'Annuler' }))
  await waitFor(() => expect(editButtons[0]).toHaveFocus())

  fireEvent.click(editButtons[1])
  editor = screen.getByRole('dialog', { name: 'Modifier le conditionnement' })
  expect(within(editor).getByLabelText('Nom (obligatoire, 120 caractères maximum)')).toHaveValue(packaging.name)
  fireEvent.click(within(editor).getByRole('button', { name: 'Annuler' }))
  await waitFor(() => expect(editButtons[1]).toHaveFocus())
  expect(outer).toHaveAttribute('open')
})

it('protège les modifications du dialogue enfant à la fermeture par Échap', async () => {
  vi.mocked(window.confirm).mockReturnValue(false)
  render(<dialog open aria-label="Fiche produit"><ProductUnitsSection {...props()} /></dialog>)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une unité alternative' }))
  const editor = screen.getByRole('dialog', { name: 'Nouvelle unité alternative' })
  fireEvent.change(within(editor).getByLabelText('Unité alternative'), { target: { value: conversion.unit_of_measure_id } })
  fireEvent.keyDown(editor, { key: 'Escape' })
  expect(window.confirm).toHaveBeenCalledOnce()
  expect(editor).toHaveAttribute('open')
  expect(within(editor).getByLabelText('Unité alternative')).toHaveValue(conversion.unit_of_measure_id)
})

it('affiche les facteurs entiers et décimaux dans les conversions et conditionnements', async () => {
  const integer = { ...conversion, base_units_per_unit: '2.00000000' }
  const decimal = { ...conversion, product_unit_conversion_id: '42', unit_code: 'DEC', base_units_per_unit: '2.50000000' }
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([integer, decimal])
  vi.mocked(api.listProductPackagings).mockResolvedValue([{ ...packaging, base_units_per_unit: integer.base_units_per_unit }])
  render(<ProductUnitsSection {...props()} />)

  expect(await screen.findByText(paragraphText('1 BOX = 2 EA'))).toBeInTheDocument()
  expect(screen.getByText(paragraphText('1 EA = 1 ÷ 2 BOX'))).toBeInTheDocument()
  expect(screen.getByText(paragraphText('1 DEC = 2.50 EA'))).toBeInTheDocument()
  expect(screen.getByText(paragraphText('Équivalent à 2 EA via Boîte (BOX).'))).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un conditionnement' }))
  expect(screen.getByRole('option', { name: 'Boîte (BOX) — 1 = 2 EA' })).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Boîte (DEC) — 1 = 2.50 EA' })).toBeInTheDocument()
})

it('arrondit seulement l’affichage et conserve le facteur exact en modification', async () => {
  const handlers = props()
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([conversion])
  vi.mocked(api.listProductPackagings).mockResolvedValue([packaging])
  render(<ProductUnitsSection {...handlers} />)

  expect(await screen.findByText(paragraphText('1 BOX = ≈ 12.35 EA'))).toBeInTheDocument()
  expect(screen.getAllByTitle('Valeur exacte : 12.34567890')).toHaveLength(3)
  fireEvent.click(screen.getAllByRole('button', { name: 'Modifier' })[0])
  const factor = screen.getByLabelText('Unités de base par unité alternative')
  expect(factor).toHaveValue('12.35')
  await waitFor(() => expect(handlers.onPendingChangesChange).toHaveBeenLastCalledWith(false))
  fireEvent.focus(factor)
  expect(factor).toHaveValue('12.34567890')
  fireEvent.blur(factor)
  expect(factor).toHaveValue('12.35')
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la conversion' }))
  await waitFor(() => expect(api.updateProductUnitConversion).toHaveBeenCalledWith(
    product.product_id, conversion.product_unit_conversion_id,
    { unit_of_measure_id: conversion.unit_of_measure_id, base_units_per_unit: '12.34567890', is_active: true },
    admin.id,
  ))
})

it('signale un arrondi même pour les facteurs proches de zéro ou de l’entier suivant', async () => {
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([
    { ...conversion, base_units_per_unit: '0.00000001' },
    { ...conversion, product_unit_conversion_id: '42', unit_code: 'DEC', base_units_per_unit: '1.99999999' },
  ])
  render(<ProductUnitsSection {...props()} />)
  expect(await screen.findByText(paragraphText('1 BOX = ≈ 0.00 EA'))).toBeInTheDocument()
  expect(screen.getByText(paragraphText('1 DEC = ≈ 2.00 EA'))).toBeInTheDocument()
  expect(screen.getByText('Conversion inverse : quantité de base ÷ facteur exact.')).toBeInTheDocument()
})

it('valide et envoie un facteur exact sans convertir en Number', async () => {
  render(<ProductUnitsSection {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une unité alternative' }))
  fireEvent.change(screen.getByLabelText('Unité alternative'), { target: { value: '9007199254740997' } })
  const factor = screen.getByLabelText('Unités de base par unité alternative')
  fireEvent.change(factor, { target: { value: '1.123456789' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la conversion' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('huit décimales maximum')
  expect(api.createProductUnitConversion).not.toHaveBeenCalled()

  fireEvent.change(factor, { target: { value: '12345678901.23456789' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la conversion' }))
  await waitFor(() => expect(api.createProductUnitConversion).toHaveBeenCalledWith(
    product.product_id,
    { unit_of_measure_id: '9007199254740997', base_units_per_unit: '12345678901.23456789' },
    admin.id,
  ))
})

it('lie le conditionnement à une conversion et permet de choisir le préféré', async () => {
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([conversion])
  render(<ProductUnitsSection {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter un conditionnement' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire, 40 caractères maximum)'), { target: { value: 'CASE-12' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire, 120 caractères maximum)'), { target: { value: 'Caisse de douze' } })
  fireEvent.change(screen.getByLabelText('Conversion associée (obligatoire)'), { target: { value: conversion.product_unit_conversion_id } })
  fireEvent.click(screen.getByLabelText('Conditionnement d’achat préféré'))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le conditionnement' }))
  await waitFor(() => expect(api.createProductPackaging).toHaveBeenCalledWith(product.product_id, {
    product_unit_conversion_id: conversion.product_unit_conversion_id,
    package_code: 'CASE-12',
    name: 'Caisse de douze',
    barcode: null,
    is_preferred_purchase_package: true,
  }, admin.id))
})

it('enregistre la modification d’un conditionnement depuis son dialogue', async () => {
  vi.mocked(api.listProductUnitConversions).mockResolvedValue([conversion])
  vi.mocked(api.listProductPackagings).mockResolvedValue([packaging])
  render(<ProductUnitsSection {...props()} />)
  await screen.findByText(/Caisse de douze \(CASE-12\)/)
  fireEvent.click(screen.getAllByRole('button', { name: 'Modifier' })[1])
  const editor = screen.getByRole('dialog', { name: 'Modifier le conditionnement' })
  fireEvent.change(within(editor).getByLabelText('Nom (obligatoire, 120 caractères maximum)'), { target: { value: 'Caisse modifiée' } })
  fireEvent.click(within(editor).getByRole('button', { name: 'Enregistrer le conditionnement' }))
  await waitFor(() => expect(api.updateProductPackaging).toHaveBeenCalledWith(
    product.product_id, packaging.product_packaging_id,
    {
      product_unit_conversion_id: conversion.product_unit_conversion_id,
      package_code: packaging.package_code,
      name: 'Caisse modifiée',
      barcode: null,
      is_preferred_purchase_package: true,
      is_active: true,
    }, admin.id,
  ))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Modifier le conditionnement' })).not.toBeInTheDocument())
})

it('présente les erreurs de lecture et les relit sans simuler une liste vide', async () => {
  vi.mocked(api.listProductUnitConversions).mockRejectedValueOnce(new ApiError(503))
  render(<ProductUnitsSection {...props('User')} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Résultat incertain')
  fireEvent.click(screen.getByRole('button', { name: 'Relire les données Catalogue' }))
  await waitFor(() => expect(api.listProductUnitConversions).toHaveBeenCalledTimes(2))
  expect(await screen.findByText(/Aucune unité alternative/)).toBeInTheDocument()
})

it('ne renvoie pas une mutation incertaine sans relecture et confirmation explicites', async () => {
  vi.mocked(api.createProductUnitConversion).mockRejectedValueOnce(new ApiError(0))
  render(<ProductUnitsSection {...props()} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ajouter une unité alternative' }))
  fireEvent.change(screen.getByLabelText('Unité alternative'), { target: { value: '9007199254740997' } })
  fireEvent.change(screen.getByLabelText('Unités de base par unité alternative'), { target: { value: '12.5' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la conversion' }))
  expect(await screen.findByText(/Aucune mutation ne sera rejouée automatiquement/)).toBeInTheDocument()
  const editor = screen.getByRole('dialog', { name: 'Nouvelle unité alternative' })
  expect(within(editor).getByRole('button', { name: 'Relire l’état serveur' })).toBeInTheDocument()
  expect(api.createProductUnitConversion).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Relire l’état serveur' }))
  expect(await screen.findByRole('button', { name: 'J’ai vérifié, autoriser une tentative manuelle' })).toBeInTheDocument()
  expect(api.createProductUnitConversion).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'J’ai vérifié, autoriser une tentative manuelle' }))
  expect(window.confirm).toHaveBeenCalled()
  expect(api.createProductUnitConversion).toHaveBeenCalledTimes(1)
})
