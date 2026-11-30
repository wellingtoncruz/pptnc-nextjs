/**
 * AnthropicProvider — Claude via Anthropic API direta.
 *
 * Implementação do `LLMProvider` para a família Claude (Sonnet 4.6/5, Opus
 * 4.7/4.8/5, Haiku 4.5). Encapsula:
 * - Cliente `Anthropic` SDK (singleton, API key Bearer)
 * - Request shape específico (`messages.stream` + `finalMessage`, `system` inline)
 * - Stream consumption (Anthropic stream events)
 * - Token counting heurístico (`chars/4` em PT-BR)
 * - Error mapping nativo → `LLMError`
 *
 * **Provider escolhido pelo Epic 23 spike (2026-05-15):** Anthropic API direta
 * em vez de Vertex AI. Driver: -10% custo, sem allowlist publisher, SDK
 * mainstream, potencial cobertura via créditos programáticos do plano Max 5x
 * a partir de 15-jun-2026.
 *
 * **Não importar diretamente em código de aplicação** — use `getAnthropicProvider()`.
 * Tests podem chamar `resetAnthropicProvider()` em `beforeEach` pra forçar
 * reinstanciação (mesmo padrão do `resetGeminiProvider`).
 *
 * @see providers/gemini-provider.ts (par)
 * @see providers/types.ts (contrato comum)
 * @see _bmad-output/implementation-artifacts/epic-23-claude-provider.md (Story 23.3)
 */

import Anthropic from '@anthropic-ai/sdk'

import { log } from '@/lib/logger'

import { LLMError, createLLMError } from '../errors'
import { getDefaultTextModelForProvider, supportsTemperature } from '../models'
import { calculateCallCostUsd } from '../pricing'

import type {
  GenerateTextOptions,
  GenerateTextResult,
  GenerateTextUsage,
  LLMProvider,
  LLMStreamEvent,
  ProviderAttachment,
  StreamTextOptions,
} from './types'

const DEFAULT_CLAUDE_MODEL = getDefaultTextModelForProvider('claude')

/**
 * Teto de tokens de saída por request.
 *
 * Histórico:
 * - 8192 até 2026-07-27.
 * - 16000 ao adicionar Opus 5 e Sonnet 5: nesses modelos o *adaptive thinking*
 *   vem **ligado por padrão** e o raciocínio consome o MESMO `max_tokens` da
 *   resposta.
 * - **64000 em 2026-11-18.** No Sonnet 5.5, 16000 já não bastava em fases com
 *   transcrição longa: 6 de 462 chamadas em 30 dias bateram o teto exato. O
 *   raciocínio comia o orçamento e a resposta voltava vazia ("Nenhum texto…")
 *   ou cortada no meio do JSON. Foi o incidente da guia de tráfego pago do
 *   EP250. Reduzir o raciocínio (effort) foi descartado pelo Wellington: o
 *   conteúdo gerado não muda.
 *
 * É um teto, não um alvo: só os tokens realmente gerados são cobrados. Valores
 * desse porte exigem streaming. O SDK recusa a chamada não-streaming quando
 * estima mais de 10 min, por isso `generateText` usa
 * `messages.stream().finalMessage()`.
 */
const MAX_OUTPUT_TOKENS = 64000

/**
 * Monta o bloco de sampling da request, omitindo `temperature` nos modelos que
 * a rejeitam.
 *
 * A Anthropic removeu os parâmetros de sampling a partir do Opus 4.7 — mandar
 * `temperature` para Opus 4.7/4.8/5 ou Sonnet 5 devolve **HTTP 400**, o que
 * quebraria as fases `edit-check`, `risk` e `chapters` (as três mandam 0.3).
 * Omitir é a única saída sem tirar esses modelos do catálogo; a contenção de
 * alucinação nessas fases passa a depender só do prompt, e o produtor é avisado
 * disso na tela de Configuração (`llm-config-settings-form`).
 *
 * O log registra a omissão para que a mudança de comportamento seja auditável
 * — um parâmetro que some em silêncio é exatamente o tipo de troca invisível
 * que já nos custou um incidente (ver `lesson_preview_model_retirement`).
 */
function buildSamplingParams(
  model: string,
  temperature: number | undefined
): { temperature?: number } {
  if (temperature === undefined) return {}
  if (supportsTemperature(model)) return { temperature }

  log('INFO', 'AnthropicProvider: temperature omitida (modelo não suporta sampling params)', {
    model,
    requestedTemperature: temperature,
  })
  return {}
}

