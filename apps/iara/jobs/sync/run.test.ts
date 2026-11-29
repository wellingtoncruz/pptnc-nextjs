// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

vi.mock('../../src/lib/firebase/config', () => ({ PODCAST_ID: 'test-podcast' }))

const mockSyncVideos = vi.fn()
vi.mock('../../src/lib/sync/sync-videos', () => ({
  syncVideos: (...args: unknown[]) => mockSyncVideos(...args),
}))

const mockResolveStoredAccessToken = vi.fn()
vi.mock('../../src/lib/youtube/stored-access-token', () => ({
  resolveStoredAccessToken: (...args: unknown[]) => mockResolveStoredAccessToken(...args),
}))

import { main, runSyncJob } from './run'

const RESULT = { added: 2, addedAsSent: 1, skipped: 10, liveBroadcastsExcluded: 0, newVideos: 3 }

let logSpy: MockInstance<typeof console.log>
let errorSpy: MockInstance<typeof console.error>
let exitSpy: MockInstance<typeof process.exit>

beforeEach(() => {
  vi.clearAllMocks()
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
})

afterEach(() => {
  logSpy.mockRestore()
  errorSpy.mockRestore()
  exitSpy.mockRestore()
})

describe('runSyncJob', () => {
  it('resolve o acesso guardado pela env SYNC_YOUTUBE_USER_ID e chama o mesmo syncVideos', async () => {
    mockResolveStoredAccessToken.mockResolvedValue('tok')
    mockSyncVideos.mockResolvedValue(RESULT)

    await expect(runSyncJob()).resolves.toEqual(RESULT)
    expect(mockResolveStoredAccessToken).toHaveBeenCalledWith({
      userIdEnv: 'SYNC_YOUTUBE_USER_ID',
      consumer: 'iara-sync job',
    })
    expect(mockSyncVideos).toHaveBeenCalledWith('test-podcast', 'tok')
  })
})

describe('main', () => {
  it('sucesso: resultado em JSON numa linha e exit(0) explícito', async () => {
    mockResolveStoredAccessToken.mockResolvedValue('tok')
    mockSyncVideos.mockResolvedValue(RESULT)

    await main()

    const lines = logSpy.mock.calls.map((c: unknown[]) => String(c[0]))
    const jsonLine = lines.find((l: string) => l.startsWith('{'))
    expect(jsonLine).toBeDefined()
    expect(jsonLine).not.toContain('\n')
    expect(JSON.parse(jsonLine!)).toEqual({
      job: 'iara-sync',
      ok: true,
      podcastId: 'test-podcast',
      result: RESULT,
    })
    expect(exitSpy).toHaveBeenCalledTimes(1)
    expect(exitSpy).toHaveBeenCalledWith(0)
  })

  it('sem acesso guardado: exit 1 com o motivo no log, sem chamar o Sync', async () => {
    mockResolveStoredAccessToken.mockRejectedValue(
      new Error('no user with stored OAuth tokens found (set SYNC_YOUTUBE_USER_ID or sign in)')
    )

    await main()

    expect(mockSyncVideos).not.toHaveBeenCalled()
    expect(errorSpy).toHaveBeenCalledWith(
      '[iara-sync] FATAL:',
      expect.stringContaining(
        'no user with stored OAuth tokens found (set SYNC_YOUTUBE_USER_ID or sign in)'
      )
    )
    expect(exitSpy).toHaveBeenCalledTimes(1)
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('renovação recusada: exit 1', async () => {
    mockResolveStoredAccessToken.mockRejectedValue(new Error('invalid_grant'))
    await main()
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('erro do YouTube ou do banco dentro do Sync: exit 1 com a mensagem', async () => {
    mockResolveStoredAccessToken.mockResolvedValue('tok')
    mockSyncVideos.mockRejectedValue(new Error('YouTube API 403: quotaExceeded'))

    await main()

    const logged = String(errorSpy.mock.calls[0][1])
    expect(errorSpy.mock.calls[0][0]).toBe('[iara-sync] FATAL:')
    expect(logged).toContain('YouTube API 403: quotaExceeded')
    expect(logged).toContain('at ') // stack preservada
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('valor lançado que não é Error: loga em JSON, nunca [object Object]', async () => {
    mockResolveStoredAccessToken.mockRejectedValue({ code: 503, reason: 'backendError' })
    await main()
    expect(errorSpy).toHaveBeenCalledWith(
      '[iara-sync] FATAL:',
      '{"code":503,"reason":"backendError"}'
    )
    expect(exitSpy).toHaveBeenCalledWith(1)
  })
})
