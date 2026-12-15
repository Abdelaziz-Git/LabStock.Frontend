import { LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, me, assertAdmin } from './client'
import {
  type ManufacturerReference,
  type ManufacturerFields,
  type ManufacturerVersion,
  type ProductReferences,
  type ProductFields,
  type Product,
  type ProductsPage,
  type ProductVersion,
  productObject,
  productString,
  productNullableString,
  productBoolean,
  productInteger,
  productId,
  normalizeProductQuantity,
  compareProductQuantities,
  productQuantity,
  parseProductReference,
  parseProductType,
  parseProductCategory,
  parseUnitOfMeasure,
  parseManufacturer,
  losslessJson,
  parseManufacturerVersion,
} from './catalogue-models'

function parseProduct(value: unknown): Product {
  const code = 'invalid_product'
  const item = productObject(value, code)
  const productIdValue = productId(item.product_id, code)!
  const categoryId = productId(item.product_category_id, code)!
  const unitId = productId(item.base_unit_of_measure_id, code)!
  const manufacturerId = productId(item.manufacturer_id, code, true)
  const shelfLife = item.shelf_life_days === null ? null : productInteger(item.shelf_life_days, code)
  return {
    product_id: productIdValue,
    product_code: productString(item.product_code, code),
    name: productString(item.name, code),
    description: productNullableString(item.description, code),
    product_type_code: productString(item.product_type_code, code),
    product_type_name: productString(item.product_type_name, code),
    product_category_id: categoryId,
    product_category_code: productString(item.product_category_code, code),
    product_category_name: productString(item.product_category_name, code),
    base_unit_of_measure_id: unitId,
    base_unit_code: productString(item.base_unit_code, code),
    base_unit_name: productString(item.base_unit_name, code),
    base_unit_decimal_places: productInteger(item.base_unit_decimal_places, code),
    manufacturer_id: manufacturerId,
    manufacturer_name: productNullableString(item.manufacturer_name, code),
    manufacturer_reference: productNullableString(item.manufacturer_reference, code),
    minimum_stock_quantity: productQuantity(item.minimum_stock_quantity, code)!,
    maximum_stock_quantity: productQuantity(item.maximum_stock_quantity, code, true),
    alert_threshold_quantity: productQuantity(item.alert_threshold_quantity, code, true),
    shelf_life_days: shelfLife,
    storage_conditions: productNullableString(item.storage_conditions, code),
    safety_data_sheet_uri: productNullableString(item.safety_data_sheet_uri, code),
    is_critical: productBoolean(item.is_critical, code),
    requires_special_storage: productBoolean(item.requires_special_storage, code),
    is_active: productBoolean(item.is_active, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productNullableString(item.created_by_user_id, code),
    updated_at_utc: productNullableString(item.updated_at_utc, code),
    updated_by_user_id: productNullableString(item.updated_by_user_id, code),
  }
}

async function parseProductVersion(response: Response): Promise<ProductVersion> {
  const product = parseProduct(await losslessJson(response, 'invalid_product'))
  const header = response.headers.get('ETag')
  return { product, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

export async function listProductReferences(): Promise<ProductReferences> {
  const paths = ['product-types', 'product-categories', 'units-of-measure', 'manufacturers']
  const responses = await Promise.all(paths.map(path => request('', {}, path)))
  const values = await Promise.all(responses.map((response, index) =>
    losslessJson(response, `invalid_${paths[index].replaceAll('-', '_')}`)))
  return {
    types: parseProductReference(values[0], 'invalid_product_types', parseProductType),
    categories: parseProductReference(values[1], 'invalid_product_categories', parseProductCategory),
    units: parseProductReference(values[2], 'invalid_units_of_measure', parseUnitOfMeasure),
    manufacturers: parseProductReference(values[3], 'invalid_manufacturers', parseManufacturer),
  }
}

export async function listManufacturers(): Promise<ManufacturerReference[]> {
  const data = await losslessJson(await request('', {}, 'manufacturers'), 'invalid_manufacturers')
  return parseProductReference(data, 'invalid_manufacturers', parseManufacturer)
}

export async function getManufacturer(manufacturerId: string): Promise<ManufacturerVersion> {
  return parseManufacturerVersion(await request(manufacturerId, {}, 'manufacturers'))
}

async function assertManufacturerAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
}

export async function createManufacturer(fields: ManufacturerFields, userId: string): Promise<ManufacturerVersion> {
  return withAuthLock(async () => {
    await assertManufacturerAdmin(userId)
    const token = await csrf()
    return parseManufacturerVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'manufacturers'))
  })
}

