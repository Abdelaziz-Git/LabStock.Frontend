import { isLosslessNumber, LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, assertAdmin } from './client'
import {
  productObject,
  productString,
  productNullableString,
  productBoolean,
  productInteger,
  productId,
  losslessJson,
} from './catalogue-models'

export type ProductCompositionLineWrite = {
  component_product_id: string
  quantity: string
  unit_of_measure_id: string
}

export type ProductCompositionLine = ProductCompositionLineWrite & {
  product_code: string
  product_name: string
  unit_code: string
  unit_name: string
}

export type ProductCompositionVersionSummary = {
  version_number: number
  status_code: 'Draft' | 'Published'
  is_current: boolean
  created_at_utc: string
  created_by_user_id: string
  updated_at_utc: string | null
  updated_by_user_id: string | null
  published_at_utc: string | null
  published_by_user_id: string | null
}

export type ProductCompositionCatalog = {
  product_id: string
  current_version_number: number | null
  versions: ProductCompositionVersionSummary[]
}

export type ProductCompositionVersion = ProductCompositionVersionSummary & {
  product_id: string
  lines: ProductCompositionLine[]
}

export type ProductCompositionVersionWithEtag = {
  version: ProductCompositionVersion
  etag: string | null
}

const PRODUCT_COMPOSITION_QUANTITY_LIMIT = '99999999999.99999999'

export function normalizeProductCompositionQuantity(input: string): string | null {
  const decimal = input.replace(',', '.')
  if (!/^\d+(?:\.\d{1,8})?$/.test(decimal)) return null
  const [whole, fraction = ''] = decimal.split('.')
  const normalizedWhole = whole.replace(/^0+(?=\d)/, '')
  const normalized = fraction ? `${normalizedWhole}.${fraction}` : normalizedWhole
  const scaled = (value: string) => {
    const [integer, fractional = ''] = value.split('.')
    return BigInt(integer) * 100000000n + BigInt((fractional + '00000000').slice(0, 8))
  }
  if (normalizedWhole.length > 11 || scaled(normalized) <= 0n ||
      scaled(normalized) > scaled(PRODUCT_COMPOSITION_QUANTITY_LIMIT)) return null
  return normalized
}

function compositionId(value: string): LosslessNumber {
  if (!/^[1-9]\d{0,18}$/.test(value) ||
      (value.length === 19 && value > '9223372036854775807')) throw new ApiError(400, 'invalid_composition')
  return new LosslessNumber(value)
}

