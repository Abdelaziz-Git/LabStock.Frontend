import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../../app/App'

const admin = { id: 'admin-id', email: 'admin@example.test', name: 'Admin test', role: 'Admin', password_change_required: false }
const own = { user_id: 'admin-id', full_name: 'Admin test', email: 'admin@example.test', is_active: true, roles: ['Admin'] }
const other = { user_id: 'user-id', full_name: 'Compte test', email: 'user@example.test', is_active: true, roles: ['User'] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })
const paged = (items = [own, other], total = items.length, page = 1) => ({ items, total_count: total, page_number: page, page_size: 10 })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value() {
    this.setAttribute('open', '')
  } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

async function openUsers(fetcher: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(fetcher))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Utilisateurs' }))
  await screen.findByRole('heading', { name: 'Utilisateurs' })
}

function fetchDefault(url: string) {
  if (url.endsWith('/me')) return json(admin)
  if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
  return json(paged())
}

function fillCreate() {
  fireEvent.change(screen.getByLabelText('Prénom (obligatoire)'), { target: { value: 'Alice' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)', { exact: true }), { target: { value: 'Test' } })
  fireEvent.change(screen.getByLabelText('Adresse e-mail (obligatoire)'), { target: { value: 'alice@example.test' } })
  fireEvent.change(screen.getByLabelText('Mot de passe initial (obligatoire)'), { target: { value: 'test-password-2026' } })
  fireEvent.change(screen.getByLabelText('Confirmer le mot de passe (obligatoire)'), { target: { value: 'test-password-2026' } })
}

it('réserve la navigation à Admin', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json({ ...admin, role: 'User' })))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  expect(screen.queryByRole('button', { name: 'Utilisateurs' })).not.toBeInTheDocument()
})

