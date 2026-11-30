import { beforeEach, describe, expect, it, vi } from 'vitest'

// Coleção de temas e de vídeos simuladas; escritas passam por transação.
const mockTopicsGet = vi.fn()
const mockTopicDocGet = vi.fn()
const mockVideosGet = vi.fn()
const mockWhere = vi.fn()
const mockSelect = vi.fn()
const mockTxUpdate = vi.fn()
const mockTopicDoc = vi.fn()

const topicRef = {
  get: () => mockTopicDocGet(),
  firestore: {
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        get: () => mockTopicDocGet(),
        update: (_ref: unknown, data: unknown) => mockTxUpdate(data),
      }),
  },
}

const videosQuery = {
  where: (...args: unknown[]) => {
    mockWhere(...args)
    return videosQuery
  },
  select: (...args: unknown[]) => {
    mockSelect(...args)
    return videosQuery
  },
  get: () => mockVideosGet(),
}

vi.mock('./admin', () => ({
  getAdminDb: () => ({
    collection: () => ({
      doc: () => ({
        collection: (name: string) =>
          name === 'topics'
            ? {
                get: () => mockTopicsGet(),
                doc: (id: string) => {
                  mockTopicDoc(id)
                  return topicRef
                },
              }
            : videosQuery,
      }),
    }),
  }),
}))

vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'MOCK_SERVER_TIMESTAMP',
    delete: () => 'MOCK_DELETE',
  },
}))

import {
  getSiteTopic,
  getSiteTopicWithEpisodes,
  listSiteTopics,
  listTopicNames,
  markTopicIntroReviewed,
  patchTopicIntroText,
  saveGeneratedTopicIntro,
  saveGeneratedTopicIntroIfAbsent,
  SiteTopicIntroStateError,
} from './topics-admin'

const ts = (iso: string) => ({ toDate: () => new Date(iso) })

function topicDoc(id: string, data: Record<string, unknown>) {
  return { id, data: () => data }
}

function videoDoc(title: string, topics: unknown, publishedAt?: string) {
  return { data: () => ({ title, topics, ...(publishedAt ? { publishedAt: ts(publishedAt) } : {}) }) }
}

const intro = { status: 'draft', text: 'Intro', generatedAt: ts('2026-11-28T10:00:00Z') }

describe('listTopicNames', () => {
  beforeEach(() => vi.clearAllMocks())

  it('devolve os nomes em ordem alfabética', async () => {
    mockTopicsGet.mockResolvedValue({ docs: [topicDoc('B', { name: 'B' }), topicDoc('A', {})] })
    await expect(listTopicNames('p1')).resolves.toEqual(['A', 'B'])
  })
})

describe('listSiteTopics', () => {
  beforeEach(() => vi.clearAllMocks())

  it('conta os episódios por tema, omite tema sem episódio e ordena do maior para o menor', async () => {
    mockTopicsGet.mockResolvedValue({
      docs: [
        topicDoc('Gestão', { name: 'Gestão' }),
        topicDoc('Tecnologia', { name: 'Tecnologia', siteIntro: intro }),
        topicDoc('Vazio', { name: 'Vazio' }),
        topicDoc('Negócios', { name: 'Negócios' }),
      ],
    })
    mockVideosGet.mockResolvedValue({
      docs: [
        videoDoc('Ep 1', ['Tecnologia', 'Gestão']),
        videoDoc('Ep 2', ['Tecnologia', 'Tecnologia']),
        videoDoc('Ep 3', ['Negócios', 'Tecnologia']),
        videoDoc('Ep 4', ['Negócios']),
        videoDoc('Ep 5', undefined),
      ],
    })

    const topics = await listSiteTopics('p1')

    expect(mockWhere).toHaveBeenCalledWith('videoType', '==', 'episode')
    expect(topics.map((t) => [t.name, t.episodeCount])).toEqual([
      ['Tecnologia', 3],
      ['Negócios', 2],
      ['Gestão', 1],
    ])
    expect(topics[0].siteIntro).toEqual(intro)
    expect(topics[1].siteIntro).toBeNull()
  })

  it('usa o id do documento quando não há nome; introdução inválida vira null, mas o estado cru vem em siteIntroStatus', async () => {
    mockTopicsGet.mockResolvedValue({
      docs: [topicDoc('IA', { siteIntro: { status: 'draft' } })],
    })
    mockVideosGet.mockResolvedValue({ docs: [videoDoc('Ep', ['IA'])] })

    const topics = await listSiteTopics('p1')
    expect(topics).toEqual([{ id: 'IA', name: 'IA', episodeCount: 1, siteIntro: null, siteIntroStatus: 'draft' }])
  })
})

