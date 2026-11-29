import { beforeEach, describe, expect, it, vi } from 'vitest'

const { stored, scheduledStored, scheduledQueryError, mockWhere, mockSelect, mockUpdate, mockCommit } = vi.hoisted(() => ({
  stored: new Map<string, Record<string, unknown>>(),
  /** Documentos com `scheduledPublishAt`; a consulta `<` é aplicada pelo mock. */
  scheduledStored: new Map<string, Record<string, unknown>>(),
  scheduledQueryError: { current: null as Error | null },
  mockWhere: vi.fn(),
  mockSelect: vi.fn(),
  mockUpdate: vi.fn(),
  mockCommit: vi.fn(),
}))

vi.mock('firebase-admin/firestore', () => ({
  Timestamp: {
    fromDate: (date: Date) => ({ toMillis: () => date.getTime() }),
    now: () => ({ toMillis: () => Date.now() }),
  },
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}))
vi.mock('@/lib/firebase/admin', () => ({
  getAdminDb: () => ({
    batch: () => ({ update: mockUpdate, commit: mockCommit }),
    collection: () => ({
      doc: () => ({
        collection: () => ({
          doc: (id: string) => ({ id }),
          where: (...args: unknown[]) => {
            mockWhere(...args)
            const [field, , value] = args as [string, string, { toMillis(): number }]
            const isScheduled = field === 'scheduledPublishAt'
            const source = isScheduled
              ? new Map(Array.from(scheduledStored).filter(([, data]) =>
                (data.scheduledPublishAt as { toMillis(): number }).toMillis() < value.toMillis()))
              : stored
            return {
              select: (...fields: string[]) => {
                mockSelect(...fields)
                return {
                  get: async () => {
                    if (isScheduled && scheduledQueryError.current) throw scheduledQueryError.current
                    return {
                      size: source.size,
                      docs: Array.from(source, ([id, data]) => ({ id, data: () => data })),
                    }
                  },
                }
              },
            }
          },
        }),
      }),
    }),
  }),
}))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { effectivePublishedAt, refreshPublicationDates } from './refresh-publication-dates'

const ts = (iso: string) => ({ toMillis: () => new Date(iso).getTime() })
const live = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  publishedAt: '2026-10-04T15:00:00Z',
  privacyStatus: 'private',
  ...extra,
})

function run(liveVideos: Array<Record<string, unknown>>) {
  const youtube = { getVideoDetailsBatch: vi.fn(async () => liveVideos as never) }
  return { youtube, promise: refreshPublicationDates({ podcastId: 'pptnc', youtube }) }
}

describe('effectivePublishedAt', () => {
  it('agendado: a data do agendamento', () => {
    expect(effectivePublishedAt({ publishedAt: '2026-10-04T15:00:00Z', publishAt: '2026-10-13T10:00:00Z' }))
      .toEqual(new Date('2026-10-13T10:00:00Z'))
  })

  it('sem agendamento (ou agendamento ilegível): a data de publicação', () => {
    expect(effectivePublishedAt({ publishedAt: '2026-10-04T15:00:00Z' })).toEqual(new Date('2026-10-04T15:00:00Z'))
    expect(effectivePublishedAt({ publishedAt: '2026-10-04T15:00:00Z', publishAt: 'x' }))
      .toEqual(new Date('2026-10-04T15:00:00Z'))
  })
})

