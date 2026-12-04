import { describe, expect, it } from 'vitest'

import { getInboxAlerts, getMediakitAlerts } from './job-status'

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

describe('getMediakitAlerts', () => {
  const run = { lastRunAt: '2026-12-04T11:05:00.000Z', lastRunOk: true }

  it('sem alerta quando a rodada de hoje deu certo', () => {
    expect(getMediakitAlerts(run, NOW)).toEqual([])
  })

  it('a rodada de hoje um pouco mais tarde que a de ontem não é alerta', () => {
    const now = new Date('2026-12-05T11:01:00.000Z')
    expect(getMediakitAlerts(run, now)).toEqual([])
  })

  it('avisa quando o coletor não roda há mais de 1 dia, com 2 horas de folga', () => {
    const ids = (iso: string) => getMediakitAlerts(run, new Date(iso)).map((a) => a.id)
    expect(ids('2026-12-05T13:05:00.000Z')).toEqual([])
    expect(ids('2026-12-05T13:06:00.000Z')).toEqual(['stale'])
  })

  it('mostra as fontes que falharam', () => {
    const [alert] = getMediakitAlerts({ ...run, lastRunOk: false, lastRunError: 'spotify: 401' }, NOW)
    expect(alert).toEqual({ id: 'failed', message: 'A última rodada falhou: spotify: 401' })
  })

  it('documento sem rodada registrada', () => {
    expect(getMediakitAlerts({}, NOW).map((a) => a.id)).toEqual(['never-ran'])
  })
})
