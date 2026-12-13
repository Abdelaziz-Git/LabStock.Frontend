import { isLosslessNumber, LosslessNumber, parse, stringify } from 'lossless-json'

export type User = {
  id: string
  email: string
  name: string
  role: string
  password_change_required: boolean
}

export class ApiError extends Error {
  status: number
  code: string
  detail: string
  errors: Record<string, string[]>
  blockingIssues: PurchaseOrderReadinessIssue[]
  constructor(
    status: number, code = '', detail = '', errors: Record<string, string[]> = {},
    blockingIssues: PurchaseOrderReadinessIssue[] = [],
  ) {
    super('La requête a échoué')
    this.status = status
    this.code = code
    this.detail = detail
    this.errors = errors
    this.blockingIssues = blockingIssues
  }
}

const lockName = 'labstock-auth'
let refreshInFlight: Promise<User> | undefined

function apiOrigin(): string {
  let url: URL
  try {
    url = new URL(import.meta.env.VITE_API_URL || 'https://localhost:7120')
  } catch {
    throw new ApiError(0, 'api_configuration')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new ApiError(0, 'api_configuration')
  }
  return url.origin
}

async function request(path: string, init: RequestInit = {}, scope = 'Auth'): Promise<Response> {
  let response: Response
  const origin = apiOrigin()
  try {
    response = await fetch(`${origin}/api/${scope}${path ? `/${path}` : ''}`, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
    })
  } catch {
    throw new ApiError(0)
  }
  if (!response.ok) {
    let problem: {
      code?: string
      detail?: string
      errors?: Record<string, string[]>
      blocking_issues?: unknown
    } = {}
    if (response.headers.get('content-type')?.includes('json')) {
      try {
        problem = await response.json()
      } catch {
        // An invalid error body is still an HTTP error.
      }
    }
    const blockingIssues = Array.isArray(problem.blocking_issues)
      ? problem.blocking_issues.flatMap(value =>
        typeof value === 'object' && value !== null &&
          'code' in value && typeof value.code === 'string' &&
          'message' in value && typeof value.message === 'string'
          ? [{ code: value.code, message: value.message }]
          : [])
      : []
    throw new ApiError(response.status, problem.code, problem.detail, problem.errors, blockingIssues)
  }
  return response
}

async function csrf(): Promise<string> {
  const response = await request('csrf')
  const data: unknown = await response.json()
  if (typeof data !== 'object' || data === null || !('token' in data) || typeof data.token !== 'string' || !data.token) {
    throw new ApiError(500)
  }
  return data.token
}

async function post(path: string, body?: object): Promise<Response> {
  const token = await csrf()
  return request(path, {
    method: 'POST',
    headers: { 'X-CSRF-TOKEN': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
}

async function withAuthLock<T>(callback: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(lockName, callback)
  return callback()
}

export async function me(): Promise<User> {
  const data: unknown = await (await request('me')).json()
  if (typeof data !== 'object' || data === null ||
    !('id' in data) || typeof data.id !== 'string' ||
    !('email' in data) || typeof data.email !== 'string' ||
    !('name' in data) || typeof data.name !== 'string' ||
    !('role' in data) || (data.role !== 'Admin' && data.role !== 'User') ||
    !('password_change_required' in data) || typeof data.password_change_required !== 'boolean') {
    throw new ApiError(500)
  }
  return { id: data.id, email: data.email, name: data.name, role: data.role, password_change_required: data.password_change_required }
}

export async function session(allowRefresh = true): Promise<User> {
  try {
    return await me()
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401 || !allowRefresh) throw error
  }
  if (!navigator.locks) throw new ApiError(401, 'coordination_unavailable')
  if (!refreshInFlight) {
    refreshInFlight = navigator.locks.request(lockName, async () => {
      try {
        return await me()
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error
      }
      await post('refresh')
      return me()
    }).finally(() => { refreshInFlight = undefined })
  }
  return refreshInFlight
}

export function login(email: string, password: string): Promise<User> {
  return withAuthLock(async () => {
    await post('login', { email, password })
    return me()
  })
}

export function logout(): Promise<Response> {
  return withAuthLock(() => post('logout'))
}

export function changePassword(currentPassword: string, newPassword: string): Promise<Response> {
  return withAuthLock(() => post('change-password', { current_password: currentPassword, new_password: newPassword }))
}

export function passwordValid(password: string): boolean {
  return password.length >= 8 && /\S/u.test(password) && new TextEncoder().encode(password).length <= 72
}

export type LaboratoryFields = {
  code: string
  name: string
  institution_code: string | null
  institution_name: string | null
  time_zone_id: string
  address_line: string | null
  city: string | null
  country_code: string | null
}

export type LaboratoryProfile = LaboratoryFields & {
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type LaboratoryVersion = { profile: LaboratoryProfile; etag: string | null }

async function laboratoryVersion(response: Response): Promise<LaboratoryVersion> {
  const data: unknown = await response.json()
  if (typeof data !== 'object' || data === null) throw new ApiError(500, 'invalid_profile')
  const p = data as Record<string, unknown>
  const required = ['code', 'name', 'time_zone_id', 'created_at_utc']
  const optional = ['institution_code', 'institution_name', 'address_line', 'city', 'country_code', 'created_by_user_id', 'updated_at_utc', 'updated_by_user_id']
  if (required.some(key => typeof p[key] !== 'string') ||
      optional.some(key => p[key] !== null && typeof p[key] !== 'string') ||
      typeof p.is_active !== 'boolean') throw new ApiError(500, 'invalid_profile')
  const etag = response.headers.get('ETag')
  return { profile: data as LaboratoryProfile, etag: etag && /^"[A-Za-z0-9+/]{11}="$/.test(etag) ? etag : null }
}

export async function getLaboratory(): Promise<LaboratoryVersion> {
  return laboratoryVersion(await request('', {}, 'laboratory'))
}

export async function updateLaboratory(fields: LaboratoryFields, etag: string, userId: string): Promise<LaboratoryVersion> {
  return withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    const response = await request('', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: JSON.stringify(fields),
    }, 'laboratory')
    return laboratoryVersion(response)
  })
}

export type WarehouseFields = { code: string; name: string }

export type Warehouse = WarehouseFields & {
  warehouse_id: number
  laboratory_id: number | null
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type WarehouseVersion = { warehouse: Warehouse; etag: string | null }

export type WarehousesPage = {
  items: Warehouse[]
  page: number
  page_size: number
  total_count: number
}

function parseWarehouse(data: unknown): Warehouse {
  if (typeof data !== 'object' || data === null) throw new ApiError(500, 'invalid_warehouse')
  const item = data as Record<string, unknown>
  const warehouseId = item.warehouse_id
  const laboratoryId = item.laboratory_id
  const code = item.code
  const name = item.name
  const isActive = item.is_active
  const createdAt = item.created_at_utc
  const createdBy = item.created_by_user_id
  const updatedAt = item.updated_at_utc
  const updatedBy = item.updated_by_user_id
  if (typeof warehouseId !== 'number' || !Number.isSafeInteger(warehouseId) ||
      (laboratoryId !== null && (typeof laboratoryId !== 'number' || !Number.isSafeInteger(laboratoryId))) ||
      typeof code !== 'string' || typeof name !== 'string' ||
      typeof isActive !== 'boolean' || typeof createdAt !== 'string' ||
      (createdBy !== null && typeof createdBy !== 'string') ||
      (updatedAt !== null && typeof updatedAt !== 'string') ||
      (updatedBy !== null && typeof updatedBy !== 'string')) {
    throw new ApiError(500, 'invalid_warehouse')
  }
  return {
    warehouse_id: warehouseId,
    laboratory_id: laboratoryId,
    code,
    name,
    is_active: isActive,
    created_at_utc: createdAt,
    created_by_user_id: createdBy,
    updated_at_utc: updatedAt,
    updated_by_user_id: updatedBy,
  }
}

async function warehouseVersion(response: Response): Promise<WarehouseVersion> {
  const warehouse = parseWarehouse(await response.json())
  const header = response.headers.get('ETag')
  return { warehouse, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

export async function listWarehouses(page: number, pageSize: number, search: string): Promise<WarehousesPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  const data: unknown = await (await request('', {}, `warehouses?${query}`)).json()
  if (typeof data !== 'object' || data === null) throw new ApiError(500, 'invalid_warehouses')
  const pageData = data as Record<string, unknown>
  const items = pageData.items
  const currentPage = pageData.page
  const currentPageSize = pageData.page_size
  const totalCount = pageData.total_count
  if (!Array.isArray(items) ||
      typeof currentPage !== 'number' || !Number.isInteger(currentPage) ||
      typeof currentPageSize !== 'number' || !Number.isInteger(currentPageSize) ||
      typeof totalCount !== 'number' || !Number.isInteger(totalCount)) {
    throw new ApiError(500, 'invalid_warehouses')
  }
  return {
    items: items.map(parseWarehouse),
    page: currentPage,
    page_size: currentPageSize,
    total_count: totalCount,
  }
}

export async function getWarehouse(warehouseId: number): Promise<WarehouseVersion> {
  return warehouseVersion(await request(String(warehouseId), {}, 'warehouses'))
}

export async function createWarehouse(fields: WarehouseFields, userId: string): Promise<WarehouseVersion> {
  return withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    return warehouseVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'warehouses'))
  })
}

export async function updateWarehouse(warehouseId: number, fields: WarehouseFields, etag: string, userId: string): Promise<WarehouseVersion> {
  return withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    return warehouseVersion(await request(String(warehouseId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: JSON.stringify(fields),
    }, 'warehouses'))
  })
}

