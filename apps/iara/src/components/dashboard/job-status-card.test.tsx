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

    expect(screen.getByTestId('job-status-card')).toHaveTextContent('Última rodada04/12, 14:00')
    expect(screen.getByTestId('job-status-card')).toHaveTextContent('Última newsletter04/12, 08:01')
    expect(screen.getByText('Tudo certo')).toBeInTheDocument()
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
    expect(screen.queryByText('Tudo certo')).not.toBeInTheDocument()
    expect(screen.getByText('Atenção')).toBeInTheDocument()
  })
  it('mostra o coletor do mediakit e o job de notícias, cada um com seus alertas', () => {
    render(
      <JobStatusCard
        now={NOW}
        inbox={{ lastRunAt: '2026-12-04T17:00:00.000Z', lastRunOk: true }}
        mediakit={{ lastRunAt: '2026-12-04T11:05:00.000Z', lastRunOk: false, lastRunError: 'spotify: 401' }}
      />
    )

    const [news, collector] = screen.getAllByTestId('job-status-row')
    expect(news).toHaveTextContent('Job de notícias')
    expect(news).toHaveTextContent('Tudo certo')
    expect(collector).toHaveTextContent('Atenção')
    expect(collector).toHaveTextContent('Coletor do mediakit')
    expect(collector).toHaveTextContent('Última rodada04/12, 08:05')
    expect(collector).toHaveTextContent('A última rodada falhou: spotify: 401')
  })

  it('mostra só o cartão do job que existe', () => {
    render(<JobStatusCard now={NOW} inbox={null} mediakit={{ lastRunAt: '2026-12-04T11:05:00.000Z', lastRunOk: true }} />)
    expect(screen.getAllByTestId('job-status-row')).toHaveLength(1)
    expect(screen.getByRole('heading', { name: 'Coletas' })).toBeInTheDocument()
  })

  it('sem nenhum job, o quadro não aparece', () => {
    render(<JobStatusCard now={NOW} inbox={null} mediakit={null} />)
    expect(screen.queryByTestId('job-status-card')).not.toBeInTheDocument()
  })
})
