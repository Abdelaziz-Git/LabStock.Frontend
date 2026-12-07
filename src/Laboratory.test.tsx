import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from './App'

const user = { id: '1', email: 'test@example.test', name: 'Test', role: 'Admin', password_change_required: false }
const profile = {
  code: 'LAB', name: 'Laboratoire test', institution_code: 'INST', institution_name: 'Institution',
  time_zone_id: 'UTC', address_line: 'Rue test', city: 'Paris', country_code: 'FR', is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z', created_by_user_id: null, updated_at_utc: null, updated_by_user_id: null,
}
const tag1 = '"AAAAAAAAAAE="'
const tag2 = '"AAAAAAAAAAI="'
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const empty = (status: number) => new Response(null, { status })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

async function openProfile(fetcher: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(fetcher))
  render(<App />)
  await screen.findByRole('heading', { name: 'Organisation' })
  fireEvent.click(screen.getByRole('button', { name: 'Consulter le profil' }))
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
}

function defaultFetch(role = 'Admin') {
  return async (url: string) => {
    if (url.endsWith('/me')) return json({ ...user, role })
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    return json(profile, 200, { ETag: tag1 })
  }
}

it.each(['Admin', 'User'])('lit le profil réel pour %s et adapte la commande de modification', async role => {
  await openProfile(defaultFetch(role))
  await screen.findByText('Laboratoire test')
  expect(screen.getByText('Institution')).toBeInTheDocument()
  expect(screen.getByText('Rue test')).toBeInTheDocument()
  if (role === 'Admin') expect(screen.getByRole('button', { name: 'Modifier le profil' })).toBeInTheDocument()
  else expect(screen.queryByRole('button', { name: 'Modifier le profil' })).not.toBeInTheDocument()
})

it('affiche profil absent et erreur réseau distinctement', async () => {
  let failure = 404
  await openProfile(async url => url.endsWith('/me') ? json(user) : failure === 404 ? empty(404) : Promise.reject(new TypeError()))
  await screen.findByText(/LabStock.Setup/)
  failure = 0
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
  await screen.findByText(/Impossible de joindre le serveur/)
})

