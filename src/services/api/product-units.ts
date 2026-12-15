import { isLosslessNumber, LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, assertAdmin } from './client'
import {
  productObject,
  productString,
  productNullableString,
  productBoolean,
  productId,
  validBigintId,
  losslessJson,
} from './catalogue-models'

export type ProductUnitConversion = {
  product_unit_conversion_id: string
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
  dimension_code: string
  base_units_per_unit: string
  is_active: boolean
}

export type ProductUnitConversionCreateFields = {
  unit_of_measure_id: string
  base_units_per_unit: string
}

export type ProductUnitConversionUpdateFields = ProductUnitConversionCreateFields & {
  is_active: boolean
}

export type ProductPackaging = {
  product_packaging_id: string
  product_unit_conversion_id: string
  package_code: string
  name: string
  barcode: string | null
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
  base_units_per_unit: string
  is_preferred_purchase_package: boolean
  is_active: boolean
}

export type ProductPackagingCreateFields = {
  product_unit_conversion_id: string
  package_code: string
  name: string
  barcode: string | null
  is_preferred_purchase_package: boolean
}

export type ProductPackagingUpdateFields = ProductPackagingCreateFields & {
  is_active: boolean
}

const PRODUCT_CONVERSION_DECIMAL_LIMIT = '99999999999.99999999'

export function normalizeProductConversionFactor(input: string): string | null {
  const decimal = input.replace(',', '.')
  if (!/^\d+(?:\.\d{1,8})?$/.test(decimal)) return null
  const [whole, fraction = ''] = decimal.split('.')
  const normalizedWhole = whole.replace(/^0+(?=\d)/, '')
  const normalized = fraction ? `${normalizedWhole}.${fraction}` : normalizedWhole
  if (normalizedWhole.length > 11 ||
      compareProductConversionFactors(normalized, PRODUCT_CONVERSION_DECIMAL_LIMIT) > 0 ||
      /^0(?:\.0*)?$/.test(normalized)) return null
  return normalized
}

export function compareProductConversionFactors(left: string, right: string): number {
  const scaled = (value: string) => {
    const [whole, fraction = ''] = value.split('.')
    return BigInt(whole) * 100000000n + BigInt((fraction + '00000000').slice(0, 8))
  }
  const a = scaled(left)
  const b = scaled(right)
  return a < b ? -1 : a > b ? 1 : 0
}

function parseProductUnitConversion(value: unknown): ProductUnitConversion {
  const code = 'invalid_product_unit_conversion'
  const item = productObject(value, code)
  const factorValue = item.base_units_per_unit
  if (!isLosslessNumber(factorValue) || normalizeProductConversionFactor(factorValue.toString()) === null)
    throw new ApiError(500, code)
  return {
    product_unit_conversion_id: productId(item.product_unit_conversion_id, code)!,
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    unit_code: productString(item.unit_code, code),
    unit_name: productString(item.unit_name, code),
    dimension_code: productString(item.dimension_code, code),
    base_units_per_unit: factorValue.toString(),
    is_active: productBoolean(item.is_active, code),
  }
}

function parseProductPackaging(value: unknown): ProductPackaging {
  const code = 'invalid_product_packaging'
  const item = productObject(value, code)
  const factorValue = item.base_units_per_unit
  if (!isLosslessNumber(factorValue) || normalizeProductConversionFactor(factorValue.toString()) === null)
    throw new ApiError(500, code)
  return {
    product_packaging_id: productId(item.product_packaging_id, code)!,
    product_unit_conversion_id: productId(item.product_unit_conversion_id, code)!,
    package_code: productString(item.package_code, code),
    name: productString(item.name, code),
    barcode: productNullableString(item.barcode, code),
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    unit_code: productString(item.unit_code, code),
    unit_name: productString(item.unit_name, code),
    base_units_per_unit: factorValue.toString(),
    is_preferred_purchase_package: productBoolean(item.is_preferred_purchase_package, code),
    is_active: productBoolean(item.is_active, code),
  }
}

async function productUnitList<T>(
  productIdValue: string, path: string, code: string, parseItem: (item: unknown) => T,
): Promise<T[]> {
  const productIdIsValid = /^[1-9]\d{0,18}$/.test(productIdValue) &&
    (productIdValue.length < 19 || productIdValue <= '9223372036854775807')
  if (!productIdIsValid) throw new ApiError(400, 'invalid_product_id')
  const data = await losslessJson(await request(`${productIdValue}/${path}`, {}, 'products'), code)
  if (!Array.isArray(data)) throw new ApiError(500, code)
  return data.map(parseItem)
}

