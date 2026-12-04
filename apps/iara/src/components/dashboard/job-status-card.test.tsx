import { describe, expect, it } from 'vitest'
import { render, screen } from '@/test-utils'

import { JobStatusCard } from './job-status-card'

const NOW = new Date('2026-12-04T18:00:00.000Z')

describe('JobStatusCard', () => {
  it('mostra a última rodada e a última newsletter no horário de São Paulo', () => {
    render(
      <JobStatusCard
        now={NOW}
        inbox={{
          lastRunAt: '2026-12-04T17:00:00.000Z',
          lastRunOk: true,
          lastNewsletterAt: '2026-12-04T11:01:00.000Z',
        }}
      />
    )

    expect(screen.getByTestId('job-status-card')).toHaveTextContent('Última rodada: 04/12, 14:00')
    expect(screen.getByTestId('job-status-card')).toHaveTextContent('Última newsletter: 04/12, 08:01')
    expect(screen.getByText('Tudo certo.')).toBeInTheDocument()
  })

  it('mostra cada alerta', () => {
    render(
      <JobStatusCard
        now={NOW}
        inbox={{
          lastRunAt: '2026-12-02T17:00:00.000Z',
          lastRunOk: false,
          lastRunError: '2 e-mail(s) falharam.',
          newsletterMissing: true,
        }}
      />
    )

    const alerts = screen.getAllByRole('alert').map((a) => a.textContent)
    expect(alerts).toEqual([
      'O job não roda há mais de 1 dia.',
      'A última rodada falhou: 2 e-mail(s) falharam.',
      'Nenhuma newsletter chegou em 2 dias úteis.',
    ])
    expect(screen.queryByText('Tudo certo.')).not.toBeInTheDocument()
  })
})
