import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, changePassword, login, logout, passwordValid, session } from './api'

const user = { id: '1', email: 'test@example.test', name: 'Test', role: 'User', password_change_required: false }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const empty = (status = 204) => new Response(null, { status })

function installLocks() {
  let queue = Promise.resolve()
  Object.defineProperty(navigator, 'locks', { configurable: true, value: {
    request: (_name: string, callback: () => Promise<unknown>) => {
      const run = queue.then(callback)
      queue = run.then(() => undefined, () => undefined)
      return run
    },
  } })
}

beforeEach(() => {
  vi.restoreAllMocks()
  installLocks()
})

describe('client API', () => {
  it('envoie cookies et CSRF pour chaque écriture et recharge le jeton après connexion', async () => {
    const calls: { path: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = url.split('/').pop()!
      calls.push({ path, init })
      if (path === 'csrf') return json({ token: `csrf-${calls.length}` })
      if (path === 'me') return json(user)
      if (path === 'logout') return json(true)
      return empty()
    }))
    await login('test@example.test', 'secret-test')
    await changePassword('ancien-test', 'nouveau-test')
    await logout()
    expect(calls.map(c => c.path)).toEqual(['csrf', 'login', 'me', 'csrf', 'change-password', 'csrf', 'logout'])
    expect(calls.every(c => c.init.credentials === 'include')).toBe(true)
    for (const index of [1, 4, 6]) {
      expect((calls[index].init.headers as Record<string, string>)['X-CSRF-TOKEN']).toBe(`csrf-${index}`)
    }
    expect(JSON.parse(String(calls[4].init.body))).toEqual({ current_password: 'ancien-test', new_password: 'nouveau-test' })
  })

  it('coordonne les refresh concurrents entre deux instances représentant deux onglets', async () => {
    let active = false
    let rotations = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      if (url.endsWith('/refresh')) { rotations++; active = true; return empty() }
      return active ? json(user) : empty(401)
    }))
    vi.resetModules()
    const tabA = await import('./api')
    vi.resetModules()
    const tabB = await import('./api')
    expect(await Promise.all([tabA.session(), tabA.session(), tabB.session()])).toEqual([user, user, user])
    expect(rotations).toBe(1)
  })

  it('ne boucle pas après un refresh refusé et reconnaît le changement obligatoire', async () => {
    let rotations = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      if (url.endsWith('/refresh')) { rotations++; return json({ code: 'password_change_required' }, 403) }
      return empty(401)
    }))
    await expect(session()).rejects.toMatchObject({ status: 403, code: 'password_change_required' })
    expect(rotations).toBe(1)
  })

  it('sans Web Locks refuse la rotation et distingue erreur réseau et refus 403', async () => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined })
    const fetchMock = vi.fn(async () => empty(401))
    vi.stubGlobal('fetch', fetchMock)
    await expect(session()).rejects.toMatchObject({ status: 401, code: 'coordination_unavailable' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fetchMock.mockImplementation(async () => { throw new TypeError('network') })
    await expect(session()).rejects.toMatchObject({ status: 0 })
    fetchMock.mockImplementation(async () => empty(403))
    await expect(session()).rejects.toMatchObject({ status: 403 })
  })

  it('ne rejoue pas une écriture après erreur réseau', async () => {
    let writes = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/csrf')) return json({ token: 'csrf' })
      writes++
      throw new TypeError('network')
    }))
    await expect(changePassword('ancien', 'nouveau')).rejects.toBeInstanceOf(ApiError)
    expect(writes).toBe(1)
  })

  it('respecte la limite UTF-8 et les règles de mot de passe', () => {
    expect(passwordValid('        ')).toBe(false)
    expect(passwordValid('1234567')).toBe(false)
    expect(passwordValid('é'.repeat(36))).toBe(true)
    expect(passwordValid('é'.repeat(37))).toBe(false)
  })
})
