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
  status_code: 'Draft' | 'Abandoned' | 'Accepted'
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
  accepted_at_utc: string | null
  accepted_by_user_id: string | null
  official_receipt: ReceiptPreparationOfficialReceipt | null
  lines: ReceiptPreparationLine[]
  tickets: SupplierNonconformityTicket[]
}

export type ReceiptPreparationOfficialReceipt = {
  receipt_id: string
  receipt_number: string
  status_code: string
  received_at_utc: string
  warehouse_id: string
  warehouse_code: string
  groups: ReceiptPreparationAcceptedGroup[]
}

export type ReceiptPreparationAcceptedGroup = {
  group_key: string
  purchase_order_line_id: string
  accepted_quantity: string
  quarantined_quantity: string
  rejected_quantity: string
  lot_number: string | null
  storage_location_id: string | null
  storage_location_code: string | null
}

export type ReceiptPreparationSummary = {
  receipt_preparation_id: string
  purchase_order_id: string
  order_number: string
  supplier_name: string
  status_code: 'Draft' | 'Abandoned' | 'Accepted'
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

function parseOfficialReceipt(value: unknown): ReceiptPreparationOfficialReceipt | null {
  if (value === null) return null
  const code = 'invalid_receipt_preparation'
  const item = productObject(value, code)
  if (!Array.isArray(item.groups)) throw new ApiError(500, code)
  return {
    receipt_id: productId(item.receipt_id, code)!,
    receipt_number: productString(item.receipt_number, code),
    status_code: productString(item.status_code, code),
    received_at_utc: productString(item.received_at_utc, code),
    warehouse_id: productId(item.warehouse_id, code)!,
    warehouse_code: productString(item.warehouse_code, code),
    groups: item.groups.map(value => {
      const group = productObject(value, code)
      return {
        group_key: productString(group.group_key, code),
        purchase_order_line_id: productId(group.purchase_order_line_id, code)!,
        accepted_quantity: preparationDecimal(group.accepted_quantity, code, 4, 15)!,
        quarantined_quantity: preparationDecimal(group.quarantined_quantity, code, 4, 15)!,
        rejected_quantity: preparationDecimal(group.rejected_quantity, code, 4, 15)!,
        lot_number: preparationNullableString(group.lot_number, code),
        storage_location_id: productId(group.storage_location_id, code, true),
        storage_location_code: preparationNullableString(group.storage_location_code, code),
      }
    }),
  }
}

function parseReceiptPreparation(value: unknown): ReceiptPreparation {
  const code = 'invalid_receipt_preparation'
  const item = productObject(value, code)
  if (!Array.isArray(item.lines) || !Array.isArray(item.tickets))
    throw new ApiError(500, code)
  if (item.status_code !== 'Draft' && item.status_code !== 'Abandoned' && item.status_code !== 'Accepted')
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
    accepted_at_utc: preparationNullableString(item.accepted_at_utc, code),
    accepted_by_user_id: preparationNullableString(item.accepted_by_user_id, code),
    official_receipt: parseOfficialReceipt(item.official_receipt),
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
  if (item.status_code !== 'Draft' && item.status_code !== 'Abandoned' && item.status_code !== 'Accepted')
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

export async function validateReceiptPreparation(
  receiptPreparationId: string,
  warehouseId: number,
  groupLocations: { group_key: string; storage_location_id: number }[],
  etag: string,
  userId: string,
): Promise<ReceiptPreparationVersion> {
  return withAuthLock(async () => {
    await assertReceiptPreparationAdmin(userId)
    if (!validBigintId(receiptPreparationId)) throw new ApiError(400, 'invalid_receipt_preparation_id')
    if (!Number.isSafeInteger(warehouseId) || warehouseId <= 0 ||
        groupLocations.some(item => !Number.isSafeInteger(item.storage_location_id) ||
          item.storage_location_id <= 0) ||
        !/^"[A-Za-z0-9+/]{11}="$/.test(etag))
      throw new ApiError(400, 'invalid_receipt_preparation_validation')
    const token = await csrf()
    return parseReceiptPreparationVersion(await request(`${receiptPreparationId}/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': token,
        'If-Match': etag,
      },
      body: stringify({
        warehouse_id: new LosslessNumber(String(warehouseId)),
        group_locations: groupLocations.map(item => ({
          group_key: item.group_key,
          storage_location_id: new LosslessNumber(String(item.storage_location_id)),
        })),
      }),
    }, 'receipt-preparations'))
  })
}
