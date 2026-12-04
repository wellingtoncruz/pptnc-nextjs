import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/firebase/mediakit-admin', () => ({ writeMediakitSection: vi.fn() }))
vi.mock('@/lib/logger', () => ({ log: vi.fn() }))

import { runCollectJob } from './collect-job'
import type { CollectorAdapter } from './runner'

const ok: CollectorAdapter = { name: 'youtube', collect: async () => [] }
const broken = (name: string, message: string): CollectorAdapter => ({
  name,
  collect: async () => {
    throw new Error(message)
  },
})

let record: ReturnType<typeof vi.fn>

beforeEach(() => {
  record = vi.fn().mockResolvedValue(undefined)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('runCollectJob', () => {
  it('rodada certa grava ok e sai com 0', async () => {
    expect(await runCollectJob([ok], { record })).toBe(0)
    expect(record).toHaveBeenCalledWith(true, null)
  })

  it('fonte que falha: grava quais falharam e sai com 1', async () => {
    const code = await runCollectJob([broken('spotify', '401'), ok, broken('brightdata', 'cota')], {
      record,
    })

    expect(code).toBe(1)
    expect(record).toHaveBeenCalledWith(false, 'spotify: 401; brightdata: cota')
  })

  it('nome errado em MEDIAKIT_ADAPTERS também é gravado', async () => {
    expect(await runCollectJob([ok], { record, adapterNames: 'youtub' })).toBe(1)
    expect(record).toHaveBeenCalledWith(false, expect.stringContaining('youtub'))
  })

  it('erro longo é cortado para caber no dashboard', async () => {
    await runCollectJob([broken('spotify', 'x'.repeat(800))], { record })
    expect(record.mock.calls[0][1]).toHaveLength(500)
  })

  it('falha ao gravar o resultado sai com 1', async () => {
    record.mockRejectedValue(new Error('sem rede'))
    expect(await runCollectJob([ok], { record })).toBe(1)
  })
})