it('préremplit, conserve les valeurs optionnelles, les efface avec null et envoie CSRF et ETag exacts', async () => {
  const writes: { init: RequestInit; body: Record<string, unknown> }[] = []
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') {
      writes.push({ init, body: JSON.parse(String(init.body)) })
      return json({ ...profile, address_line: null }, 200, { ETag: writes.length === 1 ? tag2 : tag1 })
    }
    return json(profile, 200, { ETag: tag1 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  const address = screen.getByLabelText('Adresse (facultatif)')
  expect(address).toHaveValue('Rue test')
  fireEvent.change(address, { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Profil enregistré.')
  expect(writes[0].body).toEqual({ code: 'LAB', name: 'Laboratoire test', institution_code: 'INST', institution_name: 'Institution', time_zone_id: 'UTC', address_line: null, city: 'Paris', country_code: 'FR' })
  expect(writes[0].init.credentials).toBe('include')
  expect(writes[0].init.headers).toMatchObject({ 'If-Match': tag1, 'X-CSRF-TOKEN': 'csrf-test' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await waitFor(() => expect(writes).toHaveLength(2))
  expect(writes[1].init.headers).toMatchObject({ 'If-Match': tag2 })
})

it('valide les champs, affiche les erreurs serveur et permet d’annuler', async () => {
  let writes = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; return json({ errors: { time_zone_id: ['Time zone is not supported by SQL Server.'] } }, 400) }
    return json(profile, 200, { ETag: tag1 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.change(screen.getByLabelText('Code pays (facultatif)'), { target: { value: '1F' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  expect(screen.getByText('Saisissez exactement deux lettres ASCII.')).toBeInTheDocument()
  expect(screen.getByLabelText('Code pays (facultatif)')).toHaveAttribute('aria-invalid', 'true')
  expect(writes).toBe(0)
  fireEvent.change(screen.getByLabelText('Code pays (facultatif)'), { target: { value: 'FR' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Ce fuseau n’est pas reconnu par SQL Server.')
  expect(screen.getByLabelText('Fuseau horaire SQL Server (obligatoire)')).toHaveAttribute('aria-invalid', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.getByText('Laboratoire test')).toBeInTheDocument()
  expect(writes).toBe(1)
})

it.each([412, 0])('préserve le brouillon après %s et demande confirmation avant remplacement', async status => {
  let reads = 0
  let writes = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; if (!status) throw new TypeError('network'); return empty(status) }
    reads++
    return json(reads === 1 ? profile : { ...profile, name: 'Autre version' }, 200, { ETag: reads === 1 ? tag1 : tag2 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.change(screen.getByLabelText('Nom du laboratoire (obligatoire)'), { target: { value: 'Mon brouillon' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(status ? /Une autre modification/ : /Résultat de sauvegarde inconnu/)
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText('Autre version')
  expect(screen.getByLabelText('Nom du laboratoire (obligatoire)')).toHaveValue('Mon brouillon')
  fireEvent.click(screen.getByRole('button', { name: 'Utiliser cette version' }))
  expect(screen.getByText(/abandonnera votre brouillon/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Abandonner le brouillon' }))
  expect(screen.getByLabelText('Nom du laboratoire (obligatoire)')).toHaveValue('Autre version')
  expect(writes).toBe(1)
})

it('interdit la sauvegarde quand le ETag est absent', async () => {
  await openProfile(async url => url.endsWith('/me') ? json(user) : json(profile))
  await screen.findByText(/ETag absente/)
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
})

it('retire la modification après un 403 et relit le rôle sans rejouer PUT', async () => {
  let role = 'Admin'
  let writes = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json({ ...user, role })
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { role = 'User'; writes++; return empty(403) }
    return json(profile, 200, { ETag: tag1 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(/Accès refusé/)
  expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Modifier le profil' })).not.toBeInTheDocument()
  expect(writes).toBe(1)
})

it('donne priorité au changement obligatoire lors d’un refus de lecture', async () => {
  let required = false
  await openProfile(async url => {
    if (url.endsWith('/me')) return json({ ...user, password_change_required: required })
    required = true
    return json({ code: 'password_change_required' }, 403)
  })
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.queryByRole('heading', { name: 'Profil du laboratoire' })).not.toBeInTheDocument()
})

it('permet l’accès au formulaire et l’annulation au clavier', async () => {
  const keyboard = userEvent.setup()
  await openProfile(defaultFetch())
  await screen.findByText('Laboratoire test')
  const edit = screen.getByRole('button', { name: 'Modifier le profil' })
  edit.focus()
  await keyboard.keyboard('{Enter}')
  expect(screen.getByLabelText('Nom du laboratoire (obligatoire)')).toBeInTheDocument()
  const form = screen.getByLabelText('Nom du laboratoire (obligatoire)').closest('form')!
  expect(within(form).getByRole('button', { name: 'Annuler' })).toBeEnabled()
  await keyboard.tab()
  expect(document.activeElement).not.toBe(document.body)
})

it('empêche une écriture si le compte a changé avant la soumission', async () => {
  let identity = user
  let writes = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(identity)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; return json(profile, 200, { ETag: tag2 }) }
    return json(profile, 200, { ETag: tag1 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  identity = { ...user, id: '2', role: 'User' }
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Enregistrer' })).not.toBeInTheDocument())
  expect(writes).toBe(0)
})

it('après annulation d’un conflit, exige une nouvelle lecture avant modification', async () => {
  let reads = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') return empty(412)
    reads++
    return json(reads === 1 ? profile : { ...profile, name: 'Nouvelle version' }, 200, { ETag: reads === 1 ? tag1 : tag2 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(/Une autre modification/)
  fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))
  expect(screen.getByRole('button', { name: 'Modifier le profil' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText('Nouvelle version')
  expect(screen.getByRole('button', { name: 'Modifier le profil' })).toBeEnabled()
})

it('réessaie une lecture après vérification de session mais pas indéfiniment', async () => {
  let reads = 0
  await openProfile(async url => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/laboratory')) { reads++; return reads === 1 ? empty(401) : json(profile, 200, { ETag: tag1 }) }
    return empty(500)
  })
  await screen.findByText('Laboratoire test')
  expect(reads).toBe(2)
})

it('traite 428 sans rejouer la sauvegarde et conserve les données saisies', async () => {
  let writes = 0
  await openProfile(async (url, init) => {
    if (url.endsWith('/me')) return json(user)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; return empty(428) }
    return json(profile, 200, { ETag: tag1 })
  })
  await screen.findByText('Laboratoire test')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier le profil' }))
  fireEvent.change(screen.getByLabelText('Nom du laboratoire (obligatoire)'), { target: { value: 'Brouillon' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(/version du profil est requise/)
  expect(screen.getByLabelText('Nom du laboratoire (obligatoire)')).toHaveValue('Brouillon')
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  expect(writes).toBe(1)
})
