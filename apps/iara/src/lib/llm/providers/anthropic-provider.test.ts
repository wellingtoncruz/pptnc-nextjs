/**
 * Tests para AnthropicProvider — Epic 23 / Story 23.3.
 *
 * Cobre o contrato `LLMProvider` isolado, sem chamar Anthropic API real.
 * Mocks de `@anthropic-ai/sdk` em vi.hoisted pra factory functions verem
 * antes do import do provider.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockMessagesCreate, mockMessagesStream } = vi.hoisted(() => ({
  mockMessagesCreate: vi.fn(),
  mockMessagesStream: vi.fn(),
}))

vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

vi.mock('@anthropic-ai/sdk', () => {
  class MockAnthropic {
    messages = {
      create: mockMessagesCreate,
      stream: mockMessagesStream,
    }
    constructor() {}
  }
  return { default: MockAnthropic }
})

function makeStreamMock(deltas: string[], usage: { input_tokens: number; output_tokens: number }) {
  const events: Array<Record<string, unknown>> = deltas.map((text) => ({
    type: 'content_block_delta',
    delta: { type: 'text_delta', text },
  }))
  return {
    [Symbol.asyncIterator]: async function* () {
      for (const ev of events) yield ev
    },
    finalMessage: async () => ({ usage }),
  }
}

/**
 * `generateText` usa `messages.stream(...).finalMessage()`: o SDK exige
 * streaming para `max_tokens` alto (acima de ~10 min estimados ele recusa a
 * chamada não-streaming). O mock devolve só o `finalMessage`.
 */
function finalMessageStream(message: {
  content: Array<Record<string, unknown>>
  usage: { input_tokens: number; output_tokens: number }
  stop_reason?: string
}) {
  return { finalMessage: async () => ({ stop_reason: 'end_turn', ...message }) }
}

function rejectingStream(error: unknown) {
  return { finalMessage: () => Promise.reject(error) }
}

import { log } from '@/lib/logger'

import { LLMError } from '../errors'

import {
  ANTHROPIC_MAX_OUTPUT_TOKENS,
  AnthropicProvider,
  buildAnthropicMessageParams,
  extractAnthropicText,
  getAnthropicProvider,
  resetAnthropicProvider,
} from './anthropic-provider'

