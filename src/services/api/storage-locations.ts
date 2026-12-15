import { ApiError, request, csrf, withAuthLock, me } from './client'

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
