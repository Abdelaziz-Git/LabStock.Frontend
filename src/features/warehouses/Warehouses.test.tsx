import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../../app/App'

const admin = { id: 'admin-id', email: 'admin@example.test', name: 'Admin test', role: 'Admin', password_change_required: false }
const tag1 = '"AAAAAAAAAAE="'
const tag2 = '"AAAAAAAAAAI="'
const warehouse = (name = 'Entrepôt principal') => ({
  warehouse_id: 7, laboratory_id: 1, code: 'WH-1', name, is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z', created_by_user_id: null,
  updated_at_utc: null, updated_by_user_id: null,
})
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const empty = (status = 204) => new Response(null, { status })
const page = (items = [warehouse()], total = items.length, current = 1) =>
  ({ items, page: current, page_size: 10, total_count: total })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

async function openWarehouses(fetcher: (url: string, init: RequestInit) => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn(fetcher))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Entrepôts' }))
  await screen.findByRole('heading', { name: 'Entrepôts' })
}

function defaultFetch(url: string) {
  if (url.endsWith('/me')) return json(admin)
  if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
  if (url.includes('/api/warehouses?')) return json(page())
  if (url.endsWith('/api/warehouses/7')) return json(warehouse(), 200, { ETag: tag1 })
  return empty(500)
}

it.each(['Admin', 'User'])('permet la lecture à %s et réserve les actions d’écriture à Admin', async role => {
  const urls: string[] = []
  await openWarehouses(async url => {
    urls.push(url)
    if (url.endsWith('/me')) return json({ ...admin, role })
    if (url.includes('/api/warehouses?')) return json(page())
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  expect(urls.some(url => url.includes('/api/warehouses?page=1&pageSize=10&search='))).toBe(true)
  if (role === 'Admin') expect(screen.getByRole('button', { name: 'Créer un entrepôt' })).toBeInTheDocument()
  else expect(screen.queryByRole('button', { name: 'Créer un entrepôt' })).not.toBeInTheDocument()
})

it('gère la liste vide, la recherche côté serveur et la pagination', async () => {
  const urls: string[] = []
  await openWarehouses(async url => {
    if (url.endsWith('/me')) return json(admin)
    urls.push(url)
    const query = new URL(url).searchParams
    if (query.get('page') === '2') return json(page([warehouse('Résultat page 2')], 11, 2))
    if (query.get('search') === 'absent') return json(page([], 0))
    return json(page([warehouse()], 11, Number(query.get('page'))))
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: 'Suivant' }))
  await screen.findByText('Résultat page 2')
  fireEvent.change(screen.getByLabelText('Rechercher par code ou nom'), { target: { value: 'absent' } })
  await screen.findByText('Aucun entrepôt trouvé.')
  expect(urls.some(url => url.includes('page=1') && url.includes('pageSize=10') && url.includes('search=absent'))).toBe(true)
})

it('affiche explicitement une erreur de lecture et permet une nouvelle tentative', async () => {
  let failed = true
  await openWarehouses(async url => {
    if (url.endsWith('/me')) return json(admin)
    if (url.includes('/api/warehouses?') && failed) return empty(500)
    return defaultFetch(url)
  })
  await screen.findByRole('alert')
  expect(screen.getByRole('alert')).toHaveTextContent('indisponible')
  failed = false
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }))
  await screen.findByRole('heading', { name: 'WH-1' })
})

it('ignore une recherche ancienne qui se termine après la recherche la plus récente', async () => {
  let resolveSlow: ((value: Response) => void) | undefined
  await openWarehouses(async url => {
    if (url.endsWith('/me')) return json(admin)
    const term = new URL(url).searchParams.get('search')
    if (term === 'ancien') return new Promise(resolve => { resolveSlow = resolve })
    if (term === 'nouveau') return json(page([{ ...warehouse(), code: 'RÉCENT', name: 'Résultat récent' }]))
    return json(page())
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.change(screen.getByLabelText('Rechercher par code ou nom'), { target: { value: 'ancien' } })
  await waitFor(() => expect(resolveSlow).toBeDefined())
  fireEvent.change(screen.getByLabelText('Rechercher par code ou nom'), { target: { value: 'nouveau' } })
  await screen.findByRole('heading', { name: 'RÉCENT' })
  resolveSlow!(json(page([{ ...warehouse(), code: 'PÉRIMÉ', name: 'Résultat périmé' }])))
  await waitFor(() => expect(screen.queryByText('Résultat périmé')).not.toBeInTheDocument())
})

it('crée avec les seuls champs autorisés, cookies et CSRF ; affiche un code dupliqué', async () => {
  let sent: { init: RequestInit; body: Record<string, unknown> } | undefined
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') {
      sent = { init, body: JSON.parse(String(init.body)) }
      return json({ code: 'duplicate_code' }, 409)
    }
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  const dialog = screen.getByRole('dialog', { name: 'Créer un entrepôt' })
  expect(dialog).toBeInTheDocument()
  const form = within(dialog).getByLabelText('Code (obligatoire)').closest('form')!
  fireEvent.click(within(form).getByRole('button', { name: 'Créer' }))
  expect(within(form).getAllByText('Ce champ est obligatoire.')).toHaveLength(2)
  fireEvent.change(within(form).getByLabelText('Code (obligatoire)'), { target: { value: 'WH-NEW' } })
  fireEvent.change(within(form).getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouveau' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Créer' }))
  await screen.findByText('Ce code d’entrepôt est déjà utilisé.')
  expect(sent?.body).toEqual({ code: 'WH-NEW', name: 'Nouveau' })
  expect(sent?.init.credentials).toBe('include')
  expect(sent?.init.headers).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-test' })
})

