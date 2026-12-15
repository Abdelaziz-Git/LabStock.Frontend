import { ApiError, request, csrf, withAuthLock, me } from './client'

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
