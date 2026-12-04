'use client'

import { AlertTriangle, CheckCircle2 } from 'lucide-react'

import { getInboxAlerts } from '@/lib/dashboard/job-status'
import type { InboxStatus } from '@/lib/firebase/ingestion-status-admin'

interface JobStatusCardProps {
  inbox: InboxStatus
  /** Para testes; na tela é a hora atual. */
  now?: Date
}

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Última rodada e alertas do job de notícias. */
export function JobStatusCard({ inbox, now = new Date() }: JobStatusCardProps) {
  const alerts = getInboxAlerts(inbox, now)

  return (
    <section
      aria-label="Coletas"
      className="mb-8 rounded-lg border border-border p-4 space-y-3"
      data-testid="job-status-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Job de notícias</h2>
        <p className="text-xs text-muted-foreground">
          Última rodada: {formatDateTime(inbox.lastRunAt)} · Última newsletter:{' '}
          {formatDateTime(inbox.lastNewsletterAt)}
        </p>
      </div>

      {alerts.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-emerald-500">
          <CheckCircle2 className="size-4 shrink-0" />
          Tudo certo.
        </p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((alert) => (
            <li
              key={alert.id}
              role="alert"
              className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-500"
            >
              <AlertTriangle className="size-4 shrink-0" />
              <span>{alert.message}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