describe('critério único de episódio do tema (título não vazio)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('a contagem da lista é a mesma quantidade de títulos enviada ao LLM', async () => {
    mockTopicsGet.mockResolvedValue({ docs: [topicDoc('IA', { name: 'IA' }), topicDoc('Vazios', { name: 'Vazios' })] })
    mockTopicDocGet.mockResolvedValue({ exists: true, id: 'IA', data: () => ({ name: 'IA' }) })
    mockVideosGet.mockResolvedValue({
      docs: [videoDoc('Ep 1', ['IA']), videoDoc('  ', ['IA', 'Vazios']), videoDoc('', ['Vazios']), videoDoc('Ep 2', ['IA'])],
    })

    const topics = await listSiteTopics('p1')
    const topic = await getSiteTopicWithEpisodes('p1', 'IA')

    expect(topics.map((t) => [t.name, t.episodeCount])).toEqual([['IA', 2]])
    expect(topic?.episodeCount).toBe(2)
    expect(topic?.episodeTitles).toHaveLength(2)
  })
})

describe('getSiteTopicWithEpisodes', () => {
  beforeEach(() => vi.clearAllMocks())

  it('devolve o tema com os títulos dos episódios, do mais novo para o mais antigo', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, id: 'IA', data: () => ({ name: 'IA' }) })
    mockVideosGet.mockResolvedValue({
      docs: [
        videoDoc('Antigo', ['IA'], '2025-01-01T00:00:00Z'),
        videoDoc('Outro tema', ['Gestão'], '2026-01-01T00:00:00Z'),
        videoDoc('Novo', ['IA'], '2026-06-01T00:00:00Z'),
      ],
    })

    const topic = await getSiteTopicWithEpisodes('p1', 'IA')
    expect(mockTopicDoc).toHaveBeenCalledWith('IA')
    expect(topic).toEqual({
      id: 'IA',
      name: 'IA',
      episodeCount: 2,
      siteIntro: null,
      siteIntroStatus: null,
      episodeTitles: ['Novo', 'Antigo'],
    })
  })

  it('devolve null para tema inexistente', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: false, id: 'X', data: () => undefined })
    mockVideosGet.mockResolvedValue({ docs: [] })
    await expect(getSiteTopicWithEpisodes('p1', 'X')).resolves.toBeNull()
  })
})

describe('getSiteTopic', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lê o nome e a introdução gravada, ou null', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA', siteIntro: intro }) })
    await expect(getSiteTopic('p1', 'IA')).resolves.toEqual({ id: 'IA', name: 'IA', siteIntro: intro, siteIntroStatus: intro.status })
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({}) })
    await expect(getSiteTopic('p1', 'IA')).resolves.toEqual({ id: 'IA', name: 'IA', siteIntro: null, siteIntroStatus: null })
    mockTopicDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(getSiteTopic('p1', 'IA')).resolves.toBeNull()
  })
})

describe('saveGeneratedTopicIntroIfAbsent (geração automática)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sem introdução: grava como draft', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA' }) })
    await expect(saveGeneratedTopicIntroIfAbsent('p1', 'IA', ' Texto ')).resolves.toEqual({ saved: true })
    expect(mockTxUpdate).toHaveBeenCalledWith({
      'siteIntro.status': 'draft',
      'siteIntro.text': 'Texto',
      'siteIntro.generatedAt': 'MOCK_SERVER_TIMESTAMP',
    })
  })

  it('com introdução (mesmo inválida): não sobrescreve', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA', siteIntro: { status: 'reviewed' } }) })
    await expect(saveGeneratedTopicIntroIfAbsent('p1', 'IA', 'Texto')).resolves.toEqual({ saved: false })
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA', siteIntro: { lixo: 1 } }) })
    await expect(saveGeneratedTopicIntroIfAbsent('p1', 'IA', 'Texto')).resolves.toEqual({ saved: false })
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })

  it('tema inexistente: TOPIC_NOT_FOUND', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(saveGeneratedTopicIntroIfAbsent('p1', 'X', 'Texto')).rejects.toBeInstanceOf(SiteTopicIntroStateError)
  })
})

