import { beforeEach, describe, expect, it, vi } from 'vitest'

// Coleção de vídeos em memória: id → slug gravado.
const slugsById = new Map<string, string>()
const mockUpdate = vi.fn()
const mockWhere = vi.fn()

vi.mock('@/lib/firebase/admin', () => ({
  getAdminDb: vi.fn(() => ({
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        collection: vi.fn(() => ({
          where: mockWhere.mockImplementation((field: string, op: string, value: string) => ({
            select: () => ({
              get: async () => ({
                docs: [...slugsById.entries()]
                  .filter(([, slug]) => field === 'slug' && op === '==' && slug === value)
                  .map(([id]) => ({ id })),
              }),
            }),
          })),
          doc: vi.fn((id: string) => ({ update: (data: unknown) => mockUpdate(id, data) })),
        })),
      })),
    })),
  })),
}))

vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { log } from '@/lib/logger'

import { assignEpisodeSlug, type EpisodeSlugVideo } from './assign-episode-slug'

const episode = (over: Partial<EpisodeSlugVideo> = {}): EpisodeSlugVideo => ({
  id: 'ep-1',
  title: 'Gestão de Produto',
  videoType: 'episode',
  youtubePrivacyStatus: 'private',
  ...over,
})

describe('assignEpisodeSlug', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    slugsById.clear()
  })

  it('primeiro envio: grava o slug calculado do título', async () => {
    const result = await assignEpisodeSlug('pptnc', episode())
    expect(result).toEqual({ written: true, slug: 'gestao-de-produto' })
    expect(mockUpdate).toHaveBeenCalledWith('ep-1', { slug: 'gestao-de-produto' })
  })

  it('grava só o campo slug', async () => {
    await assignEpisodeSlug('pptnc', episode())
    expect(Object.keys(mockUpdate.mock.calls[0][1] as object)).toEqual(['slug'])
  })

  it('reenvio antes de público: regrava com o título novo', async () => {
    slugsById.set('ep-1', 'gestao-de-produto')
    const result = await assignEpisodeSlug(
      'pptnc',
      episode({ title: 'Gestão de Produto na prática', slug: 'gestao-de-produto', youtubePrivacyStatus: 'unlisted' })
    )
    expect(result).toEqual({ written: true, slug: 'gestao-de-produto-na-pratica' })
    expect(mockUpdate).toHaveBeenCalledWith('ep-1', { slug: 'gestao-de-produto-na-pratica' })
  })

  it('reenvio com o mesmo título: o próprio slug não conta como colisão', async () => {
    slugsById.set('ep-1', 'gestao-de-produto')
    const result = await assignEpisodeSlug('pptnc', episode({ slug: 'gestao-de-produto' }))
    expect(result).toEqual({ written: true, slug: 'gestao-de-produto' })
  })

  it('reenvio depois de público: slug não muda', async () => {
    const result = await assignEpisodeSlug(
      'pptnc',
      episode({ title: 'Título novo', slug: 'gestao-de-produto', youtubePrivacyStatus: 'public' })
    )
    expect(result).toEqual({ written: false, reason: 'public-locked', slug: 'gestao-de-produto' })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(mockWhere).not.toHaveBeenCalled()
  })

  it('público sem slug: grava o slug calculado', async () => {
    const result = await assignEpisodeSlug('pptnc', episode({ youtubePrivacyStatus: 'public' }))
    expect(result).toEqual({ written: true, slug: 'gestao-de-produto' })
  })

  it('colisão: sufixo -2; se existir, -3', async () => {
    slugsById.set('outro', 'gestao-de-produto')
    expect(await assignEpisodeSlug('pptnc', episode())).toEqual({ written: true, slug: 'gestao-de-produto-2' })

    slugsById.set('mais-um', 'gestao-de-produto-2')
    mockUpdate.mockClear()
    expect(await assignEpisodeSlug('pptnc', episode({ id: 'ep-3' }))).toEqual({
      written: true,
      slug: 'gestao-de-produto-3',
    })
    expect(mockUpdate).toHaveBeenCalledWith('ep-3', { slug: 'gestao-de-produto-3' })
  })

  it('colisão: mantém o próprio sufixo quando o base é de outro episódio', async () => {
    slugsById.set('outro', 'gestao-de-produto')
    slugsById.set('ep-1', 'gestao-de-produto-2')
    const result = await assignEpisodeSlug('pptnc', episode({ slug: 'gestao-de-produto-2' }))
    expect(result).toEqual({ written: true, slug: 'gestao-de-produto-2' })
  })

  it('título sem caractere aproveitável: não grava e loga aviso', async () => {
    const result = await assignEpisodeSlug('pptnc', episode({ title: '🚀🔥' }))
    expect(result).toEqual({ written: false, reason: 'empty-slug' })
    expect(mockUpdate).not.toHaveBeenCalled()
    expect(vi.mocked(log)).toHaveBeenCalledWith('WARN', expect.any(String), expect.objectContaining({ videoId: 'ep-1' }))
  })

  it.each([undefined, ''])('title %j: empty-slug, sem consulta nem gravação', async (title) => {
    const result = await assignEpisodeSlug('pptnc', episode({ title: title as unknown as string }))
    expect(result).toEqual({ written: false, reason: 'empty-slug' })
    expect(mockWhere).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('teto de colisões: lança erro e não grava', async () => {
    slugsById.set('outro-1', 'gestao-de-produto')
    for (let n = 2; n <= 1000; n++) slugsById.set(`outro-${n}`, `gestao-de-produto-${n}`)
    await expect(assignEpisodeSlug('pptnc', episode())).rejects.toThrow('collision limit reached')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it.each(['cut', 'reel'] as const)('%s: nada é gravado', async (videoType) => {
    const result = await assignEpisodeSlug('pptnc', episode({ videoType }))
    expect(result).toEqual({ written: false, reason: 'not-episode' })
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('videoType ausente: nada é gravado', async () => {
    const result = await assignEpisodeSlug('pptnc', episode({ videoType: undefined }))
    expect(result).toEqual({ written: false, reason: 'not-episode' })
  })

  it('falha na gravação propaga o erro (quem chama decide)', async () => {
    mockUpdate.mockRejectedValueOnce(new Error('firestore down'))
    await expect(assignEpisodeSlug('pptnc', episode())).rejects.toThrow('firestore down')
  })
})
