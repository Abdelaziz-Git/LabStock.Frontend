import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import StockBalances from './StockBalances'
import type { User } from '../../services/api'

const user: User = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'user@example.test',
  name: 'Utilisateur',
  role: 'User',
  password_change_required: false,
} as User

// The API sends decimals as JSON numbers; raw JSON keeps their trailing zeros.
const balanceRaw: Record<string, string> = {
  product_id: '1', product_code: '"REA-01"', product_name: '"Réactif test"',
  lot_id: '2', lot_number: '"DEMO-LOT-2026-001"', expiration_date: '"2027-12-31"',
  lot_status_code: '"Released"', warehouse_id: '3', warehouse_code: '"WH-1"',
  storage_location_id: '4', location_code: '"DEMO-LOC-AMBIENT-20261207-2157"',
  unit_of_measure_id: '5', unit_of_measure_code: '"EA"',
  physical_quantity: '12.5000', reserved_quantity: '0.0000',
  blocked_quantity: '0.0000', available_quantity: '12.5000',
}
const balanceJson = (overrides: Record<string, string> = {}) =>
  `{${Object.entries({ ...balanceRaw, ...overrides }).map(([key, value]) => `"${key}":${value}`).join(',')}}`


const pageJson = (items: string[], total = items.length, current = 1) =>
  new Response(`{"items":[${items.join(',')}],"page":${current},"page_size":20,"total_count":${total}}`, {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

function renderScreen(fetcher: (url: string) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => fetcher(String(input))))
  const onAuthFailure = vi.fn(async () => null)
  const onBusyChange = vi.fn()
  render(<StockBalances user={user} onAuthFailure={onAuthFailure} onBusyChange={onBusyChange} />)
  return { onAuthFailure }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

it('distingue la quantité physique de la disponibilité et affiche séparément le statut', async () => {
  renderScreen(async () => pageJson([
    balanceJson(),
    balanceJson({ lot_id: '9', lot_number: '"LOT-BLOQUE"', lot_status_code: '"Quarantine"', physical_quantity: '3.1250', available_quantity: '0.0000' }),
  ]))

  await screen.findByText('DEMO-LOT-2026-001')
  const available = screen.getByText('DEMO-LOT-2026-001').closest('tr')!
  expect(available).toHaveTextContent('12.5000')
  expect(available).not.toHaveTextContent('Non disponible')
  const blocked = screen.getByText('LOT-BLOQUE').closest('tr')!
  expect(blocked).toHaveTextContent('3.1250')
  expect(blocked).toHaveTextContent('0.0000')
  expect(blocked).toHaveTextContent('Quarantine')
  expect(blocked).not.toHaveTextContent('Non disponible')
})

it('envoie la pagination et les filtres à l’API puis passe à la page suivante', async () => {
  const urls: string[] = []
  renderScreen(async url => {
    urls.push(url)
    const query = new URL(url, 'http://localhost').searchParams
    if (query.get('page') === '2') return pageJson([balanceJson({ lot_number: '"LOT-PAGE-2"' })], 21, 2)
    return pageJson([balanceJson()], 21, 1)
  })

  await screen.findByText('DEMO-LOT-2026-001')
  fireEvent.change(screen.getByLabelText('Produit ou lot'), { target: { value: '  DEMO  ' } })
  fireEvent.change(screen.getByLabelText('Identifiant d’emplacement'), { target: { value: '9007199254740993' } })
  fireEvent.change(screen.getByLabelText('Statut du lot (code)'), { target: { value: 'Released' } })
  fireEvent.change(screen.getByLabelText('Périme au plus tard le'), { target: { value: '2027-12-31' } })
  fireEvent.click(screen.getByLabelText('Disponible uniquement'))
  fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }))

  await waitFor(() => expect(urls.at(-1)).toContain('search=DEMO'))
  const last = new URL(urls.at(-1)!, 'http://localhost').searchParams
  expect(last.get('page')).toBe('1')
  expect(last.get('pageSize')).toBe('20')
  expect(last.get('storageLocationId')).toBe('9007199254740993')
  expect(last.get('lotStatusCode')).toBe('Released')
  expect(last.get('expiresOnOrBefore')).toBe('2027-12-31')
  expect(last.get('availableOnly')).toBe('true')

  fireEvent.click(await screen.findByRole('button', { name: 'Suivant' }))
  await screen.findByText('LOT-PAGE-2')
  expect(new URL(urls.at(-1)!, 'http://localhost').searchParams.get('page')).toBe('2')

  fireEvent.click(screen.getByRole('button', { name: 'Réinitialiser' }))
  await waitFor(() => expect(new URL(urls.at(-1)!, 'http://localhost').searchParams.get('search')).toBeNull())
  const reset = new URL(urls.at(-1)!, 'http://localhost').searchParams
  expect(reset.get('page')).toBe('1')
  expect(reset.has('storageLocationId')).toBe(false)
  expect(reset.has('lotStatusCode')).toBe(false)
  expect(reset.has('expiresOnOrBefore')).toBe(false)
  expect(reset.has('availableOnly')).toBe(false)
})

it('ne confond pas zéro disponible et lot non utilisable, conserve les décimales et montre une péremption absente', async () => {
  renderScreen(async () => pageJson([
    balanceJson({
      lot_id: '9',
      lot_number: '"LOT-RESERVE"',
      expiration_date: 'null',
      lot_status_code: '"Released"',
      physical_quantity: '5.0000',
      reserved_quantity: '5.0000',
      available_quantity: '0.0000',
    }),
  ]))

  const row = (await screen.findByText('LOT-RESERVE')).closest('tr')!
  expect(row).toHaveTextContent('5.0000 EA')
  expect(row).toHaveTextContent('0.0000 EA')
  expect(row).toHaveTextContent('Réservé : 5.0000 EA')
  expect(row).toHaveTextContent('Released')
  expect(row).not.toHaveTextContent('Non disponible')
  expect(row).toHaveTextContent('Non renseignée')
})

it('affiche l’état vide puis une erreur avec nouvelle tentative', async () => {
  let attempts = 0
  renderScreen(async () => {
    attempts++
    if (attempts === 1) return pageJson([])
    if (attempts === 2) return new Response('{}', { status: 500 })
    return pageJson([balanceJson()])
  })

  await screen.findByText('Aucune ligne de stock ne correspond à ces critères.')
  fireEvent.click(screen.getByRole('button', { name: 'Appliquer' }))
  await screen.findByRole('alert')
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
  await screen.findByText('DEMO-LOT-2026-001')
})
