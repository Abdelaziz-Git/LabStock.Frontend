import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import Sidebar from './Sidebar'

it('garde Catalogue distinct, sélectionnable au clavier et disponible dans les modes réduit et mobile', () => {
  const onNavigate = vi.fn()
  render(<Sidebar role="User" page="products" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  const catalogue = screen.getByRole('button', { name: 'Catalogue' })
  expect(catalogue).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: 'Organisation' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Produits' })).toHaveAttribute('aria-current', 'page')

  fireEvent.click(screen.getByRole('button', { name: 'Réduire la barre latérale' }))
  expect(screen.getByRole('button', { name: 'Catalogue' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Produits' }))
  expect(onNavigate).toHaveBeenCalledWith('products')

  const mobileToggle = screen.getByRole('button', { name: 'Ouvrir le menu de navigation' })
  mobileToggle.focus()
  fireEvent.click(mobileToggle)
  expect(mobileToggle).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(mobileToggle).toHaveAttribute('aria-expanded', 'false')
  expect(mobileToggle).toHaveFocus()
})

it('propose Entrepôts et Emplacements comme deux pages indépendantes', () => {
  const onNavigate = vi.fn()
  render(<Sidebar role="User" page="storage-locations" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Entrepôts' })).not.toHaveAttribute('aria-current')
  expect(screen.getByRole('button', { name: 'Emplacements' })).toHaveAttribute('aria-current', 'page')

  fireEvent.click(screen.getByRole('button', { name: 'Entrepôts' }))
  fireEvent.click(screen.getByRole('button', { name: 'Emplacements' }))
  expect(onNavigate).toHaveBeenNthCalledWith(1, 'warehouses')
  expect(onNavigate).toHaveBeenNthCalledWith(2, 'storage-locations')
})

it('place Fabricants dans Catalogue et le garde actif en mode réduit, clavier et mobile', async () => {
  const onNavigate = vi.fn()
  const keyboard = userEvent.setup()
  render(<Sidebar role="User" page="manufacturers" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Fabricants' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('button', { name: 'Produits' })).not.toHaveAttribute('aria-current')
  expect(screen.getByRole('button', { name: 'Catalogue' })).toHaveAttribute('aria-current', 'location')

  fireEvent.click(screen.getByRole('button', { name: 'Réduire la barre latérale' }))
  expect(screen.getByRole('button', { name: 'Fabricants' })).toBeInTheDocument()
  screen.getByRole('button', { name: 'Fabricants' }).focus()
  await keyboard.keyboard('{Enter}')
  expect(onNavigate).toHaveBeenCalledWith('manufacturers')

  const mobileToggle = screen.getByRole('button', { name: 'Ouvrir le menu de navigation' })
  fireEvent.click(mobileToggle)
  expect(screen.getByRole('button', { name: 'Fabricants' })).toBeInTheDocument()
})

it('sélectionne uniquement la rubrique d’achat courante', () => {
  const onNavigate = vi.fn()
  render(<Sidebar role="User" page="purchase-requests" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Demandes d’achat' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('button', { name: 'Commandes' })).not.toHaveAttribute('aria-current')
  expect(screen.getByRole('button', { name: 'Préparations de réception' })).not.toHaveAttribute('aria-current')

  fireEvent.click(screen.getByRole('button', { name: 'Commandes' }))
  expect(onNavigate).toHaveBeenCalledWith('purchase-orders')
})

it('place Fournisseurs dans Organisation et garde l’accès au clavier en sidebar réduite et mobile', async () => {
  const onNavigate = vi.fn()
  const keyboard = userEvent.setup()
  render(<Sidebar role="User" page="suppliers" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Fournisseurs' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('button', { name: 'Organisation' })).toHaveAttribute('aria-current', 'location')

  fireEvent.click(screen.getByRole('button', { name: 'Réduire la barre latérale' }))
  screen.getByRole('button', { name: 'Fournisseurs' }).focus()
  await keyboard.keyboard('{Enter}')
  expect(onNavigate).toHaveBeenCalledWith('suppliers')

  const mobileToggle = screen.getByRole('button', { name: 'Ouvrir le menu de navigation' })
  fireEvent.click(mobileToggle)
  expect(screen.getByRole('button', { name: 'Fournisseurs' })).toBeInTheDocument()
})

it('organise Stock en sous-pages et rend Soldes sélectionnable au clavier', async () => {
  const onNavigate = vi.fn()
  const keyboard = userEvent.setup()
  render(<Sidebar role="User" page="laboratory" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  const stock = screen.getByRole('button', { name: 'Stock' })
  expect(stock).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(stock)
  expect(stock).toHaveAttribute('aria-expanded', 'true')
  const balances = screen.getByRole('button', { name: 'Soldes' })
  balances.focus()
  await keyboard.keyboard('{Enter}')
  expect(onNavigate).toHaveBeenCalledWith('stock-balances')
})

it('garde le groupe Stock ouvert et Soldes actif sur sa page', () => {
  const onNavigate = vi.fn()
  render(<Sidebar role="User" page="stock-balances" busy={false} passwordOnly={false} onNavigate={onNavigate} onLogout={vi.fn()} />)
  expect(screen.getByRole('button', { name: 'Stock' })).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('button', { name: 'Stock' })).toHaveAttribute('aria-current', 'location')
  expect(screen.getByRole('button', { name: 'Soldes' })).toHaveAttribute('aria-current', 'page')
})

it('ne présente pas une mutation comme une déconnexion en cours', () => {
  render(<Sidebar role="Admin" page="suppliers" busy passwordOnly={false} onNavigate={vi.fn()} onLogout={vi.fn()} />)
  const logout = screen.getByRole('button', { name: 'Déconnexion' })
  expect(logout).toBeDisabled()
  expect(logout).not.toHaveTextContent('Déconnexion en cours')
})
