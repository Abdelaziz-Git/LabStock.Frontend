import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import App from './App'

const user = { id: '1', email: 'test@example.test', name: 'Test', role: 'Admin', password_change_required: false }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

it('valide les champs de connexion et affiche un refus sans divulguer le détail', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/login')) return json({ detail: 'secret interne' }, 401)
    return empty(401)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Connexion' })
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
  expect(screen.getByRole('alert')).toHaveTextContent('adresse e-mail valide')
  fireEvent.change(screen.getByLabelText('Adresse e-mail (obligatoire)'), { target: { value: 'test@example.test' } })
  fireEvent.change(screen.getByLabelText('Mot de passe (obligatoire)'), { target: { value: 'test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Connexion refusée'))
  expect(screen.queryByText('secret interne')).not.toBeInTheDocument()
})

it('restaure la session et affiche l’erreur si la déconnexion échoue', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/logout')) throw new TypeError('network')
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Déconnexion' }))
  await waitFor(() => expect(screen.getAllByRole('alert').some(alert => alert.textContent?.includes('session serveur peut rester active'))).toBe(true))
  expect(screen.getByRole('heading', { name: 'Profil du laboratoire' })).toBeInTheDocument()
})

it('navigue un utilisateur vers Stock > Soldes et affiche la liste vide', async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json({ ...user, role: 'User' })
    if (url.includes('/stock/balances')) return json({ items: [], page: 1, page_size: 20, total_count: 0 })
    return empty(500)
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Stock' }))
  fireEvent.click(screen.getByRole('button', { name: 'Soldes' }))
  await screen.findByRole('heading', { name: 'Soldes' })
  expect(await screen.findByText('Aucune ligne de stock ne correspond à ces critères.')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByRole('button', { name: 'Stock' })).toBeEnabled())
  expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/stock/balances'))).toHaveLength(1)
})

it('impose le changement, valide le formulaire et demande une reconnexion après succès', async () => {
  let authenticated = false
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  const log = vi.spyOn(console, 'log')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/login')) { authenticated = true; return json({ authenticated: true }) }
    if (url.endsWith('/me')) return authenticated ? json({ ...user, password_change_required: true }) : empty(401)
    if (url.endsWith('/change-password')) return empty()
    return empty(401)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Connexion' })
  fireEvent.change(screen.getByLabelText('Adresse e-mail (obligatoire)'), { target: { value: 'test@example.test' } })
  fireEvent.change(screen.getByLabelText('Mot de passe (obligatoire)'), { target: { value: 'temporaire' } })
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.getByRole('button', { name: 'Mot de passe' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Organisation' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Déconnexion' })).toBeEnabled()
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'temporaire' } })
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'court' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  expect(screen.getByRole('alert')).toHaveTextContent('au moins 8 caractères')
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.change(screen.getByLabelText('Confirmer le nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('status')).toHaveTextContent('reconnectez-vous')
  expect(storage).not.toHaveBeenCalled()
  expect(log).not.toHaveBeenCalled()
})

it('ouvre le profil par défaut, expose le groupe Organisation et garde un fil d’Ariane non cliquable', async () => {
  const confirm = vi.spyOn(window, 'confirm')
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/laboratory')) return empty(404)
    if (url.includes('/api/warehouses?')) return json({ items: [], page: 1, page_size: 10, total_count: 0 })
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  expect(await screen.findByRole('alert')).toHaveTextContent('Profil non initialisé')
  expect(screen.queryByRole('heading', { name: 'Organisation' })).not.toBeInTheDocument()
  const organization = screen.getByRole('button', { name: 'Organisation' })
  expect(organization).toHaveAttribute('aria-expanded', 'true')
  expect(organization).toHaveAttribute('aria-current', 'location')
  expect(screen.getByRole('button', { name: 'Profil du laboratoire' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('heading', { name: 'Profil du laboratoire' })).toHaveFocus()
  fireEvent.click(organization)
  expect(organization).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(organization)
  expect(organization).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Entrepôts' }))
  await screen.findByRole('heading', { name: 'Entrepôts' })
  const breadcrumb = screen.getByRole('navigation', { name: 'Fil d’Ariane' })
  expect(breadcrumb).toHaveTextContent('Organisation')
  expect(within(breadcrumb).queryByRole('button', { name: 'Organisation' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Entrepôts' })).toHaveFocus()
  expect(confirm).not.toHaveBeenCalled()
})

it('confirme la déconnexion uniquement après succès', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/logout')) return json(true)
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Déconnexion' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('status')).toHaveTextContent('déconnecté')
})

it('avertit avant une navigation native pendant une mutation et retire l’avertissement après sa réponse', async () => {
  let resolveChange!: (response: Response) => void
  const pendingChange = new Promise<Response>(resolve => { resolveChange = resolve })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/change-password')) return pendingChange
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Mot de passe' }))
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'ancien-test' } })
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.change(screen.getByLabelText('Confirmer le nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/change-password'), expect.anything()))

  const navigating = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(navigating)
  expect(navigating.defaultPrevented).toBe(true)

  resolveChange(empty())
  await screen.findByRole('heading', { name: 'Connexion' })
  const completed = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(completed)
  expect(completed.defaultPrevented).toBe(false)
})