describe('AnthropicProvider', () => {
  beforeEach(() => {
    mockMessagesCreate.mockReset()
    mockMessagesStream.mockReset()
    resetAnthropicProvider()
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key'
  })

  describe('contract', () => {
    it('exposes name="claude" and defaultModel', () => {
      const p = new AnthropicProvider()
      expect(p.name).toBe('claude')
      expect(p.defaultModel).toBe('claude-sonnet-5-5')
    })

    it('throws if ANTHROPIC_API_KEY is missing', () => {
      delete process.env.ANTHROPIC_API_KEY
      expect(() => new AnthropicProvider()).toThrow(/ANTHROPIC_API_KEY/)
    })
  })

  describe('singleton', () => {
    it('getAnthropicProvider returns the same instance', () => {
      const a = getAnthropicProvider()
      const b = getAnthropicProvider()
      expect(a).toBe(b)
    })

    it('resetAnthropicProvider forces a fresh instance', () => {
      const a = getAnthropicProvider()
      resetAnthropicProvider()
      const b = getAnthropicProvider()
      expect(a).not.toBe(b)
    })
  })

  describe('generateText', () => {
    it('returns text + usage + cost + latency on success', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [{ type: 'text', text: '{"result":"ok"}' }],
        usage: { input_tokens: 100, output_tokens: 50 },
      }))

      const p = new AnthropicProvider()
      const result = await p.generateText({
        systemPrompt: 'You are helpful.',
        userPrompt: 'Hi.',
      })

      expect(result.text).toBe('{"result":"ok"}')
      expect(result.usage).toEqual({ promptTokens: 100, completionTokens: 50, totalTokens: 150 })
      expect(result.estimatedCostUsd).toBeGreaterThan(0) // Sonnet pricing
      expect(result.latencyMs).toBeGreaterThanOrEqual(0)
      expect(result.modelUsed).toBe('claude-sonnet-5-5')
    })

    it('uses model override when provided', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [{ type: 'text', text: '{}' }],
        usage: { input_tokens: 10, output_tokens: 5 },
      }))

      const p = new AnthropicProvider()
      const result = await p.generateText({
        systemPrompt: 'x',
        userPrompt: 'y',
        model: 'claude-opus-4-7',
      })
      expect(result.modelUsed).toBe('claude-opus-4-7')
      expect(mockMessagesStream).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'claude-opus-4-7' })
      )
    })

    it('packs attachment inline in user content (not file)', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [{ type: 'text', text: '{}' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }))

      const p = new AnthropicProvider()
      await p.generateText({
        systemPrompt: 'sys',
        userPrompt: 'analise:',
        attachment: { mimeType: 'text/plain', content: 'transcrição completa aqui' },
      })

      const call = mockMessagesStream.mock.calls[0][0]
      expect(call.messages[0].content).toContain('analise:')
      expect(call.messages[0].content).toContain('ANEXO (text/plain)')
      expect(call.messages[0].content).toContain('transcrição completa aqui')
    })

    it('passes temperature to messages.create when provided', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [{ type: 'text', text: '{}' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }))

      const p = new AnthropicProvider()
      // O padrão (Sonnet 5.5) rejeita temperature; o 4.6 ainda aceita.
      await p.generateText({ systemPrompt: 'sys', userPrompt: 'u', model: 'claude-sonnet-4-6', temperature: 0.3 })

      expect(mockMessagesStream).toHaveBeenCalledWith(
        expect.objectContaining({ temperature: 0.3 })
      )
    })

    it('omits temperature (native default) when not provided', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [{ type: 'text', text: '{}' }],
        usage: { input_tokens: 1, output_tokens: 1 },
      }))

      const p = new AnthropicProvider()
      await p.generateText({ systemPrompt: 'sys', userPrompt: 'u' })

      const call = mockMessagesStream.mock.calls[0][0]
      expect(call).not.toHaveProperty('temperature')
    })

    /**
     * A Anthropic removeu os sampling params a partir do Opus 4.7 — mandar
     * `temperature` para esses modelos devolve HTTP 400 e quebraria as fases
     * edit-check / risk / chapters, que passam 0.3.
     */
    describe('modelos que rejeitam sampling params', () => {
      for (const model of ['claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-fable-5-1']) {
        it(`omite temperature em ${model} mesmo quando a fase pede 0.3`, async () => {
          mockMessagesStream.mockReturnValue(finalMessageStream({
            content: [{ type: 'text', text: '{}' }],
            usage: { input_tokens: 1, output_tokens: 1 },
          }))

          const p = new AnthropicProvider()
          await p.generateText({ systemPrompt: 'sys', userPrompt: 'u', model, temperature: 0.3 })

          const call = mockMessagesStream.mock.calls[0][0]
          expect(call.model).toBe(model)
          expect(call).not.toHaveProperty('temperature')
        })
      }

      it('mantém temperature nos modelos que ainda a aceitam', async () => {
        mockMessagesStream.mockReturnValue(finalMessageStream({
          content: [{ type: 'text', text: '{}' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }))

        const p = new AnthropicProvider()
        await p.generateText({
          systemPrompt: 'sys',
          userPrompt: 'u',
          model: 'claude-sonnet-4-6',
          temperature: 0.3,
        })

        expect(mockMessagesStream).toHaveBeenCalledWith(
          expect.objectContaining({ temperature: 0.3 })
        )
      })
    })

    it('throws INVALID_RESPONSE when content has no text', async () => {
      mockMessagesStream.mockReturnValue(finalMessageStream({
        content: [],
        usage: { input_tokens: 1, output_tokens: 0 },
      }))

      const p = new AnthropicProvider()
      await expect(p.generateText({ systemPrompt: 'x', userPrompt: 'y' })).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
      })
    })

    /**
     * Incidente 18/11/2026 (guia de tráfego pago do EP250): no Sonnet 5.5 o
     * raciocínio e a resposta dividem o `max_tokens`. Com 16000, o raciocínio
     * comia o teto e a resposta voltava vazia ("Nenhum texto…") ou cortada no
     * meio do JSON (PARSE_ERROR repetido até 3x).
     */
    describe('teto de tokens de saída', () => {
      it('pede 64000 tokens de saída por streaming, nunca pela chamada não-streaming', async () => {
        mockMessagesStream.mockReturnValue(finalMessageStream({
          content: [{ type: 'text', text: '{}' }],
          usage: { input_tokens: 1, output_tokens: 1 },
        }))

        const p = new AnthropicProvider()
        await p.generateText({ systemPrompt: 'sys', userPrompt: 'u' })

        expect(mockMessagesCreate).not.toHaveBeenCalled()
        expect(mockMessagesStream).toHaveBeenCalledWith(expect.objectContaining({ max_tokens: 64000 }))
      })

      it('resposta cortada pelo teto vira OUTPUT_TRUNCATED, não retentável, com o que foi gasto', async () => {
        mockMessagesStream.mockReturnValue(finalMessageStream({
          content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: '{"guide":"# Plano de tráf' }],
          usage: { input_tokens: 45651, output_tokens: 64000 },
          stop_reason: 'max_tokens',
        }))

        const p = new AnthropicProvider()
        const err = (await p.generateText({ systemPrompt: 'x', userPrompt: 'y' }).catch((e) => e)) as LLMError

        expect(err).toBeInstanceOf(LLMError)
        expect(err.code).toBe('OUTPUT_TRUNCATED')
        expect(err.retryable).toBe(false)
        expect(err.message).toMatch(/limite de 64\.000 tokens/)
        expect(err.failedCall).toEqual({
          response: '{"guide":"# Plano de tráf',
          usage: { promptTokens: 45651, completionTokens: 64000, totalTokens: 109651 },
          estimatedCostUsd: expect.any(Number),
          stopReason: 'max_tokens',
        })
        expect(err.failedCall?.estimatedCostUsd).toBeGreaterThan(0)
      })

      it('teto atingido sem nenhum texto também é OUTPUT_TRUNCATED (não "Nenhum texto…")', async () => {
        mockMessagesStream.mockReturnValue(finalMessageStream({
          content: [{ type: 'thinking', thinking: '' }],
          usage: { input_tokens: 45651, output_tokens: 64000 },
          stop_reason: 'max_tokens',
        }))

        const p = new AnthropicProvider()
        await expect(p.generateText({ systemPrompt: 'x', userPrompt: 'y' })).rejects.toMatchObject({
          code: 'OUTPUT_TRUNCATED',
          failedCall: expect.objectContaining({ response: '', stopReason: 'max_tokens' }),
        })
      })

      it('registra o stop_reason no log de toda chamada', async () => {
        mockMessagesStream.mockReturnValue(finalMessageStream({
          content: [{ type: 'text', text: '{}' }],
          usage: { input_tokens: 1, output_tokens: 1 },
          stop_reason: 'end_turn',
        }))

        const p = new AnthropicProvider()
        await p.generateText({ systemPrompt: 'x', userPrompt: 'y' })

        expect(log).toHaveBeenCalledWith(
          'INFO',
          'AnthropicProvider.generateText completed',
          expect.objectContaining({ stopReason: 'end_turn', maxTokens: 64000 })
        )
      })
    })

    it('maps 429 to RATE_LIMIT (retryable)', async () => {
      mockMessagesStream.mockReturnValue(
        rejectingStream(Object.assign(new Error('rate limit'), { status: 429 }))
      )

      const p = new AnthropicProvider()
      const err = await p.generateText({ systemPrompt: 'x', userPrompt: 'y' }).catch((e) => e)
      expect(err).toBeInstanceOf(LLMError)
      expect((err as LLMError).code).toBe('RATE_LIMIT')
      expect((err as LLMError).retryable).toBe(true)
    })

    it('maps 401 to API_ERROR (non-retryable)', async () => {
      mockMessagesStream.mockReturnValue(
        rejectingStream(Object.assign(new Error('auth'), { status: 401 }))
      )

      const p = new AnthropicProvider()
      const err = await p.generateText({ systemPrompt: 'x', userPrompt: 'y' }).catch((e) => e)
      expect((err as LLMError).code).toBe('API_ERROR')
      expect((err as LLMError).retryable).toBe(false)
    })

    it('maps 504 to TIMEOUT (retryable)', async () => {
      mockMessagesStream.mockReturnValue(
        rejectingStream(Object.assign(new Error('timeout'), { status: 504 }))
      )

      const p = new AnthropicProvider()
      const err = await p.generateText({ systemPrompt: 'x', userPrompt: 'y' }).catch((e) => e)
      expect((err as LLMError).code).toBe('TIMEOUT')
    })

    it('maps 5xx generic to API_ERROR (retryable)', async () => {
      mockMessagesStream.mockReturnValue(
        rejectingStream(Object.assign(new Error('boom'), { status: 503 }))
      )

      const p = new AnthropicProvider()
      const err = await p.generateText({ systemPrompt: 'x', userPrompt: 'y' }).catch((e) => e)
      expect((err as LLMError).code).toBe('API_ERROR')
      expect((err as LLMError).retryable).toBe(true)
    })
  })

  describe('streamText', () => {
    it('yields delta events for each text delta then done with usage', async () => {
      mockMessagesStream.mockResolvedValue(
        makeStreamMock(['hello ', 'world'], { input_tokens: 5, output_tokens: 2 })
      )

      const p = new AnthropicProvider()
      const events = []
      for await (const ev of p.streamText({ systemPrompt: 'x', userPrompt: 'y' })) {
        events.push(ev)
      }

      const deltas = events.filter((e) => e.type === 'delta')
      const done = events.find((e) => e.type === 'done')
      expect(deltas.map((d) => (d.type === 'delta' ? d.text : '')).join('')).toBe('hello world')
      expect(done).toBeDefined()
      if (done?.type === 'done') {
        expect(done.usage.totalTokens).toBe(7)
        expect(done.modelUsed).toBe('claude-sonnet-5-5')
      }
    })

    it('emits error event when stream rejects', async () => {
      mockMessagesStream.mockRejectedValue(
        Object.assign(new Error('blew up'), { status: 503 })
      )

      const p = new AnthropicProvider()
      const events = []
      for await (const ev of p.streamText({ systemPrompt: 'x', userPrompt: 'y' })) {
        events.push(ev)
      }
      const errorEvent = events.find((e) => e.type === 'error')
      expect(errorEvent).toBeDefined()
      if (errorEvent?.type === 'error') {
        expect(errorEvent.code).toBe('API_ERROR')
      }
    })
  })

  describe('estimateTokens', () => {
    it('returns chars/4 ceil (same heuristic as Gemini)', () => {
      const p = new AnthropicProvider()
      expect(p.estimateTokens('')).toBe(0)
      expect(p.estimateTokens('abcd')).toBe(1)
      expect(p.estimateTokens('A engenharia de software é um campo em constante evolução.')).toBe(15)
    })
  })
})

