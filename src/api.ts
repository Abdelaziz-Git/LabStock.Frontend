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
  constructor(status: number, code = '', detail = '', errors: Record<string, string[]> = {}) {
    super('La requête a échoué')
    this.status = status
    this.code = code
    this.detail = detail
    this.errors = errors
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
    let problem: { code?: string; detail?: string; errors?: Record<string, string[]> } = {}
    if (response.headers.get('content-type')?.includes('json')) {
      try {
        problem = await response.json()
      } catch {
        // An invalid error body is still an HTTP error.
      }
    }
    throw new ApiError(response.status, problem.code, problem.detail, problem.errors)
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