export type StorageType = {
  storage_type_code: string
  name: string
  description: string | null
  requires_temperature_monitoring: boolean
  is_active: boolean
}

export type StorageTypesPage = {
  items: StorageType[]
  page: number
  page_size: number
  total_count: number
}

export type StorageLocationFields = {
  storage_type_code: string
  code: string
  name: string
  zone: string | null
  temperature_minimum_c: number | null
  temperature_maximum_c: number | null
}

export type StorageLocation = StorageLocationFields & {
  storage_location_id: number
  warehouse_id: number
  is_active: boolean
  created_at_utc: string
  created_by_user_id: string | null
  updated_at_utc: string | null
  updated_by_user_id: string | null
}

export type StorageLocationVersion = { location: StorageLocation; etag: string | null }

export type StorageLocationsPage = {
  items: StorageLocation[]
  page: number
  page_size: number
  total_count: number
}

function parsePage<T>(data: unknown, parseItem: (item: unknown) => T, code: string): {
  items: T[]; page: number; page_size: number; total_count: number
} {
  if (typeof data !== 'object' || data === null) throw new ApiError(500, code)
  const pageData = data as Record<string, unknown>
  if (!Array.isArray(pageData.items) ||
      typeof pageData.page !== 'number' || !Number.isInteger(pageData.page) ||
      typeof pageData.page_size !== 'number' || !Number.isInteger(pageData.page_size) ||
      typeof pageData.total_count !== 'number' || !Number.isInteger(pageData.total_count)) {
    throw new ApiError(500, code)
  }
  return {
    items: pageData.items.map(parseItem),
    page: pageData.page,
    page_size: pageData.page_size,
    total_count: pageData.total_count,
  }
}

function parseStorageType(data: unknown): StorageType {
  if (typeof data !== 'object' || data === null) throw new ApiError(500, 'invalid_storage_type')
  const item = data as Record<string, unknown>
  if (typeof item.storage_type_code !== 'string' || typeof item.name !== 'string' ||
      (item.description !== null && typeof item.description !== 'string') ||
      typeof item.requires_temperature_monitoring !== 'boolean' || typeof item.is_active !== 'boolean') {
    throw new ApiError(500, 'invalid_storage_type')
  }
  return {
    storage_type_code: item.storage_type_code,
    name: item.name,
    description: item.description,
    requires_temperature_monitoring: item.requires_temperature_monitoring,
    is_active: item.is_active,
  }
}

function parseStorageLocation(data: unknown): StorageLocation {
  if (typeof data !== 'object' || data === null) throw new ApiError(500, 'invalid_storage_location')
  const item = data as Record<string, unknown>
  if (typeof item.storage_location_id !== 'number' || !Number.isSafeInteger(item.storage_location_id) ||
      typeof item.warehouse_id !== 'number' || !Number.isSafeInteger(item.warehouse_id) ||
      typeof item.storage_type_code !== 'string' || typeof item.code !== 'string' || typeof item.name !== 'string' ||
      (item.zone !== null && typeof item.zone !== 'string') ||
      (item.temperature_minimum_c !== null && typeof item.temperature_minimum_c !== 'number') ||
      (item.temperature_maximum_c !== null && typeof item.temperature_maximum_c !== 'number') ||
      typeof item.is_active !== 'boolean' || typeof item.created_at_utc !== 'string' ||
      (item.created_by_user_id !== null && typeof item.created_by_user_id !== 'string') ||
      (item.updated_at_utc !== null && typeof item.updated_at_utc !== 'string') ||
      (item.updated_by_user_id !== null && typeof item.updated_by_user_id !== 'string')) {
    throw new ApiError(500, 'invalid_storage_location')
  }
  return {
    storage_location_id: item.storage_location_id,
    warehouse_id: item.warehouse_id,
    storage_type_code: item.storage_type_code,
    code: item.code,
    name: item.name,
    zone: item.zone,
    temperature_minimum_c: item.temperature_minimum_c,
    temperature_maximum_c: item.temperature_maximum_c,
    is_active: item.is_active,
    created_at_utc: item.created_at_utc,
    created_by_user_id: item.created_by_user_id,
    updated_at_utc: item.updated_at_utc,
    updated_by_user_id: item.updated_by_user_id,
  }
}

async function storageLocationVersion(response: Response): Promise<StorageLocationVersion> {
  const location = parseStorageLocation(await response.json())
  const header = response.headers.get('ETag')
  return { location, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

export async function listStorageTypes(page: number, pageSize: number, search = ''): Promise<StorageTypesPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  const data: unknown = await (await request('', {}, `storage-types?${query}`)).json()
  return parsePage(data, parseStorageType, 'invalid_storage_types')
}

export async function listStorageLocations(
  warehouseId: number, page: number, pageSize: number, search: string,
): Promise<StorageLocationsPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  const data: unknown = await (await request(`${warehouseId}/locations?${query}`, {}, 'warehouses')).json()
  return parsePage(data, parseStorageLocation, 'invalid_storage_locations')
}

export async function getStorageLocation(warehouseId: number, locationId: number): Promise<StorageLocationVersion> {
  return storageLocationVersion(await request(`${warehouseId}/locations/${locationId}`, {}, 'warehouses'))
}

export async function createStorageLocation(
  warehouseId: number, fields: StorageLocationFields, userId: string,
): Promise<StorageLocationVersion> {
  return withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    return storageLocationVersion(await request(`${warehouseId}/locations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: JSON.stringify(fields),
    }, 'warehouses'))
  })
}

export async function updateStorageLocation(
  warehouseId: number, locationId: number, fields: StorageLocationFields, etag: string, userId: string,
): Promise<StorageLocationVersion> {
  return withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    return storageLocationVersion(await request(`${warehouseId}/locations/${locationId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: JSON.stringify(fields),
    }, 'warehouses'))
  })
}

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

function productObject(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ApiError(500, code)
  return value as Record<string, unknown>
}

function productString(value: unknown, code: string): string {
  if (typeof value !== 'string') throw new ApiError(500, code)
  return value
}

function productNullableString(value: unknown, code: string): string | null {
  if (value !== null && typeof value !== 'string') throw new ApiError(500, code)
  return value
}

function productBoolean(value: unknown, code: string): boolean {
  if (typeof value !== 'boolean') throw new ApiError(500, code)
  return value
}

function productInteger(value: unknown, code: string): number {
  if (!isLosslessNumber(value) || !/^(0|[1-9]\d*)$/.test(value.toString())) throw new ApiError(500, code)
  const parsed = Number(value.toString())
  if (!Number.isSafeInteger(parsed)) throw new ApiError(500, code)
  return parsed
}

function productId(value: unknown, code: string, nullable = false): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const text = value.toString()
  if (!/^[1-9]\d*$/.test(text) || text.length > 19 ||
      (text.length === 19 && text > '9223372036854775807')) throw new ApiError(500, code)
  return text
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

function productQuantity(value: unknown, code: string, nullable = false): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const normalized = normalizeProductQuantity(value.toString())
  if (normalized === null) throw new ApiError(500, code)
  return value.toString()
}

function parseProductReference<T>(
  value: unknown, code: string, parseItem: (item: Record<string, unknown>) => T,
): T[] {
  if (!Array.isArray(value)) throw new ApiError(500, code)
  return value.map(item => parseItem(productObject(item, code)))
}

function parseProductType(item: Record<string, unknown>): ProductTypeReference {
  const code = 'invalid_product_types'
  return {
    product_type_code: productString(item.product_type_code, code),
    name: productString(item.name, code),
    description: productNullableString(item.description, code),
    is_active: productBoolean(item.is_active, code),
  }
}