/** Teto de saída exportado para quem monta o mesmo pedido fora do provider (lote assíncrono). */
export const ANTHROPIC_MAX_OUTPUT_TOKENS = MAX_OUTPUT_TOKENS

export interface AnthropicMessageParamsInput {
  model: string
  systemPrompt: string
  userPrompt: string
  attachment?: ProviderAttachment
  temperature?: number
}

/**
 * Corpo do pedido à Messages API, igual para `generateText`, `streamText` e o
 * lote assíncrono (Message Batches API, story 33.7): mesmo modelo, mesmo
 * `system`, mesmo texto de usuário com o anexo inline, mesmo teto de saída e a
 * mesma regra de temperatura. Montar o pedido num lugar só garante que o lote
 * mande exatamente o que a geração síncrona mandaria.
 *
 * Sem `stream`: o transporte (streaming ou lote) é decisão de quem envia.
 */
export function buildAnthropicMessageParams(
  input: AnthropicMessageParamsInput
): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: input.model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: input.systemPrompt,
    messages: [{ role: 'user', content: buildAnthropicUserContent(input.userPrompt, input.attachment) }],
    // Só seta temperature quando o caller especifica E o modelo aceita.
    // Omitido → default nativo da API (1.0). Fases analíticas passam 0.3
    // pra reduzir alucinação — ver `buildSamplingParams`.
    ...buildSamplingParams(input.model, input.temperature),
  }
}

/**
 * Claude não tem file attachment como o Gemini. Transcrição vai inline no
 * content do user message, delimitada pra o modelo entender o boundary.
 */
export function buildAnthropicUserContent(userPrompt: string, attachment: ProviderAttachment | undefined): string {
  if (!attachment) return userPrompt
  return `${userPrompt}\n\n---ANEXO (${attachment.mimeType})---\n${attachment.content}\n---FIM ANEXO---`
}

/**
 * Texto da resposta: concatena só os blocos `text` (ignora raciocínio e demais
 * tipos). Mesma extração do `generateText`, reutilizada pelo lote.
 */
export function extractAnthropicText(content: ReadonlyArray<{ type: string }>): string {
  return content
    .filter((b) => b.type === 'text')
    .map((b) => ('text' in b && typeof b.text === 'string' ? b.text : ''))
    .join('')
}

let providerInstance: AnthropicProvider | undefined

/** Singleton accessor. Lazy init — ler `ANTHROPIC_API_KEY` só quando necessário. */
export function getAnthropicProvider(): AnthropicProvider {
  if (!providerInstance) {
    providerInstance = new AnthropicProvider()
  }
  return providerInstance
}

/** @internal — usado apenas em tests pra forçar reinstanciação. */
export function resetAnthropicProvider(): void {
  providerInstance = undefined
}

export class AnthropicProvider implements LLMProvider {
  readonly name = 'claude' as const

  get defaultModel(): string {
    return DEFAULT_CLAUDE_MODEL
  }

  private client: Anthropic

  constructor() {
    const apiKey = process.env.ANTHROPIC_API_KEY
    if (!apiKey) {
      throw new LLMError(
        'API_ERROR',
        'ANTHROPIC_API_KEY ausente. Configure em .env.local ou Cloud Run secret.',
        false
      )
    }
    this.client = new Anthropic({ apiKey })
  }