describe('refreshPublicationDates', () => {
  beforeEach(() => {
    stored.clear()
    scheduledStored.clear()
    scheduledQueryError.current = null
    vi.clearAllMocks()
  })

  it('relê só os vídeos que o banco dá como não públicos, pelo ID', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private' })
    stored.set('b', { youtubePrivacyStatus: 'unlisted' })
    const { youtube, promise } = run([])

    const result = await promise

    expect(mockWhere).toHaveBeenCalledWith('youtubePrivacyStatus', 'in', ['private', 'unlisted'])
    expect(mockSelect).toHaveBeenCalledWith('youtubePrivacyStatus', 'effectivePublishedAt', 'publishedAt')
    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['a', 'b'])
    expect(result).toEqual({ checked: 2, updated: 0, datesChanged: 0 })
  })

  it('vídeo agendado depois de já estar na IAra: grava a data do agendamento', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })

    const result = await run([live('a', { publishAt: '2026-10-13T10:00:00Z' })]).promise

    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1 })
    const [ref, fields] = mockUpdate.mock.calls[0]
    expect(ref.id).toBe('a')
    expect(fields.effectivePublishedAt.toMillis()).toBe(new Date('2026-10-13T10:00:00Z').getTime())
    expect(fields.youtubePrivacyStatus).toBe('private')
    expect(mockCommit).toHaveBeenCalledTimes(1)
  })

  it('agendado que foi ao ar: fica com a data real de publicação e vira público', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-13T10:00:00Z') })

    await run([live('a', { privacyStatus: 'public', publishedAt: '2026-10-13T10:00:02Z' })]).promise

    const fields = mockUpdate.mock.calls[0][1]
    expect(fields.effectivePublishedAt.toMillis()).toBe(new Date('2026-10-13T10:00:02Z').getTime())
    expect(fields.youtubePrivacyStatus).toBe('public')
  })

  it('só toca em data e privacidade — nunca em status nem publishedAt', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private' })

    await run([live('a', { privacyStatus: 'public' })]).promise

    expect(Object.keys(mockUpdate.mock.calls[0][1]).sort())
      .toEqual(['effectivePublishedAt', 'visibilityUpdatedAt', 'youtubePrivacyStatus'])
  })

  it('nada mudou: não escreve', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })

    const result = await run([live('a')]).promise

    expect(result).toEqual({ checked: 1, updated: 0, datesChanged: 0 })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockCommit).not.toHaveBeenCalled()
  })

  it('mudança só de privacidade atualiza, mas não conta como data alterada', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })

    const result = await run([live('a', { privacyStatus: 'unlisted' })]).promise

    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 0 })
  })

  it('sem data efetiva gravada, compara com o publishedAt que ordenava a lista', async () => {
    stored.set('igual', { youtubePrivacyStatus: 'private', publishedAt: ts('2026-10-04T15:00:00Z') })
    stored.set('outra', { youtubePrivacyStatus: 'private', publishedAt: ts('2026-10-01T15:00:00Z') })

    const result = await run([live('igual'), live('outra')]).promise

    expect(result).toEqual({ checked: 2, updated: 2, datesChanged: 1 })
  })

  it('vídeo que o YouTube não devolve fica como está (ausência não é mudança)', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private' })
    stored.set('sumido', { youtubePrivacyStatus: 'private' })

    const result = await run([live('a', { publishAt: '2026-10-13T10:00:00Z' })]).promise

    expect(result).toEqual({ checked: 2, updated: 1, datesChanged: 1 })
    expect(mockUpdate.mock.calls.map(([ref]) => ref.id)).toEqual(['a'])
  })

  it('falha do YouTube não derruba o sync: devolve failed', async () => {
    stored.set('a', { youtubePrivacyStatus: 'private' })
    const youtube = { getVideoDetailsBatch: vi.fn().mockRejectedValue(new Error('quotaExceeded')) }

    const result = await refreshPublicationDates({ podcastId: 'pptnc', youtube })

    expect(result).toEqual({ checked: 1, updated: 0, datesChanged: 0, failed: true })
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})

