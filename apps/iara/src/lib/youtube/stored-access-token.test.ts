// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockUsersGet = vi.fn()
vi.mock('@/lib/firebase/admin', () => ({
  getAdminDb: () => ({
    collection: () => ({
      doc: () => ({ collection: () => ({ get: mockUsersGet }) }),
    }),
  }),
}))
vi.mock('@/lib/firebase/config', () => ({ PODCAST_ID: 'test-podcast' }))

const mockGetUserTokens = vi.fn()
const mockSaveUserTokens = vi.fn()
vi.mock('@/lib/firebase/tokens', () => ({
  getUserTokens: (id: string) => mockGetUserTokens(id),
  saveUserTokens: (...args: unknown[]) => mockSaveUserTokens(...args),
}))

const mockIsTokenExpired = vi.fn()
const mockRefreshAccessToken = vi.fn()
vi.mock('@/lib/auth/refresh-token', () => ({
  isTokenExpired: (expiresAt?: number) => mockIsTokenExpired(expiresAt),
  refreshAccessToken: (token: string) => mockRefreshAccessToken(token),
}))

const mockLog = vi.fn()
vi.mock('@/lib/logger', () => ({ log: (...args: unknown[]) => mockLog(...args) }))

import {
  resolveStoredAccessToken,
  resolveStoredUserId,
  StoredAccessTokenError,
} from './stored-access-token'

const ENV = 'TEST_STORED_YOUTUBE_USER_ID'
const OPTS = { userIdEnv: ENV, consumer: 'test job' }

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env[ENV]
  mockIsTokenExpired.mockReturnValue(false)
})

afterEach(() => {
  delete process.env[ENV]
})

describe('resolveStoredUserId', () => {
  it('a env informada vence, sem ler o banco', async () => {
    process.env[ENV] = 'user-env'
    await expect(resolveStoredUserId(ENV)).resolves.toBe('user-env')
    expect(mockUsersGet).not.toHaveBeenCalled()
    expect(mockLog).toHaveBeenCalledWith('INFO', 'Stored YouTube access: user resolved', {
      userId: 'user-env',
      source: 'env',
      userIdEnv: ENV,
    })
  })

  it('sem a env, escolhe o primeiro usuário com refresh token', async () => {
    mockUsersGet.mockResolvedValue({ docs: [{ id: 'a' }, { id: 'b' }] })
    mockGetUserTokens.mockImplementation(async (id: string) =>
      id === 'b' ? { accessToken: 't', refreshToken: 'r' } : { accessToken: 't' }
    )
    await expect(resolveStoredUserId(ENV)).resolves.toBe('b')
    expect(mockLog).toHaveBeenCalledWith('INFO', 'Stored YouTube access: user resolved', {
      userId: 'b',
      source: 'busca',
      userIdEnv: ENV,
    })
  })

  it('nenhum usuário com token: erro claro que cita a env do consumidor', async () => {
    mockUsersGet.mockResolvedValue({ docs: [] })
    await expect(resolveStoredUserId(ENV)).rejects.toThrow(
      `no user with stored OAuth tokens found (set ${ENV} or sign in)`
    )
    await expect(resolveStoredUserId(ENV)).rejects.toBeInstanceOf(StoredAccessTokenError)
  })
})

describe('resolveStoredAccessToken', () => {
  beforeEach(() => {
    process.env[ENV] = 'user-1'
  })

  it('token válido: devolve o guardado, sem renovar', async () => {
    mockGetUserTokens.mockResolvedValue({ accessToken: 'tok', refreshToken: 'ref', expiresAt: 9e9 })
    await expect(resolveStoredAccessToken(OPTS)).resolves.toBe('tok')
    expect(mockIsTokenExpired).toHaveBeenCalledWith(9e9)
    expect(mockRefreshAccessToken).not.toHaveBeenCalled()
    expect(mockSaveUserTokens).not.toHaveBeenCalled()
  })

  it('token expirado: renova, grava o novo preservando o refresh token e segue', async () => {
    mockGetUserTokens.mockResolvedValue({ accessToken: 'old', refreshToken: 'ref', expiresAt: 1 })
    mockIsTokenExpired.mockReturnValue(true)
    mockRefreshAccessToken.mockResolvedValue({ accessToken: 'new', expiresAt: 123 })

    await expect(resolveStoredAccessToken(OPTS)).resolves.toBe('new')
    expect(mockRefreshAccessToken).toHaveBeenCalledWith('ref')
    expect(mockSaveUserTokens).toHaveBeenCalledWith('user-1', {
      accessToken: 'new',
      refreshToken: 'ref',
      expiresAt: 123,
    })
    expect(mockLog).toHaveBeenCalledWith('INFO', 'YouTube token refreshed for test job', {
      userId: 'user-1',
    })
  })

  it('renovação recusada: o erro propaga e nada é gravado', async () => {
    mockGetUserTokens.mockResolvedValue({ accessToken: 'old', refreshToken: 'ref', expiresAt: 1 })
    mockIsTokenExpired.mockReturnValue(true)
    mockRefreshAccessToken.mockRejectedValue(new Error('invalid_grant'))

    await expect(resolveStoredAccessToken(OPTS)).rejects.toThrow('invalid_grant')
    expect(mockSaveUserTokens).not.toHaveBeenCalled()
  })

  it('expirado sem refresh token: erro claro', async () => {
    mockGetUserTokens.mockResolvedValue({ accessToken: 'old', expiresAt: 1 })
    mockIsTokenExpired.mockReturnValue(true)
    await expect(resolveStoredAccessToken(OPTS)).rejects.toThrow(
      'token expired and no refresh token for user user-1'
    )
  })

  it('usuário da env sem token guardado: erro claro', async () => {
    mockGetUserTokens.mockResolvedValue(null)
    await expect(resolveStoredAccessToken(OPTS)).rejects.toThrow('no tokens for user user-1')
  })
})
