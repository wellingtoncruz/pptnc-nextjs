import { describe, expect, it } from 'vitest'

import { getInboxAlerts } from './job-status'

const NOW = new Date('2026-12-04T18:00:00.000Z')
const ok = { lastRunAt: '2026-12-04T17:00:00.000Z', lastRunOk: true, newsletterMissing: false }

describe('getInboxAlerts', () => {
  it('sem alerta quando a última rodada deu certo e é recente', () => {
    expect(getInboxAlerts(ok, NOW)).toEqual([])
  })

  it('avisa quando o job não roda há mais de 1 dia', () => {
    const ids = getInboxAlerts({ ...ok, lastRunAt: '2026-12-03T17:59:00.000Z' }, NOW).map((a) => a.id)
    expect(ids).toEqual(['stale'])
  })

  it('exatamente 1 dia ainda não é alerta', () => {
    expect(getInboxAlerts({ ...ok, lastRunAt: '2026-12-03T18:00:00.000Z' }, NOW)).toEqual([])
  })

  it('mostra o erro da rodada que falhou', () => {
    const [alert] = getInboxAlerts({ ...ok, lastRunOk: false, lastRunError: 'caixa fora do ar' }, NOW)
    expect(alert).toEqual({ id: 'failed', message: 'A última rodada falhou: caixa fora do ar' })
  })

  it('avisa a falta de newsletter', () => {
    expect(getInboxAlerts({ ...ok, newsletterMissing: true }, NOW).map((a) => a.id)).toEqual([
      'newsletter-missing',
    ])
  })

  it('documento sem rodada registrada', () => {
    expect(getInboxAlerts({ lastNewsletterAt: '2026-12-01T10:00:00.000Z' }, NOW).map((a) => a.id)).toEqual([
      'never-ran',
    ])
  })

  it('junta todos os alertas, do mais grave ao menos grave', () => {
    const status = { lastRunAt: '2026-12-01T10:00:00.000Z', lastRunOk: false, newsletterMissing: true }
    expect(getInboxAlerts(status, NOW).map((a) => a.id)).toEqual(['stale', 'failed', 'newsletter-missing'])
  })
})