function parseProductCategory(item: Record<string, unknown>): ProductCategoryReference {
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

function parseUnitOfMeasure(item: Record<string, unknown>): UnitOfMeasureReference {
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

function parseManufacturer(item: Record<string, unknown>): ManufacturerReference {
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

async function losslessJson(response: Response, code: string): Promise<unknown> {
  try {
    return parse(await response.text())
  } catch {
    throw new ApiError(500, code)
  }
}

async function parseProductVersion(response: Response): Promise<ProductVersion> {
  const product = parseProduct(await losslessJson(response, 'invalid_product'))
  const header = response.headers.get('ETag')
  return { product, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

async function parseManufacturerVersion(response: Response): Promise<ManufacturerVersion> {
  const manufacturer = parseManufacturerDetail(await losslessJson(response, 'invalid_manufacturer'))
  const header = response.headers.get('ETag')
  return { manufacturer, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

function parseSupplier(value: unknown): Supplier {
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

function parseSupplierContact(value: unknown): SupplierContact {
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

function parseSupplierProduct(value: unknown): SupplierProduct {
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

async function parseSupplierVersion(response: Response): Promise<SupplierVersion> {
  const supplier = parseSupplier(await losslessJson(response, 'invalid_supplier'))
  const header = response.headers.get('ETag')
  return { supplier, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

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

async function assertProductAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
}

export async function createProduct(fields: ProductFields, userId: string): Promise<ProductVersion> {
  return withAuthLock(async () => {
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
    const token = await csrf()
    return parseProductVersion(await request(productId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: productWriteJson(fields),
    }, 'products'))
  })
}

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
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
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

function validBigintId(value: string): boolean {
  return /^[1-9]\d{0,18}$/.test(value) &&
    (value.length < 19 || value <= '9223372036854775807')
}

export async function createProductUnitConversion(
  productIdValue: string, fields: ProductUnitConversionCreateFields, userId: string,
): Promise<ProductUnitConversion> {
  return withAuthLock(async () => {
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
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
    await assertProductAdmin(userId)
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

export type ManagedUser = {
  user_id: string
  full_name: string
  email: string
  is_active: boolean
  roles: string[]
}

export type UsersPage = {
  items: ManagedUser[]
  total_count: number
  page_number: number
  page_size: number
}

export type CreateAccount = {
  first_name: string
  last_name: string
  email: string
  phone_number: string | null
  password: string
  role: 'Admin' | 'User'
}

export async function listUsers(pageNumber: number, pageSize: number, searchTerm: string): Promise<UsersPage> {
  const query = new URLSearchParams({ pageNumber: String(pageNumber), pageSize: String(pageSize), searchTerm })
  const data: unknown = await (await request('', {}, `Users?${query}`)).json()
  if (typeof data !== 'object' || data === null || !('items' in data) || !Array.isArray(data.items) ||
      !('total_count' in data) || !Number.isInteger(data.total_count) ||
      !('page_number' in data) || !Number.isInteger(data.page_number) ||
      !('page_size' in data) || !Number.isInteger(data.page_size)) throw new ApiError(500, 'invalid_users')
  const items: ManagedUser[] = data.items.map((item: unknown) => {
    if (typeof item !== 'object' || item === null ||
        !('user_id' in item) || typeof item.user_id !== 'string' ||
        !('full_name' in item) || typeof item.full_name !== 'string' ||
        !('email' in item) || typeof item.email !== 'string' ||
        !('is_active' in item) || typeof item.is_active !== 'boolean' ||
        !('roles' in item) || !Array.isArray(item.roles) || !item.roles.every(role => typeof role === 'string')) {
      throw new ApiError(500, 'invalid_users')
    }
    return { user_id: item.user_id, full_name: item.full_name, email: item.email, is_active: item.is_active, roles: item.roles }
  })
  if (typeof data.total_count !== 'number' || typeof data.page_number !== 'number' || typeof data.page_size !== 'number') throw new ApiError(500, 'invalid_users')
  return { items, total_count: data.total_count, page_number: data.page_number, page_size: data.page_size }
}

export async function mutateUsers(actorId: string, path: string, body?: CreateAccount | { temporary_password: string }): Promise<void> {
  await withAuthLock(async () => {
    const current = await me()
    if (current.password_change_required) throw new ApiError(403, 'password_change_required')
    if (current.id !== actorId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
    const token = await csrf()
    await request(path, {
      method: 'POST',
      headers: { 'X-CSRF-TOKEN': token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, 'Users')
  })
}

export type PurchaseRequestLineFields = {
  product_id: string
  unit_of_measure_id: string
  requested_quantity: string
  justification: string | null
}

export type PurchaseRequestFields = {
  reason: string | null
  needed_by_date: string | null
  lines: PurchaseRequestLineFields[]
}

export type PurchaseRequestLine = PurchaseRequestLineFields & {
  purchase_request_line_id: string
  product_code: string
  product_name: string
  unit_code: string
  unit_name: string
}

export type PurchaseRequestSummary = {
  purchase_request_id: string
  request_number: string
  status_code: string
  requested_at_utc: string
  needed_by_date: string | null
  reason: string | null
  line_count: number
}

export type PurchaseRequest = Omit<PurchaseRequestSummary, 'line_count'> & {
  requested_by_user_id: string
  laboratory_id: string | null
  lines: PurchaseRequestLine[]
  history: PurchaseRequestHistory[]
  can_cancel: boolean
}

export type PurchaseRequestHistory = {
  purchase_request_status_history_id: string
  from_status_code: string
  to_status_code: string
  actor_user_id: string
  changed_at_utc: string
  reason: string | null
}

export type PurchaseRequestAction = 'submit' | 'approve' | 'reject' | 'cancel'

export type PurchaseRequestsPage = {
  items: PurchaseRequestSummary[]
  page: number
  page_size: number
  total_count: number
}

export type PurchaseRequestVersion = { request: PurchaseRequest; etag: string | null }

function parsePurchaseRequestLine(value: unknown): PurchaseRequestLine {
  const code = 'invalid_purchase_request'
  const item = productObject(value, code)
  return {
    purchase_request_line_id: productId(item.purchase_request_line_id, code)!,
    product_id: productId(item.product_id, code)!,
    product_code: productString(item.product_code, code),
    product_name: productString(item.product_name, code),
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    unit_code: productString(item.unit_code, code),
    unit_name: productString(item.unit_name, code),
    requested_quantity: productQuantity(item.requested_quantity, code)!,
    justification: productNullableString(item.justification, code),
  }
}

function parsePurchaseRequestSummary(value: unknown): PurchaseRequestSummary {
  const code = 'invalid_purchase_requests'
  const item = productObject(value, code)
  return {
    purchase_request_id: productId(item.purchase_request_id, code)!,
    request_number: productString(item.request_number, code),
    status_code: productString(item.status_code, code),
    requested_at_utc: productString(item.requested_at_utc, code),
    needed_by_date: productNullableString(item.needed_by_date, code),
    reason: productNullableString(item.reason, code),
    line_count: productInteger(item.line_count, code),
  }
}

function parsePurchaseRequest(value: unknown): PurchaseRequest {
  const code = 'invalid_purchase_request'
  const item = productObject(value, code)
  if (!Array.isArray(item.lines) || !Array.isArray(item.history)) throw new ApiError(500, code)
  const laboratoryId = item.laboratory_id === null ? null : productId(item.laboratory_id, code)!
  return {
    purchase_request_id: productId(item.purchase_request_id, code)!,
    request_number: productString(item.request_number, code),
    status_code: productString(item.status_code, code),
    requested_by_user_id: productString(item.requested_by_user_id, code),
    requested_at_utc: productString(item.requested_at_utc, code),
    needed_by_date: productNullableString(item.needed_by_date, code),
    laboratory_id: laboratoryId,
    reason: productNullableString(item.reason, code),
    can_cancel: productBoolean(item.can_cancel, code),
    lines: item.lines.map(parsePurchaseRequestLine),
    history: item.history.map(value => {
      const event = productObject(value, code)
      return {
        purchase_request_status_history_id: productId(event.purchase_request_status_history_id, code)!,
        from_status_code: productString(event.from_status_code, code),
        to_status_code: productString(event.to_status_code, code),
        actor_user_id: productString(event.actor_user_id, code),
        changed_at_utc: productString(event.changed_at_utc, code),
        reason: productNullableString(event.reason, code),
      }
    }),
  }
}

async function parsePurchaseRequestVersion(response: Response): Promise<PurchaseRequestVersion> {
  const request = parsePurchaseRequest(await losslessJson(response, 'invalid_purchase_request'))
  const header = response.headers.get('ETag')
  return {
    request,
    etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null,
  }
}

export async function listPurchaseRequests(
  page: number, pageSize: number, search: string, statusCode = '',
): Promise<PurchaseRequestsPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  if (statusCode) query.set('statusCode', statusCode)
  const data = productObject(await losslessJson(
    await request('', {}, `purchase-requests?${query}`), 'invalid_purchase_requests'),
  'invalid_purchase_requests')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_purchase_requests')
  return {
    items: data.items.map(parsePurchaseRequestSummary),
    page: productInteger(data.page, 'invalid_purchase_requests'),
    page_size: productInteger(data.page_size, 'invalid_purchase_requests'),
    total_count: productInteger(data.total_count, 'invalid_purchase_requests'),
  }
}

export async function getPurchaseRequest(purchaseRequestId: string): Promise<PurchaseRequestVersion> {
  if (!validBigintId(purchaseRequestId)) throw new ApiError(400, 'invalid_purchase_request_id')
  return parsePurchaseRequestVersion(await request(purchaseRequestId, {}, 'purchase-requests'))
}

function purchaseRequestWriteJson(fields: PurchaseRequestFields): string {
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }
  if ((fields.reason !== null && (!fields.reason.trim() || fields.reason.length > 500 || fields.reason !== fields.reason.trim())) ||
      (fields.needed_by_date !== null &&
        !validDate(fields.needed_by_date)) ||
      fields.lines.length < 1 || fields.lines.length > 50)
    throw new ApiError(400, 'invalid_purchase_request')

  const lines = fields.lines.map(line => {
    const quantity = normalizeProductQuantity(line.requested_quantity)
    if (!validBigintId(line.product_id) || !validBigintId(line.unit_of_measure_id) ||
        quantity === null || compareProductQuantities(quantity, '0') <= 0 ||
        (line.justification !== null &&
          (!line.justification.trim() || line.justification.length > 300 || line.justification !== line.justification.trim())))
      throw new ApiError(400, 'invalid_purchase_request_line')
    return {
      product_id: new LosslessNumber(line.product_id),
      unit_of_measure_id: new LosslessNumber(line.unit_of_measure_id),
      requested_quantity: new LosslessNumber(quantity),
      justification: line.justification,
    }
  })

  const json = stringify({
    reason: fields.reason,
    needed_by_date: fields.needed_by_date,
    lines,
  })
  if (!json) throw new ApiError(500, 'invalid_purchase_request')
  return json
}

async function assertPurchaseRequestActor(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId) throw new ApiError(403, 'account_changed')
}

export async function createPurchaseRequest(
  fields: PurchaseRequestFields, userId: string,
): Promise<PurchaseRequestVersion> {
  return withAuthLock(async () => {
    await assertPurchaseRequestActor(userId)
    const token = await csrf()
    return parsePurchaseRequestVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: purchaseRequestWriteJson(fields),
    }, 'purchase-requests'))
  })
}

export async function updatePurchaseRequest(
  purchaseRequestId: string,
  fields: PurchaseRequestFields,
  etag: string,
  userId: string,
): Promise<PurchaseRequestVersion> {
  return withAuthLock(async () => {
    await assertPurchaseRequestActor(userId)
    if (!validBigintId(purchaseRequestId)) throw new ApiError(400, 'invalid_purchase_request_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    const token = await csrf()
    return parsePurchaseRequestVersion(await request(purchaseRequestId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: purchaseRequestWriteJson(fields),
    }, 'purchase-requests'))
  })
}

export async function transitionPurchaseRequest(
  purchaseRequestId: string, action: PurchaseRequestAction, reason: string | null,
  etag: string, userId: string,
): Promise<PurchaseRequestVersion> {
  return withAuthLock(async () => {
    await assertPurchaseRequestActor(userId)
    if (!validBigintId(purchaseRequestId)) throw new ApiError(400, 'invalid_purchase_request_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    if (reason !== null && (!reason.trim() || reason !== reason.trim() || reason.length > 500) ||
        action === 'reject' && reason === null)
      throw new ApiError(400, 'invalid_purchase_request_reason')
    const token = await csrf()
    const hasBody = action === 'reject' || action === 'cancel'
    return parsePurchaseRequestVersion(await request(`${purchaseRequestId}/${action}`, {
      method: 'POST',
      headers: { 'X-CSRF-TOKEN': token, 'If-Match': etag, ...(hasBody ? { 'Content-Type': 'application/json' } : {}) },
      ...(hasBody ? { body: JSON.stringify({ reason }) } : {}),
    }, 'purchase-requests'))
  })
}

export type PurchaseOrderLineFields = {
  purchase_request_line_id: string
  supplier_product_id: string
}

export type PurchaseOrderCreateFields = {
  purchase_request_id: string
  supplier_id: string
  expected_delivery_date: string | null
  notes: string | null
  lines: PurchaseOrderLineFields[]
}

export type PurchaseOrderUpdateFields = Omit<PurchaseOrderCreateFields, 'purchase_request_id'>

export type PurchaseOrderCompositionComponent = {
  component_product_id: string
  product_code: string
  product_name: string
  quantity_per_kit: string
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
}

export type PurchaseOrderComposition = {
  product_id: string
  product_code: string
  product_name: string
  version_number: number
  published_at_utc: string
  components: PurchaseOrderCompositionComponent[]
}

export type PurchaseOrderLine = {
  purchase_order_line_id: string
  purchase_request_line_id: string | null
  product_id: string
  product_code: string
  product_name: string
  requested_quantity: string | null
  requested_unit_of_measure_id: string | null
  requested_unit_code: string | null
  requested_unit_name: string | null
  supplier_product_id: string
  supplier_product_code: string
  ordered_quantity: string
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
  has_purchase_unit_snapshot: boolean
  product_packaging_id_snapshot: string | null
  packaging_code: string | null
  packaging_name: string | null
  has_packaging_snapshot: boolean
  requested_base_units_per_unit: string | null
  base_units_per_purchase_unit: string | null
  unit_price: string
  currency_code: string
  standard_lead_time_days: number | null
  minimum_order_quantity: string | null
  line_total: string
  has_composition_history: boolean
  composition_snapshot: PurchaseOrderComposition | null
  current_composition: PurchaseOrderComposition | null
}

export type PurchaseOrderSummary = {
  purchase_order_id: string
  order_number: string
  supplier_id: string
  supplier_name: string
  purchase_request_id: string | null
  request_number: string | null
  status_code: string
  expected_delivery_date: string | null
  currency_code: string
  line_count: number
  total_amount: string
  created_at_utc: string
}

export type PurchaseOrder = PurchaseOrderSummary & {
  ordered_at_utc: string | null
  notes: string | null
  created_by_user_id: string
  updated_at_utc: string | null
  updated_by_user_id: string | null
  status_history: PurchaseOrderStatusHistory[]
  lines: PurchaseOrderLine[]
}

export type PurchaseOrderStatusHistory = {
  purchase_order_status_history_id: string
  from_status_code: string
  to_status_code: string
  actor_user_id: string
  changed_at_utc: string
  reason: string | null
}

export type PurchaseOrdersPage = {
  items: PurchaseOrderSummary[]
  page: number
  page_size: number
  total_count: number
}

export type PurchaseOrderVersion = { order: PurchaseOrder; etag: string | null }

export type PurchaseOrderReadinessIssue = { code: string; message: string }

export type PurchaseOrderReadinessLine = {
  purchase_order_line_id: string
  product_name: string
  supplier_product_code: string
  ordered_quantity: string
  purchase_unit_code: string
  purchase_unit_name: string
  current_minimum_order_quantity: string | null
  minimum_unit_code: string
  minimum_source: string
  snapshot_unit_price: string
  snapshot_currency_code: string
  current_offer_unit_price: string | null
  current_offer_currency_code: string | null
  current_offer_unit_code: string | null
  current_packaging_code: string | null
  blocking_issues: PurchaseOrderReadinessIssue[]
}

export type PurchaseOrderReadiness = {
  is_ready: boolean
  minimum_source: string
  validity_check_date: string | null
  validity_check_basis: string
  blocking_issues: PurchaseOrderReadinessIssue[]
  warnings: PurchaseOrderReadinessIssue[]
  lines: PurchaseOrderReadinessLine[]
}

export type PurchaseOrderSourceLine = {
  purchase_request_line_id: string
  product_id: string
  product_code: string
  product_name: string
  requested_quantity: string
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
  is_allocated: boolean
}

export type PurchaseOrderOffer = {
  purchase_request_line_id: string
  product_id: string
  supplier_product_id: string
  supplier_product_code: string
  purchase_unit_of_measure_id: string
  purchase_unit_code: string
  purchase_unit_name: string
  packaging_code: string | null
  packaging_name: string | null
  requested_base_units_per_unit: string | null
  base_units_per_purchase_unit: string | null
  ordered_quantity: string | null
  unit_price: string | null
  currency_code: string | null
  standard_lead_time_days: number | null
  minimum_order_quantity: string | null
  block_reason: string | null
  has_composition_history: boolean
  current_composition: PurchaseOrderComposition | null
}

export type PurchaseOrderSource = {
  purchase_request_id: string
  request_number: string
  status_code: string
  supplier_id: string
  supplier_name: string
  lines: PurchaseOrderSourceLine[]
  offers: PurchaseOrderOffer[]
}

function purchaseOrderDecimal(value: unknown, code: string, scale: number, nullable = false): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const text = value.toString()
  const pattern = new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${scale}})?$`, 'u')
  if (!pattern.test(text)) throw new ApiError(500, code)
  const integer = text.split('.')[0]
  const maximumIntegerDigits = 19 - scale
  if (integer.length > maximumIntegerDigits) throw new ApiError(500, code)
  if (integer.length === maximumIntegerDigits && integer > '9'.repeat(maximumIntegerDigits))
    throw new ApiError(500, code)
  return text
}

function purchaseOrderBoolean(value: unknown, code: string): boolean {
  if (typeof value !== 'boolean') throw new ApiError(500, code)
  return value
}

function parsePurchaseOrderComposition(value: unknown, code: string): PurchaseOrderComposition | null {
  if (value === null) return null
  const item = productObject(value, code)
  if (!Array.isArray(item.components)) throw new ApiError(500, code)
  return {
    product_id: productId(item.product_id, code)!,
    product_code: productString(item.product_code, code),
    product_name: productString(item.product_name, code),
    version_number: productInteger(item.version_number, code),
    published_at_utc: productString(item.published_at_utc, code),
    components: item.components.map(value => {
      const component = productObject(value, code)
      return {
        component_product_id: productId(component.component_product_id, code)!,
        product_code: productString(component.product_code, code),
        product_name: productString(component.product_name, code),
        quantity_per_kit: purchaseOrderDecimal(component.quantity_per_kit, code, 8)!,
        unit_of_measure_id: productId(component.unit_of_measure_id, code)!,
        unit_code: productString(component.unit_code, code),
        unit_name: productString(component.unit_name, code),
      }
    }),
  }
}

function parsePurchaseOrderLine(value: unknown): PurchaseOrderLine {
  const code = 'invalid_purchase_order'
  const item = productObject(value, code)
  const leadTime = item.standard_lead_time_days
  if (leadTime !== null && (!isLosslessNumber(leadTime) || !/^(0|[1-9]\d*)$/u.test(leadTime.toString())))
    throw new ApiError(500, code)
  const leadTimeNumber = leadTime === null ? null : Number(leadTime.toString())
  if (leadTimeNumber !== null && !Number.isSafeInteger(leadTimeNumber)) throw new ApiError(500, code)
  return {
    purchase_order_line_id: productId(item.purchase_order_line_id, code)!,
    purchase_request_line_id: productId(item.purchase_request_line_id, code, true),
    product_id: productId(item.product_id, code)!,
    product_code: productString(item.product_code, code),
    product_name: productString(item.product_name, code),
    requested_quantity: purchaseOrderDecimal(item.requested_quantity, code, 4, true),
    requested_unit_of_measure_id: productId(item.requested_unit_of_measure_id, code, true),
    requested_unit_code: productOrderNullableString(item.requested_unit_code, code),
    requested_unit_name: productOrderNullableString(item.requested_unit_name, code),
    supplier_product_id: productId(item.supplier_product_id, code)!,
    supplier_product_code: productString(item.supplier_product_code, code),
    ordered_quantity: purchaseOrderDecimal(item.ordered_quantity, code, 4)!,
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    unit_code: productString(item.unit_code, code),
    unit_name: productString(item.unit_name, code),
    has_purchase_unit_snapshot: purchaseOrderBoolean(item.has_purchase_unit_snapshot, code),
    product_packaging_id_snapshot: productId(item.product_packaging_id_snapshot, code, true),
    packaging_code: productOrderNullableString(item.packaging_code, code),
    packaging_name: productOrderNullableString(item.packaging_name, code),
    has_packaging_snapshot: purchaseOrderBoolean(item.has_packaging_snapshot, code),
    requested_base_units_per_unit: purchaseOrderDecimal(item.requested_base_units_per_unit, code, 8, true),
    base_units_per_purchase_unit: purchaseOrderDecimal(item.base_units_per_purchase_unit, code, 8, true),
    unit_price: purchaseOrderDecimal(item.unit_price, code, 4)!,
    currency_code: productString(item.currency_code, code),
    standard_lead_time_days: leadTimeNumber,
    minimum_order_quantity: purchaseOrderDecimal(item.minimum_order_quantity, code, 4, true),
    line_total: productString(item.line_total, code),
    has_composition_history: purchaseOrderBoolean(item.has_composition_history, code),
    composition_snapshot: parsePurchaseOrderComposition(item.composition_snapshot, code),
    current_composition: parsePurchaseOrderComposition(item.current_composition, code),
  }
}

function parsePurchaseOrderReadinessIssue(value: unknown): PurchaseOrderReadinessIssue {
  const code = 'invalid_purchase_order_readiness'
  const item = productObject(value, code)
  return {
    code: productString(item.code, code),
    message: productString(item.message, code),
  }
}

function parsePurchaseOrderReadinessLine(value: unknown): PurchaseOrderReadinessLine {
  const code = 'invalid_purchase_order_readiness'
  const item = productObject(value, code)
  if (!Array.isArray(item.blocking_issues)) throw new ApiError(500, code)
  return {
    purchase_order_line_id: productId(item.purchase_order_line_id, code)!,
    product_name: productString(item.product_name, code),
    supplier_product_code: productString(item.supplier_product_code, code),
    ordered_quantity: purchaseOrderDecimal(item.ordered_quantity, code, 4)!,
    purchase_unit_code: productString(item.purchase_unit_code, code),
    purchase_unit_name: productString(item.purchase_unit_name, code),
    current_minimum_order_quantity: purchaseOrderDecimal(item.current_minimum_order_quantity, code, 4, true),
    minimum_unit_code: productString(item.minimum_unit_code, code),
    minimum_source: productString(item.minimum_source, code),
    snapshot_unit_price: purchaseOrderDecimal(item.snapshot_unit_price, code, 4)!,
    snapshot_currency_code: productString(item.snapshot_currency_code, code),
    current_offer_unit_price: purchaseOrderDecimal(item.current_offer_unit_price, code, 4, true),
    current_offer_currency_code: productOrderNullableString(item.current_offer_currency_code, code),
    current_offer_unit_code: productOrderNullableString(item.current_offer_unit_code, code),
    current_packaging_code: productOrderNullableString(item.current_packaging_code, code),
    blocking_issues: item.blocking_issues.map(parsePurchaseOrderReadinessIssue),
  }
}

function parsePurchaseOrderReadiness(value: unknown): PurchaseOrderReadiness {
  const code = 'invalid_purchase_order_readiness'
  const item = productObject(value, code)
  if (!Array.isArray(item.blocking_issues) || !Array.isArray(item.warnings) || !Array.isArray(item.lines))
    throw new ApiError(500, code)
  return {
    is_ready: purchaseOrderBoolean(item.is_ready, code),
    minimum_source: productString(item.minimum_source, code),
    validity_check_date: productOrderNullableString(item.validity_check_date, code),
    validity_check_basis: productString(item.validity_check_basis, code),
    blocking_issues: item.blocking_issues.map(parsePurchaseOrderReadinessIssue),
    warnings: item.warnings.map(parsePurchaseOrderReadinessIssue),
    lines: item.lines.map(parsePurchaseOrderReadinessLine),
  }
}

function productOrderNullableString(value: unknown, code: string): string | null {
  if (value !== null && typeof value !== 'string') throw new ApiError(500, code)
  return value
}

function parsePurchaseOrderSummary(value: unknown): PurchaseOrderSummary {
  const code = 'invalid_purchase_orders'
  const item = productObject(value, code)
  return {
    purchase_order_id: productId(item.purchase_order_id, code)!,
    order_number: productString(item.order_number, code),
    supplier_id: productId(item.supplier_id, code)!,
    supplier_name: productString(item.supplier_name, code),
    purchase_request_id: productId(item.purchase_request_id, code, true),
    request_number: productOrderNullableString(item.request_number, code),
    status_code: productString(item.status_code, code),
    expected_delivery_date: productOrderNullableString(item.expected_delivery_date, code),
    currency_code: productString(item.currency_code, code),
    line_count: productInteger(item.line_count, code),
    total_amount: productString(item.total_amount, code),
    created_at_utc: productString(item.created_at_utc, code),
  }
}

function parsePurchaseOrder(value: unknown): PurchaseOrder {
  const code = 'invalid_purchase_order'
  const item = productObject(value, code)
  if (!Array.isArray(item.lines) || !Array.isArray(item.status_history)) throw new ApiError(500, code)
  const summary = parsePurchaseOrderSummary({ ...item, line_count: new LosslessNumber(String(item.lines.length)) })
  return {
    ...summary,
    ordered_at_utc: productOrderNullableString(item.ordered_at_utc, code),
    notes: productOrderNullableString(item.notes, code),
    created_by_user_id: productString(item.created_by_user_id, code),
    updated_at_utc: productOrderNullableString(item.updated_at_utc, code),
    updated_by_user_id: productOrderNullableString(item.updated_by_user_id, code),
    status_history: item.status_history.map(value => {
      const history = productObject(value, code)
      return {
        purchase_order_status_history_id: productId(history.purchase_order_status_history_id, code)!,
        from_status_code: productString(history.from_status_code, code),
        to_status_code: productString(history.to_status_code, code),
        actor_user_id: productString(history.actor_user_id, code),
        changed_at_utc: productString(history.changed_at_utc, code),
        reason: productOrderNullableString(history.reason, code),
      }
    }),
    lines: item.lines.map(parsePurchaseOrderLine),
  }
}

async function parsePurchaseOrderVersion(response: Response): Promise<PurchaseOrderVersion> {
  const order = parsePurchaseOrder(await losslessJson(response, 'invalid_purchase_order'))
  const header = response.headers.get('ETag')
  return { order, etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null }
}

function parsePurchaseOrderSourceLine(value: unknown): PurchaseOrderSourceLine {
  const code = 'invalid_purchase_order_source'
  const item = productObject(value, code)
  return {
    purchase_request_line_id: productId(item.purchase_request_line_id, code)!,
    product_id: productId(item.product_id, code)!,
    product_code: productString(item.product_code, code),
    product_name: productString(item.product_name, code),
    requested_quantity: purchaseOrderDecimal(item.requested_quantity, code, 4)!,
    unit_of_measure_id: productId(item.unit_of_measure_id, code)!,
    unit_code: productString(item.unit_code, code),
    unit_name: productString(item.unit_name, code),
    is_allocated: purchaseOrderBoolean(item.is_allocated, code),
  }
}

function parsePurchaseOrderOffer(value: unknown): PurchaseOrderOffer {
  const code = 'invalid_purchase_order_source'
  const item = productObject(value, code)
  const leadTime = item.standard_lead_time_days
  if (leadTime !== null && (!isLosslessNumber(leadTime) || !/^(0|[1-9]\d*)$/u.test(leadTime.toString())))
    throw new ApiError(500, code)
  const leadTimeNumber = leadTime === null ? null : Number(leadTime.toString())
  if (leadTimeNumber !== null && !Number.isSafeInteger(leadTimeNumber)) throw new ApiError(500, code)
  return {
    purchase_request_line_id: productId(item.purchase_request_line_id, code)!,
    product_id: productId(item.product_id, code)!,
    supplier_product_id: productId(item.supplier_product_id, code)!,
    supplier_product_code: productString(item.supplier_product_code, code),
    purchase_unit_of_measure_id: productId(item.purchase_unit_of_measure_id, code)!,
    purchase_unit_code: productString(item.purchase_unit_code, code),
    purchase_unit_name: productString(item.purchase_unit_name, code),
    packaging_code: productOrderNullableString(item.packaging_code, code),
    packaging_name: productOrderNullableString(item.packaging_name, code),
    requested_base_units_per_unit: purchaseOrderDecimal(item.requested_base_units_per_unit, code, 8, true),
    base_units_per_purchase_unit: purchaseOrderDecimal(item.base_units_per_purchase_unit, code, 8, true),
    ordered_quantity: purchaseOrderDecimal(item.ordered_quantity, code, 4, true),
    unit_price: purchaseOrderDecimal(item.unit_price, code, 4, true),
    currency_code: productOrderNullableString(item.currency_code, code),
    standard_lead_time_days: leadTimeNumber,
    minimum_order_quantity: purchaseOrderDecimal(item.minimum_order_quantity, code, 4, true),
    block_reason: productOrderNullableString(item.block_reason, code),
    has_composition_history: purchaseOrderBoolean(item.has_composition_history, code),
    current_composition: parsePurchaseOrderComposition(item.current_composition, code),
  }
}

export async function listPurchaseOrders(
  page: number, pageSize: number, search: string, statusCode = '',
): Promise<PurchaseOrdersPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize), search })
  if (statusCode) query.set('statusCode', statusCode)
  const data = productObject(await losslessJson(
    await request('', {}, `purchase-orders?${query}`), 'invalid_purchase_orders'),
  'invalid_purchase_orders')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_purchase_orders')
  return {
    items: data.items.map(parsePurchaseOrderSummary),
    page: productInteger(data.page, 'invalid_purchase_orders'),
    page_size: productInteger(data.page_size, 'invalid_purchase_orders'),
    total_count: productInteger(data.total_count, 'invalid_purchase_orders'),
  }
}

export async function getPurchaseOrder(purchaseOrderId: string): Promise<PurchaseOrderVersion> {
  if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
  return parsePurchaseOrderVersion(await request(purchaseOrderId, {}, 'purchase-orders'))
}

export async function getPurchaseOrderReadiness(purchaseOrderId: string): Promise<PurchaseOrderReadiness> {
  if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
  return parsePurchaseOrderReadiness(await losslessJson(
    await request(`${purchaseOrderId}/readiness`, {}, 'purchase-orders'),
    'invalid_purchase_order_readiness'))
}

export async function getPurchaseOrderSource(
  purchaseRequestId: string, supplierId: string,
): Promise<PurchaseOrderSource> {
  if (!validBigintId(purchaseRequestId) || !validBigintId(supplierId))
    throw new ApiError(400, 'invalid_purchase_order_source')
  const data = productObject(await losslessJson(
    await request(`${purchaseRequestId}/suppliers/${supplierId}/offers`, {}, 'purchase-orders/requests'),
    'invalid_purchase_order_source'), 'invalid_purchase_order_source')
  if (!Array.isArray(data.lines) || !Array.isArray(data.offers)) throw new ApiError(500, 'invalid_purchase_order_source')
  return {
    purchase_request_id: productId(data.purchase_request_id, 'invalid_purchase_order_source')!,
    request_number: productString(data.request_number, 'invalid_purchase_order_source'),
    status_code: productString(data.status_code, 'invalid_purchase_order_source'),
    supplier_id: productId(data.supplier_id, 'invalid_purchase_order_source')!,
    supplier_name: productString(data.supplier_name, 'invalid_purchase_order_source'),
    lines: data.lines.map(parsePurchaseOrderSourceLine),
    offers: data.offers.map(parsePurchaseOrderOffer),
  }
}

function purchaseOrderWriteJson(
  fields: PurchaseOrderCreateFields | PurchaseOrderUpdateFields,
): string {
  const hasRequest = 'purchase_request_id' in fields
  const validDate = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false
    const parsed = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
  }
  if (!validBigintId(fields.supplier_id) ||
      hasRequest && !validBigintId(fields.purchase_request_id) ||
      fields.expected_delivery_date !== null && !validDate(fields.expected_delivery_date) ||
      fields.notes !== null && (!fields.notes.trim() || fields.notes.length > 1000 || fields.notes !== fields.notes.trim()) ||
      fields.lines.length < 1 || fields.lines.length > 50)
    throw new ApiError(400, 'invalid_purchase_order')

  const seen = new Set<string>()
  const lines = fields.lines.map(line => {
    if (!validBigintId(line.purchase_request_line_id) || !validBigintId(line.supplier_product_id) ||
        seen.has(line.purchase_request_line_id))
      throw new ApiError(400, 'invalid_purchase_order_line')
    seen.add(line.purchase_request_line_id)
    return {
      purchase_request_line_id: new LosslessNumber(line.purchase_request_line_id),
      supplier_product_id: new LosslessNumber(line.supplier_product_id),
    }
  })
  const body: Record<string, unknown> = {
    supplier_id: new LosslessNumber(fields.supplier_id),
    expected_delivery_date: fields.expected_delivery_date,
    notes: fields.notes,
    lines,
  }
  if (hasRequest)
    body.purchase_request_id = new LosslessNumber(fields.purchase_request_id)
  const json = stringify(body)
  if (!json) throw new ApiError(500, 'invalid_purchase_order')
  return json
}

async function assertPurchaseOrderAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
}

export async function createPurchaseOrder(
  fields: PurchaseOrderCreateFields, userId: string,
): Promise<PurchaseOrderVersion> {
  return withAuthLock(async () => {
    await assertPurchaseOrderAdmin(userId)
    const token = await csrf()
    return parsePurchaseOrderVersion(await request('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body: purchaseOrderWriteJson(fields),
    }, 'purchase-orders'))
  })
}

export async function updatePurchaseOrder(
  purchaseOrderId: string, fields: PurchaseOrderUpdateFields, etag: string, userId: string,
): Promise<PurchaseOrderVersion> {
  return withAuthLock(async () => {
    await assertPurchaseOrderAdmin(userId)
    if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    const token = await csrf()
    return parsePurchaseOrderVersion(await request(purchaseOrderId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body: purchaseOrderWriteJson(fields),
    }, 'purchase-orders'))
  })
}

export async function submitPurchaseOrder(
  purchaseOrderId: string, etag: string, userId: string,
): Promise<PurchaseOrderVersion> {
  return withAuthLock(async () => {
    await assertPurchaseOrderAdmin(userId)
    if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    const token = await csrf()
    return parsePurchaseOrderVersion(await request(`${purchaseOrderId}/submit`, {
      method: 'POST',
      headers: { 'X-CSRF-TOKEN': token, 'If-Match': etag },
    }, 'purchase-orders'))
  })
}

export async function cancelPurchaseOrder(
  purchaseOrderId: string, reason: string, etag: string, userId: string,
): Promise<PurchaseOrderVersion> {
  return withAuthLock(async () => {
    await assertPurchaseOrderAdmin(userId)
    if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    if (!reason.trim() || reason !== reason.trim() || reason.length > 500)
      throw new ApiError(400, 'invalid_purchase_order_cancel_reason')
    const token = await csrf()
    return parsePurchaseOrderVersion(await request(`${purchaseOrderId}/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': token,
        'If-Match': etag,
      },
      body: JSON.stringify({ reason }),
    }, 'purchase-orders'))
  })
}

export type ReceiptPreparationComponentFields = {
  component_product_id: string
  declared_lot_number_override: string | null
  declared_expiration_date_override: string | null
}

export type ReceiptPreparationGroupFields = {
  group_key: string
  is_active: boolean
  conforming_quantity: string
  quarantined_quantity: string
  rejected_quantity: string
  group_condition_code: 'Intact' | 'Damaged' | null
  declared_lot_number: string | null
  declared_expiration_date: string | null
  intended_location_label: string | null
  quality_description: string | null
  components: ReceiptPreparationComponentFields[]
}

export type ReceiptPreparationLineFields = {
  purchase_order_line_id: string
  groups: ReceiptPreparationGroupFields[]
}

export type ReceiptPreparationTicketFields = {
  issue_idempotency_key: string
  group_key: string
  component_product_id: string | null
  description: string
}

export type ReceiptPreparationWriteFields = {
  package_temperature_c: string | null
  package_condition_code: 'Intact' | 'Damaged'
  supplier_delivery_reference: string | null
  lines: ReceiptPreparationLineFields[]
  tickets: ReceiptPreparationTicketFields[]
}

export type ReceiptPreparationComponent = {
  component_product_id: string
  product_code: string
  product_name: string
  quantity_per_kit: string
  unit_of_measure_id: string
  unit_code: string
  unit_name: string
  declared_lot_number_override: string | null
  declared_expiration_date_override: string | null
  effective_lot_number: string | null
  lot_number_source: 'Declared' | 'Inherited' | 'Unspecified'
  effective_expiration_date: string | null
  expiration_date_source: 'Declared' | 'Inherited' | 'Unspecified'
}

export type ReceiptPreparationGroup = {
  receipt_preparation_line_id: string
  group_key: string
  group_revision_number: number
  is_current: boolean
  is_active: boolean
  prepared_quantity: string
  conforming_quantity: string
  quarantined_quantity: string
  rejected_quantity: string
  group_condition_code: 'Intact' | 'Damaged' | null
  declared_lot_number: string | null
  declared_expiration_date: string | null
  intended_location_label: string | null
  quality_description: string | null
  components: ReceiptPreparationComponent[]
  components_not_representable_in_future_stock: string[]
}

export type ReceiptPreparationLine = {
  purchase_order_line_id: string
  groups: ReceiptPreparationGroup[]
}

export type SupplierNonconformityTicket = {
  supplier_nonconformity_ticket_id: string
  ticket_number: string
  purchase_order_line_id: string
  group_key: string
  group_revision_number: number
  component_product_id: string | null
  description: string
  status_code: string
  created_at_utc: string
  created_by_user_id: string
}

export type ReceiptPreparation = {
  receipt_preparation_id: string
  purchase_order_id: string
  supplier_id: string
  status_code: 'Draft' | 'Abandoned'
  package_temperature_c: string | null
  package_condition_code: 'Intact' | 'Damaged'
  supplier_delivery_reference: string | null
  created_at_utc: string
  created_by_user_id: string
  updated_at_utc: string | null
  updated_by_user_id: string | null
  abandoned_at_utc: string | null
  abandoned_by_user_id: string | null
  abandon_reason: string | null
  lines: ReceiptPreparationLine[]
  tickets: SupplierNonconformityTicket[]
}

export type ReceiptPreparationSummary = {
  receipt_preparation_id: string
  purchase_order_id: string
  order_number: string
  supplier_name: string
  status_code: 'Draft' | 'Abandoned'
  created_at_utc: string
  created_by_user_id: string
  updated_at_utc: string | null
  line_count: number
  group_count: number
  ticket_count: number
}

export type ReceiptPreparationVersion = {
  preparation: ReceiptPreparation
  etag: string | null
}

export type ReceiptPreparationsPage = {
  items: ReceiptPreparationSummary[]
  page: number
  page_size: number
  total_count: number
}

export type ReceiptPreparationBarcodeLookup = {
  match_status: 'Matched' | 'Ambiguous' | 'NotFound' | 'SnapshotUnavailable'
  purchase_order_line_id: string | null
  product_name: string | null
}

function preparationNullableString(value: unknown, code: string): string | null {
  if (value !== null && typeof value !== 'string') throw new ApiError(500, code)
  return value
}

function preparationDecimal(
  value: unknown, code: string, scale: number, integerDigits: number,
  nullable = false, signed = false,
): string | null {
  if (nullable && value === null) return null
  if (!isLosslessNumber(value)) throw new ApiError(500, code)
  const text = value.toString()
  const magnitude = signed ? text.replace(/^-/, '') : text
  const pattern = new RegExp(`^(?:0|[1-9]\\d*)(?:\\.\\d{1,${scale}})?$`, 'u')
  if ((!signed && text.startsWith('-')) || !pattern.test(magnitude) ||
      magnitude.split('.')[0].length > integerDigits)
    throw new ApiError(500, code)
  return text
}

function parseReceiptPreparationComponent(value: unknown): ReceiptPreparationComponent {
  const code = 'invalid_receipt_preparation'
  const component = productObject(value, code)
  const lotSource = component.lot_number_source
  const expirationSource = component.expiration_date_source
  if ((lotSource !== 'Declared' && lotSource !== 'Inherited' && lotSource !== 'Unspecified') ||
      (expirationSource !== 'Declared' && expirationSource !== 'Inherited' && expirationSource !== 'Unspecified'))
    throw new ApiError(500, code)
  return {
    component_product_id: productId(component.component_product_id, code)!,
    product_code: productString(component.product_code, code),
    product_name: productString(component.product_name, code),
    quantity_per_kit: preparationDecimal(component.quantity_per_kit, code, 8, 11)!,
    unit_of_measure_id: productId(component.unit_of_measure_id, code)!,
    unit_code: productString(component.unit_code, code),
    unit_name: productString(component.unit_name, code),
    declared_lot_number_override: preparationNullableString(component.declared_lot_number_override, code),
    declared_expiration_date_override: preparationNullableString(component.declared_expiration_date_override, code),
    effective_lot_number: preparationNullableString(component.effective_lot_number, code),
    lot_number_source: lotSource,
    effective_expiration_date: preparationNullableString(component.effective_expiration_date, code),
    expiration_date_source: expirationSource,
  }
}

function parseReceiptPreparationGroup(value: unknown): ReceiptPreparationGroup {
  const code = 'invalid_receipt_preparation'
  const item = productObject(value, code)
  const revision = productInteger(item.group_revision_number, code)
  if (!Array.isArray(item.components) ||
      !Array.isArray(item.components_not_representable_in_future_stock) ||
      typeof item.is_current !== 'boolean' || typeof item.is_active !== 'boolean' ||
      revision < 1 ||
      item.group_condition_code !== null &&
        item.group_condition_code !== 'Intact' && item.group_condition_code !== 'Damaged')
    throw new ApiError(500, code)
  return {
    receipt_preparation_line_id: productId(item.receipt_preparation_line_id, code)!,
    group_key: productString(item.group_key, code),
    group_revision_number: revision,
    is_current: item.is_current,
    is_active: item.is_active,
    prepared_quantity: preparationDecimal(item.prepared_quantity, code, 4, 15)!,
    conforming_quantity: preparationDecimal(item.conforming_quantity, code, 4, 15)!,
    quarantined_quantity: preparationDecimal(item.quarantined_quantity, code, 4, 15)!,
    rejected_quantity: preparationDecimal(item.rejected_quantity, code, 4, 15)!,
    group_condition_code: item.group_condition_code,
    declared_lot_number: preparationNullableString(item.declared_lot_number, code),
    declared_expiration_date: preparationNullableString(item.declared_expiration_date, code),
    intended_location_label: preparationNullableString(item.intended_location_label, code),
    quality_description: preparationNullableString(item.quality_description, code),
    components: item.components.map(parseReceiptPreparationComponent),
    components_not_representable_in_future_stock:
      item.components_not_representable_in_future_stock.map(value => productId(value, code)!),
  }
}

function parseReceiptPreparationLine(value: unknown): ReceiptPreparationLine {
  const code = 'invalid_receipt_preparation'
  const item = productObject(value, code)
  if (!Array.isArray(item.groups)) throw new ApiError(500, code)
  return {
    purchase_order_line_id: productId(item.purchase_order_line_id, code)!,
    groups: item.groups.map(parseReceiptPreparationGroup),
  }
}

function parseReceiptPreparation(value: unknown): ReceiptPreparation {
  const code = 'invalid_receipt_preparation'
  const item = productObject(value, code)
  if (!Array.isArray(item.lines) || !Array.isArray(item.tickets))
    throw new ApiError(500, code)
  if (item.status_code !== 'Draft' && item.status_code !== 'Abandoned')
    throw new ApiError(500, code)
  if (item.package_condition_code !== 'Intact' && item.package_condition_code !== 'Damaged')
    throw new ApiError(500, code)
  return {
    receipt_preparation_id: productId(item.receipt_preparation_id, code)!,
    purchase_order_id: productId(item.purchase_order_id, code)!,
    supplier_id: productId(item.supplier_id, code)!,
    status_code: item.status_code,
    package_temperature_c: preparationDecimal(item.package_temperature_c, code, 2, 4, true, true),
    package_condition_code: item.package_condition_code,
    supplier_delivery_reference: preparationNullableString(item.supplier_delivery_reference, code),
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productString(item.created_by_user_id, code),
    updated_at_utc: preparationNullableString(item.updated_at_utc, code),
    updated_by_user_id: preparationNullableString(item.updated_by_user_id, code),
    abandoned_at_utc: preparationNullableString(item.abandoned_at_utc, code),
    abandoned_by_user_id: preparationNullableString(item.abandoned_by_user_id, code),
    abandon_reason: preparationNullableString(item.abandon_reason, code),
    lines: item.lines.map(parseReceiptPreparationLine),
    tickets: item.tickets.map(value => {
      const ticket = productObject(value, code)
      return {
        supplier_nonconformity_ticket_id: productId(ticket.supplier_nonconformity_ticket_id, code)!,
        ticket_number: productString(ticket.ticket_number, code),
        purchase_order_line_id: productId(ticket.purchase_order_line_id, code)!,
        group_key: productString(ticket.group_key, code),
        group_revision_number: productInteger(ticket.group_revision_number, code),
        component_product_id: productId(ticket.component_product_id, code, true),
        description: productString(ticket.description, code),
        status_code: productString(ticket.status_code, code),
        created_at_utc: productString(ticket.created_at_utc, code),
        created_by_user_id: productString(ticket.created_by_user_id, code),
      }
    }),
  }
}

function parseReceiptPreparationSummary(value: unknown): ReceiptPreparationSummary {
  const code = 'invalid_receipt_preparations'
  const item = productObject(value, code)
  if (item.status_code !== 'Draft' && item.status_code !== 'Abandoned')
    throw new ApiError(500, code)
  return {
    receipt_preparation_id: productId(item.receipt_preparation_id, code)!,
    purchase_order_id: productId(item.purchase_order_id, code)!,
    order_number: productString(item.order_number, code),
    supplier_name: productString(item.supplier_name, code),
    status_code: item.status_code,
    created_at_utc: productString(item.created_at_utc, code),
    created_by_user_id: productString(item.created_by_user_id, code),
    updated_at_utc: preparationNullableString(item.updated_at_utc, code),
    line_count: productInteger(item.line_count, code),
    group_count: productInteger(item.group_count, code),
    ticket_count: productInteger(item.ticket_count, code),
  }
}

async function parseReceiptPreparationVersion(response: Response): Promise<ReceiptPreparationVersion> {
  const preparation = parseReceiptPreparation(await losslessJson(response, 'invalid_receipt_preparation'))
  const header = response.headers.get('ETag')
  return {
    preparation,
    etag: header && /^"[A-Za-z0-9+/]{11}="$/.test(header) ? header : null,
  }
}

export async function listReceiptPreparations(
  page: number, pageSize: number,
): Promise<ReceiptPreparationsPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  const data = productObject(await losslessJson(
    await request(`?${query}`, {}, 'receipt-preparations'), 'invalid_receipt_preparations'),
  'invalid_receipt_preparations')
  if (!Array.isArray(data.items)) throw new ApiError(500, 'invalid_receipt_preparations')
  return {
    items: data.items.map(parseReceiptPreparationSummary),
    page: productInteger(data.page, 'invalid_receipt_preparations'),
    page_size: productInteger(data.page_size, 'invalid_receipt_preparations'),
    total_count: productInteger(data.total_count, 'invalid_receipt_preparations'),
  }
}

