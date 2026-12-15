import { beforeEach, expect, it, vi } from 'vitest'
import { listStockBalances } from './stock'

beforeEach(() => {
  vi.restoreAllMocks()
})

it('préserve les identifiants bigint et les décimales JSON sans conversion avec perte', async () => {
  const response = `{
    "items":[{
      "product_id":9007199254740993,"product_code":"REA-01","product_name":"Réactif test",
      "lot_id":9223372036854775807,"lot_number":"LOT-EXACT","expiration_date":null,
      "lot_status_code":"Released","warehouse_id":3,"warehouse_code":"WH-1",
      "storage_location_id":9007199254740993,"location_code":"LOC-1",
      "unit_of_measure_id":5,"unit_of_measure_code":"EA",
      "physical_quantity":999999999999999.9999,"reserved_quantity":0.0000,
      "blocked_quantity":0.0000,"available_quantity":999999999999999.9999
    }],
    "page":1,"page_size":20,"total_count":1
  }`
  vi.stubGlobal('fetch', vi.fn(async () => new Response(response, {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })))

  const page = await listStockBalances(1, 20, {
    search: '',
    storageLocationId: '9007199254740993',
    lotStatusCode: '',
    expiresOnOrBefore: '',
    availableOnly: false,
  })

  expect(page.items[0].product_id).toBe('9007199254740993')
  expect(page.items[0].lot_id).toBe('9223372036854775807')
  expect(page.items[0].storage_location_id).toBe('9007199254740993')
  expect(page.items[0].physical_quantity).toBe('999999999999999.9999')
  expect(page.items[0].reserved_quantity).toBe('0.0000')
  expect(page.items[0].available_quantity).toBe('999999999999999.9999')
  expect(page.items[0].expiration_date).toBeNull()
  const requestedUrl = String(vi.mocked(fetch).mock.calls[0][0])
  expect(new URL(requestedUrl).searchParams.get('storageLocationId')).toBe('9007199254740993')
})
