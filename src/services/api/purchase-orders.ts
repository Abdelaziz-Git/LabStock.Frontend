import { isLosslessNumber, LosslessNumber, stringify } from 'lossless-json'
import { ApiError, request, csrf, withAuthLock, me } from './client'
import {
  productObject,
  productString,
  productInteger,
  productId,
  validBigintId,
  losslessJson,
} from './catalogue-models'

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
