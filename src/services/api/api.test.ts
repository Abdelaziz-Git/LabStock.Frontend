import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  changePassword,
  cancelPurchaseOrder,
  compareProductQuantities,
  createPurchaseRequest,
  createProduct,
  createSupplierProduct,
  getPurchaseRequest,
  getPurchaseOrder,
  getPurchaseOrderReadiness,
  getSupplierProduct,
  getProduct,
  listProducts,
  listPurchaseRequests,
  listSupplierProducts,
  login,
  logout,
  normalizeProductQuantity,
  passwordValid,
  session,
  submitPurchaseOrder,
  transitionPurchaseRequest,
  updateProduct,
  updatePurchaseRequest,
  updateSupplierProduct,
} from '../api'
import type { PurchaseRequestFields, SupplierProductCreateFields, SupplierProductFields } from '../api'

const user = { id: '1', email: 'test@example.test', name: 'Test', role: 'User', password_change_required: false }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })
const rawJson = (text: string, etag?: string, status = 200) => new Response(text, {
  status,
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
    const tabA = await import('../api')
    vi.resetModules()
    const tabB = await import('../api')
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

  it('parse les montants, facteurs et identifiants de commande sans perte de précision', async () => {
    const raw = `{
      "purchase_order_id":9007199254740993,"order_number":"PO-0000000000000000001",
      "supplier_id":9007199254740995,"supplier_name":"Fournisseur",
      "purchase_request_id":9007199254740997,"request_number":"DA-20261210-0000000001",
      "status_code":"Draft","expected_delivery_date":null,"currency_code":"EUR",
      "total_amount":"999999999999999999800000000.00000001",
      "created_at_utc":"2026-12-10T00:00:00Z","ordered_at_utc":null,"notes":null,
      "created_by_user_id":"11111111-1111-1111-1111-111111111111",
      "updated_at_utc":null,"updated_by_user_id":null,
      "status_history":[{"purchase_order_status_history_id":9007199254741013,
        "from_status_code":"Draft","to_status_code":"Submitted",
        "actor_user_id":"11111111-1111-1111-1111-111111111111",
        "changed_at_utc":"2026-12-11T12:00:00Z","reason":null}],
      "lines":[{
        "purchase_order_line_id":9007199254740999,"purchase_request_line_id":9007199254741001,
        "product_id":9007199254741003,"product_code":"PRECISION","product_name":"Précision",
        "requested_quantity":999999999999999.9999,"requested_unit_of_measure_id":9007199254741005,
        "requested_unit_code":"EA","requested_unit_name":"Unité","supplier_product_id":9007199254741007,
        "supplier_product_code":"REF","ordered_quantity":999999999999999.9999,
        "unit_of_measure_id":9007199254741009,"unit_code":"BOX","unit_name":"Boîte",
        "has_purchase_unit_snapshot":true,"product_packaging_id_snapshot":9007199254741011,
        "packaging_code":"PACK","packaging_name":"Boîte de test","has_packaging_snapshot":true,
        "requested_base_units_per_unit":0.00000001,"base_units_per_purchase_unit":99999999999.99999999,
        "unit_price":999999999999999.9999,"currency_code":"EUR","standard_lead_time_days":null,
        "minimum_order_quantity":0.0001,"line_total":"999999999999999999800000000.00000001",
        "has_composition_history":true,
        "composition_snapshot":{"product_id":9007199254741003,"product_code":"KIT-1","product_name":"Coffret figé",
          "version_number":7,"published_at_utc":"2026-12-01T10:00:00Z",
          "components":[{"component_product_id":9007199254741015,"product_code":"R1","product_name":"Réactif 1",
            "quantity_per_kit":4.00000001,"unit_of_measure_id":9007199254741017,"unit_code":"ML","unit_name":"Millilitre"}]},
        "current_composition":{"product_id":9007199254741003,"product_code":"KIT-1","product_name":"Coffret actuel",
          "version_number":8,"published_at_utc":"2026-12-12T10:00:00Z",
          "components":[{"component_product_id":9007199254741015,"product_code":"R1","product_name":"Réactif modifié",
            "quantity_per_kit":5.00000001,"unit_of_measure_id":9007199254741017,"unit_code":"ML","unit_name":"Millilitre"}]}
      }]
    }`
    vi.stubGlobal('fetch', vi.fn(async () => rawJson(raw, '"AAAAAAAAAAA="')))

    const detail = await getPurchaseOrder('9007199254740993')
    expect(detail.order.purchase_order_id).toBe('9007199254740993')
    expect(detail.order.line_count).toBe(1)
    expect(detail.order.lines[0].purchase_request_line_id).toBe('9007199254741001')
    expect(detail.order.lines[0].product_packaging_id_snapshot).toBe('9007199254741011')
    expect(detail.order.lines[0].ordered_quantity).toBe('999999999999999.9999')
    expect(detail.order.lines[0].unit_price).toBe('999999999999999.9999')
    expect(detail.order.lines[0].requested_base_units_per_unit).toBe('0.00000001')
    expect(detail.order.lines[0].base_units_per_purchase_unit).toBe('99999999999.99999999')
    expect(detail.order.lines[0].has_packaging_snapshot).toBe(true)
    expect(detail.order.lines[0].composition_snapshot?.version_number).toBe(7)
    expect(detail.order.lines[0].composition_snapshot?.components[0].component_product_id).toBe('9007199254741015')
    expect(detail.order.lines[0].composition_snapshot?.components[0].quantity_per_kit).toBe('4.00000001')
    expect(detail.order.lines[0].current_composition?.version_number).toBe(8)
    expect(detail.order.status_history[0].purchase_order_status_history_id).toBe('9007199254741013')
    expect(detail.etag).toBe('"AAAAAAAAAAA="')
  })

  it('soumet et annule avec CSRF, ETag et motif sans perdre les bigint de l’historique', async () => {
    const calls: { url: string; init?: RequestInit }[] = []
    const order = `{
      "purchase_order_id":9007199254740993,"order_number":"PO-1",
      "supplier_id":9007199254740995,"supplier_name":"Fournisseur",
      "purchase_request_id":null,"request_number":null,"status_code":"Cancelled",
      "expected_delivery_date":"2027-01-15","currency_code":"EUR","total_amount":"10.25",
      "created_at_utc":"2026-12-10T00:00:00Z","ordered_at_utc":"2026-12-11T12:00:00Z",
      "notes":null,"created_by_user_id":"11111111-1111-1111-1111-111111111111",
      "updated_at_utc":"2026-12-11T12:00:00Z","updated_by_user_id":"11111111-1111-1111-1111-111111111111",
      "status_history":[{"purchase_order_status_history_id":9007199254741013,
        "from_status_code":"Submitted","to_status_code":"Cancelled",
        "actor_user_id":"11111111-1111-1111-1111-111111111111",
        "changed_at_utc":"2026-12-11T12:00:00Z","reason":"Motif DEMO"}],
      "lines":[]
    }`
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (url.includes('/api/purchase-orders/9007199254740993/')) return rawJson(order, '"BBBBBBBBBBB="')
      return empty(500)
    }))

    await submitPurchaseOrder('9007199254740993', '"AAAAAAAAAAA="', '1')
    const cancelled = await cancelPurchaseOrder(
      '9007199254740993', 'Motif DEMO', '"BBBBBBBBBBB="', '1',
    )
    expect(cancelled.order.status_history[0].purchase_order_status_history_id).toBe('9007199254741013')
    const writes = calls.filter(call => call.init?.method === 'POST')
    expect(writes.map(call => call.url)).toEqual([
      expect.stringContaining('/api/purchase-orders/9007199254740993/submit'),
      expect.stringContaining('/api/purchase-orders/9007199254740993/cancel'),
    ])
    expect(writes[0].init?.body).toBeUndefined()
    expect(writes[0].init?.headers).toMatchObject({
      'If-Match': '"AAAAAAAAAAA="',
      'X-CSRF-TOKEN': 'csrf-token',
    })
    expect(JSON.parse(String(writes[1].init?.body))).toEqual({ reason: 'Motif DEMO' })
    expect(writes[1].init?.headers).toMatchObject({
      'If-Match': '"BBBBBBBBBBB="',
      'X-CSRF-TOKEN': 'csrf-token',
    })
  })

  it('conserve les blocages stables d’un refus de soumission', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      return json({
        code: 'purchase_order_not_ready',
        blocking_issues: [
          { code: 'below_supplier_minimum', message: 'Quantité sous le minimum' },
          { code: 'expected_delivery_date_missing', message: 'Date obligatoire' },
        ],
      }, 409)
    }))
    await expect(submitPurchaseOrder('1', '"AAAAAAAAAAA="', '1')).rejects.toMatchObject({
      status: 409,
      code: 'purchase_order_not_ready',
      blockingIssues: [
        { code: 'below_supplier_minimum', message: 'Quantité sous le minimum' },
        { code: 'expected_delivery_date_missing', message: 'Date obligatoire' },
      ],
    })
  })

  it('lit le contrôle de préparation en conservant exactement minimum et quantité', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => rawJson(`{
      "is_ready":false,"minimum_source":"current_supplier_offer",
      "validity_check_date":null,"validity_check_basis":"not_checked_missing_expected_delivery_date",
      "blocking_issues":[],"warnings":[{"code":"expected_delivery_date_missing","message":"Date non précisée"}],
      "lines":[{
        "purchase_order_line_id":1,"product_name":"Produit DEMO",
        "supplier_product_code":"DEMO-REF","ordered_quantity":0.2000,
        "purchase_unit_code":"KIT","purchase_unit_name":"Trousse",
        "current_minimum_order_quantity":5.0000,"minimum_unit_code":"KIT",
        "minimum_source":"current_supplier_offer","snapshot_unit_price":800.0000,
        "snapshot_currency_code":"MAD","current_offer_unit_price":800.0000,
        "current_offer_currency_code":"MAD","current_offer_unit_code":"KIT",
        "current_packaging_code":"DEMO-PACK",
        "blocking_issues":[{"code":"below_supplier_minimum","message":"0.2000 inférieur à 5.0000 KIT"}]
      }]
    }`))
    vi.stubGlobal('fetch', fetchMock)

    const readiness = await getPurchaseOrderReadiness('1')

    expect(fetchMock.mock.calls[0][0]).toContain('/api/purchase-orders/1/readiness')
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include')
    expect(readiness.is_ready).toBe(false)
    expect(readiness.lines[0].ordered_quantity).toBe('0.2000')
    expect(readiness.lines[0].current_minimum_order_quantity).toBe('5.0000')
    expect(readiness.lines[0].blocking_issues[0].code).toBe('below_supplier_minimum')
    expect(readiness.lines[0].snapshot_unit_price).toBe('800.0000')
  })

  it('propage les refus de rôle du contrôle de préparation', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: 'forbidden' }, 403)))
    await expect(getPurchaseOrderReadiness('1')).rejects.toMatchObject({
      status: 403,
      code: 'forbidden',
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

  it('conserve les bigint et decimal(19,4) exacts dans les offres fournisseur au GET, POST et PUT', async () => {
    const rawOffer = `{
      "supplier_product_id":9223372036854775807,"supplier_id":9007199254740993,
      "product_id":9007199254740995,"product_code":"PRECISION-OFFER","product_name":"Offre exacte",
      "supplier_product_code":"SUP-EXACT-001","purchase_unit_of_measure_id":9007199254740997,
      "purchase_unit_code":"BOX","purchase_unit_name":"Boîte","product_packaging_id":null,
      "packaging_code":null,"packaging_name":null,"unit_price":999999999999999.9999,
      "currency_code":"EUR","standard_lead_time_days":2147483647,
      "minimum_order_quantity":0.0001,"valid_from":"2026-01-01","valid_to":null,
      "is_preferred":false,"is_active":true,"created_at_utc":"2026-01-01T00:00:00Z",
      "created_by_user_id":null,"updated_at_utc":null,"updated_by_user_id":null
    }`
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (parsed.pathname.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (parsed.pathname === '/api/suppliers/9007199254740993/products' && init?.method === 'POST')
        return rawJson(rawOffer, '"AAAAAAAAAAA="', 201)
      if (parsed.pathname === '/api/suppliers/9007199254740993/products/9223372036854775807')
        return rawJson(rawOffer, init?.method === 'PUT' ? '"BBBBBBBBBBB="' : '"AAAAAAAAAAA="')
      if (parsed.pathname === '/api/suppliers/9007199254740993/products')
        return rawJson(`{"items":[${rawOffer}],"page":1,"page_size":20,"total_count":1}`)
      return empty(500)
    }))

    const page = await listSupplierProducts('9007199254740993', 1, 20, '')
    expect(page.items[0].supplier_product_id).toBe('9223372036854775807')
    expect(page.items[0].product_id).toBe('9007199254740995')
    expect(page.items[0].unit_price).toBe('999999999999999.9999')
    expect(page.items[0].minimum_order_quantity).toBe('0.0001')
    const current = await getSupplierProduct('9007199254740993', page.items[0].supplier_product_id)
    expect(current.etag).toBe('"AAAAAAAAAAA="')

    const fields: SupplierProductFields = {
      supplier_product_code: 'SUP-EXACT-002',
      purchase_unit_of_measure_id: '9007199254740997',
      product_packaging_id: null,
      unit_price: '999999999999999.9999',
      currency_code: 'EUR',
      standard_lead_time_days: '2147483647',
      minimum_order_quantity: '0.0001',
      valid_from: '2026-01-01',
      valid_to: null,
    }
    const update = await updateSupplierProduct(
      '9007199254740993', current.supplier_product.supplier_product_id, fields, current.etag!, user.id)
    expect(update.etag).toBe('"BBBBBBBBBBB="')
    const updateBody = String(calls.find(call => call.init?.method === 'PUT')?.init?.body)
    expect(updateBody).toContain('"purchase_unit_of_measure_id":9007199254740997')
    expect(updateBody).toContain('"unit_price":999999999999999.9999')
    expect(updateBody).toContain('"minimum_order_quantity":0.0001')
    expect(updateBody).toContain('"standard_lead_time_days":2147483647')
    expect(calls.find(call => call.init?.method === 'PUT')?.init?.headers).toMatchObject({
      'If-Match': '"AAAAAAAAAAA="',
      'X-CSRF-TOKEN': 'csrf-token',
    })

    const createFields: SupplierProductCreateFields = { ...fields, product_id: '9007199254740995' }
    await createSupplierProduct('9007199254740993', createFields, user.id)
    const createBody = String(calls.find(call => call.init?.method === 'POST')?.init?.body)
    expect(createBody).toContain('"product_id":9007199254740995')
    expect(createBody).toContain('"purchase_unit_of_measure_id":9007199254740997')
    expect(createBody).toContain('"unit_price":999999999999999.9999')
  })

  it('conserve les identifiants bigint et decimal(19,4) des demandes et envoie If-Match/CSRF', async () => {
    const requestId = '9007199254740999'
    const productId = '9007199254740993'
    const unitId = '9007199254740997'
    const lineId = '9007199254741003'
    const requestJson = `{
      "purchase_request_id":${requestId},"request_number":"DA-20260601-${requestId}",
      "status_code":"Draft","requested_by_user_id":"admin-1","requested_at_utc":"2026-06-01T12:00:00Z",
      "needed_by_date":null,"laboratory_id":9007199254741001,"reason":"Demande exacte","can_cancel":true,
      "lines":[{"purchase_request_line_id":${lineId},"product_id":${productId},
        "product_code":"LOSSLESS","product_name":"Produit exact","unit_of_measure_id":${unitId},
        "unit_code":"BOX","unit_name":"Boîte","requested_quantity":999999999999999.9999,
        "justification":null}],"history":[]
    }`
    const listJson = `{"items":[{"purchase_request_id":${requestId},
      "request_number":"DA-20260601-${requestId}","status_code":"Draft",
      "requested_at_utc":"2026-06-01T12:00:00Z","needed_by_date":null,
      "reason":"Demande exacte","line_count":1}],"page":1,"page_size":10,"total_count":1}`
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      const parsed = new URL(url)
      if (parsed.pathname.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (parsed.pathname.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (parsed.pathname === '/api/purchase-requests' && init?.method === 'POST')
        return rawJson(requestJson, '"BBBBBBBBBBB="', 201)
      if (parsed.pathname === `/api/purchase-requests/${requestId}` && init?.method === 'PUT')
        return rawJson(requestJson, '"CCCCCCCCCCC="')
      if (parsed.pathname === `/api/purchase-requests/${requestId}`)
        return rawJson(requestJson, '"AAAAAAAAAAA="')
      if (parsed.pathname === '/api/purchase-requests')
        return rawJson(listJson)
      return empty(500)
    }))

    const page = await listPurchaseRequests(1, 10, 'exact')
    expect(page.items[0].purchase_request_id).toBe(requestId)
    expect(new URL(calls[0].url).pathname).toBe('/api/purchase-requests')
    expect(new URL(calls[0].url).searchParams.get('search')).toBe('exact')

    const current = await getPurchaseRequest(requestId)
    expect(current.request.purchase_request_id).toBe(requestId)
    expect(current.request.laboratory_id).toBe('9007199254741001')
    expect(current.request.lines[0].purchase_request_line_id).toBe(lineId)
    expect(current.request.lines[0].product_id).toBe(productId)
    expect(current.request.lines[0].unit_of_measure_id).toBe(unitId)
    expect(current.request.lines[0].requested_quantity).toBe('999999999999999.9999')

    const fields: PurchaseRequestFields = {
      reason: 'Demande exacte',
      needed_by_date: null,
      lines: [{
        product_id: productId,
        unit_of_measure_id: unitId,
        requested_quantity: '999999999999999.9999',
        justification: null,
      }],
    }
    const created = await createPurchaseRequest(fields, user.id)
    expect(created.etag).toBe('"BBBBBBBBBBB="')
    const updated = await updatePurchaseRequest(requestId, fields, current.etag!, user.id)
    expect(updated.etag).toBe('"CCCCCCCCCCC="')
    const writeCalls = calls.filter(call => call.init?.method === 'POST' || call.init?.method === 'PUT')
    for (const call of writeCalls) {
      const body = String(call.init?.body)
      expect(body).toContain(`"product_id":${productId}`)
      expect(body).toContain(`"unit_of_measure_id":${unitId}`)
      expect(body).toContain('"requested_quantity":999999999999999.9999')
      expect(call.init?.headers).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-token' })
    }
    expect(writeCalls[1].init?.headers).toMatchObject({ 'If-Match': '"AAAAAAAAAAA="' })
  })

  it('ne rejoue pas une transition dont le résultat réseau est inconnu', async () => {
    const writes: RequestInit[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json(user)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (url.endsWith('/api/purchase-requests/9007199254740999/reject')) {
        writes.push(init!)
        throw new TypeError('network')
      }
      return empty(500)
    }))
    await expect(transitionPurchaseRequest('9007199254740999', 'reject', 'Motif',
      '"AAAAAAAAAAA="', user.id)).rejects.toMatchObject({ status: 0 })
    expect(writes).toHaveLength(1)
    expect(writes[0].headers).toMatchObject({ 'If-Match': '"AAAAAAAAAAA="', 'X-CSRF-TOKEN': 'csrf-token' })
    expect(JSON.parse(String(writes[0].body))).toEqual({ reason: 'Motif' })
  })

  it('refuse une date impossible sans envoyer la création', async () => {
    const writes: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json({ ...user, role: 'Admin' })
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'POST') writes.push(url)
      return empty()
    }))
    const invalidDate: PurchaseRequestFields = {
      reason: null,
      needed_by_date: '2026-02-31',
      lines: [{
        product_id: '1',
        unit_of_measure_id: '2',
        requested_quantity: '1',
        justification: null,
      }],
    }
    await expect(createPurchaseRequest(invalidDate, user.id)).rejects.toMatchObject({
      status: 400, code: 'invalid_purchase_request',
    })
    expect(writes).toEqual([])
  })
})
