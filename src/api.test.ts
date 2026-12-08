import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  changePassword,
  compareProductQuantities,
  createProduct,
  getProduct,
  listProducts,
  login,
  logout,
  normalizeProductQuantity,
  passwordValid,
  session,
  updateProduct,
} from './api'

const user = { id: '1', email: 'test@example.test', name: 'Test', role: 'User', password_change_required: false }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })
const rawJson = (text: string, etag?: string) => new Response(text, {
  status: 200,
  headers: { 'content-type': 'application/json', ...(etag ? { ETag: etag } : {}) },
})

function installLocks() {
  let queue = Promise.resolve()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name: string, callback: () => Promise<unknown>) => {
      const run = queue.then(callback)
      queue = run.then(() => undefined, () => undefined)
      return run
    },
  } })
}

beforeEach(() => {
  vi.restoreAllMocks()
  installLocks()
})

describe('client API', () => {
  it('envoie cookies et CSRF pour chaque écriture et recharge le jeton après connexion', async () => {
    const calls: { path: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = url.split('/').pop()!
      calls.push({ path, init })
      if (path === 'csrf') return json({ token: `csrf-${calls.length}` })
      if (path === 'me') return json(user)
      if (path === 'logout') return json(true)
      return empty()
    }))
    await login('test@example.test', 'secret-test')
    await changePassword('ancien-test', 'nouveau-test')
    await logout()
    expect(calls.map(c => c.path)).toEqual(['csrf', 'login', 'me', 'csrf', 'change-password', 'csrf', 'logout'])
    expect(calls.every(c => c.init.credentials === 'include')).toBe(true)
    for (const index of [1, 4, 6]) {
      expect((calls[index].init.headers as Record<string, string>)['X-CSRF-TOKEN']).toBe(`csrf-${index}`)
    }
    expect(JSON.parse(String(calls[4].init.body))).toEqual({ current_password: 'ancien-test', new_password: 'nouveau-test' })
  })

  it('coordonne les refresh concurrents entre deux instances représentant deux onglets', async () => {
    let active = false
    let rotations = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      if (url.endsWith('/refresh')) { rotations++; active = true; return empty() }
      return active ? json(user) : empty(401)
    }))
    vi.resetModules()
    const tabA = await import('./api')
    vi.resetModules()
    const tabB = await import('./api')
    expect(await Promise.all([tabA.session(), tabA.session(), tabB.session()])).toEqual([user, user, user])
    expect(rotations).toBe(1)
  })

  it('ne boucle pas après un refresh refusé et reconnaît le changement obligatoire', async () => {
    let rotations = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      if (url.endsWith('/refresh')) { rotations++; return json({ code: 'password_change_required' }, 403) }
      return empty(401)
    }))
    await expect(session()).rejects.toMatchObject({ status: 403, code: 'password_change_required' })
    expect(rotations).toBe(1)
  })

  it('sans Web Locks refuse la rotation et distingue erreur réseau et refus 403', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const fetchMock = vi.fn(async () => empty(401))
    vi.stubGlobal('fetch', fetchMock)
    await expect(session()).rejects.toMatchObject({ status: 401, code: 'coordination_unavailable' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockImplementation(async () => { throw new TypeError('network') })
    await expect(session()).rejects.toMatchObject({ status: 0 })
    fetchMock.mockImplementation(async () => empty(403))
    await expect(session()).rejects.toMatchObject({ status: 403 })
  })

  it('ne rejoue pas une écriture après erreur réseau', async () => {
    let writes = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      writes++
      throw new TypeError('network')
    }))
    await expect(changePassword('ancien', 'nouveau')).rejects.toBeInstanceOf(ApiError)
    expect(writes).toBe(1)
  })

  it('respecte la limite UTF-8 et les règles de mot de passe', () => {
    expect(passwordValid('        ')).toBe(false)
    expect(passwordValid('1234567')).toBe(false)
    expect(passwordValid('é'.repeat(36))).toBe(true)
    expect(passwordValid('é'.repeat(37))).toBe(false)
  })

  it('conserve les décimales decimal(19,4) et les identifiants bigint au GET et au PUT', async () => {
    const rawProduct = `{
      "product_id":9007199254740993,"product_code":"PRECISION-1","name":"Précision",
      "description":null,"product_type_code":"REAGENT","product_type_name":"Réactif",
      "product_category_id":9007199254740995,"product_category_code":"SOL","product_category_name":"Solutions",
      "base_unit_of_measure_id":9007199254740997,"base_unit_code":"ML","base_unit_name":"Millilitre",
      "base_unit_decimal_places":3,"manufacturer_id":null,"manufacturer_name":null,"manufacturer_reference":null,
      "minimum_stock_quantity":999999999999999.9999,"maximum_stock_quantity":999999999999999.9999,
      "alert_threshold_quantity":0.0001,"shelf_life_days":14,"storage_conditions":null,
      "safety_data_sheet_uri":null,"is_critical":false,"requires_special_storage":true,
      "is_active":true,"created_at_utc":"2026-01-01T00:00:00Z","created_by_user_id":null,
      "updated_at_utc":null,"updated_by_user_id":null
    }`
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.includes('/api/products?')) return rawJson(`{"items":[${rawProduct}],"page":1,"page_size":50,"total_count":1}`)
      if (url.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (url.endsWith('/api/products/9007199254740993')) return rawJson(rawProduct, init?.method === 'PUT' ? '"BBBBBBBBBBB="' : '"AAAAAAAAAAA="')
      return empty(500)
    }))

    const page = await listProducts(1, 50, { search: '', productTypeCode: '', productCategoryId: '', isActive: '' })
    expect(page.items[0].product_id).toBe('9007199254740993')
    expect(page.items[0].product_category_id).toBe('9007199254740995')
    expect(page.items[0].minimum_stock_quantity).toBe('999999999999999.9999')
    expect(page.items[0].alert_threshold_quantity).toBe('0.0001')
    const current = await getProduct(page.items[0].product_id)
    expect(current.etag).toBe('"AAAAAAAAAAA="')

    const saved = await updateProduct(page.items[0].product_id, {
      product_code: 'PRECISION-1', name: 'Précision', description: null,
      product_type_code: 'REAGENT', product_category_id: '9007199254740995',
      base_unit_of_measure_id: '9007199254740997', manufacturer_id: null,
      manufacturer_reference: null, minimum_stock_quantity: current.product.minimum_stock_quantity,
      maximum_stock_quantity: current.product.maximum_stock_quantity,
      alert_threshold_quantity: current.product.alert_threshold_quantity, shelf_life_days: 14,
      storage_conditions: null, safety_data_sheet_uri: null, is_critical: false,
      requires_special_storage: true,
    }, current.etag!, user.id)
    expect(saved.etag).toBe('"BBBBBBBBBBB="')
    const body = String(calls.find(call => call.init?.method === 'PUT')?.init?.body)
    expect(body).toContain('"product_category_id":9007199254740995')
    expect(body).toContain('"minimum_stock_quantity":999999999999999.9999')
    expect(body).toContain('"maximum_stock_quantity":999999999999999.9999')
    expect(body).toContain('"alert_threshold_quantity":0.0001')
    expect(body).toContain('"manufacturer_id":null')
    expect(calls.find(call => call.init?.method === 'PUT')?.init?.headers).toMatchObject({
      'If-Match': '"AAAAAAAAAAA="',
      'X-CSRF-TOKEN': 'csrf-token',
    })
  })

  it('valide les bornes décimales sans conversion ou arrondi par Number', () => {
    expect(normalizeProductQuantity('999999999999999.9999')).toBe('999999999999999.9999')
    expect(normalizeProductQuantity('1000000000000000')).toBeNull()
    expect(normalizeProductQuantity('1.00001')).toBeNull()
    expect(normalizeProductQuantity('1.')).toBeNull()
    expect(normalizeProductQuantity('0.0001')).toBe('0.0001')
    expect(normalizeProductQuantity('0001,2300')).toBe('1.2300')
    expect(normalizeProductQuantity('1.2,3')).toBeNull()
    expect(compareProductQuantities('999999999999999.9999', '999999999999999.9998')).toBe(1)
  })

  it('sérialise exactement les quantités françaises et celles avec zéros initiaux', async () => {
    const productBody = `{
      "product_id":9007199254740993,"product_code":"PRECISION-2","name":"Précision",
      "description":null,"product_type_code":"REAGENT","product_type_name":"Réactif",
      "product_category_id":9007199254740995,"product_category_code":"SOL","product_category_name":"Solutions",
      "base_unit_of_measure_id":9007199254740997,"base_unit_code":"ML","base_unit_name":"Millilitre",
      "base_unit_decimal_places":3,"manufacturer_id":null,"manufacturer_name":null,"manufacturer_reference":null,
      "minimum_stock_quantity":1.2300,"maximum_stock_quantity":5.0000,"alert_threshold_quantity":0.0001,
      "shelf_life_days":null,"storage_conditions":null,"safety_data_sheet_uri":null,
      "is_critical":false,"requires_special_storage":false,"is_active":true,
      "created_at_utc":"2026-01-01T00:00:00Z","created_by_user_id":null,
      "updated_at_utc":null,"updated_by_user_id":null
    }`
    let writeBody = ''
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (url.endsWith('/api/products') && init?.method === 'POST') {
        writeBody = String(init.body)
        return rawJson(productBody, '"AAAAAAAAAAA="')
      }
      return empty(500)
    }))

    await createProduct({
      product_code: 'PRECISION-2', name: 'Précision', description: null,
      product_type_code: 'REAGENT', product_category_id: '9007199254740995',
      base_unit_of_measure_id: '9007199254740997', manufacturer_id: null,
      manufacturer_reference: null, minimum_stock_quantity: '0001,2300',
      maximum_stock_quantity: '0005.0000', alert_threshold_quantity: '0,0001',
      shelf_life_days: null, storage_conditions: null, safety_data_sheet_uri: null,
      is_critical: false, requires_special_storage: false,
    }, user.id)

    expect(writeBody).toContain('"minimum_stock_quantity":1.2300')
    expect(writeBody).toContain('"maximum_stock_quantity":5.0000')
    expect(writeBody).toContain('"alert_threshold_quantity":0.0001')
  })
})