  async generateText(opts: GenerateTextOptions): Promise<GenerateTextResult> {
    const model = opts.model ?? this.defaultModel
    const t0 = Date.now()

    try {
      // Streaming só pelo transporte: com o teto de 64000 o SDK recusa a
      // chamada não-streaming. O resultado é a mensagem final, igual ao create.
      const stream = this.client.messages.stream(
        buildAnthropicMessageParams({
          model,
          systemPrompt: opts.systemPrompt,
          userPrompt: opts.userPrompt,
          attachment: opts.attachment,
          temperature: opts.temperature,
        })
      )
      const response = await stream.finalMessage()

      const text = extractAnthropicText(response.content)

      const usage: GenerateTextUsage = {
        promptTokens: response.usage.input_tokens,
        completionTokens: response.usage.output_tokens,
        totalTokens: response.usage.input_tokens + response.usage.output_tokens,
      }
      const latencyMs = Date.now() - t0
      const estimatedCostUsd = calculateCallCostUsd(model, usage)

      log('INFO', 'AnthropicProvider.generateText completed', {
        model,
        temperature:
          opts.temperature === undefined
            ? 'default(1.0)'
            : supportsTemperature(model)
              ? opts.temperature
              : `omitida (pedida ${opts.temperature}; modelo não suporta)`,
        responseLength: text.length,
        stopReason: response.stop_reason,
        maxTokens: MAX_OUTPUT_TOKENS,
        ...usage,
        latencyMs,
      })

      // Cortada pelo teto: o texto (se houver) está incompleto. Falha na hora,
      // sem repetição automática. Decisão do Wellington em 18/11/2026: bater
      // 64000 indica algo fora do normal, e cada repetição custaria de novo o
      // teto inteiro. Vale também para texto vazio: o raciocínio comeu tudo.
      if (response.stop_reason === 'max_tokens') {
        throw new LLMError(
          'OUTPUT_TRUNCATED',
          `A resposta do Claude passou do limite de ${MAX_OUTPUT_TOKENS.toLocaleString('pt-BR')} tokens e foi cortada antes de terminar. Gere de novo.`,
          false,
          undefined,
          { response: text, usage, estimatedCostUsd, stopReason: response.stop_reason }
        )
      }

      if (!text) {
        throw new LLMError('INVALID_RESPONSE', 'Nenhum texto na resposta do Claude', false)
      }

      return {
        text,
        usage,
        estimatedCostUsd,
        latencyMs,
        modelUsed: model,
      }
    } catch (error) {
      if (error instanceof LLMError) throw error
      throw this.mapError(error)
    }
  }

  async *streamText(opts: StreamTextOptions): AsyncIterable<LLMStreamEvent> {
    const model = opts.model ?? this.defaultModel

    try {
      const stream = await this.client.messages.stream(
        buildAnthropicMessageParams({
          model,
          systemPrompt: opts.systemPrompt,
          userPrompt: opts.userPrompt,
          attachment: opts.attachment,
          temperature: opts.temperature,
        })
      )

      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield { type: 'delta', text: event.delta.text }
        }
      }

      const finalMessage = await stream.finalMessage()
      const usage: GenerateTextUsage = {
        promptTokens: finalMessage.usage.input_tokens,
        completionTokens: finalMessage.usage.output_tokens,
        totalTokens: finalMessage.usage.input_tokens + finalMessage.usage.output_tokens,
      }
      yield {
        type: 'done',
        usage,
        estimatedCostUsd: calculateCallCostUsd(model, usage),
        modelUsed: model,
      }
    } catch (error) {
      const llmError = error instanceof LLMError ? error : this.mapError(error)
      yield {
        type: 'error',
        code: llmError.code,
        message: llmError.message,
        retryable: llmError.retryable,
      }
    }
  }

  /**
   * Mesma heurística que o GeminiProvider (chars/4 em PT-BR). Anthropic tem
   * `client.messages.countTokens()` mas custa 1 chamada a mais; Story 23.5
   * pode considerar usar pra estimate exato em UI.
   */
  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4)
  }

  /**
   * Mapeia erros Anthropic-specific pro `LLMError` interno. Antrophic SDK
   * lança `APIError` com `.status` HTTP — usamos isso pra distinguir.
   */
  private mapError(error: unknown): LLMError {
    const e = error as { status?: number; message?: string; name?: string }
    const status = e.status
    const message = e.message ?? 'Erro desconhecido do Claude'

    // 429 → RATE_LIMIT (retryable)
    if (status === 429) {
      return new LLMError('RATE_LIMIT', `Claude rate limit: ${message}`, true)
    }
    // 401/403 → API_ERROR (não retryable; auth quebrada)
    if (status === 401 || status === 403) {
      return new LLMError('API_ERROR', `Claude auth: ${message}`, false)
    }
    // 408 / 504 → TIMEOUT
    if (status === 408 || status === 504) {
      return new LLMError('TIMEOUT', `Claude timeout: ${message}`, true)
    }
    // 5xx genérico → API_ERROR retryable
    if (status && status >= 500) {
      return new LLMError('API_ERROR', `Claude server error ${status}: ${message}`, true)
    }
    // Outros → delega createLLMError
    return createLLMError(error)
  }
}