it('affiche la liste, la pagination et transmet la recherche', async () => {
  const urls: string[] = []
  await openUsers(async url => {
    if (url.endsWith('/me')) return json(admin)
    urls.push(url)
    const query = new URL(url).searchParams
    const page = Number(query.get('pageNumber'))
    return json(paged(query.get('searchTerm') ? [] : [other], 12, page))
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
  await screen.findByText('Page 2 · 12 résultat(s)')
  fireEvent.change(screen.getByLabelText('Rechercher par nom ou e-mail'), { target: { value: 'absent' } })
  await screen.findByText('Aucun utilisateur trouvé.')
  expect(urls.some(url => url.includes('pageNumber=1') && url.includes('pageSize=10') && url.includes('searchTerm=absent'))).toBe(true)
})

it('consulte une fiche en lecture seule et ferme avec Échap en restituant le focus', async () => {
  await openUsers(async url => {
    if (url.endsWith('/me')) return json(admin)
    return json(paged([other]))
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  const trigger = screen.getByRole('button', { name: 'Consulter Compte test' })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Détail de l’utilisateur · Compte test' })
  expect(within(dialog).getByText('user@example.test')).toBeInTheDocument()
  expect(within(dialog).getByText('User')).toBeInTheDocument()
  expect(within(dialog).getByText('Actif')).toBeInTheDocument()
  expect(within(dialog).getAllByRole('button', { name: /Fermer/ })).toHaveLength(1)
  expect(within(dialog).queryByRole('button', { name: /Modifier|Désactiver|Réinitialiser/ })).not.toBeInTheDocument()
  expect(within(dialog).getByRole('heading', { name: 'Détail de l’utilisateur · Compte test' })).toHaveFocus()

  fireEvent.keyDown(dialog, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(trigger).toHaveFocus())
})

it('ignore les résultats de recherche arrivant en retard', async () => {
  let resolveSlow: ((value: Response) => void) | undefined
  await openUsers(async url => {
    if (url.endsWith('/me')) return json(admin)
    const term = new URL(url).searchParams.get('searchTerm')
    if (term === 'ancien') return new Promise(resolve => { resolveSlow = resolve })
    if (term === 'nouveau') return json(paged([{ ...other, full_name: 'Résultat récent' }]))
    return json(paged())
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.change(screen.getByLabelText('Rechercher par nom ou e-mail'), { target: { value: 'ancien' } })
  await waitFor(() => expect(resolveSlow).toBeDefined())
  fireEvent.change(screen.getByLabelText('Rechercher par nom ou e-mail'), { target: { value: 'nouveau' } })
  await screen.findByRole('heading', { name: 'Résultat récent' })
  resolveSlow!(json(paged([{ ...other, full_name: 'Résultat périmé' }])))
  await waitFor(() => expect(screen.queryByText('Résultat périmé')).not.toBeInTheDocument())
})

it('crée un compte avec cookies et CSRF, sans stockage ni journalisation du mot de passe', async () => {
  let sent: { init: RequestInit; body: Record<string, unknown> } | undefined
  const storage = vi.spyOn(Storage.prototype, 'setItem')
  const log = vi.spyOn(console, 'log')
  await openUsers(async (url, init) => {
    if (init.method === 'POST' && url.endsWith('/api/Users')) { sent = { init, body: JSON.parse(String(init.body)) }; return json({}, 201) }
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  const opener = screen.getByRole('button', { name: 'Ajouter un utilisateur' })
  fireEvent.click(opener)
  const dialog = screen.getByRole('dialog', { name: 'Créer un utilisateur' })
  expect(within(dialog).getByLabelText('Mot de passe initial (obligatoire)')).toHaveAttribute('type', 'password')
  expect(within(dialog).getByLabelText('Prénom (obligatoire)')).toHaveFocus()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Créer le compte' }))
  expect(within(dialog).getByRole('alert')).toHaveTextContent('prénom est obligatoire')
  expect(within(dialog).getByLabelText('Prénom (obligatoire)')).toHaveAttribute('aria-invalid', 'true')
  expect(within(dialog).getByLabelText('Prénom (obligatoire)')).toHaveAttribute('aria-describedby', 'create-account-error')
  fillCreate()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Créer le compte' }))
  await screen.findByText(/Compte créé/)
  expect(sent?.body).toEqual({ first_name: 'Alice', last_name: 'Test', email: 'alice@example.test', phone_number: null, password: 'test-password-2026', role: 'User' })
  expect(sent?.init.credentials).toBe('include')
  expect(sent?.init.headers).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-test' })
  expect(storage).not.toHaveBeenCalled()
  expect(log).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Mot de passe initial (obligatoire)')).not.toBeInTheDocument()
})

it('affiche le conflit de création sans répéter la mutation', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  let writes = 0
  await openUsers(async (url, init) => {
    if (init.method === 'POST' && url.endsWith('/api/Users')) { writes++; return json({ code: 'email_already_exists' }, 409) }
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un utilisateur' }))
  fillCreate()
  fireEvent.click(screen.getByRole('button', { name: 'Créer le compte' }))
  await screen.findByText('Cette adresse e-mail est déjà utilisée.')
  expect(writes).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.getByLabelText('Mot de passe initial (obligatoire)')).toBeInTheDocument()
  confirm.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(screen.queryByLabelText('Mot de passe initial (obligatoire)')).not.toBeInTheDocument()
})

it.each([['last_active_admin', 'Au moins un administrateur actif'], ['no_valid_role', 'aucun rôle valide']])('affiche le refus %s', async (code, message) => {
  await openUsers(async (url, init) => {
    if (init.method === 'POST') return json({ code }, 409)
    if (url.endsWith('/me') || url.endsWith('/csrf')) return fetchDefault(url)
    return json(paged([own, { ...other, is_active: code !== 'no_valid_role' }]))
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: code === 'no_valid_role' ? /Activer Compte test/ : /Désactiver Compte test/ }))
  if (code === 'last_active_admin') expect(screen.getByText(/sessions seront immédiatement révoquées/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: code === 'no_valid_role' ? 'Confirmer l’activation' : 'Confirmer la désactivation' }))
  await screen.findByText(new RegExp(message))
})

it('active et désactive après confirmation puis relit la liste', async () => {
  let active = true
  const calls: string[] = []
  await openUsers(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') { calls.push(url); active = url.endsWith('/activate'); return empty() }
    return json(paged([own, { ...other, is_active: active }]))
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Compte test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByRole('button', { name: /Activer Compte test/ })
  fireEvent.click(screen.getByRole('button', { name: /Activer Compte test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer l’activation' }))
  await screen.findByRole('button', { name: /Désactiver Compte test/ })
  expect(calls).toHaveLength(2)
})

it('déconnecte immédiatement après auto-désactivation réussie', async () => {
  await openUsers(async (url, init) => init.method === 'POST' ? empty() : fetchDefault(url))
  await screen.findByText('Admin test', { selector: 'h2' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Admin test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('alert')).toHaveTextContent('compte a été désactivé')
})

it('retourne à la connexion sans prétendre au succès après auto-désactivation incertaine', async () => {
  await openUsers(async (url, init) => {
    if (init.method === 'POST') throw new TypeError('network')
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Admin test' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Admin test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.getByRole('alert')).toHaveTextContent('Résultat de désactivation inconnu')
  fireEvent(document, new Event('visibilitychange'))
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Connexion' })).toBeInTheDocument())
})

it('réinitialise uniquement un autre compte et ne révèle pas le mot de passe', async () => {
  let reset: { init: RequestInit; body: unknown } | undefined
  await openUsers(async (url, init) => {
    if (url.endsWith('/reset-password')) { reset = { init, body: JSON.parse(String(init.body)) }; return empty() }
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  expect(screen.queryByRole('button', { name: /Réinitialiser le mot de passe de Admin test/ })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /Réinitialiser le mot de passe de Compte test/ }))
  fireEvent.change(screen.getByLabelText('Mot de passe temporaire (obligatoire)'), { target: { value: 'temp-password-2026' } })
  fireEvent.change(screen.getByLabelText('Confirmer le mot de passe (obligatoire)'), { target: { value: 'temp-password-2026' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la réinitialisation' }))
  await screen.findByText(/Mot de passe réinitialisé/)
  expect(reset?.body).toEqual({ temporary_password: 'temp-password-2026' })
  expect(reset?.init.headers).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-test' })
  expect(screen.queryByText('temp-password-2026')).not.toBeInTheDocument()
})

it('bloque une nouvelle mutation après erreur réseau jusqu’à vérification', async () => {
  let writes = 0
  await openUsers(async (url, init) => {
    if (init.method === 'POST') { writes++; throw new TypeError('network') }
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: 'Ajouter un utilisateur' }))
  fillCreate()
  fireEvent.click(screen.getByRole('button', { name: 'Créer le compte' }))
  await screen.findByText(/Résultat inconnu/)
  expect(screen.getByRole('button', { name: 'Ajouter un utilisateur' })).toBeDisabled()
  expect(writes).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier la liste' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ajouter un utilisateur' })).toBeEnabled())
})

it('retire l’écran lorsque les droits sont révoqués', async () => {
  let role = 'Admin'
  await openUsers(async (url, init) => {
    if (url.endsWith('/me')) return json({ ...admin, role })
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') { role = 'User'; return empty(403) }
    return json(paged())
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Compte test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByText(/Accès refusé : vos droits ont changé/)
  expect(screen.queryByRole('heading', { name: 'Utilisateurs' })).not.toBeInTheDocument()
})

it('déplace le focus dans la confirmation et le rend après fermeture clavier', async () => {
  const keyboard = userEvent.setup()
  await openUsers(async url => fetchDefault(url))
  await screen.findByRole('heading', { name: 'Compte test' })
  const opener = screen.getByRole('button', { name: /Désactiver Compte test/ })
  opener.focus()
  await keyboard.keyboard('{Enter}')
  const dialog = screen.getByRole('dialog', { name: 'Confirmer la désactivation' })
  expect(within(dialog).getByRole('button', { name: 'Confirmer la désactivation' })).toHaveFocus()
  await keyboard.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(opener).toHaveFocus())
})

it.each([
  ['self_password_reset', 'Utilisez le changement personnel'],
  ['invalid_temporary_password', 'mot de passe temporaire ne respecte pas'],
])('affiche le refus de réinitialisation %s', async (code, text) => {
  let writes = 0
  await openUsers(async url => {
    if (url.endsWith('/reset-password')) { writes++; return json({ code }, code === 'self_password_reset' ? 409 : 400) }
    return fetchDefault(url)
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: /Réinitialiser le mot de passe de Compte test/ }))
  fireEvent.change(screen.getByLabelText('Mot de passe temporaire (obligatoire)'), { target: { value: 'temp-password-2026' } })
  fireEvent.change(screen.getByLabelText('Confirmer le mot de passe (obligatoire)'), { target: { value: 'temp-password-2026' } })
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la réinitialisation' }))
  await screen.findByText(new RegExp(text))
  expect(writes).toBe(1)
})

it('retourne à la connexion après révocation de session pendant l’utilisation', async () => {
  let revoked = false
  await openUsers(async (url, init) => {
    if (url.endsWith('/me')) return revoked ? empty(401) : json(admin)
    if (url.endsWith('/refresh')) return empty(401)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') { revoked = true; return empty(401) }
    return json(paged())
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Compte test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByRole('heading', { name: 'Connexion' })
  expect(screen.queryByRole('heading', { name: 'Utilisateurs' })).not.toBeInTheDocument()
})

it('masque la gestion lorsque le changement de mot de passe devient obligatoire', async () => {
  let required = false
  await openUsers(async (url, init) => {
    if (url.endsWith('/me')) return json({ ...admin, password_change_required: required })
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') { required = true; return json({ code: 'password_change_required' }, 403) }
    return json(paged())
  })
  await screen.findByRole('heading', { name: 'Compte test' })
  fireEvent.click(screen.getByRole('button', { name: /Désactiver Compte test/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Confirmer la désactivation' }))
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.queryByRole('heading', { name: 'Utilisateurs' })).not.toBeInTheDocument()
})