export async function getReceiptPreparation(receiptPreparationId: string): Promise<ReceiptPreparationVersion> {
  if (!validBigintId(receiptPreparationId)) throw new ApiError(400, 'invalid_receipt_preparation_id')
  return parseReceiptPreparationVersion(await request(receiptPreparationId, {}, 'receipt-preparations'))
}

export async function findReceiptPreparationBarcode(
  purchaseOrderId: string, barcode: string,
): Promise<ReceiptPreparationBarcodeLookup> {
  if (!validBigintId(purchaseOrderId) || !barcode.trim() || barcode.length > 80)
    throw new ApiError(400, 'invalid_receipt_preparation_barcode')
  const query = new URLSearchParams({ barcode })
  const item = productObject(await losslessJson(
    await request(`orders/${purchaseOrderId}/barcode?${query}`, {}, 'receipt-preparations'),
    'invalid_receipt_preparation_barcode'),
  'invalid_receipt_preparation_barcode')
  const status = item.match_status
  if (status !== 'Matched' && status !== 'Ambiguous' && status !== 'NotFound' &&
      status !== 'SnapshotUnavailable')
    throw new ApiError(500, 'invalid_receipt_preparation_barcode')
  const lineId = productId(item.purchase_order_line_id, 'invalid_receipt_preparation_barcode', true)
  const productName = preparationNullableString(item.product_name, 'invalid_receipt_preparation_barcode')
  if ((status === 'Matched') !== (lineId !== null && productName !== null))
    throw new ApiError(500, 'invalid_receipt_preparation_barcode')
  return { match_status: status, purchase_order_line_id: lineId, product_name: productName }
}

