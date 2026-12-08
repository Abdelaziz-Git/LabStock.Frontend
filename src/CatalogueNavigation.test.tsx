import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import App from './App'

const user = { id: 'user-id', email: 'user@example.test', name: 'Utilisateur', role: 'User', password_change_required: false }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

it('ouvre Produits depuis Catalogue, conserve le fil d’Ariane et limite les actions Admin', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/laboratory')) return empty(404)
    if (url.endsWith('/product-types') || url.endsWith('/product-categories') || url.endsWith('/units-of-measure') || url.endsWith('/manufacturers')) return json([])
    if (url.includes('/api/products?')) return json({ items: [], page: 1, page_size: 50, total_count: 0 })
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  const catalogue = screen.getByRole('button', { name: 'Catalogue' })
  fireEvent.click(catalogue)
  fireEvent.click(screen.getByRole('button', { name: 'Produits' }))
  await screen.findByRole('heading', { name: 'Produits' })
  expect(screen.getByRole('navigation', { name: 'Fil d’Ariane' })).toHaveTextContent('Catalogue')
  expect(screen.getByRole('button', { name: 'Produits' })).toHaveAttribute('aria-current', 'page')
  expect(screen.queryByRole('button', { name: 'Créer un produit' })).not.toBeInTheDocument()
})

it('masque aussi Catalogue pendant le changement obligatoire de mot de passe', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json({ ...user, password_change_required: true })
    return empty(401)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.queryByRole('button', { name: 'Catalogue' })).not.toBeInTheDocument()
})

it('protège un brouillon Catalogue contre beforeunload et conserve l’écran si le départ est annulé', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json({ ...user, role: 'Admin' })
    if (url.endsWith('/laboratory')) return empty(404)
    if (url.endsWith('/product-types') || url.endsWith('/product-categories') || url.endsWith('/units-of-measure') || url.endsWith('/manufacturers')) return json([])
    if (url.includes('/api/products?')) return json({ items: [], page: 1, page_size: 50, total_count: 0 })
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Catalogue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Produits' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un produit' }))
  fireEvent.change(screen.getByLabelText('Code produit (obligatoire)'), { target: { value: 'DRAFT-1' } })

  const leaving = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leaving)
  expect(leaving.defaultPrevented).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Mot de passe' }))
  expect(confirm).toHaveBeenCalled()
  expect(screen.getByRole('heading', { name: 'Créer un produit' })).toBeInTheDocument()
})

it('conserve le brouillon produit et actualise les fabricants après une création', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  let created = false
  let manufacturerListReads = 0
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    if (url.pathname.endsWith('/me')) return json({ ...user, role: 'Admin' })
    if (url.pathname.endsWith('/laboratory')) return empty(404)
    if (url.pathname === '/api/Auth/csrf') return json({ token: 'csrf-token' })
    if (url.pathname === '/api/product-types' || url.pathname === '/api/product-categories' || url.pathname === '/api/units-of-measure') return json([])
    if (url.pathname === '/api/manufacturers') {
      if (method === 'POST') {
        created = true
        return new Response(JSON.stringify({
          manufacturer_id: 731,
          name: 'Fabricant DEMO',
          country_code: 'FR',
          website: null,
          is_active: true,
          created_at_utc: '2026-01-01T00:00:00Z',
          created_by_user_id: user.id,
          updated_at_utc: null,
          updated_by_user_id: null,
        }), { status: 201, headers: { 'content-type': 'application/json', ETag: '"AAAAAAAAAAA="' } })
      }
      manufacturerListReads++
      return json(created ? [{ manufacturer_id: 731, name: 'Fabricant DEMO', country_code: 'FR', website: null, is_active: true }] : [])
    }
    if (url.pathname === '/api/products' && url.search) return json({ items: [], page: 1, page_size: 50, total_count: 0 })
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Catalogue' }))
  fireEvent.click(screen.getByRole('button', { name: 'Produits' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un produit' }))
  fireEvent.change(await screen.findByLabelText('Code produit (obligatoire)'), { target: { value: 'PRODUIT-BROUILLON' } })

  fireEvent.click(screen.getByRole('button', { name: 'Fabricants' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Créer un fabricant' }))
  fireEvent.change(screen.getByLabelText('Nom du fabricant (obligatoire)'), { target: { value: 'Fabricant DEMO' } })
  fireEvent.change(screen.getByLabelText('Pays (facultatif)'), { target: { value: 'FR' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer la fiche fabricant' }))
  expect(await screen.findByRole('heading', { name: 'Fabricant DEMO' })).toBeInTheDocument()
  await waitFor(() => expect(manufacturerListReads).toBeGreaterThanOrEqual(3))

  fireEvent.click(screen.getByRole('button', { name: 'Produits' }))
  expect(await screen.findByLabelText('Code produit (obligatoire)')).toHaveValue('PRODUIT-BROUILLON')
  fireEvent.click(screen.getByLabelText('Fabricant', { selector: 'select' }))
  expect(await screen.findByRole('option', { name: 'Fabricant DEMO' })).toBeInTheDocument()
})
