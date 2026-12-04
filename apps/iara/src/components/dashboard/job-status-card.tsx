'use client'

import { AlertTriangle, CheckCircle2 } from 'lucide-react'

import { getInboxAlerts, getMediakitAlerts, type JobAlert } from '@/lib/dashboard/job-status'
import type { InboxStatus, MediakitRunStatus } from '@/lib/firebase/ingestion-status-admin'

interface JobStatusCardProps {
  /** Job de notícias; `null` quando o podcast não tem o job. */
  inbox?: InboxStatus | null
  /** Coletor do mediakit; `null` quando ainda não gravou nenhuma rodada. */
  mediakit?: MediakitRunStatus | null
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

function JobRow({ title, details, alerts }: { title: string; details: string; alerts: JobAlert[] }) {
  return (
    <div className="space-y-2" data-testid="job-status-row">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{details}</p>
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
    </div>
  )
}

/** Última rodada e alertas dos jobs de coleta. Sem nenhum job, não aparece. */
export function JobStatusCard({ inbox, mediakit, now = new Date() }: JobStatusCardProps) {
  if (!inbox && !mediakit) return null

  return (
    <section
      aria-label="Coletas"
      className="mb-8 rounded-lg border border-border p-4 space-y-4"
      data-testid="job-status-card"
    >
      {inbox && (
        <JobRow
          title="Job de notícias"
          details={`Última rodada: ${formatDateTime(inbox.lastRunAt)} · Última newsletter: ${formatDateTime(inbox.lastNewsletterAt)}`}
          alerts={getInboxAlerts(inbox, now)}
        />
      )}
      {mediakit && (
        <JobRow
          title="Coletor do mediakit"
          details={`Última rodada: ${formatDateTime(mediakit.lastRunAt)}`}
          alerts={getMediakitAlerts(mediakit, now)}
        />
      )}
    </section>
  )
}
