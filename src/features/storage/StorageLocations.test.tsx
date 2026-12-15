import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../../app/App'

const admin = { id: 'admin-id', email: 'admin@example.test', name: 'Admin test', role: 'Admin', password_change_required: false }
const tag1 = '"AAAAAAAAAAE="'
const tag2 = '"AAAAAAAAAAI="'
const warehouse = {
  warehouse_id: 7, laboratory_id: 1, code: 'WH-1', name: 'Entrepôt principal', is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z', created_by_user_id: null,
  updated_at_utc: null, updated_by_user_id: null,
}
const storageType = (code = 'COLD', active = true, monitoring = true) => ({
  storage_type_code: code, name: code === 'COLD' ? 'Réfrigéré' : code, description: 'Type de test',
  requires_temperature_monitoring: monitoring, is_active: active,
})
const location = (overrides: Record<string, unknown> = {}) => ({
  storage_location_id: 41, warehouse_id: 7, storage_type_code: 'COLD', code: 'LOC-1', name: 'Réserve froide',
  zone: 'A', temperature_minimum_c: -2.5, temperature_maximum_c: 5.25, is_active: true,
  created_at_utc: '2026-01-01T00:00:00Z', created_by_user_id: null,
  updated_at_utc: null, updated_by_user_id: null, ...overrides,
})
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const empty = (status = 204) => new Response(null, { status })
const page = <T,>(items: T[], total = items.length, current = 1, size = 10) =>
  ({ items, page: current, page_size: size, total_count: total })

beforeEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } })
  vi.stubGlobal('BroadcastChannel', undefined)
})

function defaultFetch(url: string, init: RequestInit) {
  if (url.endsWith('/me')) return json(admin)
  if (url.endsWith('/csrf')) return json({ token: 'csrf-test' })
  if (url.includes('/api/warehouses?')) return json(page([warehouse]))
  if (url.endsWith('/api/warehouses/7')) return json(warehouse, 200, { ETag: tag1 })
  if (url.includes('/api/storage-types?')) return json(page([storageType()]))
  if (url.includes('/api/warehouses/7/locations?')) return json(page([location()]))
  if (url.endsWith('/api/warehouses/7/locations/41')) return json(location(), 200, { ETag: tag1 })
  return init.method === 'POST' || init.method === 'PUT' ? empty(500) : empty(404)
}

async function openLocations(
  fetcher: (url: string, init: RequestInit) => Response | Promise<Response> = defaultFetch,
  role: 'Admin' | 'User' | (() => 'Admin' | 'User') = 'Admin',
) {
  vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
    if (url.endsWith('/me')) return json({ ...admin, role: typeof role === 'function' ? role() : role })
    return fetcher(url, init)
  }))
  render(<App />)
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  fireEvent.click(screen.getByRole('button', { name: 'Emplacements' }))
  await screen.findByRole('heading', { name: 'Emplacements' })
  expect(await screen.findByLabelText('Entrepôt')).toHaveValue('7')
  await waitFor(() => expect(screen.queryByText('Chargement des types de stockage…')).not.toBeInTheDocument())
}

