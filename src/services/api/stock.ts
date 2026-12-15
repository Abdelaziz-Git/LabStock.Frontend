import { isLosslessNumber } from 'lossless-json'
import { ApiError, request } from './client'
import { losslessJson } from './catalogue-models'

// Quantities stay as decimal strings so that no precision is lost in the browser.
export type StockBalance = {
  product_id: string
  product_code: string
  product_name: string
  lot_id: string
  lot_number: string
  expiration_date: string | null
  lot_status_code: string
  warehouse_id: string
  warehouse_code: string
  storage_location_id: string
  location_code: string
  unit_of_measure_id: string
  unit_of_measure_code: string
  physical_quantity: string
  reserved_quantity: string
  blocked_quantity: string
  available_quantity: string
}

export type StockBalancesPage = {
  items: StockBalance[]
  page: number
  page_size: number
  total_count: number
}

export type StockBalanceFilters = {
  search: string
  storageLocationId: string | null
  lotStatusCode: string
  expiresOnOrBefore: string
  availableOnly: boolean
}

const decimalPattern = /^(0|[1-9]\d*)(\.\d+)?$/
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/
const maxBigintId = '9223372036854775807'

function invalid(): never {
  throw new ApiError(500, 'invalid_stock_balances')
}

function id(value: unknown): string {
  if (!isLosslessNumber(value) || !/^[1-9]\d*$/.test(value.toString())) invalid()
  const parsed = value.toString()
  if (parsed.length > 19 || (parsed.length === 19 && parsed > maxBigintId)) invalid()
  return parsed
}

function integer(value: unknown): number {
  if (!isLosslessNumber(value) || !/^\d+$/.test(value.toString())) invalid()
  const parsed = Number(value.toString())
  if (!Number.isSafeInteger(parsed)) invalid()
  return parsed
}

function validDate(value: string): boolean {
  const match = datePattern.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12) return false
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  const maximumDay = daysInMonth[month - 1]
  return day >= 1 && maximumDay !== undefined && day <= maximumDay
}

function text(value: unknown): string {
  if (typeof value !== 'string') invalid()
  return value
}

function quantity(value: unknown): string {
  if (!isLosslessNumber(value) || !decimalPattern.test(value.toString())) invalid()
  return value.toString()
}

function parseBalance(data: unknown): StockBalance {
  if (typeof data !== 'object' || data === null) invalid()
  const item = data as Record<string, unknown>
  const expiration = item.expiration_date
  if (expiration !== null && (typeof expiration !== 'string' || !validDate(expiration))) invalid()
  return {
    product_id: id(item.product_id),
    product_code: text(item.product_code),
    product_name: text(item.product_name),
    lot_id: id(item.lot_id),
    lot_number: text(item.lot_number),
    expiration_date: expiration,
    lot_status_code: text(item.lot_status_code),
    warehouse_id: id(item.warehouse_id),
    warehouse_code: text(item.warehouse_code),
    storage_location_id: id(item.storage_location_id),
    location_code: text(item.location_code),
    unit_of_measure_id: id(item.unit_of_measure_id),
    unit_of_measure_code: text(item.unit_of_measure_code),
    physical_quantity: quantity(item.physical_quantity),
    reserved_quantity: quantity(item.reserved_quantity),
    blocked_quantity: quantity(item.blocked_quantity),
    available_quantity: quantity(item.available_quantity),
  }
}

export async function listStockBalances(
  page: number,
  pageSize: number,
  filters: StockBalanceFilters,
): Promise<StockBalancesPage> {
  const query = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
  if (filters.search) query.set('search', filters.search)
  if (filters.storageLocationId !== null) query.set('storageLocationId', String(filters.storageLocationId))
  if (filters.lotStatusCode) query.set('lotStatusCode', filters.lotStatusCode)
  if (filters.expiresOnOrBefore) query.set('expiresOnOrBefore', filters.expiresOnOrBefore)
  if (filters.availableOnly) query.set('availableOnly', 'true')

  const data = await losslessJson(await request('', {}, `stock/balances?${query}`), 'invalid_stock_balances')
  if (typeof data !== 'object' || data === null) invalid()
  const pageData = data as Record<string, unknown>
  if (!Array.isArray(pageData.items)) invalid()
  return {
    items: pageData.items.map(parseBalance),
    page: integer(pageData.page),
    page_size: integer(pageData.page_size),
    total_count: integer(pageData.total_count),
  }
}
