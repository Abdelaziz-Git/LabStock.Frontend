import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  compareProductConversionFactors,
  getProduct,
  listProductPackagings,
  listProductUnitConversions,
  normalizeProductConversionFactor,
  updateProductUnitConversion,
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

const rawJson = (body: string) =>
  new Response(body, { status: 200, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  vi.restoreAllMocks()
  installLocks()
})

describe('API des conversions et conditionnements', () => {
  it('préserve exactement bigint et decimal au GET puis au PUT', async () => {
    const productId = '9007199254740993'
    const conversionId = '9007199254740995'
    const rawProduct = `{
      "product_id":${productId},"product_code":"LOSSLESS","name":"Précision",
      "description":null,"product_type_code":"REAGENT","product_type_name":"Réactif",
      "product_category_id":9007199254740997,"product_category_code":"SOL","product_category_name":"Solutions",
      "base_unit_of_measure_id":9007199254740999,"base_unit_code":"EA","base_unit_name":"Unité",
      "base_unit_decimal_places":4,"manufacturer_id":null,"manufacturer_name":null,"manufacturer_reference":null,
      "minimum_stock_quantity":0,"maximum_stock_quantity":null,"alert_threshold_quantity":null,
      "shelf_life_days":null,"storage_conditions":null,"safety_data_sheet_uri":null,
      "is_critical":false,"requires_special_storage":false,"is_active":true,
      "created_at_utc":"2026-01-01T00:00:00Z","created_by_user_id":null,
      "updated_at_utc":null,"updated_by_user_id":null
    }`
    const rawConversion = `{
      "product_unit_conversion_id":${conversionId},"unit_of_measure_id":9007199254741001,
      "unit_code":"BOX","unit_name":"Boîte","dimension_code":"COUNT",
      "base_units_per_unit":12345678901.23456789,"is_active":true
    }`
    const rawPackaging = `{
      "product_packaging_id":9007199254741003,"product_unit_conversion_id":${conversionId},
      "package_code":"CASE","name":"Caisse","barcode":null,"unit_of_measure_id":9007199254741001,
      "unit_code":"BOX","unit_name":"Boîte","base_units_per_unit":0.00000001,
      "is_preferred_purchase_package":true,"is_active":true
    }`
    const calls: { url: string; init?: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      if (url.endsWith(`/api/products/${productId}`)) return rawJson(rawProduct)
      if (url.endsWith('/api/products/9007199254740993/unit-conversions')) return rawJson(`[${rawConversion}]`)
      if (url.endsWith('/api/products/9007199254740993/packagings')) return rawJson(`[${rawPackaging}]`)
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'PUT') return rawJson(rawConversion)
      return new Response(null, { status: 500 })
    }))

    const product = await getProduct(productId)
    const conversions = await listProductUnitConversions(product.product.product_id)
    const packagings = await listProductPackagings(product.product.product_id)
    expect(product.product.product_id).toBe(productId)
    expect(conversions[0].product_unit_conversion_id).toBe(conversionId)
    expect(conversions[0].base_units_per_unit).toBe('12345678901.23456789')
    expect(packagings[0].product_packaging_id).toBe('9007199254741003')
    expect(packagings[0].base_units_per_unit).toBe('0.00000001')

    await updateProductUnitConversion(productId, conversionId, {
      unit_of_measure_id: conversions[0].unit_of_measure_id,
      base_units_per_unit: conversions[0].base_units_per_unit,
      is_active: conversions[0].is_active,
    }, admin.id)
    const body = String(calls.find(call => call.init?.method === 'PUT')?.init?.body)
    expect(body).toContain('"unit_of_measure_id":9007199254741001')
    expect(body).toContain('"base_units_per_unit":12345678901.23456789')
    expect(calls.some(call => call.url.includes('/api/products/9007199254740993/unit-conversions/9007199254740995'))).toBe(true)
  })

  it('valide decimal(19,8) et les limites sans Number ni arrondi', () => {
    expect(normalizeProductConversionFactor('99999999999.99999999')).toBe('99999999999.99999999')
    expect(normalizeProductConversionFactor('100000000000')).toBeNull()
    expect(normalizeProductConversionFactor('1.123456789')).toBeNull()
    expect(normalizeProductConversionFactor('1.230000000')).toBeNull()
    expect(normalizeProductConversionFactor('0')).toBeNull()
    expect(normalizeProductConversionFactor('0,00000001')).toBe('0.00000001')
    expect(normalizeProductConversionFactor('0001,23000000')).toBe('1.23000000')
    expect(compareProductConversionFactors('99999999999.99999999', '99999999999.99999998')).toBe(1)
  })

  it('ne renvoie pas automatiquement une mutation dont le résultat réseau est inconnu', async () => {
    let writes = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/Auth/me')) return json(admin)
      if (url.endsWith('/api/Auth/csrf')) return json({ token: 'csrf-token' })
      if (init?.method === 'PUT') {
        writes++
        throw new TypeError('network')
      }
      return new Response(null, { status: 500 })
    }))
    await expect(updateProductUnitConversion('1', '2', {
      unit_of_measure_id: '3',
      base_units_per_unit: '1.00000001',
      is_active: true,
    }, admin.id)).rejects.toMatchObject({ status: 0 })
    expect(writes).toBe(1)
  })

  it('signale un code stable quand le JSON de conversion ne contient pas un nombre lossless valide', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => rawJson(`[{
      "product_unit_conversion_id":1,"unit_of_measure_id":2,"unit_code":"BOX",
      "unit_name":"Boîte","dimension_code":"COUNT","base_units_per_unit":0,"is_active":true
    }]`)))
    await expect(listProductUnitConversions('1')).rejects.toBeInstanceOf(ApiError)
  })
})