function parseProductCompositionSummary(value: unknown): ProductCompositionVersionSummary {
  const code = 'invalid_product_compositions'
  const item = productObject(value, code)
  const status = productString(item.status_code, code)
  if (status !== 'Draft' && status !== 'Published') throw new ApiError(500, code)
  return {
    version_number: productInteger(item.version_number, code),
    status_code: status,
    is_current: productBoolean(item.is_current, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productString(item.created_by_user_id, code),
    updated_at_utc: productNullableString(item.updated_at_utc, code),
    updated_by_user_id: productNullableString(item.updated_by_user_id, code),
    published_at_utc: productNullableString(item.published_at_utc, code),
    published_by_user_id: productNullableString(item.published_by_user_id, code),
  }
}

function parseProductCompositionCatalog(value: unknown): ProductCompositionCatalog {
  const code = 'invalid_product_compositions'
  const item = productObject(value, code)
  if (!Array.isArray(item.versions)) throw new ApiError(500, code)
  const currentVersion = item.current_version_number === null
    ? null
    : productInteger(item.current_version_number, code)
  return {
    product_id: productId(item.product_id, code)!,
    current_version_number: currentVersion,
    versions: item.versions.map(parseProductCompositionSummary),
  }
}

function parseProductCompositionVersion(value: unknown): ProductCompositionVersion {
  const code = 'invalid_product_composition'
  const item = productObject(value, code)
  if (!Array.isArray(item.lines)) throw new ApiError(500, code)
  const summary = parseProductCompositionSummary(item)
  return {
    ...summary,
    product_id: productId(item.product_id, code)!,
    lines: item.lines.map(lineValue => {
      const line = productObject(lineValue, code)
      const quantity = line.quantity
      if (!isLosslessNumber(quantity) ||
          normalizeProductCompositionQuantity(quantity.toString()) === null)
        throw new ApiError(500, code)
      return {
        component_product_id: productId(line.component_product_id, code)!,
        product_code: productString(line.product_code, code),
        product_name: productString(line.product_name, code),
        quantity: quantity.toString(),
        unit_of_measure_id: productId(line.unit_of_measure_id, code)!,
        unit_code: productString(line.unit_code, code),
        unit_name: productString(line.unit_name, code),
      }
    }),
  }
}

async function parseProductCompositionVersionResponse(response: Response): Promise<ProductCompositionVersionWithEtag> {
  const version = parseProductCompositionVersion(await losslessJson(response, 'invalid_product_composition'))
  const header = response.headers.get('ETag')
  return { version, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

function productCompositionWriteJson(lines: ProductCompositionLineWrite[]): string {
  if (lines.length < 1 || lines.length > 100) throw new ApiError(400, 'invalid_composition')
  const normalized = lines.map(line => {
    const quantity = normalizeProductCompositionQuantity(line.quantity)
    if (quantity === null) throw new ApiError(400, 'invalid_composition_quantity')
    return {
      component_product_id: compositionId(line.component_product_id),
      quantity: new LosslessNumber(quantity),
      unit_of_measure_id: compositionId(line.unit_of_measure_id),
    }
  })
  const json = stringify({ lines: normalized })
  if (!json) throw new ApiError(500, 'invalid_product_composition')
  return json
}

export async function listProductCompositions(productId: string): Promise<ProductCompositionCatalog> {
  const id = compositionId(productId).toString()
  return parseProductCompositionCatalog(await losslessJson(
    await request(`${id}/composition`, {}, 'products'), 'invalid_product_compositions'))
}

export async function getProductCompositionVersion(
  productId: string, versionNumber: number,
): Promise<ProductCompositionVersionWithEtag> {
  if (!Number.isSafeInteger(versionNumber) || versionNumber <= 0) throw new ApiError(400, 'invalid_composition_version')
  const id = compositionId(productId).toString()
  return parseProductCompositionVersionResponse(await request(
    `${id}/composition/${versionNumber}`, {}, 'products'))
}

export async function createProductCompositionDraft(
  productId: string, lines: ProductCompositionLineWrite[], userId: string,
): Promise<ProductCompositionVersionWithEtag> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    const token = await csrf()
    const id = compositionId(productId).toString()
    return parseProductCompositionVersionResponse(await request(`${id}/composition`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: productCompositionWriteJson(lines),
    }, 'products'))
  })
}

export async function updateProductCompositionDraft(
  productId: string, versionNumber: number, lines: ProductCompositionLineWrite[], etag: string, userId: string,
): Promise<ProductCompositionVersionWithEtag> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    const token = await csrf()
    const id = compositionId(productId).toString()
    if (!Number.isSafeInteger(versionNumber) || versionNumber <= 0) throw new ApiError(400, 'invalid_composition_version')
    return parseProductCompositionVersionResponse(await request(`${id}/composition/${versionNumber}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: productCompositionWriteJson(lines),
    }, 'products'))
  })
}

export async function publishProductComposition(
  productId: string, versionNumber: number, etag: string, userId: string,
): Promise<ProductCompositionVersionWithEtag> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    const token = await csrf()
    const id = compositionId(productId).toString()
    if (!Number.isSafeInteger(versionNumber) || versionNumber <= 0) throw new ApiError(400, 'invalid_composition_version')
    return parseProductCompositionVersionResponse(await request(
      `${id}/composition/${versionNumber}/publish`, {
        method: 'POST',
        headers: { 'X-CSRF-TOKEN': token, 'If-Match': etag },
      }, 'products'))
  })
}
