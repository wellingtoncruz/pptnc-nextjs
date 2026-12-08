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

interface JobDetail {
  label: string
  value: string
}

function JobCard({ title, details, alerts }: { title: string; details: JobDetail[]; alerts: JobAlert[] }) {
  const ok = alerts.length === 0
  return (
    <article className="rounded-lg border border-border bg-card p-5" data-testid="job-status-row">
      <header className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {ok ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-500">
            <CheckCircle2 className="size-3.5 shrink-0" />
            Tudo certo
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-500">
            <AlertTriangle className="size-3.5 shrink-0" />
            Atenção
          </span>
        )}
      </header>

      <dl className="mt-4 space-y-1.5 text-sm">
        {details.map((detail) => (
          <div key={detail.label} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{detail.label}</dt>
            <dd className="font-medium tabular-nums text-foreground">{detail.value}</dd>
          </div>
        ))}
      </dl>

      {!ok && (
        <ul className="mt-4 space-y-2">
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
    </article>
  )
}

/** Última rodada e alertas dos jobs de coleta. Sem nenhum job, não aparece. */
export function JobStatusCard({ inbox, mediakit, now = new Date() }: JobStatusCardProps) {
  if (!inbox && !mediakit) return null

  return (
    <section aria-label="Coletas" className="mb-8" data-testid="job-status-card">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Coletas</h2>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {inbox && (
          <JobCard
            title="Job de notícias"
            details={[
              { label: 'Última rodada', value: formatDateTime(inbox.lastRunAt) },
              { label: 'Última newsletter', value: formatDateTime(inbox.lastNewsletterAt) },
            ]}
            alerts={getInboxAlerts(inbox, now)}
          />
        )}
        {mediakit && (
          <JobCard
            title="Coletor do mediakit"
            details={[{ label: 'Última rodada', value: formatDateTime(mediakit.lastRunAt) }]}
            alerts={getMediakitAlerts(mediakit, now)}
          />
        )}
      </div>
    </section>
  )
}
