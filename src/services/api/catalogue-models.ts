import { isLosslessNumber, parse } from 'lossless-json'
import { ApiError } from './client'

export type ProductTypeReference = {
  product_type_code: string
  name: string
  description: string | null
  is_active: boolean
}

export type ProductCategoryReference = {
  product_category_id: string
  parent_category_id: string | null
  code: string
  name: string
  description: string | null
  is_active: boolean
}

export type UnitOfMeasureReference = {
  unit_of_measure_id: string
  code: string
  name: string
  dimension_code: string
  decimal_places: number
  is_active: boolean
}

export type ManufacturerReference = {
  manufacturer_id: string
  name: string
  country_code: string | null
  website: string | null
  is_active: boolean
}

export type ManufacturerFields = Pick<ManufacturerReference, 'name' | 'country_code' | 'website'>

export type Manufacturer = ManufacturerReference & {
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type ManufacturerVersion = { manufacturer: Manufacturer; etag: string | null }

export type SupplierFields = {
  supplier_code: string
  legal_name: string
  trade_name: string | null
  tax_identifier: string | null
  registration_identifier: string | null
  email: string | null
  phone: string | null
  website: string | null
  address_line: string | null
  city: string | null
  country_code: string | null
  payment_terms: string | null
}

export type Supplier = SupplierFields & {
  supplier_id: string
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type SupplierVersion = { supplier: Supplier; etag: string | null }
export type SuppliersPage = { items: Supplier[]; page: number; page_size: number; total_count: number }
export type SupplierContactFields = {
  name: string
  role: string | null
  email: string | null
  phone: string | null
  is_primary: boolean
}
export type SupplierContact = SupplierContactFields & {
  supplier_contact_id: string
  supplier_id: string
  is_active: boolean
}
export type SupplierContactPatch = Partial<SupplierContactFields & { is_active: boolean }>

export type SupplierProductFields = {
  supplier_product_code: string
  purchase_unit_of_measure_id: string
  product_packaging_id: string | null
  unit_price: string | null
  currency_code: string | null
  standard_lead_time_days: string | null
  minimum_order_quantity: string | null
  valid_from: string | null
  valid_to: string | null
}

export type SupplierProductCreateFields = SupplierProductFields & { product_id: string }

export type SupplierProduct = SupplierProductFields & {
  supplier_product_id: string
  supplier_id: string
  product_id: string
  product_code: string
  product_name: string
  purchase_unit_code: string
  purchase_unit_name: string
  packaging_code: string | null
  packaging_name: string | null
  is_preferred: boolean
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type SupplierProductVersion = { supplier_product: SupplierProduct; etag: string | null }
export type SupplierProductsPage = { items: SupplierProduct[]; page: number; page_size: number; total_count: number }

export type ProductReferences = {
  types: ProductTypeReference[]
  categories: ProductCategoryReference[]
  units: UnitOfMeasureReference[]
  manufacturers: ManufacturerReference[]
}

export type ProductFields = {
  product_code: string
  name: string
  description: string | null
  product_type_code: string
  product_category_id: string
  base_unit_of_measure_id: string
  manufacturer_id: string | null
  manufacturer_reference: string | null
  minimum_stock_quantity: string
  maximum_stock_quantity: string | null
  alert_threshold_quantity: string | null
  shelf_life_days: number | null
  storage_conditions: string | null
  safety_data_sheet_uri: string | null
  is_critical: boolean
  requires_special_storage: boolean
}

export type Product = ProductFields & {
  product_id: string
  product_type_name: string
  product_category_code: string
  product_category_name: string
  base_unit_code: string
  base_unit_name: string
  base_unit_decimal_places: number
  manufacturer_name: string | null
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type ProductsPage = {
  items: Product[]
  page: number
  page_size: number
  total_count: number
}

export type ProductVersion = { product: Product; etag: string | null }

export function productObject(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(500, code)
  return value as Record<string, unknown>
}

export function productString(value: unknown, code: string): string {
  if (typeof value !== 'string') throw new ApiError(500, code)
  return value
}

export function productNullableString(value: unknown, code: string): string | null {
  if (value !== null && typeof value !== 'string') throw new ApiError(500, code)
  return value
}

export function productBoolean(value: unknown, code: string): boolean {
  if (typeof value !== 'boolean') throw new ApiError(500, code)
  return value
}

export function productInteger(value: unknown, code: string): number {
  if (!isLosslessNumber(value) || !/^(0|[1-9]\d*)$/.test(value.toString())) throw new ApiError(500, code)
  const parsed = Number(value.toString())
  if (!Number.isSafeInteger(parsed)) throw new ApiError(500, code)
  return parsed
}

export function productId(value: unknown, code: string, nullable = false): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const text = value.toString()
  if (!/^[1-9]\d*$/.test(text) || text.length > 19 ||
      (text.length === 19 && text > '9223372036854775807')) throw new ApiError(500, code)
  return text
}

export function validBigintId(value: string): boolean {
  return /^[1-9]\d{0,18}$/.test(value) &&
    (value.length < 19 || value <= '9223372036854775807')
}

const PRODUCT_DECIMAL_LIMIT = '999999999999999.9999'

export function normalizeProductQuantity(input: string): string | null {
  const decimal = input.replace(',', '.')
  if (!/^\d+(?:\.\d{1,4})?$/.test(decimal)) return null
  const [whole, fraction = ''] = decimal.split('.')
  const normalizedWhole = whole.replace(/^0+(?=\d)/, '')
  const normalized = fraction ? `${normalizedWhole}.${fraction}` : normalizedWhole
  if (normalizedWhole.length > 15 || compareProductQuantities(normalized, PRODUCT_DECIMAL_LIMIT) > 0) return null
  return normalized
}

export function compareProductQuantities(left: string, right: string): number {
  const scaled = (value: string) => {
    const [whole, fraction = ''] = value.split('.')
    return BigInt(whole) * 10000n + BigInt((fraction + '0000').slice(0, 4))
  }
  const a = scaled(left)
  const b = scaled(right)
  return a < b ? -1 : a > b ? 1 : 0
}

export function productQuantity(value: unknown, code: string, nullable = false): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const normalized = normalizeProductQuantity(value.toString())
  if (normalized === null) throw new ApiError(500, code)
  return value.toString()
}

export function parseProductReference<T>(
  value: unknown, code: string, parseItem: (item: Record<string, unknown>) => T,
): T[] {
  if (!Array.isArray(value)) throw new ApiError(500, code)
  return value.map(item => parseItem(productObject(item, code)))
}

export function parseProductType(item: Record<string, unknown>): ProductTypeReference {
  const code = 'invalid_product_types'
  return {
    product_type_code: productString(item.product_type_code, code),
    name: productString(item.name, code),
    description: productNullableString(item.description, code),
    is_active: productBoolean(item.is_active, code),
  }
}

export function parseProductCategory(item: Record<string, unknown>): ProductCategoryReference {
  const code = 'invalid_product_categories'
  return {
    product_category_id: productId(item.product_category_id, code)!,
    parent_category_id: productId(item.parent_category_id, code, true),
    code: productString(item.code, code),
    name: productString(item.name, code),
    description: productNullableString(item.description, code),
    is_active: productBoolean(item.is_active, code),
  }
}

export function parseUnitOfMeasure(item: Record<string, unknown>): UnitOfMeasureReference {
  const code = 'invalid_units_of_measure'
  return {
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    code: productString(item.code, code),
    name: productString(item.name, code),
    dimension_code: productString(item.dimension_code, code),
    decimal_places: productInteger(item.decimal_places, code),
    is_active: productBoolean(item.is_active, code),
  }
}

export function parseManufacturer(item: Record<string, unknown>): ManufacturerReference {
  const code = 'invalid_manufacturers'
  return {
    manufacturer_id: productId(item.manufacturer_id, code)!,
    name: productString(item.name, code),
    country_code: productNullableString(item.country_code, code),
    website: productNullableString(item.website, code),
    is_active: productBoolean(item.is_active, code),
  }
}

function parseManufacturerDetail(value: unknown): Manufacturer {
  const code = 'invalid_manufacturer'
  const item = productObject(value, code)
  return {
    manufacturer_id: productId(item.manufacturer_id, code)!,
    name: productString(item.name, code),
    country_code: productNullableString(item.country_code, code),
    website: productNullableString(item.website, code),
    is_active: productBoolean(item.is_active, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productNullableString(item.created_by_user_id, code),
    updated_at_utc: productNullableString(item.updated_at_utc, code),
    updated_by_user_id: productNullableString(item.updated_by_user_id, code),
  }
}

export async function losslessJson(response: Response, code: string): Promise<unknown> {
  try {
    return parse(await response.text())
  } catch {
    throw new ApiError(500, code)
  }
}

export async function parseManufacturerVersion(response: Response): Promise<ManufacturerVersion> {
  const manufacturer = parseManufacturerDetail(await losslessJson(response, 'invalid_manufacturer'))
  const header = response.headers.get('ETag')
  return { manufacturer, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

export function parseSupplier(value: unknown): Supplier {
  const code = 'invalid_supplier'
  const item = productObject(value, code)
  return {
    supplier_id: productId(item.supplier_id, code)!,
    supplier_code: productString(item.supplier_code, code),
    legal_name: productString(item.legal_name, code),
    trade_name: productNullableString(item.trade_name, code),
    tax_identifier: productNullableString(item.tax_identifier, code),
    registration_identifier: productNullableString(item.registration_identifier, code),
    email: productNullableString(item.email, code),
    phone: productNullableString(item.phone, code),
    website: productNullableString(item.website, code),
    address_line: productNullableString(item.address_line, code),
    city: productNullableString(item.city, code),
    country_code: productNullableString(item.country_code, code),
    payment_terms: productNullableString(item.payment_terms, code),
    is_active: productBoolean(item.is_active, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productNullableString(item.created_by_user_id, code),
    updated_at_utc: productNullableString(item.updated_at_utc, code),
    updated_by_user_id: productNullableString(item.updated_by_user_id, code),
  }
}

export function parseSupplierContact(value: unknown): SupplierContact {
  const code = 'invalid_supplier_contacts'
  const item = productObject(value, code)
  return {
    supplier_contact_id: productId(item.supplier_contact_id, code)!,
    supplier_id: productId(item.supplier_id, code)!,
    name: productString(item.name, code),
    role: productNullableString(item.role, code),
    email: productNullableString(item.email, code),
    phone: productNullableString(item.phone, code),
    is_primary: productBoolean(item.is_primary, code),
    is_active: productBoolean(item.is_active, code),
  }
}

export function parseSupplierProduct(value: unknown): SupplierProduct {
  const code = 'invalid_supplier_products'
  const item = productObject(value, code)
  const unitPrice = productQuantity(item.unit_price, code, true)
  const currencyCode = productNullableString(item.currency_code, code)
  const minimumOrderQuantity = productQuantity(item.minimum_order_quantity, code, true)
  if ((unitPrice === null) !== (currencyCode === null) ||
      (currencyCode !== null && !/^[A-Z]{3}$/.test(currencyCode)) ||
      (minimumOrderQuantity !== null && compareProductQuantities(minimumOrderQuantity, '0') <= 0))
    throw new ApiError(500, code)
  return {
    supplier_product_id: productId(item.supplier_product_id, code)!,
    supplier_id: productId(item.supplier_id, code)!,
    product_id: productId(item.product_id, code)!,
    product_code: productString(item.product_code, code),
    product_name: productString(item.product_name, code),
    supplier_product_code: productString(item.supplier_product_code, code),
    purchase_unit_of_measure_id: productId(item.purchase_unit_of_measure_id, code)!,
    purchase_unit_code: productString(item.purchase_unit_code, code),
    purchase_unit_name: productString(item.purchase_unit_name, code),
    product_packaging_id: productId(item.product_packaging_id, code, true),
    packaging_code: productNullableString(item.packaging_code, code),
    packaging_name: productNullableString(item.packaging_name, code),
    unit_price: unitPrice,
    currency_code: currencyCode,
    standard_lead_time_days: item.standard_lead_time_days === null
      ? null
      : String(productInteger(item.standard_lead_time_days, code)),
    minimum_order_quantity: minimumOrderQuantity,
    valid_from: productNullableString(item.valid_from, code),
    valid_to: productNullableString(item.valid_to, code),
    is_preferred: productBoolean(item.is_preferred, code),
    is_active: productBoolean(item.is_active, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productNullableString(item.created_by_user_id, code),
    updated_at_utc: productNullableString(item.updated_at_utc, code),
    updated_by_user_id: productNullableString(item.updated_by_user_id, code),
  }
}

export async function parseSupplierVersion(response: Response): Promise<SupplierVersion> {
  const supplier = parseSupplier(await losslessJson(response, 'invalid_supplier'))
  const header = response.headers.get('ETag')
  return { supplier, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}
