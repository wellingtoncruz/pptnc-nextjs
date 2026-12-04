import type { InboxStatus } from '@/lib/firebase/ingestion-status-admin'

/** Mais tempo que isso sem rodar é alerta. O job roda às 8h, 14h e 18h. */
export const JOB_STALE_AFTER_MS = 24 * 60 * 60 * 1000

export interface JobAlert {
  id: 'failed' | 'stale' | 'newsletter-missing' | 'never-ran'
  message: string
}

/** Alertas do job de notícias, do mais grave para o menos grave. */
export function getInboxAlerts(status: InboxStatus, now: Date): JobAlert[] {
  const alerts: JobAlert[] = []
  const lastRun = status.lastRunAt ? Date.parse(status.lastRunAt) : NaN

  if (Number.isNaN(lastRun)) {
    alerts.push({ id: 'never-ran', message: 'O job ainda não registrou nenhuma rodada.' })
  } else if (now.getTime() - lastRun > JOB_STALE_AFTER_MS) {
    alerts.push({ id: 'stale', message: 'O job não roda há mais de 1 dia.' })
  }
  if (status.lastRunOk === false) {
    alerts.push({
      id: 'failed',
      message: status.lastRunError
        ? `A última rodada falhou: ${status.lastRunError}`
        : 'A última rodada falhou.',
    })
  }
  if (status.newsletterMissing) {
    alerts.push({ id: 'newsletter-missing', message: 'Nenhuma newsletter chegou em 2 dias úteis.' })
  }
  return alerts
}
