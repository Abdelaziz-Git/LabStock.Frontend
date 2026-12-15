import { ApiError, request, csrf, withAuthLock, me } from './client'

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