describe('saveGeneratedTopicIntro', () => {
  beforeEach(() => vi.clearAllMocks())

  it('grava como draft por caminho com ponto, remove reviewedAt e devolve o estado anterior', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA', siteIntro: { status: 'reviewed' } }) })

    await expect(saveGeneratedTopicIntro('p1', 'IA', '  Texto novo  ')).resolves.toEqual({ previousStatus: 'reviewed' })
    expect(mockTxUpdate).toHaveBeenCalledWith({
      'siteIntro.status': 'draft',
      'siteIntro.text': 'Texto novo',
      'siteIntro.generatedAt': 'MOCK_SERVER_TIMESTAMP',
      'siteIntro.reviewedAt': 'MOCK_DELETE',
    })
  })

  it('previousStatus null quando não havia introdução', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA' }) })
    await expect(saveGeneratedTopicIntro('p1', 'IA', 'Texto')).resolves.toEqual({ previousStatus: null })
  })

  it('não cria tema: lança TOPIC_NOT_FOUND e não grava', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(saveGeneratedTopicIntro('p1', 'X', 'Texto')).rejects.toBeInstanceOf(SiteTopicIntroStateError)
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })

  it('recusa texto vazio sem gravar', async () => {
    await expect(saveGeneratedTopicIntro('p1', 'IA', '  ')).rejects.toThrow()
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })
})

describe('markTopicIntroReviewed', () => {
  beforeEach(() => vi.clearAllMocks())

  it('grava o texto, reviewed e reviewedAt, sem tocar generatedAt', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ siteIntro: { status: 'draft' } }) })
    await markTopicIntroReviewed('p1', 'IA', 'Texto revisado')
    expect(mockTxUpdate).toHaveBeenCalledWith({
      'siteIntro.text': 'Texto revisado',
      'siteIntro.status': 'reviewed',
      'siteIntro.reviewedAt': 'MOCK_SERVER_TIMESTAMP',
    })
  })

  it('lança NOT_FOUND quando o tema não tem introdução', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ name: 'IA' }) })
    await expect(markTopicIntroReviewed('p1', 'IA', 'Texto')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })

  it('lança TOPIC_NOT_FOUND quando o tema não existe', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(markTopicIntroReviewed('p1', 'X', 'Texto')).rejects.toMatchObject({ code: 'TOPIC_NOT_FOUND' })
  })
})

describe('patchTopicIntroText', () => {
  beforeEach(() => vi.clearAllMocks())

  it('Rascunho: grava só siteIntro.text, aparado', async () => {
    mockTopicDocGet.mockResolvedValue({ exists: true, data: () => ({ siteIntro: { status: 'draft' } }) })
    await patchTopicIntroText('p1', 'IA', '  Editado ')
    expect(mockTxUpdate).toHaveBeenCalledWith({ 'siteIntro.text': 'Editado' })
  })

  it.each([
    ['Revisado', { exists: true, data: () => ({ siteIntro: { status: 'reviewed' } }) }, 'NOT_DRAFT'],
    ['sem introdução', { exists: true, data: () => ({ name: 'IA' }) }, 'NOT_FOUND'],
    ['tema inexistente', { exists: false, data: () => undefined }, 'TOPIC_NOT_FOUND'],
  ])('%s: recusa sem gravar', async (_label, snapshot, code) => {
    mockTopicDocGet.mockResolvedValue(snapshot)
    await expect(patchTopicIntroText('p1', 'IA', 'Texto')).rejects.toMatchObject({ code })
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })

  it('recusa texto vazio sem gravar', async () => {
    await expect(patchTopicIntroText('p1', 'IA', ' ')).rejects.toThrow()
    expect(mockTxUpdate).not.toHaveBeenCalled()
  })
})