function receiptPreparationWriteJson(fields: ReceiptPreparationWriteFields): string {
  const number = (value: string, scale: number, integerDigits: number): LosslessNumber => {
    if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value) ||
        value.split('.')[0].length > integerDigits ||
        (value.split('.')[1]?.length ?? 0) > scale)
      throw new ApiError(400, 'invalid_receipt_preparation_quantity')
    return new LosslessNumber(value)
  }
  let temperature: LosslessNumber | null = null
  if (fields.package_temperature_c !== null) {
    if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(fields.package_temperature_c) ||
        fields.package_temperature_c.replace('-', '').split('.')[0].length > 4 ||
        (fields.package_temperature_c.split('.')[1]?.length ?? 0) > 2)
      throw new ApiError(400, 'invalid_receipt_preparation_temperature')
    temperature = new LosslessNumber(fields.package_temperature_c)
  }
  if (fields.package_condition_code !== 'Intact' && fields.package_condition_code !== 'Damaged')
    throw new ApiError(400, 'invalid_receipt_preparation')
  if (fields.supplier_delivery_reference !== null &&
      (!fields.supplier_delivery_reference.trim() || fields.supplier_delivery_reference.length > 120 ||
       fields.supplier_delivery_reference !== fields.supplier_delivery_reference.trim()))
    throw new ApiError(400, 'invalid_receipt_preparation')
  if (fields.lines.length < 1 || fields.lines.length > 100 || fields.tickets.length > 100)
    throw new ApiError(400, 'invalid_receipt_preparation')
  const lineIds = new Set<string>()
  const groupKeys = new Set<string>()
  const groupInfo = new Map<string, { lineId: string; active: boolean; componentIds: Set<string> }>()
  let groupCount = 0
  const lines = fields.lines.map(line => {
    if (!validBigintId(line.purchase_order_line_id) || lineIds.has(line.purchase_order_line_id))
      throw new ApiError(400, 'invalid_receipt_preparation_line')
    lineIds.add(line.purchase_order_line_id)
    if (line.groups.length < 1 || line.groups.length > 100)
      throw new ApiError(400, 'invalid_receipt_preparation_group')
    const groups = line.groups.map(group => {
      groupCount++
      if (groupCount > 100 ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(group.group_key) ||
          groupKeys.has(group.group_key) || typeof group.is_active !== 'boolean')
        throw new ApiError(400, 'invalid_receipt_preparation_group')
      groupKeys.add(group.group_key)
      if (group.declared_expiration_date !== null &&
          !/^\d{4}-\d{2}-\d{2}$/u.test(group.declared_expiration_date) ||
          group.group_condition_code !== null &&
            group.group_condition_code !== 'Intact' && group.group_condition_code !== 'Damaged')
        throw new ApiError(400, 'invalid_receipt_preparation_group')
      const optionalText = [group.declared_lot_number, group.intended_location_label, group.quality_description]
      if (optionalText.some(value => value !== null &&
        (!value.trim() || value !== value.trim())))
        throw new ApiError(400, 'invalid_receipt_preparation_group')
      const componentIds = new Set<string>()
      const components = group.components.map(component => {
        if (!validBigintId(component.component_product_id) || componentIds.has(component.component_product_id) ||
            component.declared_lot_number_override !== null &&
              (!component.declared_lot_number_override.trim() ||
               component.declared_lot_number_override !== component.declared_lot_number_override.trim()) ||
            component.declared_expiration_date_override !== null &&
              !/^\d{4}-\d{2}-\d{2}$/u.test(component.declared_expiration_date_override))
          throw new ApiError(400, 'invalid_receipt_preparation_component')
        componentIds.add(component.component_product_id)
        return {
          component_product_id: new LosslessNumber(component.component_product_id),
          declared_lot_number_override: component.declared_lot_number_override,
          declared_expiration_date_override: component.declared_expiration_date_override,
        }
      })
      groupInfo.set(group.group_key, {
        lineId: line.purchase_order_line_id,
        active: group.is_active,
        componentIds,
      })
      return {
        group_key: group.group_key,
        is_active: group.is_active,
        conforming_quantity: number(group.conforming_quantity, 4, 15),
        quarantined_quantity: number(group.quarantined_quantity, 4, 15),
        rejected_quantity: number(group.rejected_quantity, 4, 15),
        group_condition_code: group.group_condition_code,
        declared_lot_number: group.declared_lot_number,
        declared_expiration_date: group.declared_expiration_date,
        intended_location_label: group.intended_location_label,
        quality_description: group.quality_description,
        components,
      }
    })
    return {
      purchase_order_line_id: new LosslessNumber(line.purchase_order_line_id),
      groups,
    }
  })
  const ticketIds = new Set<string>()
  const tickets = fields.tickets.map(ticket => {
    const group = groupInfo.get(ticket.group_key)
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(ticket.issue_idempotency_key) ||
        ticketIds.has(ticket.issue_idempotency_key) || !group || !group.active ||
        ticket.component_product_id !== null && !group.componentIds.has(ticket.component_product_id) ||
        ticket.component_product_id !== null && !validBigintId(ticket.component_product_id) ||
        !ticket.description.trim() || ticket.description !== ticket.description.trim() || ticket.description.length > 1000)
      throw new ApiError(400, 'invalid_receipt_preparation_ticket')
    ticketIds.add(ticket.issue_idempotency_key)
    return {
      issue_idempotency_key: ticket.issue_idempotency_key,
      group_key: ticket.group_key,
      component_product_id: ticket.component_product_id === null
        ? null
        : new LosslessNumber(ticket.component_product_id),
      description: ticket.description,
    }
  })
  const body = {
    package_temperature_c: temperature,
    package_condition_code: fields.package_condition_code,
    supplier_delivery_reference: fields.supplier_delivery_reference,
    lines,
    tickets,
  }
  const json = stringify(body)
  if (!json) throw new ApiError(500, 'invalid_receipt_preparation')
  return json
}

