import { describe, expect, it, vi } from 'vitest'

import { render, screen } from '@/test-utils'
import userEvent from '@testing-library/user-event'

import { RegenerateDialog } from './regenerate-dialog'

describe('RegenerateDialog', () => {
  it('em Rascunho: avisa que as edições serão perdidas', () => {
    render(<RegenerateDialog open onOpenChange={vi.fn()} status="draft" onConfirm={vi.fn()} />)

    expect(screen.getByText('Regerar o texto deste episódio?')).toBeInTheDocument()
    expect(
      screen.getByText('O texto atual será substituído por um novo. As suas edições serão perdidas.')
    ).toBeInTheDocument()
  })

  it('em Revisado: o texto da decisão 6 (volta para Rascunho e sai do site)', () => {
    render(<RegenerateDialog open onOpenChange={vi.fn()} status="reviewed" onConfirm={vi.fn()} />)

    expect(
      screen.getByText(
        'O texto revisado será substituído por um novo e o episódio volta para Rascunho. O texto sai do site até você revisar de novo.'
      )
    ).toBeInTheDocument()
  })

  it('Regerar confirma e fecha', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<RegenerateDialog open onOpenChange={onOpenChange} status="draft" onConfirm={onConfirm} />)

    await user.click(screen.getByRole('button', { name: 'Regerar' }))

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('Cancelar não muda nada', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    render(<RegenerateDialog open onOpenChange={onOpenChange} status="reviewed" onConfirm={onConfirm} />)

    await user.click(screen.getByRole('button', { name: 'Cancelar' }))

    expect(onConfirm).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('story 33.10: tema, com os textos do tema', () => {
    render(<RegenerateDialog open onOpenChange={vi.fn()} status="reviewed" onConfirm={vi.fn()} subject="topic" />)

    expect(screen.getByText('Regerar a introdução deste tema?')).toBeInTheDocument()
    expect(
      screen.getByText(
        'O texto revisado será substituído por um novo e o tema volta para Rascunho. O texto sai do site até você revisar de novo.'
      )
    ).toBeInTheDocument()
  })
})
