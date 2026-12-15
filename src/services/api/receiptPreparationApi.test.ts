import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  createReceiptPreparation,
  findReceiptPreparationBarcode,
  updateReceiptPreparation,
  validateReceiptPreparation,
} from '../api'
import type { ReceiptPreparationWriteFields } from '../api'

const admin = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'Admin',
  password_change_required: false,
}

const etag = '"AAAAAAAAAAA="'

function installLocks() {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, callback: () => Promise<unknown>) => callback() },
  })
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const fields: ReceiptPreparationWriteFields = {
  package_temperature_c: '-2.25',
  package_condition_code: 'Intact',
  supplier_delivery_reference: null,
  lines: [{
    purchase_order_line_id: '9007199254740995',
    groups: [{
      group_key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      is_active: true,
      conforming_quantity: '999999999999999.9999',
      quarantined_quantity: '0',
      rejected_quantity: '0',
      group_condition_code: null,
      declared_lot_number: null,
      declared_expiration_date: null,
      intended_location_label: null,
      quality_description: null,
      components: [],
    }],
  }],
  tickets: [],
}

function preparationResponse(): string {
  return `{
    "receipt_preparation_id":7,"purchase_order_id":8,"supplier_id":9,"status_code":"Draft",
    "package_temperature_c":-2.25,"package_condition_code":"Intact","supplier_delivery_reference":null,
    "created_at_utc":"2026-01-01T00:00:00Z","created_by_user_id":"${admin.id}",
    "updated_at_utc":null,"updated_by_user_id":null,"abandoned_at_utc":null,
    "abandoned_by_user_id":null,"abandon_reason":null,
    "accepted_at_utc":null,"accepted_by_user_id":null,"official_receipt":null,
    "lines":[{"purchase_order_line_id":9007199254740995,"groups":[{
      "receipt_preparation_line_id":33,"group_key":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "group_revision_number":1,"is_current":true,"is_active":true,
      "prepared_quantity":999999999999999.9999,"conforming_quantity":999999999999999.9999,
      "quarantined_quantity":0,"rejected_quantity":0,"group_condition_code":null,
      "declared_lot_number":null,"declared_expiration_date":null,
      "intended_location_label":null,"quality_description":null,"components":[],
      "components_not_representable_in_future_stock":[]
    }]}],
    "tickets":[]
  }`
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  installLocks()
})

describe('API des préparations de réception', () => {
  it('conserve bigint et decimal exacts et envoie un jeton CSRF à la création', async () => {
    let writeBody = ''
    let writeHeaders: HeadersInit | undefined
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'POST') {
        writeBody = String(init.body)
        writeHeaders = init.headers
        return new Response(preparationResponse(), {
          status: 201,
          headers: { 'content-type': 'application/json', ETag: etag },
        })
      }
      return new Response(null, { status: 500 })
    }))

    const saved = await createReceiptPreparation('8', fields, admin.id)
    expect(saved.preparation.lines[0].purchase_order_line_id).toBe('9007199254740995')
    expect(saved.preparation.lines[0].groups[0].prepared_quantity).toBe('999999999999999.9999')
    expect(writeBody).toContain('"purchase_order_line_id":9007199254740995')
    expect(writeBody).toContain('"conforming_quantity":999999999999999.9999')
    expect(writeHeaders).toMatchObject({ 'X-CSRF-TOKEN': 'csrf-token' })
  })

  it('fait une recherche exacte sans mutation ni ajustement de quantité', async () => {
    let writes = 0
    let requestUrl = ''
    let requestMethod = 'GET'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requestUrl = url
      requestMethod = init?.method ?? 'GET'
      if (requestMethod !== 'GET') writes++
      return new Response('{"match_status":"Matched","purchase_order_line_id":9007199254740995,"product_name":"Réactif"}', {
        headers: { 'content-type': 'application/json' },
      })
    }))

    const result = await findReceiptPreparationBarcode('8', 'CODE-001')
    expect(result).toEqual({
      match_status: 'Matched',
      purchase_order_line_id: '9007199254740995',
      product_name: 'Réactif',
    })
    expect(requestUrl).toContain('barcode=CODE-001')
    expect(writes).toBe(0)
    expect(requestMethod).toBe('GET')
  })

  it('ne rejoue pas automatiquement une mise à jour après un conflit ETag', async () => {
    let writes = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'PUT') {
        writes++
        return json({ code: 'etag_mismatch', detail: 'Stale ETag' }, 412)
      }
      return new Response(null, { status: 500 })
    }))

    await expect(updateReceiptPreparation('7', fields, etag, admin.id))
      .rejects.toMatchObject({ status: 412 })
    expect(writes).toBe(1)
  })

  it('valide une réception avec CSRF, ETag et emplacement réel puis lit le résultat officiel', async () => {
    let requestUrl = ''
    let requestBody = ''
    let requestHeaders: HeadersInit | undefined
    const body = preparationResponse()
      .replace('"status_code":"Draft"', '"status_code":"Accepted"')
      .replace('"accepted_at_utc":null', '"accepted_at_utc":"2026-06-02T12:00:00Z"')
      .replace('"accepted_by_user_id":null', `"accepted_by_user_id":"${admin.id}"`)
      .replace('"official_receipt":null', `\"official_receipt\":{
        \"receipt_id\":91,\"receipt_number\":\"RCV-TEST\",\"status_code\":\"PartiallyAccepted\",
        \"received_at_utc\":\"2026-06-02T12:00:00Z\",\"warehouse_id\":5,\"warehouse_code\":\"WH-5\",
        \"groups\":[{\"group_key\":\"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa\",
          \"purchase_order_line_id\":9007199254740995,\"accepted_quantity\":1,\"quarantined_quantity\":0,
          \"rejected_quantity\":1,\"lot_number\":\"LOT-1\",\"storage_location_id\":7,
          \"storage_location_code\":\"A-1\"}]
      }`)
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      requestUrl = url
      requestBody = String(init?.body)
      requestHeaders = init?.headers
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'POST')
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'application/json', ETag: '"BBBBBBBBBBB="' },
        })
      return new Response(null, { status: 500 })
    }))

    const result = await validateReceiptPreparation('7', 5, [{
      group_key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      storage_location_id: 7,
    }], etag, admin.id)

    expect(result.preparation.status_code).toBe('Accepted')
    expect(result.preparation.official_receipt?.receipt_number).toBe('RCV-TEST')
    expect(result.preparation.official_receipt?.groups[0].purchase_order_line_id).toBe('9007199254740995')
    expect(requestUrl).toContain('/api/receipt-preparations/7/validate')
    expect(requestBody).toContain('"warehouse_id":5')
    expect(requestBody).toContain('"storage_location_id":7')
    expect(requestHeaders).toMatchObject({
      'X-CSRF-TOKEN': 'csrf-token',
      'If-Match': etag,
    })
  })

  it('refuse les identifiants décimaux non représentables avant le réseau', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const invalid = {
      ...fields,
      lines: [{
        ...fields.lines[0],
        groups: [{ ...fields.lines[0].groups[0], conforming_quantity: '1.00001' }],
      }],
    }

    await expect(createReceiptPreparation('8', invalid, admin.id))
      .rejects.toBeInstanceOf(ApiError)
    expect(fetch).not.toHaveBeenCalled()
  })
})
