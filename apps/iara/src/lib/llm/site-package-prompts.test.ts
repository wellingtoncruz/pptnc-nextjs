import { describe, expect, it } from 'vitest'

import type { Video } from '@/types/video'

import {
  buildSitePackageSystemPrompt,
  buildSitePackageUserPrompt,
  formatDurationHMS,
  resolveSitePackagePrompt,
  SITE_PACKAGE_JSON_SCHEMA,
  buildSiteTopicIntroSystemPrompt,
  buildSiteTopicIntroUserPrompt,
  resolveSiteTopicIntroPrompt,
  SITE_TOPIC_INTRO_JSON_SCHEMA,
  SITE_TOPIC_INTRO_TEMPERATURE,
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
    // 30/11/2026: pontos como lista de frases, sem tempo.
    expect(SITE_PACKAGE_JSON_SCHEMA).toContain('"Frase do ponto principal"')
    expect(SITE_PACKAGE_JSON_SCHEMA).not.toContain('time')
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

  it('sem duração, omite a linha da duração (não é mais pré-requisito)', () => {
    expect(buildSitePackageUserPrompt({ ...video, duration: 0 } as Video)).not.toContain('**Duração:**')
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

describe('introdução do tema (story 33.10)', () => {
  const topic = { name: 'Inteligência Artificial', episodeTitles: ['IA no dia a dia', 'Agentes em produção'] }

  it('interpola {{topic.name}} e {{topic.episodeCount}}', () => {
    expect(
      resolveSiteTopicIntroPrompt({ description: 'Tema {{topic.name}} ({{topic.episodeCount}})', expectedOutput: 'Saída{{topic.x}}' }, topic)
    ).toEqual({ description: 'Tema Inteligência Artificial (2)', expectedOutput: 'Saída' })
  })

  it('devolve null sem prompt ou com campo vazio', () => {
    expect(resolveSiteTopicIntroPrompt(undefined, topic)).toBeNull()
    expect(resolveSiteTopicIntroPrompt({ description: '  ', expectedOutput: 'x' }, topic)).toBeNull()
    expect(resolveSiteTopicIntroPrompt({ description: 'x', expectedOutput: '' }, topic)).toBeNull()
  })

  it('system prompt com persona, tarefa, retorno esperado e o JSON fixo (text)', () => {
    const system = buildSiteTopicIntroSystemPrompt(persona, { description: 'Tarefa X', expectedOutput: 'Saída Y' })
    expect(system).toContain('Seu papel: Redator')
    expect(system).toContain('## TAREFA\nTarefa X')
    expect(system).toContain('## RETORNO ESPERADO\nSaída Y')
    expect(system).toContain(SITE_TOPIC_INTRO_JSON_SCHEMA)
    expect(SITE_TOPIC_INTRO_JSON_SCHEMA).toContain('"text"')
  })

  it('system prompt sem persona cai para textos vazios', () => {
    expect(buildSiteTopicIntroSystemPrompt(undefined, { description: 'a', expectedOutput: 'b' })).toContain('Seu papel: \n')
  })

  it('user prompt com o nome, a quantidade e os títulos', () => {
    expect(buildSiteTopicIntroUserPrompt(topic)).toBe(
      '**Tema:** Inteligência Artificial\n**Quantidade de episódios:** 2\n**Títulos dos episódios:**\n- IA no dia a dia\n- Agentes em produção'
    )
  })

  it('temperatura explícita 0,3', () => {
    expect(SITE_TOPIC_INTRO_TEMPERATURE).toBe(0.3)
  })
})
