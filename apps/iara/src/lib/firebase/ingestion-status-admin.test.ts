import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGet = vi.fn()
const mockDoc = vi.fn()
const mockCollection = vi.fn()

vi.mock('./admin', () => ({
  getAdminDb: vi.fn(() => ({ collection: mockCollection })),
}))
vi.mock('./config', () => ({ PODCAST_ID: 'pptnc' }))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { readInboxStatus } from './ingestion-status-admin'

const ts = (iso: string) => ({ toDate: () => new Date(iso) })

beforeEach(() => {
  vi.clearAllMocks()
  const chain = { doc: mockDoc, collection: mockCollection, get: mockGet }
  mockCollection.mockReturnValue(chain)
  mockDoc.mockReturnValue(chain)
})

describe('readInboxStatus', () => {
  it('lê o documento do podcast e devolve as datas em ISO', async () => {
    mockGet.mockResolvedValue({
      exists: true,
      data: () => ({
        lastRunAt: ts('2026-12-04T17:00:00.000Z'),
        lastRunOk: false,
        lastRunError: 'erro',
        newsletterMissing: true,
        lastNewsletterAt: ts('2026-12-04T11:00:00.000Z'),
      }),
    })

    expect(await readInboxStatus()).toEqual({
      lastRunAt: '2026-12-04T17:00:00.000Z',
      lastRunOk: false,
      lastRunError: 'erro',
      newsletterMissing: true,
      lastNewsletterAt: '2026-12-04T11:00:00.000Z',
    })
    expect(mockCollection.mock.calls.map((c) => c[0])).toEqual(['podcasts', 'ingestion_status'])
    expect(mockDoc.mock.calls.map((c) => c[0])).toEqual(['pptnc', 'inbox'])
  })

  it('podcast sem o job não tem documento', async () => {
    mockGet.mockResolvedValue({ exists: false, data: () => undefined })
    expect(await readInboxStatus()).toBeNull()
  })

  it('o documento do job antigo, só com a última newsletter, é lido', async () => {
    mockGet.mockResolvedValue({ exists: true, data: () => ({ lastNewsletterAt: ts('2026-12-01T10:00:00.000Z') }) })
    expect(await readInboxStatus()).toEqual({ lastNewsletterAt: '2026-12-01T10:00:00.000Z' })
  })

  it('valor inesperado não derruba a leitura', async () => {
    mockGet.mockResolvedValue({ exists: true, data: () => ({ lastRunAt: 'ontem', lastRunOk: 'sim' }) })
    expect(await readInboxStatus()).toEqual({})
  })

  it('falha na leitura não derruba o dashboard', async () => {
    mockGet.mockRejectedValue(new Error('sem rede'))
    expect(await readInboxStatus()).toBeNull()
  })
})