it.each(['Admin', 'User'] as const)('permet à %s de consulter les emplacements et réserve les écritures à Admin', async role => {
  const urls: string[] = []
  await openLocations((url, init) => {
    urls.push(url)
    return defaultFetch(url, init)
  }, role)
  await screen.findByRole('heading', { name: 'LOC-1' })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByText('-2.5 °C')
  const detailDialog = screen.getByRole('dialog', { name: 'Détail de l’emplacement' })
  expect(detailDialog).toBeInTheDocument()
  expect(within(detailDialog).getByText(/Entrepôt principal/)).toBeInTheDocument()
  expect(screen.getByText(/création et modification réservées aux administrateurs/)).toBeInTheDocument()
  expect(urls.some(url => url.includes('/api/warehouses/7/locations?page=1&pageSize=10&search='))).toBe(true)
  expect(urls.some(url => url.endsWith('/api/warehouses/7/locations/41'))).toBe(true)
  if (role === 'Admin') {
    expect(screen.getByRole('button', { name: 'Créer un emplacement' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Modifier l’emplacement' })).toBeInTheDocument()
  } else {
    expect(screen.queryByRole('button', { name: 'Créer un emplacement' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Modifier l’emplacement' })).not.toBeInTheDocument()
  }
})

it('permet de sélectionner un autre entrepôt depuis la page Emplacements', async () => {
  const secondWarehouse = { ...warehouse, warehouse_id: 8, code: 'WH-2', name: 'Entrepôt secondaire' }
  const locationUrls: string[] = []
  await openLocations((url, init) => {
    if (url.includes('/api/warehouses?')) return json(page([warehouse, secondWarehouse]))
    if (url.includes('/api/warehouses/8/locations?')) {
      locationUrls.push(url)
      return json(page([]))
    }
    return defaultFetch(url, init)
  })

  const selector = screen.getByLabelText('Entrepôt')
  fireEvent.change(selector, { target: { value: '8' } })
  await waitFor(() => expect(locationUrls).toHaveLength(1))
  expect(selector).toHaveValue('8')
})

it('charge toutes les pages de types et n’inclut pas les types inactifs à la création', async () => {
  const typeUrls: string[] = []
  const manyTypes = Array.from({ length: 99 }, (_, index) => storageType(`TYPE-${index}`))
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) {
      typeUrls.push(url)
      const current = Number(new URL(url).searchParams.get('page'))
      return current === 1
        ? json(page([...manyTypes, storageType('RETIRED', false)], 102, 1, 100))
        : json(page([storageType('LAST'), storageType('LAST-2')], 102, 2, 100))
    }
    return defaultFetch(url, init)
  })
  await screen.findByRole('heading', { name: 'LOC-1' })
  expect(typeUrls.map(url => new URL(url).searchParams.get('page'))).toEqual(['1', '2'])
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  const createDialog = screen.getByRole('dialog', { name: 'Créer un emplacement' })
  expect(createDialog).toBeInTheDocument()
  expect(within(createDialog).getByText(/Entrepôt principal/)).toBeInTheDocument()
  const typeSelect = screen.getByLabelText('Type de stockage (obligatoire)')
  expect(within(typeSelect).queryByRole('option', { name: /RETIRED/ })).not.toBeInTheDocument()
  expect(within(typeSelect).getByRole('option', { name: 'LAST (LAST)' })).toBeInTheDocument()
})

it('recherche et pagine les emplacements sans afficher une réponse de recherche périmée', async () => {
  const oldLocation = location({ code: 'LOC-OLD', name: 'Ancien résultat' })
  const latestLocation = location({ storage_location_id: 42, code: 'LOC-NEW', name: 'Résultat récent' })
  let resolveOld: ((response: Response) => void) | undefined
  await openLocations((url, init) => {
    if (!url.includes('/api/warehouses/7/locations?')) return defaultFetch(url, init)
    const query = new URL(url).searchParams
    if (query.get('page') === '2') return json(page([latestLocation], 11, 2))
    if (query.get('search') === 'ancien') return new Promise<Response>(resolve => { resolveOld = resolve })
    if (query.get('search') === 'nouveau') return json(page([], 0))
    return json(page([location()], 11, 1))
  })
  await screen.findByRole('heading', { name: 'LOC-1' })
  fireEvent.click(within(document.querySelector('.storage-locations')!).getByRole('button', { name: 'Suivant' }))
  await screen.findByRole('heading', { name: 'LOC-NEW' })
  const search = within(document.querySelector('.storage-locations')!).getByLabelText('Rechercher par code ou nom')
  fireEvent.change(search, { target: { value: 'ancien' } })
  await waitFor(() => expect(resolveOld).toBeDefined())
  fireEvent.change(search, { target: { value: 'nouveau' } })
  await screen.findByText('Aucun emplacement trouvé.')
  resolveOld!(json(page([oldLocation])))
  await waitFor(() => expect(screen.queryByText('Ancien résultat')).not.toBeInTheDocument())
})

it('distingue une liste vide de l’absence de types actifs', async () => {
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) return json(page([storageType('RETIRED', false)]))
    if (url.includes('/api/warehouses/7/locations?')) return json(page([]))
    return defaultFetch(url, init)
  })
  await screen.findByText(/Aucun type de stockage actif/)
  expect(screen.getByText('Aucun emplacement trouvé.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Créer un emplacement' })).toBeDisabled()
})

