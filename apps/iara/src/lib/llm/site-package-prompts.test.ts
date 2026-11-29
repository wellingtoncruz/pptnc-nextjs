import { describe, expect, it } from 'vitest'

import type { Video } from '@/types/video'

import {
  buildSitePackageSystemPrompt,
  buildSitePackageUserPrompt,
  formatDurationHMS,
  resolveSitePackagePrompt,
  SITE_PACKAGE_JSON_SCHEMA,
} from './site-package-prompts'

const video = {
  id: 'v1',
  title: 'IA no dia a dia',
  description: 'Conversa sobre IA',
  duration: 4350,
  videoType: 'episode',
  guests: [
    { name: 'Ana Souza', role: 'CTO', company: 'Acme', linkedin: 'https://linkedin.com/in/ana' },
    { name: 'Bruno Lima', role: '' },
  ],
} as unknown as Video

const persona = { role: 'Redator', objective: 'Escrever bem', resume: 'Anos de texto' }

describe('resolveSitePackagePrompt', () => {
  it('interpola os placeholders {{video.campo}}', () => {
    const result = resolveSitePackagePrompt(
      { description: 'Episódio {{video.title}}', expectedOutput: 'Saída {{video.inexistente}}ok' },
      video
    )
    expect(result).toEqual({ description: 'Episódio IA no dia a dia', expectedOutput: 'Saída ok' })
  })

  it('retorna null sem prompt', () => {
    expect(resolveSitePackagePrompt(undefined, video)).toBeNull()
  })

  it('retorna null com description ou expectedOutput vazios', () => {
    expect(resolveSitePackagePrompt({ description: '', expectedOutput: 'x' }, video)).toBeNull()
    expect(resolveSitePackagePrompt({ description: 'x', expectedOutput: '   ' }, video)).toBeNull()
  })

  it('retorna null quando a interpolação deixa o texto vazio', () => {
    expect(resolveSitePackagePrompt({ description: '{{video.nada}}', expectedOutput: 'x' }, video)).toBeNull()
  })
})

describe('buildSitePackageSystemPrompt', () => {
  it('monta persona, tarefa, retorno esperado e o formato JSON fixo', () => {
    const prompt = buildSitePackageSystemPrompt(persona, { description: 'TAREFA X', expectedOutput: 'SAIDA Y' })
    expect(prompt).toContain('Seu papel: Redator')
    expect(prompt).toContain('Seu objetivo: Escrever bem')
    expect(prompt).toContain('Seu contexto: Anos de texto')
    expect(prompt).toContain('## TAREFA\nTAREFA X')
    expect(prompt).toContain('## RETORNO ESPERADO\nSAIDA Y')
    expect(prompt).toContain(SITE_PACKAGE_JSON_SCHEMA)
    expect(SITE_PACKAGE_JSON_SCHEMA).toContain('"summary"')
    expect(SITE_PACKAGE_JSON_SCHEMA).toContain('"keyPoints"')
    expect(SITE_PACKAGE_JSON_SCHEMA).toContain('"time": "HH:MM:SS"')
    expect(SITE_PACKAGE_JSON_SCHEMA).toContain('"guestsText"')
  })

  it('aceita persona ausente', () => {
    const prompt = buildSitePackageSystemPrompt(undefined, { description: 'd', expectedOutput: 'e' })
    expect(prompt).toContain('Seu papel: \n')
  })
})

describe('buildSitePackageUserPrompt', () => {
  it('inclui título, descrição, convidados e duração', () => {
    const prompt = buildSitePackageUserPrompt(video)
    expect(prompt).toContain('**Título:** IA no dia a dia')
    expect(prompt).toContain('**Descrição:** Conversa sobre IA')
    expect(prompt).toContain('**Convidados:** Ana Souza (CTO, Acme); Bruno Lima')
    expect(prompt).toContain('**Duração:** 01:12:30')
    expect(prompt).not.toContain('linkedin')
  })

  it('indica quando não há convidados', () => {
    const prompt = buildSitePackageUserPrompt({ ...video, guests: [] } as Video)
    expect(prompt).toContain('**Convidados:** Nenhum convidado informado')
  })
})

describe('formatDurationHMS', () => {
  it('formata segundos em HH:MM:SS', () => {
    expect(formatDurationHMS(0)).toBe('00:00:00')
    expect(formatDurationHMS(59)).toBe('00:00:59')
    expect(formatDurationHMS(3723)).toBe('01:02:03')
  })
})
