import { LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, me } from './client'
import {
  type SupplierFields,
  type SupplierVersion,
  type SuppliersPage,
  type SupplierContactFields,
  type SupplierContact,
  type SupplierContactPatch,
  type SupplierProductFields,
  type SupplierProductCreateFields,
  type SupplierProductVersion,
  type SupplierProductsPage,
  productObject,
  productInteger,
  normalizeProductQuantity,
  compareProductQuantities,
  validBigintId,
  losslessJson,
  parseSupplier,
  parseSupplierContact,
  parseSupplierProduct,
  parseSupplierVersion,
} from './catalogue-models'

export async function listSuppliers(page: number, pageSize: number, search: string): Promise<SuppliersPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  const data = productObject(await losslessJson(await request('', {}, `suppliers?${query}`), 'invalid_suppliers'), 'invalid_suppliers')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_suppliers')
  return {
    items: data.items.map(parseSupplier),
    page: productInteger(data.page, 'invalid_suppliers'),
    page_size: productInteger(data.page_size, 'invalid_suppliers'),
    total_count: productInteger(data.total_count, 'invalid_suppliers'),
  }
}

export async function getSupplier(supplierId: string): Promise<SupplierVersion> {
  return parseSupplierVersion(await request(supplierId, {}, 'suppliers'))
}

async function assertSupplierAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
}

export async function createSupplier(fields: SupplierFields, userId: string): Promise<SupplierVersion> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    const token = await csrf()
    return parseSupplierVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'suppliers'))
  })
}

export async function updateSupplier(
  supplierId: string, fields: SupplierFields, etag: string, userId: string,
): Promise<SupplierVersion> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    const token = await csrf()
    return parseSupplierVersion(await request(supplierId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: JSON.stringify(fields),
    }, 'suppliers'))
  })
}

export async function listSupplierContacts(supplierId: string): Promise<SupplierContact[]> {
  const data = await losslessJson(await request(`${supplierId}/contacts`, {}, 'suppliers'), 'invalid_supplier_contacts')
  if (!Array.isArray(data)) throw new ApiError(500, 'invalid_supplier_contacts')
  return data.map(parseSupplierContact)
}

async function parseSupplierProductVersion(response: Response): Promise<SupplierProductVersion> {
  const supplierProduct = parseSupplierProduct(await losslessJson(response, 'invalid_supplier_products'))
  const header = response.headers.get('ETag')
  return {
    supplier_product: supplierProduct,
    etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null,
  }
}

export async function listSupplierProducts(
  supplierId: string, page: number, pageSize: number, search: string,
): Promise<SupplierProductsPage> {
  if (!validBigintId(supplierId)) throw new ApiError(400, 'invalid_supplier_id')
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  const data = productObject(await losslessJson(
    await request(`${supplierId}/products?${query}`, {}, 'suppliers'),
    'invalid_supplier_products'), 'invalid_supplier_products')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_supplier_products')
  return {
    items: data.items.map(parseSupplierProduct),
    page: productInteger(data.page, 'invalid_supplier_products'),
    page_size: productInteger(data.page_size, 'invalid_supplier_products'),
    total_count: productInteger(data.total_count, 'invalid_supplier_products'),
  }
}

export async function getSupplierProduct(
  supplierId: string, supplierProductId: string,
): Promise<SupplierProductVersion> {
  if (!validBigintId(supplierId) || !validBigintId(supplierProductId))
    throw new ApiError(400, 'invalid_supplier_product_id')
  return parseSupplierProductVersion(await request(
    `${supplierId}/products/${supplierProductId}`, {}, 'suppliers'))
}

