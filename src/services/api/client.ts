export type User = {
  id: string
  email: string
  name: string
  role: string
  password_change_required: boolean
}

type ApiBlockingIssue = { code: string; message: string }

export class ApiError extends Error {
  status: number
  code: string
  detail: string
  errors: Record<string, string[]>
  blockingIssues: ApiBlockingIssue[]
  constructor(
    status: number, code = '', detail = '', errors: Record<string, string[]> = {},
    blockingIssues: ApiBlockingIssue[] = [],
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

export async function request(path: string, init: RequestInit = {}, scope = 'Auth'): Promise<Response> {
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

export async function csrf(): Promise<string> {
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

export async function withAuthLock<T>(callback: () => Promise<T>): Promise<T> {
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

export async function assertAdmin(userId: string): Promise<void> {
  const current = await me()
  if (current.password_change_required) throw new ApiError(403, 'password_change_required')
  if (current.id !== userId || current.role !== 'Admin') throw new ApiError(403, 'account_changed')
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