export function listProductUnitConversions(productIdValue: string): Promise<ProductUnitConversion[]> {
  return productUnitList(productIdValue, 'unit-conversions', 'invalid_product_unit_conversions', parseProductUnitConversion)
}

export function listProductPackagings(productIdValue: string): Promise<ProductPackaging[]> {
  return productUnitList(productIdValue, 'packagings', 'invalid_product_packagings', parseProductPackaging)
}

function productUnitWriteJson(payload: Record<string, unknown>, factor: string): string {
  const normalizedFactor = normalizeProductConversionFactor(factor)
  if (normalizedFactor === null) throw new ApiError(400, 'invalid_product_conversion_factor')
  const json = stringify({
    ...payload,
    base_units_per_unit: new LosslessNumber(normalizedFactor),
  })
  if (!json) throw new ApiError(500, 'invalid_product_unit_conversion')
  return json
}

export async function createProductUnitConversion(
  productIdValue: string, fields: ProductUnitConversionCreateFields, userId: string,
): Promise<ProductUnitConversion> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    if (!validBigintId(productIdValue) || !validBigintId(fields.unit_of_measure_id))
      throw new ApiError(400, 'invalid_product_unit_conversion')
    const token = await csrf()
    const body = productUnitWriteJson({
      unit_of_measure_id: new LosslessNumber(fields.unit_of_measure_id),
    }, fields.base_units_per_unit)
    return parseProductUnitConversion(await losslessJson(await request(`${productIdValue}/unit-conversions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body,
    }, 'products'), 'invalid_product_unit_conversion'))
  })
}

export async function updateProductUnitConversion(
  productIdValue: string, conversionId: string, fields: ProductUnitConversionUpdateFields, userId: string,
): Promise<ProductUnitConversion> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    if (!validBigintId(productIdValue) || !validBigintId(conversionId) || !validBigintId(fields.unit_of_measure_id))
      throw new ApiError(400, 'invalid_product_unit_conversion')
    const token = await csrf()
    const body = productUnitWriteJson({
      unit_of_measure_id: new LosslessNumber(fields.unit_of_measure_id),
      is_active: fields.is_active,
    }, fields.base_units_per_unit)
    return parseProductUnitConversion(await losslessJson(await request(
      `${productIdValue}/unit-conversions/${conversionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
        body,
      }, 'products'), 'invalid_product_unit_conversion'))
  })
}

function productPackagingWriteJson<T extends ProductPackagingCreateFields>(
  fields: T, isActive?: boolean,
): string {
  if (!validBigintId(fields.product_unit_conversion_id) ||
      !fields.package_code.trim() || fields.package_code.length > 40 ||
      !fields.name.trim() || fields.name.length > 120 ||
      (fields.barcode !== null && fields.barcode.length > 80) ||
      (isActive === false && fields.is_preferred_purchase_package))
    throw new ApiError(400, 'invalid_product_packaging')
  const json = stringify({
    product_unit_conversion_id: new LosslessNumber(fields.product_unit_conversion_id),
    package_code: fields.package_code,
    name: fields.name,
    barcode: fields.barcode,
    is_preferred_purchase_package: fields.is_preferred_purchase_package,
    ...(isActive === undefined ? {} : { is_active: isActive }),
  })
  if (!json) throw new ApiError(500, 'invalid_product_packaging')
  return json
}

export async function createProductPackaging(
  productIdValue: string, fields: ProductPackagingCreateFields, userId: string,
): Promise<ProductPackaging> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    if (!validBigintId(productIdValue)) throw new ApiError(400, 'invalid_product_id')
    const token = await csrf()
    return parseProductPackaging(await losslessJson(await request(`${productIdValue}/packagings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: productPackagingWriteJson(fields),
    }, 'products'), 'invalid_product_packaging'))
  })
}

export async function updateProductPackaging(
  productIdValue: string, packagingId: string, fields: ProductPackagingUpdateFields, userId: string,
): Promise<ProductPackaging> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    if (!validBigintId(productIdValue) || !validBigintId(packagingId))
      throw new ApiError(400, 'invalid_product_packaging')
    const token = await csrf()
    return parseProductPackaging(await losslessJson(await request(
      `${productIdValue}/packagings/${packagingId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
        body: productPackagingWriteJson(fields, fields.is_active),
      }, 'products'), 'invalid_product_packaging'))
  })
}