function supplierProductWriteJson(fields: SupplierProductFields, productIdValue?: string): string {
  const price = fields.unit_price === null ? null : normalizeProductQuantity(fields.unit_price)
  const minimum = fields.minimum_order_quantity === null
    ? null
    : normalizeProductQuantity(fields.minimum_order_quantity)
  const leadTime = fields.standard_lead_time_days === null
    ? null
    : /^(0|[1-9]\d*)$/.test(fields.standard_lead_time_days)
      ? Number(fields.standard_lead_time_days)
      : Number.NaN
  if ((productIdValue !== undefined && !validBigintId(productIdValue)) ||
      !fields.supplier_product_code.trim() || fields.supplier_product_code.length > 100 ||
      fields.supplier_product_code.trim() !== fields.supplier_product_code ||
      !validBigintId(fields.purchase_unit_of_measure_id) ||
      (fields.product_packaging_id !== null && !validBigintId(fields.product_packaging_id)) ||
      (fields.unit_price !== null && (price === null || compareProductQuantities(price, '0') < 0)) ||
      (fields.minimum_order_quantity !== null && (minimum === null || compareProductQuantities(minimum, '0') <= 0)) ||
      (fields.unit_price === null) !== (fields.currency_code === null) ||
      (fields.currency_code !== null && !/^[A-Z]{3}$/.test(fields.currency_code)) ||
      (fields.standard_lead_time_days !== null &&
        (leadTime === null || !Number.isSafeInteger(leadTime) || leadTime < 0 || leadTime > 2147483647)) ||
      (fields.valid_from !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.valid_from)) ||
      (fields.valid_to !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fields.valid_to)) ||
      (fields.valid_from !== null && fields.valid_to !== null && fields.valid_from > fields.valid_to))
    throw new ApiError(400, 'invalid_supplier_product')

  const payload = {
    supplier_product_code: fields.supplier_product_code,
    purchase_unit_of_measure_id: new LosslessNumber(fields.purchase_unit_of_measure_id),
    product_packaging_id: fields.product_packaging_id === null
      ? null
      : new LosslessNumber(fields.product_packaging_id),
    unit_price: price === null ? null : new LosslessNumber(price),
    currency_code: fields.currency_code,
    standard_lead_time_days: leadTime,
    minimum_order_quantity: minimum === null ? null : new LosslessNumber(minimum),
    valid_from: fields.valid_from,
    valid_to: fields.valid_to,
    ...(productIdValue === undefined ? {} : { product_id: new LosslessNumber(productIdValue) }),
  }
  const body = stringify(payload)
  if (!body) throw new ApiError(500, 'invalid_supplier_product')
  return body
}

export async function createSupplierProduct(
  supplierId: string, fields: SupplierProductCreateFields, userId: string,
): Promise<SupplierProductVersion> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    if (!validBigintId(supplierId)) throw new ApiError(400, 'invalid_supplier_id')
    const token = await csrf()
    return parseSupplierProductVersion(await request(`${supplierId}/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: supplierProductWriteJson(fields, fields.product_id),
    }, 'suppliers'))
  })
}

export async function updateSupplierProduct(
  supplierId: string, supplierProductId: string, fields: SupplierProductFields, etag: string, userId: string,
): Promise<SupplierProductVersion> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    if (!validBigintId(supplierId) || !validBigintId(supplierProductId))
      throw new ApiError(400, 'invalid_supplier_product_id')
    const token = await csrf()
    return parseSupplierProductVersion(await request(`${supplierId}/products/${supplierProductId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: supplierProductWriteJson(fields),
    }, 'suppliers'))
  })
}

export async function createSupplierContact(
  supplierId: string, fields: SupplierContactFields, userId: string,
): Promise<SupplierContact> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    const token = await csrf()
    return parseSupplierContact(await losslessJson(await request(`${supplierId}/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'suppliers'), 'invalid_supplier_contacts'))
  })
}

export async function updateSupplierContact(
  supplierId: string, contactId: string, fields: SupplierContactPatch, userId: string,
): Promise<SupplierContact> {
  return withAuthLock(async () => {
    await assertSupplierAdmin(userId)
    const token = await csrf()
    return parseSupplierContact(await losslessJson(await request(`${supplierId}/contacts/${contactId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'suppliers'), 'invalid_supplier_contacts'))
  })
}