it('permet le changement normal et affiche le refus du mot de passe actuel', async () => {
  let changed = false
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/change-password')) {
      if (!changed) { changed = true; return json({ code: 'invalid_current_password' }, 400) }
      return empty()
    }
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Mot de passe' }))
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'ancien-test' } })
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.change(screen.getByLabelText('Confirmer le nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('mot de passe actuel est incorrect'))
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('status')).toHaveTextContent('Toutes les sessions')
})

it('met à jour le rôle et masque la navigation administrateur au retour au premier plan', async () => {
  let role = 'Admin'
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? json({ ...user, role }) : empty(500)))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Utilisateurs' }))
  await screen.findByRole('heading', { name: 'Utilisateurs' })
  expect(screen.getByRole('button', { name: 'Utilisateurs' })).toBeInTheDocument()
  role = 'User'
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Utilisateurs' })).not.toBeInTheDocument())
  expect(screen.getByRole('heading', { name: 'Profil du laboratoire' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Utilisateurs' })).not.toBeInTheDocument()
})

it('réduit la sidebar sans perdre les noms accessibles ni l’état actif', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? json(user) : empty(500)))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Réduire la barre latérale' }))
  expect(screen.getByRole('button', { name: 'Agrandir la barre latérale' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Organisation' })).toHaveAttribute('aria-current', 'location')
  expect(screen.getByRole('button', { name: 'Profil du laboratoire' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('button', { name: 'Déconnexion' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Entrepôts' }))
  await screen.findByRole('heading', { name: 'Entrepôts' })
  expect(screen.getByRole('button', { name: 'Entrepôts' })).toHaveAttribute('aria-current', 'page')
})

it('ferme le menu mobile avec Échap et rend le focus à son bouton', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/me') ? json(user) : empty(500)))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  const toggle = screen.getByRole('button', { name: 'Ouvrir le menu de navigation' })
  fireEvent.click(toggle)
  expect(screen.getByRole('button', { name: 'Fermer le menu de navigation' })).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveFocus()
})

it('garde le brouillon si la navigation est annulée et confirme sa perte avant de quitter', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.includes('/api/warehouses?')) return json({ items: [], page: 1, page_size: 10, total_count: 0 })
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Entrepôts' }))
  await screen.findByRole('heading', { name: 'Entrepôts' })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'WH-DRAFT' } })
  fireEvent.click(screen.getByRole('button', { name: 'Profil du laboratoire' }))
  expect(window.confirm).toHaveBeenCalledOnce()
  expect(confirm.mock.calls[0][0]).toContain('non enregistré')
  expect(screen.getByRole('heading', { name: 'Entrepôts' })).toBeInTheDocument()
  expect(screen.getByLabelText('Code (obligatoire)')).toHaveValue('WH-DRAFT')
  confirm.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Profil du laboratoire' }))
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(screen.queryByLabelText('Code (obligatoire)')).not.toBeInTheDocument()
})

it('affiche explicitement le refus de refresh obligatoire', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/refresh')) return json({ code: 'password_change_required' }, 403)
    return empty(401)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('alert')).toHaveTextContent('renouvellement est refusé')
})

it('relit les droits après un 403 sans rejouer la modification', async () => {
  let role = 'Admin'
  let writes = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json({ ...user, role })
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/change-password')) { role = 'User'; writes++; return empty(403) }
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Mot de passe' }))
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'ancien-test' } })
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.change(screen.getByLabelText('Confirmer le nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Accès refusé'))
  expect(screen.getByText('Utilisateur')).toBeInTheDocument()
  expect(writes).toBe(1)
})