describe('buildAnthropicMessageParams (pedido compartilhado com o lote assíncrono)', () => {
  beforeEach(() => {
    mockMessagesStream.mockReset()
    resetAnthropicProvider()
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key'
  })

  it('monta modelo, teto de saída, system e o anexo inline delimitado', () => {
    const params = buildAnthropicMessageParams({
      model: 'claude-sonnet-5-5',
      systemPrompt: 'sys',
      userPrompt: 'analise:',
      attachment: { mimeType: 'text/plain', content: 'SRT' },
    })
    expect(params).toEqual({
      model: 'claude-sonnet-5-5',
      max_tokens: ANTHROPIC_MAX_OUTPUT_TOKENS,
      system: 'sys',
      messages: [{ role: 'user', content: 'analise:\n\n---ANEXO (text/plain)---\nSRT\n---FIM ANEXO---' }],
    })
    expect(ANTHROPIC_MAX_OUTPUT_TOKENS).toBe(64000)
    expect(params).not.toHaveProperty('stream')
  })

  it('sem anexo, o conteúdo do usuário é só o prompt', () => {
    const params = buildAnthropicMessageParams({ model: 'claude-sonnet-5-5', systemPrompt: 's', userPrompt: 'u' })
    expect(params.messages).toEqual([{ role: 'user', content: 'u' }])
  })

  it('aplica a mesma regra de temperatura do provider', () => {
    expect(
      buildAnthropicMessageParams({ model: 'claude-sonnet-4-6', systemPrompt: 's', userPrompt: 'u', temperature: 0.3 })
    ).toHaveProperty('temperature', 0.3)
    expect(
      buildAnthropicMessageParams({ model: 'claude-sonnet-5-5', systemPrompt: 's', userPrompt: 'u', temperature: 0.3 })
    ).not.toHaveProperty('temperature')
  })

  it('generateText envia exatamente o pedido montado pela função', async () => {
    mockMessagesStream.mockReturnValue(finalMessageStream({
      content: [{ type: 'text', text: '{}' }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }))
    const opts = {
      model: 'claude-sonnet-4-6',
      systemPrompt: 'sys',
      userPrompt: 'u',
      attachment: { mimeType: 'text/plain', content: 'SRT' },
      temperature: 0.3,
    }
    await new AnthropicProvider().generateText(opts)
    expect(mockMessagesStream.mock.calls[0][0]).toEqual(buildAnthropicMessageParams(opts))
  })

  it('streamText envia exatamente o pedido montado pela função', async () => {
    mockMessagesStream.mockResolvedValue(makeStreamMock([], { input_tokens: 1, output_tokens: 1 }))
    const opts = { model: 'claude-sonnet-5-5', systemPrompt: 'sys', userPrompt: 'u' }
    for await (const ev of new AnthropicProvider().streamText(opts)) void ev
    expect(mockMessagesStream.mock.calls[0][0]).toEqual(buildAnthropicMessageParams(opts))
  })

  it('extractAnthropicText junta só os blocos de texto (ignora raciocínio)', () => {
    expect(
      extractAnthropicText([
        { type: 'thinking', thinking: 'pensando…' },
        { type: 'text', text: '{"a":' },
        { type: 'redacted_thinking' },
        { type: 'text', text: '1}' },
      ] as Array<{ type: string }>)
    ).toBe('{"a":1}')
  })
})
