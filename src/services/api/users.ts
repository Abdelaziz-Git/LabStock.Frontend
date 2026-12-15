import { ApiError, request, csrf, withAuthLock, me } from './client'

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