async function assertReceiptPreparationAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
}

export async function createReceiptPreparation(
  purchaseOrderId: string, fields: ReceiptPreparationWriteFields, userId: string,
): Promise<ReceiptPreparationVersion> {
  const body = receiptPreparationWriteJson(fields)
  return withAuthLock(async () => {
    await assertReceiptPreparationAdmin(userId)
    if (!validBigintId(purchaseOrderId)) throw new ApiError(400, 'invalid_purchase_order_id')
    const token = await csrf()
    return parseReceiptPreparationVersion(await request(`orders/${purchaseOrderId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token },
      body,
    }, 'receipt-preparations'))
  })
}

export async function updateReceiptPreparation(
  receiptPreparationId: string, fields: ReceiptPreparationWriteFields, etag: string, userId: string,
): Promise<ReceiptPreparationVersion> {
  const body = receiptPreparationWriteJson(fields)
  return withAuthLock(async () => {
    await assertReceiptPreparationAdmin(userId)
    if (!validBigintId(receiptPreparationId)) throw new ApiError(400, 'invalid_receipt_preparation_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    const token = await csrf()
    return parseReceiptPreparationVersion(await request(receiptPreparationId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token, 'If-Match': etag },
      body,
    }, 'receipt-preparations'))
  })
}

export async function abandonReceiptPreparation(
  receiptPreparationId: string, reason: string, etag: string, userId: string,
): Promise<ReceiptPreparationVersion> {
  return withAuthLock(async () => {
    await assertReceiptPreparationAdmin(userId)
    if (!validBigintId(receiptPreparationId)) throw new ApiError(400, 'invalid_receipt_preparation_id')
    if (!/^"[A-Za-z0-9+/]{11}="$/.test(etag)) throw new ApiError(428, 'if_match_required')
    if (!reason.trim() || reason !== reason.trim() || reason.length > 500)
      throw new ApiError(400, 'invalid_receipt_preparation_abandon_reason')
    const token = await csrf()
    return parseReceiptPreparationVersion(await request(`${receiptPreparationId}/abandon`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': token,
        'If-Match': etag,
      },
      body: JSON.stringify({ reason }),
    }, 'receipt-preparations'))
  })
}
