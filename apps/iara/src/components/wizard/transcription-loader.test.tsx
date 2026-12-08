import { act, render, screen, waitFor } from '@/test-utils'
import userEvent from '@testing-library/user-event'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'

import type { Video } from '@/types/video'

import { TranscriptionLoader } from './transcription-loader'

// Mock next/navigation
const mockPush = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}))

// Mock logger
vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

const mockVideo: Video = {
  id: 'video-123',
  podcastId: 'pptnc',
  title: 'Test Video',
  description: 'Test description',
  duration: 3600,
  thumbnails: { high: { url: 'https://example.com/thumb.jpg' } },
  status: 'new',
  videoType: 'episode',
  standalone: false,
  publishedAt: { toDate: () => new Date('2026-12-07T10:00:00Z') } as never,
  createdAt: { toDate: () => new Date('2026-12-07T10:00:00Z') } as never,
  updatedAt: { toDate: () => new Date('2026-12-07T10:00:00Z') } as never,
}

describe('TranscriptionLoader', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    mockPush.mockClear()
  })

  afterEach(() => {
    global.fetch = originalFetch
    vi.restoreAllMocks()
  })

  describe('loading state', () => {
    it('shows loading spinner and message on mount', () => {
      // Mock fetch that never resolves
      global.fetch = vi.fn().mockImplementation(() => new Promise(() => {}))

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      expect(screen.getByTestId('transcription-loader')).toBeInTheDocument()
      expect(screen.getByText('Estamos transcrevendo o seu vídeo...')).toBeInTheDocument()
    })
  })

  describe('success state', () => {
    it('calls onSuccess with transcription data when fetched', async () => {
      const onSuccess = vi.fn()

      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          data: {
            transcriptionSRT: 'SRT content',
            transcriptionTXT: 'TXT content',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={onSuccess}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith({
          transcriptionSRT: 'SRT content',
          transcriptionTXT: 'TXT content',
        })
      })
    })
  })

  describe('error states', () => {
    it('shows TRANSCRIPTION_UNAVAILABLE error with Voltar button only', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: 'TRANSCRIPTION_UNAVAILABLE',
            message: 'Not available',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      expect(
        screen.getByText(/Esse vídeo ainda está em processamento pelo YouTube/i)
      ).toBeInTheDocument()

      // Should have Voltar button but NOT Tentar novamente (not retryable)
      expect(screen.getByRole('button', { name: /voltar/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /tentar novamente/i })).not.toBeInTheDocument()
    })

    it('shows QUOTA_EXCEEDED error with Voltar button only', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: 'QUOTA_EXCEEDED',
            message: 'Quota exceeded',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      expect(
        screen.getByText(/Limite de requisições atingido/i)
      ).toBeInTheDocument()

      // Should have Voltar button but NOT Tentar novamente (not retryable)
      expect(screen.getByRole('button', { name: /voltar/i })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /tentar novamente/i })).not.toBeInTheDocument()
    })

    it('shows network error with both Voltar and Tentar novamente buttons', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      expect(
        screen.getByText(/Erro de conexão/i)
      ).toBeInTheDocument()

      // Should have both buttons (network error is retryable)
      expect(screen.getByRole('button', { name: /voltar/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeInTheDocument()
    })

    it('shows unknown error with both buttons', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: 'INTERNAL_ERROR',
            message: 'Something went wrong',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      expect(
        screen.getByText(/Ocorreu um erro inesperado/i)
      ).toBeInTheDocument()

      // Should have both buttons (unknown error is retryable)
      expect(screen.getByRole('button', { name: /voltar/i })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeInTheDocument()
    })
  })

  describe('interaction', () => {
    it('navigates to /videos when Voltar is clicked', async () => {
      const onCancel = vi.fn()
      const user = userEvent.setup()

      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: 'TRANSCRIPTION_UNAVAILABLE',
            message: 'Not available',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={onCancel}
        />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      await user.click(screen.getByRole('button', { name: /voltar/i }))

      expect(onCancel).toHaveBeenCalled()
      expect(mockPush).toHaveBeenCalledWith('/videos')
    })

    it('retries fetch when Tentar novamente is clicked', async () => {
      const user = userEvent.setup()
      let callCount = 0

      global.fetch = vi.fn().mockImplementation(() => {
        callCount++
        // Automatic fetch fails, the retry succeeds
        if (callCount <= 1) {
          return Promise.reject(new Error('Network error'))
        }
        return Promise.resolve({
          ok: true,
          json: async () => ({
            data: {
              transcriptionSRT: 'SRT content',
              transcriptionTXT: 'TXT content',
            },
          }),
        } as Response)
      })

      const onSuccess = vi.fn()

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={onSuccess}
          onCancel={vi.fn()}
        />
      )

      // Wait for error state
      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      // Click retry
      await user.click(screen.getByRole('button', { name: /tentar novamente/i }))

      // Should succeed on retry with transcription data
      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith({
          transcriptionSRT: 'SRT content',
          transcriptionTXT: 'TXT content',
        })
      })
      // 1 automatic POST + 1 POST from the retry click
      expect(global.fetch).toHaveBeenCalledTimes(2)
    })
  })

  // Hotfix 07/12/2026 — legenda baixada uma única vez por vídeo
  describe('single automatic request per video', () => {
    it('does not POST again when the parent re-renders with a new onSuccess and fresh video data (same id)', async () => {
      let resolveFetch: (value: Response) => void = () => {}
      global.fetch = vi.fn().mockImplementation(
        () => new Promise<Response>((resolve) => { resolveFetch = resolve })
      )

      const onSuccessFirst = vi.fn()
      const { rerender } = render(
        <TranscriptionLoader video={mockVideo} onSuccess={onSuccessFirst} onCancel={vi.fn()} />
      )

      // Parent fetches fresh data (~0.2s later): new `video` object and new inline callbacks
      const onSuccessFresh = vi.fn()
      rerender(
        <TranscriptionLoader
          video={{ ...mockVideo, title: 'Fresh title' }}
          onSuccess={onSuccessFresh}
          onCancel={vi.fn()}
        />
      )
      rerender(
        <TranscriptionLoader
          video={{ ...mockVideo, title: 'Fresh title' }}
          onSuccess={onSuccessFresh}
          onCancel={vi.fn()}
        />
      )

      expect(global.fetch).toHaveBeenCalledTimes(1)
      expect(global.fetch).toHaveBeenCalledWith('/api/videos/video-123/transcription', { method: 'POST' })

      resolveFetch({
        ok: true,
        json: async () => ({ data: { transcriptionSRT: 'SRT', transcriptionTXT: 'TXT' } }),
      } as Response)

      // The latest onSuccess receives the result; still only 1 POST
      await waitFor(() => {
        expect(onSuccessFresh).toHaveBeenCalledWith({ transcriptionSRT: 'SRT', transcriptionTXT: 'TXT' })
      })
      expect(onSuccessFirst).not.toHaveBeenCalled()
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    it('does not POST again after TRANSCRIPTION_UNAVAILABLE when the parent re-renders', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({ error: { code: 'TRANSCRIPTION_UNAVAILABLE', message: 'x' } }),
      } as Response)

      const { rerender } = render(
        <TranscriptionLoader video={mockVideo} onSuccess={vi.fn()} onCancel={vi.fn()} />
      )

      await waitFor(() => {
        expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      })

      rerender(
        <TranscriptionLoader video={{ ...mockVideo }} onSuccess={vi.fn()} onCancel={vi.fn()} />
      )

      expect(screen.getByTestId('transcription-loader-error')).toBeInTheDocument()
      expect(global.fetch).toHaveBeenCalledTimes(1)
    })

    it('POSTs once for the new video when the video id changes', async () => {
      global.fetch = vi.fn().mockImplementation(() => new Promise(() => {}))

      const { rerender } = render(
        <TranscriptionLoader video={mockVideo} onSuccess={vi.fn()} onCancel={vi.fn()} />
      )
      rerender(
        <TranscriptionLoader video={{ ...mockVideo, id: 'video-456' }} onSuccess={vi.fn()} onCancel={vi.fn()} />
      )
      rerender(
        <TranscriptionLoader video={{ ...mockVideo, id: 'video-456' }} onSuccess={vi.fn()} onCancel={vi.fn()} />
      )

      expect(global.fetch).toHaveBeenCalledTimes(2)
      expect(global.fetch).toHaveBeenNthCalledWith(1, '/api/videos/video-123/transcription', { method: 'POST' })
      expect(global.fetch).toHaveBeenNthCalledWith(2, '/api/videos/video-456/transcription', { method: 'POST' })
    })

    it('ignores a late response from the previous video', async () => {
      const resolvers: Array<(value: Response) => void> = []
      global.fetch = vi.fn().mockImplementation(
        () => new Promise<Response>((resolve) => { resolvers.push(resolve) })
      )
      const onSuccess = vi.fn()

      const { rerender } = render(
        <TranscriptionLoader video={mockVideo} onSuccess={onSuccess} onCancel={vi.fn()} />
      )
      rerender(
        <TranscriptionLoader video={{ ...mockVideo, id: 'video-456' }} onSuccess={onSuccess} onCancel={vi.fn()} />
      )

      // Old video's response arrives after the switch
      resolvers[0]({
        ok: true,
        json: async () => ({ data: { transcriptionSRT: 'OLD', transcriptionTXT: 'OLD' } }),
      } as Response)
      resolvers[1]({
        ok: true,
        json: async () => ({ data: { transcriptionSRT: 'NEW', transcriptionTXT: 'NEW' } }),
      } as Response)

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith({ transcriptionSRT: 'NEW', transcriptionTXT: 'NEW' })
      })
      expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('ignores a late network error from the previous video and keeps loading the new one', async () => {
      const pending: Array<{ resolve: (value: Response) => void; reject: (err: Error) => void }> = []
      global.fetch = vi.fn().mockImplementation(
        () => new Promise<Response>((resolve, reject) => { pending.push({ resolve, reject }) })
      )
      const onSuccess = vi.fn()

      const { rerender } = render(
        <TranscriptionLoader video={mockVideo} onSuccess={onSuccess} onCancel={vi.fn()} />
      )
      rerender(
        <TranscriptionLoader video={{ ...mockVideo, id: 'video-456' }} onSuccess={onSuccess} onCancel={vi.fn()} />
      )
      expect(pending).toHaveLength(2)

      // Old video's request fails after the switch: no error screen, spinner stays
      await act(async () => {
        pending[0].reject(new Error('Network error'))
      })
      expect(screen.queryByTestId('transcription-loader-error')).not.toBeInTheDocument()
      expect(screen.getByTestId('transcription-loader')).toBeInTheDocument()

      pending[1].resolve({
        ok: true,
        json: async () => ({ data: { transcriptionSRT: 'NEW', transcriptionTXT: 'NEW' } }),
      } as Response)

      await waitFor(() => {
        expect(onSuccess).toHaveBeenCalledWith({ transcriptionSRT: 'NEW', transcriptionTXT: 'NEW' })
      })
      expect(onSuccess).toHaveBeenCalledTimes(1)
      // The old video's network error must not surface once the new one loads
      expect(screen.queryByTestId('transcription-loader-error')).not.toBeInTheDocument()
    })
  })

  describe('auth errors', () => {
    it('redirects to signin on AUTH_EXPIRED error', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
        json: async () => ({
          error: {
            code: 'AUTH_EXPIRED',
            message: 'Session expired',
          },
        }),
      } as Response)

      render(
        <TranscriptionLoader
          video={mockVideo}
          onSuccess={vi.fn()}
          onCancel={vi.fn()}
        />
      )

      await waitFor(() => {
        expect(mockPush).toHaveBeenCalledWith('/api/auth/signin')
      })
    })
  })
})
