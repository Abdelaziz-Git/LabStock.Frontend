import { fireEvent, render, screen, waitFor } from '@testing-library/react'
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
  fireEvent.change(screen.getByLabelText('Adresse e-mail'), { target: { value: 'test@example.test' } })
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'test' } })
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
  await screen.findByRole('heading', { name: 'Organisation' })
  fireEvent.click(screen.getByRole('button', { name: 'Déconnexion' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('session serveur peut rester active'))
  expect(screen.getByRole('heading', { name: 'Organisation' })).toBeInTheDocument()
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
  fireEvent.change(screen.getByLabelText('Adresse e-mail'), { target: { value: 'test@example.test' } })
  fireEvent.change(screen.getByLabelText('Mot de passe'), { target: { value: 'temporaire' } })
  fireEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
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

it('confirme la déconnexion uniquement après succès', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf' })
    if (url.endsWith('/logout')) return json(true)
    return empty(500)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Organisation' })
  fireEvent.click(screen.getByRole('button', { name: 'Déconnexion' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('status')).toHaveTextContent('déconnecté')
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
  await screen.findByRole('heading', { name: 'Organisation' })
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
  await screen.findByRole('heading', { name: 'Utilisateurs' })
  role = 'User'
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Utilisateurs' })).not.toBeInTheDocument())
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
  await screen.findByRole('heading', { name: 'Organisation' })
  fireEvent.click(screen.getByRole('button', { name: 'Mot de passe' }))
  fireEvent.change(screen.getByLabelText('Mot de passe actuel'), { target: { value: 'ancien-test' } })
  fireEvent.change(screen.getByLabelText('Nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.change(screen.getByLabelText('Confirmer le nouveau mot de passe'), { target: { value: 'nouveau-test' } })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier mon mot de passe' }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Accès refusé'))
  expect(screen.getByText('Utilisateur')).toBeInTheDocument()
  expect(writes).toBe(1)
})