describe('refreshPublicationDates — agendamento no passado (33.31)', () => {
  // Agendamento qua. 07:00:00 (passado); envio qui. anterior; instante real 07:00:27.
  const AGENDAMENTO = '2026-11-25T10:00:00Z'
  const ENVIO = '2026-11-19T23:48:03Z'
  const REAL = '2026-11-25T10:00:27Z'
  const publicLive = (id: string, publishedAt: string) => ({ id, publishedAt, privacyStatus: 'public' })

  beforeEach(() => {
    stored.clear()
    scheduledStored.clear()
    scheduledQueryError.current = null
    vi.clearAllMocks()
  })

  it('publicado depois do agendamento: grava só effectivePublishedAt com o instante real', async () => {
    scheduledStored.set('ep', {
      scheduledPublishAt: ts(AGENDAMENTO),
      effectivePublishedAt: ts(ENVIO),
      publishedAt: ts(ENVIO),
    })
    const { youtube, promise } = run([publicLive('ep', REAL)])

    const result = await promise

    expect(mockWhere).toHaveBeenCalledWith('scheduledPublishAt', '<', expect.anything())
    expect(mockSelect).toHaveBeenCalledWith('scheduledPublishAt', 'effectivePublishedAt', 'publishedAt')
    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['ep'])
    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1 })
    const [ref, fields] = mockUpdate.mock.calls[0]
    expect(ref.id).toBe('ep')
    expect(Object.keys(fields)).toEqual(['effectivePublishedAt'])
    expect(fields.effectivePublishedAt.toMillis()).toBe(new Date(REAL).getTime())
    expect(mockCommit).toHaveBeenCalledTimes(1)
  })

  it('sem effectivePublishedAt gravado, a data de publicação é o publishedAt', async () => {
    scheduledStored.set('ep', { scheduledPublishAt: ts(AGENDAMENTO), publishedAt: ts(ENVIO) })

    const result = await run([publicLive('ep', REAL)]).promise

    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1 })
    expect(mockUpdate.mock.calls[0][1].effectivePublishedAt.toMillis()).toBe(new Date(REAL).getTime())
  })

  it('já atualizado (publicação ≥ agendamento): não é relido', async () => {
    scheduledStored.set('ep', {
      scheduledPublishAt: ts(AGENDAMENTO),
      effectivePublishedAt: ts(REAL),
      publishedAt: ts(ENVIO),
    })
    scheduledStored.set('igual', { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(AGENDAMENTO) })
    const { youtube, promise } = run([])

    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith([])
    expect(result).toEqual({ checked: 0, updated: 0, datesChanged: 0 })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('agendamento no futuro (janela de membros): não é relido', async () => {
    scheduledStored.set('ep', { scheduledPublishAt: ts('2999-01-01T10:00:00Z'), publishedAt: ts(ENVIO) })
    const { youtube, promise } = run([])

    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith([])
    expect(result).toEqual({ checked: 0, updated: 0, datesChanged: 0 })
  })

  it('API ainda com a data do envio: nada é gravado e o vídeo segue pendente', async () => {
    scheduledStored.set('ep', {
      scheduledPublishAt: ts(AGENDAMENTO),
      effectivePublishedAt: ts(ENVIO),
      publishedAt: ts(ENVIO),
    })

    const first = await run([publicLive('ep', ENVIO)]).promise
    expect(first).toEqual({ checked: 1, updated: 0, datesChanged: 0 })
    expect(mockUpdate).not.toHaveBeenCalled()

    // Sync seguinte: continua no conjunto e é relido de novo.
    const { youtube, promise } = run([publicLive('ep', ENVIO)])
    await promise
    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['ep'])
  })

  it('sync seguinte à gravação: o vídeo não é relido', async () => {
    const doc: Record<string, unknown> = {
      scheduledPublishAt: ts(AGENDAMENTO),
      effectivePublishedAt: ts(ENVIO),
      publishedAt: ts(ENVIO),
    }
    scheduledStored.set('ep', doc)
    await run([publicLive('ep', REAL)]).promise
    // Aplica no "banco" o que foi gravado.
    Object.assign(doc, mockUpdate.mock.calls[0][1])

    const { youtube, promise } = run([publicLive('ep', REAL)])
    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenLastCalledWith([])
    expect(result).toEqual({ checked: 0, updated: 0, datesChanged: 0 })
  })

  it('vídeo só no conjunto dos não públicos segue a regra antiga, sem a consulta por agendamento afetá-lo', async () => {
    // A consulta por scheduledPublishAt não devolve quem não tem o campo.
    stored.set('privado', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })
    const { youtube, promise } = run([live('privado')])

    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['privado'])
    expect(result).toEqual({ checked: 1, updated: 0, datesChanged: 0 })
  })

  it('agendamento antecipado: grava o instante real mesmo anterior ao agendamento', async () => {
    const ANTECIPADO = '2026-11-24T10:00:12Z'
    scheduledStored.set('ep', { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(ENVIO) })

    const result = await run([publicLive('ep', ANTECIPADO)]).promise

    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1 })
    expect(mockUpdate.mock.calls[0][1].effectivePublishedAt.toMillis()).toBe(new Date(ANTECIPADO).getTime())
  })

  it('vídeo que o YouTube não devolve fica como está', async () => {
    scheduledStored.set('ep', { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(ENVIO) })

    const result = await run([]).promise

    expect(result).toEqual({ checked: 1, updated: 0, datesChanged: 0 })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('soma com o conjunto dos não públicos numa só releitura', async () => {
    stored.set('privado', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })
    scheduledStored.set('ep', { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(ENVIO) })
    const { youtube, promise } = run([
      live('privado', { publishAt: '2026-10-13T10:00:00Z' }),
      publicLive('ep', REAL),
    ])

    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledTimes(1)
    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['privado', 'ep'])
    expect(result).toEqual({ checked: 2, updated: 2, datesChanged: 2 })
    const byId = new Map(mockUpdate.mock.calls.map(([ref, fields]) => [ref.id, fields]))
    expect(Object.keys(byId.get('privado')).sort())
      .toEqual(['effectivePublishedAt', 'visibilityUpdatedAt', 'youtubePrivacyStatus'])
    expect(Object.keys(byId.get('ep'))).toEqual(['effectivePublishedAt'])
  })

  it('vídeo nos dois conjuntos segue a regra dos não públicos, relido uma vez', async () => {
    const data = {
      youtubePrivacyStatus: 'private',
      scheduledPublishAt: ts(AGENDAMENTO),
      effectivePublishedAt: ts(ENVIO),
    }
    stored.set('ep', data)
    scheduledStored.set('ep', data)
    const { youtube, promise } = run([publicLive('ep', REAL)])

    const result = await promise

    expect(youtube.getVideoDetailsBatch).toHaveBeenCalledWith(['ep'])
    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1 })
    expect(mockUpdate.mock.calls[0][1].youtubePrivacyStatus).toBe('public')
  })

  it('mais de 400 atualizações, dos dois conjuntos: um commit por lote cheio mais um no resto', async () => {
    const liveVideos: Array<Record<string, unknown>> = []
    for (let i = 0; i < 450; i++) {
      stored.set(`p${i}`, { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })
      liveVideos.push(live(`p${i}`, { publishAt: '2026-10-13T10:00:00Z' }))
    }
    for (let i = 0; i < 400; i++) {
      scheduledStored.set(`s${i}`, { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(ENVIO) })
      liveVideos.push(publicLive(`s${i}`, REAL))
    }

    const result = await run(liveVideos).promise

    expect(result).toEqual({ checked: 850, updated: 850, datesChanged: 850 })
    expect(mockUpdate).toHaveBeenCalledTimes(850)
    // 850 = 2 lotes cheios de 400 + 50 no resto.
    expect(mockCommit).toHaveBeenCalledTimes(3)
  })

  it('releitura falha: failed no resultado, sem gravar', async () => {
    scheduledStored.set('ep', { scheduledPublishAt: ts(AGENDAMENTO), effectivePublishedAt: ts(ENVIO) })
    const youtube = { getVideoDetailsBatch: vi.fn().mockRejectedValue(new Error('quotaExceeded')) }

    const result = await refreshPublicationDates({ podcastId: 'pptnc', youtube })

    expect(result).toEqual({ checked: 1, updated: 0, datesChanged: 0, failed: true })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('consulta por agendamento falha: o conjunto dos não públicos segue igual e devolve failed', async () => {
    stored.set('privado', { youtubePrivacyStatus: 'private', effectivePublishedAt: ts('2026-10-04T15:00:00Z') })
    scheduledQueryError.current = new Error('FAILED_PRECONDITION')

    const result = await run([live('privado', { publishAt: '2026-10-13T10:00:00Z' })]).promise

    expect(result).toEqual({ checked: 1, updated: 1, datesChanged: 1, failed: true })
    expect(mockUpdate.mock.calls[0][0].id).toBe('privado')
  })
})
