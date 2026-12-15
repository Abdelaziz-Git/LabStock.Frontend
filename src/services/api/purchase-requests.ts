import { LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, me } from './client'
import {
  productObject,
  productString,
  productNullableString,
  productBoolean,
  productInteger,
  productId,
  normalizeProductQuantity,
  compareProductQuantities,
  validBigintId,
  productQuantity,
  losslessJson,
} from './catalogue-models'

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
