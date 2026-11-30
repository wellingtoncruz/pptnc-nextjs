import { beforeEach, describe, expect, it, vi } from 'vitest'

import { act, renderHook, waitFor } from '@/test-utils'

vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { useSiteTopics } from './use-site-topics'

const mockFetch = vi.fn()

const topics = [
  { id: 'Tecnologia', name: 'Tecnologia', episodeCount: 103, siteIntro: null },
  { id: 'IA', name: 'IA', episodeCount: 101, siteIntro: null },
]

const okJson = (data: unknown) => ({ ok: true, json: () => Promise.resolve({ data }) })

describe('useSiteTopics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    global.fetch = mockFetch
  })

  it('lê a lista de temas', async () => {
    mockFetch.mockResolvedValue(okJson({ topics }))
    const { result } = renderHook(() => useSiteTopics())

    expect(result.current.isLoading).toBe(true)
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockFetch).toHaveBeenCalledWith('/api/site/topics', expect.anything())
    expect(result.current.topics).toEqual(topics)
    expect(result.current.error).toBeNull()
  })

  it('erro de leitura vira mensagem; refresh lança e mantém a mensagem', async () => {
    mockFetch.mockResolvedValue({ ok: false, json: () => Promise.resolve({ error: { message: 'Erro ao carregar os temas' } }) })
    const { result } = renderHook(() => useSiteTopics())

    await waitFor(() => expect(result.current.error).toBe('Erro ao carregar os temas'))
    await act(async () => {
      await expect(result.current.refresh()).rejects.toThrow('Erro ao carregar os temas')
    })
  })

  it('setTopicIntro troca a introdução de um tema sem reler', async () => {
    mockFetch.mockResolvedValue(okJson({ topics }))
    const { result } = renderHook(() => useSiteTopics())
    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const intro = { status: 'reviewed' as const, text: 'Intro', generatedAt: '2026-11-20T00:00:00.000Z' }
    act(() => result.current.setTopicIntro('IA', intro))

    expect(result.current.topics[1].siteIntro).toEqual(intro)
    expect(result.current.topics[0].siteIntro).toBeNull()
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})