export async function updateManufacturer(
  manufacturerId: string, fields: ManufacturerFields, etag: string, userId: string,
): Promise<ManufacturerVersion> {
  return withAuthLock(async () => {
    await assertManufacturerAdmin(userId)
    const token = await csrf()
    return parseManufacturerVersion(await request(manufacturerId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: JSON.stringify(fields),
    }, 'manufacturers'))
  })
}

export async function listProducts(
  page: number, pageSize: number, filters: { search: string; productTypeCode: string; productCategoryId: string; isActive: string },
): Promise<ProductsPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search: filters.search })
  if (filters.productTypeCode) query.set('productTypeCode', filters.productTypeCode)
  if (filters.productCategoryId) query.set('productCategoryId', filters.productCategoryId)
  if (filters.isActive) query.set('isActive', filters.isActive)
  const data = productObject(await losslessJson(await request('', {}, `products?${query}`), 'invalid_products'), 'invalid_products')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_products')
  const pageNumber = productInteger(data.page, 'invalid_products')
  const pageSizeValue = productInteger(data.page_size, 'invalid_products')
  const totalCount = productInteger(data.total_count, 'invalid_products')
  return { items: data.items.map(parseProduct), page: pageNumber, page_size: pageSizeValue, total_count: totalCount }
}

export async function getProduct(productId: string): Promise<ProductVersion> {
  return parseProductVersion(await request(productId, {}, 'products'))
}

function productWriteJson(fields: ProductFields): string {
  const validId = (value: string) => /^[1-9]\d{0,18}$/.test(value) &&
    (value.length < 19 || value <= '9223372036854775807')
  const normalizedMinimum = normalizeProductQuantity(fields.minimum_stock_quantity)
  const normalizedMaximum = fields.maximum_stock_quantity === null ? null : normalizeProductQuantity(fields.maximum_stock_quantity)
  const normalizedAlert = fields.alert_threshold_quantity === null ? null : normalizeProductQuantity(fields.alert_threshold_quantity)
  if (normalizedMinimum === null || (fields.maximum_stock_quantity !== null && normalizedMaximum === null) ||
      (fields.alert_threshold_quantity !== null && normalizedAlert === null) ||
      (normalizedMaximum !== null && compareProductQuantities(normalizedMaximum, normalizedMinimum) < 0) ||
      !validId(fields.product_category_id) || !validId(fields.base_unit_of_measure_id) ||
      (fields.manufacturer_id !== null && !validId(fields.manufacturer_id))) {
    throw new ApiError(400, 'invalid_product_quantity')
  }
  const payload = {
    ...fields,
    product_category_id: new LosslessNumber(fields.product_category_id),
    base_unit_of_measure_id: new LosslessNumber(fields.base_unit_of_measure_id),
    manufacturer_id: fields.manufacturer_id === null ? null : new LosslessNumber(fields.manufacturer_id),
    minimum_stock_quantity: new LosslessNumber(normalizedMinimum),
    maximum_stock_quantity: normalizedMaximum === null ? null : new LosslessNumber(normalizedMaximum),
    alert_threshold_quantity: normalizedAlert === null ? null : new LosslessNumber(normalizedAlert),
  }
  const json = stringify(payload)
  if (!json) throw new ApiError(500, 'invalid_product')
  return json
}

export async function createProduct(fields: ProductFields, userId: string): Promise<ProductVersion> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    const token = await csrf()
    return parseProductVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: productWriteJson(fields),
    }, 'products'))
  })
}

export async function updateProduct(
  productId: string, fields: ProductFields, etag: string, userId: string,
): Promise<ProductVersion> {
  return withAuthLock(async () => {
    await assertAdmin(userId)
    const token = await csrf()
    return parseProductVersion(await request(productId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: productWriteJson(fields),
    }, 'products'))
  })
}