it('distingue une erreur réseau lors du chargement des types', async () => {
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) return empty(500)
    return defaultFetch(url, init)
  })
  await screen.findByRole('alert')
  expect(screen.getByRole('alert')).toHaveTextContent('Impossible de charger les types de stockage')
  expect(screen.getByRole('button', { name: 'Créer un emplacement' })).toBeDisabled()
})

it('réutilise le refresh de session pour une lecture de types 401 puis réessaie uniquement cette lecture', async () => {
  let typeReads = 0
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) {
      typeReads++
      return typeReads === 1 ? json({ code: 'unauthorized' }, 401) : json(page([storageType()]))
    }
    return defaultFetch(url, init)
  })
  expect(typeReads).toBe(2)
  expect(screen.getByRole('button', { name: 'Créer un emplacement' })).toBeEnabled()
})

it('crée avec les champs facultatifs explicitement null et sans bornes obligatoires pour un type surveillé', async () => {
  let sent: { init: RequestInit; body: Record<string, unknown> } | undefined
  await openLocations((url, init) => {
    if (init.method === 'POST') {
      sent = { init, body: JSON.parse(String(init.body)) }
      return json(location({ storage_location_id: 42, code: 'LOC-NEW', name: 'Nouvelle réserve', zone: null, temperature_minimum_c: null, temperature_maximum_c: null }), 201, { ETag: tag2 })
    }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  expect(screen.getByText('Ce type indique une surveillance de température. Les bornes restent facultatives.')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'LOC-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouvelle réserve' } })
  const create = screen.getByRole('button', { name: 'Créer' })
  fireEvent.click(create)
  fireEvent.click(create)
  await screen.findByText('Emplacement créé.')
  expect(screen.getByRole('dialog', { name: 'Détail de l’emplacement' })).toBeInTheDocument()
  expect(sent?.body).toEqual({
    storage_type_code: 'COLD', code: 'LOC-NEW', name: 'Nouvelle réserve', zone: null,
    temperature_minimum_c: null, temperature_maximum_c: null,
  })
  expect(sent?.init.credentials).toBe('include')
  expect(sent?.init.headers).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-test' })
})

