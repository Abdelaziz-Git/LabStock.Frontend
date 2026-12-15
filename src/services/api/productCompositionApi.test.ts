import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  createProductCompositionDraft,
  normalizeProductCompositionQuantity,
  updateProductCompositionDraft,
} from '../api'

const admin = {
  id: 'admin-id',
  email: 'admin@example.test',
  name: 'Admin',
  role: 'Admin',
  password_change_required: false,
}

function installLocks() {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, callback: () => Promise<unknown>) => callback() },
  })
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const compositionJson = (quantity: string) => `{
  "product_id":9007199254740993,"version_number":1,"status_code":"Draft","is_current":false,
  "created_at_utc":"2026-01-01T00:00:00Z","created_by_user_id":"11111111-1111-1111-1111-111111111111",
  "updated_at_utc":null,"updated_by_user_id":null,"published_at_utc":null,"published_by_user_id":null,
  "lines":[{"component_product_id":9007199254740995,"product_code":"R1","product_name":"R1",
  "quantity":${quantity},"unit_of_measure_id":9007199254740997,"unit_code":"EA","unit_name":"Flacon"}]
}`

beforeEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  installLocks()
})

describe('API des compositions de coffrets', () => {
  it('préserve exactement bigint et decimal à la création', async () => {
    let writeBody = ''
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'POST') {
        writeBody = String(init.body)
        return new Response(compositionJson('4.00000001'), {
          status: 201,
          headers: { 'content-type': 'application/json', ETag: '"AAAAAAAAAAA="' },
        })
      }
      return new Response(null, { status: 500 })
    }))

    const saved = await createProductCompositionDraft('9007199254740993', [{
      component_product_id: '9007199254740995',
      quantity: '4.00000001',
      unit_of_measure_id: '9007199254740997',
    }], admin.id)

    expect(saved.version.product_id).toBe('9007199254740993')
    expect(saved.version.lines[0].component_product_id).toBe('9007199254740995')
    expect(saved.version.lines[0].quantity).toBe('4.00000001')
    expect(writeBody).toContain('"component_product_id":9007199254740995')
    expect(writeBody).toContain('"quantity":4.00000001')
    expect(writeBody).toContain('"unit_of_measure_id":9007199254740997')
  })

  it('valide decimal(19,8) sans arrondir ni passer par Number', () => {
    expect(normalizeProductCompositionQuantity('99999999999.99999999')).toBe('99999999999.99999999')
    expect(normalizeProductCompositionQuantity('0,00000001')).toBe('0.00000001')
    expect(normalizeProductCompositionQuantity('0004,25000000')).toBe('4.25000000')
    expect(normalizeProductCompositionQuantity('0')).toBeNull()
    expect(normalizeProductCompositionQuantity('1.000000001')).toBeNull()
    expect(normalizeProductCompositionQuantity('100000000000')).toBeNull()
  })

  it('ne rejoue pas automatiquement une écriture en conflit', async () => {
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

    await expect(updateProductCompositionDraft('1', 1, [{
      component_product_id: '2', quantity: '1', unit_of_measure_id: '3',
    }], '"AAAAAAAAAAA="', admin.id)).rejects.toMatchObject({ status: 412 })
    expect(writes).toBe(1)
  })

  it('refuse la mutation si la session ne correspond pas à un Admin actif', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...admin, role: 'User', id: 'user-id' })))

    await expect(createProductCompositionDraft('1', [{
      component_product_id: '2', quantity: '1', unit_of_measure_id: '3',
    }], 'user-id')).rejects.toBeInstanceOf(ApiError)
  })
})