it('confirme une création réussie avec le DTO et l’ETag de la réponse', async () => {
  let resolveCreate: ((response: Response) => void) | undefined
  let writes = 0
  let sent: unknown
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') {
      writes++
      sent = JSON.parse(String(init.body))
      return new Promise(resolve => { resolveCreate = resolve })
    }
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'WH-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouveau' } })
  const create = screen.getByRole('button', { name: 'Créer' })
  fireEvent.click(create)
  fireEvent.click(create)
  await waitFor(() => expect(resolveCreate).toBeDefined())
  expect(writes).toBe(1)
  resolveCreate!(json({ ...warehouse('Nouveau'), warehouse_id: 8, code: 'WH-NEW' }, 201, { ETag: tag2 }))
  await screen.findByText('Entrepôt créé.')
  expect(screen.getByRole('dialog', { name: 'Détail de l’entrepôt' })).toBeInTheDocument()
  expect(sent).toEqual({ code: 'WH-NEW', name: 'Nouveau' })
  expect(screen.getByText('Nouveau')).toBeInTheDocument()
})

it.each(['laboratory_profile_unavailable', 'validation_failed'])('présente le refus serveur %s', async code => {
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') return json(code === 'validation_failed'
      ? { code, errors: { code: ['Leading and trailing whitespace is not allowed.'] } }
      : { code }, code === 'validation_failed' ? 400 : 409)
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'WH-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouveau' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  if (code === 'validation_failed') await screen.findByText('Les espaces en début ou fin ne sont pas autorisés.')
  else await screen.findByText(/profil laboratoire est absent ou inactif/)
})