it('refuse les températures inversées, trop précises ou hors plage sans arrondir', async () => {
  let writes = 0
  let sent: Record<string, unknown> | undefined
  await openLocations((url, init) => {
    if (init.method === 'POST') {
      writes++
      sent = JSON.parse(String(init.body))
      return json(location({ storage_location_id: 42, code: 'LOC-NEW' }), 201, { ETag: tag2 })
    }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'LOC-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouvelle réserve' } })
  fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '5' } })
  fireEvent.change(screen.getByLabelText('Température maximale (°C, facultative)'), { target: { value: '4' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  expect(screen.getByText(/ne peut pas dépasser/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '1.001' } })
  fireEvent.change(screen.getByLabelText('Température maximale (°C, facultative)'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  expect(screen.getByText(/au plus deux décimales/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '10000' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  expect(screen.getByText(/entre -9999,99 et 9999,99/)).toBeInTheDocument()
  expect(writes).toBe(0)
  fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '-2,50' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  await screen.findByText('Emplacement créé.')
  expect(writes).toBe(1)
  expect(sent?.temperature_minimum_c).toBe(-2.5)
})

it('modifie en envoyant exactement l’ETag et en transmettant les champs facultatifs à null', async () => {
  const puts: { init: RequestInit; body: Record<string, unknown> }[] = []
  await openLocations((url, init) => {
    if (init.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      puts.push({ init, body })
      return json(location({ name: String(body.name), zone: null, temperature_minimum_c: null, temperature_maximum_c: null }), 200, { ETag: puts.length === 1 ? tag2 : '"AAAAAAAAAAM="' })
    }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByRole('button', { name: 'Modifier l’emplacement' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’emplacement' }))
  expect(screen.getByRole('dialog', { name: 'Modifier l’emplacement' })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nom modifié' } })
  fireEvent.change(screen.getByLabelText('Zone (facultative)'), { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '' } })
  fireEvent.change(screen.getByLabelText('Température maximale (°C, facultative)'), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Emplacement modifié.')
  expect(puts[0].body).toEqual({
    storage_type_code: 'COLD', code: 'LOC-1', name: 'Nom modifié', zone: null,
    temperature_minimum_c: null, temperature_maximum_c: null,
  })
  expect(puts[0].init.headers).toMatchObject({ 'If-Match': tag1, 'X-CSRF-TOKEN': 'csrf-test' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’emplacement' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Deuxième modification' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Deuxième modification')
  expect(puts[1].init.headers).toMatchObject({ 'If-Match': tag2 })
})

it.each([412, 428])('préserve le brouillon après %s et confirme avant de le remplacer', async status => {
  let detailReads = 0
  let writes = 0
  await openLocations((url, init) => {
    if (init.method === 'PUT') { writes++; return empty(status) }
    if (url.endsWith('/api/warehouses/7/locations/41')) {
      detailReads++
      return json(location({ name: detailReads === 1 ? 'Réserve froide' : 'Nom serveur' }), 200, { ETag: detailReads === 1 ? tag1 : tag2 })
    }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByRole('button', { name: 'Modifier l’emplacement' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’emplacement' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Mon brouillon' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(status === 412 ? /Conflit de version/ : /Le serveur exige un ETag/)
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText('Nom serveur')
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  fireEvent.click(screen.getByRole('button', { name: 'Utiliser cette version' }))
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Mon brouillon')
  fireEvent.click(screen.getByRole('button', { name: 'Abandonner le brouillon' }))
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Nom serveur')
  expect(writes).toBe(1)
})

it('ne rejoue pas une création après une erreur réseau et demande une lecture de vérification', async () => {
  let writes = 0
  await openLocations((url, init) => {
    if (init.method === 'POST') { writes++; throw new TypeError('network') }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'LOC-UNKNOWN' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Résultat incertain' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  await screen.findByText(/Résultat de création inconnu/)
  expect(writes).toBe(1)
  expect(screen.getByRole('button', { name: 'Créer' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Vérifier la liste avant une nouvelle tentative' }))
  await screen.findByText(/Liste relue/)
  expect(writes).toBe(1)
})

it('ne rejoue pas une modification au résultat incertain et préserve le brouillon', async () => {
  let writes = 0
  await openLocations((url, init) => {
    if (init.method === 'PUT') { writes++; throw new TypeError('network') }
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByRole('button', { name: 'Modifier l’emplacement' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’emplacement' }))
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Brouillon conservé' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText(/Résultat de modification inconnu/)
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Brouillon conservé')
  expect(writes).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Lire la dernière version' }))
  await screen.findByText(/Résultat de modification inconnu/)
  expect(screen.getByLabelText('Nom (obligatoire)')).toHaveValue('Brouillon conservé')
  expect(writes).toBe(1)
})

it('n’envoie pas la mutation et masque l’écriture si le serveur retire le rôle Admin', async () => {
  let role: 'Admin' | 'User' = 'Admin'
  let writes = 0
  await openLocations((url, init) => {
    if (url.endsWith('/csrf')) {
      role = 'User'
      return json({ token: 'csrf-test' })
    }
    if (init.method === 'POST') { writes++; return empty(403) }
    return defaultFetch(url, init)
  }, () => role)
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'LOC-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouvelle réserve' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  await screen.findByRole('heading', { name: 'Profil du laboratoire' })
  expect(writes).toBe(1)
  expect(screen.queryByRole('button', { name: 'Créer un emplacement' })).not.toBeInTheDocument()
})

it('affiche le 404 imbriqué lorsque l’emplacement ne relève pas de l’entrepôt', async () => {
  await openLocations((url, init) => {
    if (url.endsWith('/api/warehouses/7/locations/41')) return json({ code: 'location_not_found' }, 404)
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Cet emplacement n’existe pas dans cet entrepôt'))
})

it('désactive l’édition sans ETag et permet de conserver un type devenu inactif', async () => {
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) return json(page([storageType('COLD', false)]))
    if (url.endsWith('/api/warehouses/7/locations/41')) return json(location())
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByText(/ETag absent ou inaccessible/)
  expect(screen.getByRole('button', { name: 'Modifier l’emplacement' })).toBeDisabled()
  expect(screen.getByText(/type associé est inactif/)).toBeInTheDocument()
})

it('conserve le type inactif déjà associé lors de l’édition', async () => {
  let sent: Record<string, unknown> | undefined
  await openLocations((url, init) => {
    if (url.includes('/api/storage-types?')) return json(page([storageType('COLD', false)]))
    if (init.method === 'PUT') {
      sent = JSON.parse(String(init.body))
      return json(location({ name: 'Nom conservé' }), 200, { ETag: tag2 })
    }
    if (url.endsWith('/api/warehouses/7/locations/41')) return json(location(), 200, { ETag: tag1 })
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: /Consulter l’emplacement LOC-1/ }))
  await screen.findByRole('button', { name: 'Modifier l’emplacement' })
  fireEvent.click(screen.getByRole('button', { name: 'Modifier l’emplacement' }))
  expect(screen.getByRole('option', { name: /inactif, type actuel/ })).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nom conservé' } })
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
  await screen.findByText('Emplacement modifié.')
  expect(sent?.storage_type_code).toBe('COLD')
})

it.each([
  ['duplicate_code', 'Ce code d’emplacement est déjà utilisé'],
  ['warehouse_inactive', 'entrepôt est inactif'],
  ['storage_type_not_found', 'type de stockage sélectionné n’existe plus'],
  ['storage_type_inactive', 'type de stockage est inactif'],
  ['validation_failed', 'Au plus deux décimales sont autorisées'],
])('présente explicitement l’erreur serveur %s', async (code, expected) => {
  await openLocations((url, init) => {
    if (init.method === 'POST') return json(code === 'validation_failed'
      ? { code, errors: { temperature_minimum_c: ['Value must have at most two decimal places; it is not rounded automatically.'] } }
      : { code }, code === 'duplicate_code' || code === 'warehouse_inactive' || code === 'storage_type_inactive' ? 409 : code === 'validation_failed' ? 400 : 404)
    return defaultFetch(url, init)
  })
  fireEvent.click(screen.getByRole('button', { name: 'Créer un emplacement' }))
  fireEvent.change(screen.getByLabelText('Code (obligatoire)'), { target: { value: 'LOC-NEW' } })
  fireEvent.change(screen.getByLabelText('Nom (obligatoire)'), { target: { value: 'Nouvelle réserve' } })
  if (code === 'validation_failed') fireEvent.change(screen.getByLabelText('Température minimale (°C, facultative)'), { target: { value: '1' } })
  fireEvent.click(screen.getByRole('button', { name: 'Créer' }))
  if (code === 'validation_failed') await screen.findByText(/Au plus deux décimales sont autorisées/)
  else await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(expected))
})