it('valide les chaînes non blanches, les espaces périphériques et les longueurs avant POST', async () => {
  let writes = 0
  await openWarehouses(async (url, init) => {
    if (init.method === 'POST') writes++
    return defaultFetch(url)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: ' WH-1 ' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  expect(screen.getByLabelText('Code (obligatoire)')).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveAttribute('aria-invalid', 'true')
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'X'.repeat(33) } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouveau' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  expect(screen.getByText('Le code : 32 caractères maximum.')).toBeInTheDocument()
  expect(writes).toBe(0)
})

it('lit le détail avec ETag et modifie en envoyant exactement If-Match et le nouvel ETag', async () => {
  const puts: { init: RequestInit; body: Record<string, unknown> }[] = []
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      puts.push({ init, body })
      return json(warehouse(String(body.name)), 200, { ETag: puts.length === 1 ? tag2 : '"AAAAAAAAAAM="' })
    }
    if (url.endsWith('/api/warehouses/7')) return json(warehouse(), 200, { ETag: tag1 })
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  expect(screen.getByRole('dialog', { name: 'Détail de l’entrepôt' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  expect(screen.getByRole('dialog', { name: 'Modifier l’entrepôt' })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nom modifié' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Entrepôt modifié.')
  expect(screen.getByRole('dialog', { name: 'Détail de l’entrepôt' })).toBeInTheDocument()
  expect(puts[0].body).toEqual({ code: 'WH-1', name: 'Nom modifié' })
  expect(puts[0].init.credentials).toBe('include')
  expect(puts[0].init.headers).toMatchObject({ 'If-Match': tag1, 'X-CSRF-TOKEN': 'csrf-test' })
  expect(screen.getByText('Nom modifié')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Deuxième nom' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Deuxième nom')
  expect(puts[1].init.headers).toMatchObject({ 'If-Match': tag2 })
})

it('permet à User de lire le détail sans action de modification', async () => {
  await openWarehouses(async url => {
    if (url.endsWith('/me')) return json({ ...admin, role: 'User' })
    if (url.endsWith('/api/warehouses/7')) return json(warehouse(), 200, { ETag: tag1 })
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  expect(screen.queryByRole('button', { name: 'Modifier l’entrepôt' })).not.toBeInTheDocument()
})

it('préserve le brouillon quand le code de modification est déjà utilisé', async () => {
  let writes = 0
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; return json({ code: 'duplicate_code' }, 409) }
    if (url.endsWith('/api/warehouses/7')) return json(warehouse(), 200, { ETag: tag1 })
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'WH-DUPLICATE' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Ce code d’entrepôt est déjà utilisé.')
  expect(screen.getByLabelText('Code (obligatoire)')).toHaveValue('WH-DUPLICATE')
  expect(writes).toBe(1)
})

it('désactive la sauvegarde si le détail ne fournit pas un ETag fort', async () => {
  await openWarehouses(async url => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/api/warehouses/7')) return json(warehouse())
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText(/ETag absent ou inaccessible/)
  expect(screen.getByRole('button', { name: 'Modifier l’entrepôt' })).toBeDisabled()
})

it.each([412, 428])('préserve le brouillon après %s et confirme avant de le remplacer', async status => {
  let reads = 0
  let writes = 0
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; return empty(status) }
    if (url.endsWith('/api/warehouses/7')) {
      reads++
      return json(reads === 1 ? warehouse() : warehouse('Version serveur'), 200, { ETag: reads === 1 ? tag1 : tag2 })
    }
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Mon brouillon' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(status === 412 ? /Conflit de version/ : /serveur exige un ETag/)
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  expect(screen.getByRole('button', { name: 'Enregistrer' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText('Version serveur')
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  fireEvent.click(screen.getByRole('button', { name: 'Utiliser cette version' }))
  expect(screen.getByText(/abandonnera votre brouillon/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Abandonner le brouillon' }))
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Version serveur')
  expect(writes).toBe(1)
})

it('ne rejoue pas une création au résultat réseau incertain et exige une lecture de vérification', async () => {
  let writes = 0
  const searches: string[] = []
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'POST') { writes++; throw new TypeError('network') }
    if (url.includes('/api/warehouses?')) {
      searches.push(new URL(url).searchParams.get('search') ?? '')
      return json(page([], 0))
    }
    return defaultFetch(url)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un entrepôt' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'WH-INCERTAIN' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'À vérifier' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  await screen.findByText(/Résultat de création inconnu/)
  expect(writes).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier la liste avant une nouvelle tentative' }))
  await screen.findByText(/Liste relue/)
  expect(searches).toContain('WH-INCERTAIN')
  expect(writes).toBe(1)
})

it('ne rejoue pas un PUT réseau incertain et propose une lecture du détail', async () => {
  let writes = 0
  let reads = 0
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json(admin)
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; throw new TypeError('network') }
    if (url.endsWith('/api/warehouses/7')) {
      reads++
      return json(reads === 1 ? warehouse() : warehouse('Version après vérification'), 200, { ETag: reads === 1 ? tag1 : tag2 })
    }
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Mon brouillon' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(/Résultat de modification inconnu/)
  expect(writes).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText('Version après vérification')
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  expect(writes).toBe(1)
})

it('ne prétend pas au succès si le serveur refuse après le retrait du rôle Admin', async () => {
  let role = 'Admin'
  let writes = 0
  await openWarehouses(async (url, init) => {
    if (url.endsWith('/me')) return json({ ...admin, role })
    if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
    if (init.method === 'PUT') { writes++; role = 'User'; return json({ code: 'forbidden' }, 403) }
    if (url.endsWith('/api/warehouses/7')) return json(warehouse(), 200, { ETag: tag1 })
    return defaultFetch(url)
  })
  await screen.findByRole('heading', { name: 'WH-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’entrepôt WH-1/ }))
  await screen.findByText('Entrepôt principal')
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’entrepôt' }))
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  expect(writes).toBe(1)
  expect(screen.queryByText('Entrepôt modifié.')).not.toBeInTheDocument()
})

it('redirige vers le changement obligatoire si la session devient inadmissible pendant la lecture', async () => {
  let reads = 0
  await openWarehouses(async url => {
    if (url.endsWith('/me')) {
      reads++
      return json(reads === 1 ? admin : { ...admin, password_change_required: true })
    }
    if (url.includes('/api/warehouses?')) return empty(401)
    return empty(500)
  })
  await screen.findByRole('heading', { name: 'Changement de mot de passe obligatoire' })
  expect(screen.queryByRole('heading', { name: 'Entrepôts' })).not.toBeInTheDocument()
})

it('permet la navigation au clavier et expose les labels du formulaire', async () => {
  const keyboard = userEvent.setup()
  await openWarehouses(async url => defaultFetch(url))
  await screen.findByRole('heading', { name: 'WH-1' })
  const create = screen.getByRole('button', { name: 'Créer un entrepôt' })
  create.focus()
  await keyboard.keyboard('{Enter}')
  expect(screen.getByLabelText('Code (obligatoire)')).toBeInTheDocument()
  await keyboard.tab()
  expect(document.activeElement).not.toBe(document.body)
})
