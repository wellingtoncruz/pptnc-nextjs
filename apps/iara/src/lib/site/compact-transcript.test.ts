import { describe, expect, it } from 'vitest'

import { compactTranscript, siteTranscriptInput } from './compact-transcript'

describe('compactTranscript (blocos de 30 s para o texto do site)', () => {
  it('SRT normal: agrupa em janelas de 30 s com o instante do primeiro bloco', () => {
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:05,000',
      'Olá a todos',
      '',
      '2',
      '00:00:05,000 --> 00:00:10,000',
      'bem-vindos ao PPT',
      '',
      '3',
      '00:00:30,999 --> 00:00:33,000',
      'ainda no primeiro grupo',
      '',
      '4',
      '00:00:31,000 --> 00:00:35,000',
      'segundo grupo',
      '',
    ].join('\n')
    expect(compactTranscript(srt)).toBe(
      '[00:00:01] Olá a todos bem-vindos ao PPT ainda no primeiro grupo\n[00:00:31] segundo grupo'
    )
  })

  it('novo grupo quando a diferença é exatamente 30 s', () => {
    const srt = '1\n00:00:00,000 --> 00:00:02,000\na\n\n2\n00:00:30,000 --> 00:00:32,000\nb\n'
    expect(compactTranscript(srt)).toBe('[00:00:00] a\n[00:00:30] b')
  })

  it('cues sobrepostos (como os do YouTube): agrupa pelo início, texto concatenado na ordem', () => {
    const srt = [
      '1',
      '00:00:10,000 --> 00:00:14,500',
      'a gente vai falar',
      '',
      '2',
      '00:00:12,300 --> 00:00:16,800',
      'a gente vai falar',
      'sobre arquitetura',
      '',
      '3',
      '00:00:39,900 --> 00:00:44,000',
      'ainda dentro',
      '',
      '4',
      '00:00:40,000 --> 00:00:42,000',
      'fora',
    ].join('\n')
    expect(compactTranscript(srt)).toBe(
      '[00:00:10] a gente vai falar a gente vai falar sobre arquitetura ainda dentro\n[00:00:40] fora'
    )
  })

  it('horas acima de 1 h sempre com HH', () => {
    const srt = '1\n01:02:03,456 --> 01:02:05,000\nfinal\n\n2\n10:00:00,000 --> 10:00:01,000\nlonguíssimo\n'
    expect(compactTranscript(srt)).toBe('[01:02:03] final\n[10:00:00] longuíssimo')
  })

  it('ignora bloco malformado (sem carimbo válido ou sem texto)', () => {
    const srt = [
      '1',
      'xx:00:01,000 --> 00:00:02,000',
      'lixo',
      '',
      '2',
      '00:00:03,000 --> 00:00:04,000',
      '',
      '',
      '3',
      '00:61:00,000 --> 00:61:01,000',
      'minuto inválido',
      '',
      '4',
      '00:00:05,000 --> 00:00:06,000',
      'válido',
    ].join('\n')
    expect(compactTranscript(srt)).toBe('[00:00:05] válido')
  })

  it('SRT vazio, em branco ou ausente → string vazia', () => {
    expect(compactTranscript('')).toBe('')
    expect(compactTranscript('   \n\n  ')).toBe('')
    expect(compactTranscript(undefined)).toBe('')
    expect(compactTranscript(null)).toBe('')
    expect(compactTranscript('só texto sem carimbo')).toBe('')
  })

  it('CRLF e quebras internas viram espaço; aceita "." nos milissegundos', () => {
    const srt = '1\r\n00:00:01.000 --> 00:00:03.000\r\nlinha um\r\nlinha  dois\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\ntrês\r\n'
    expect(compactTranscript(srt)).toBe('[00:00:01] linha um linha dois três')
  })

  it('SRT achatado numa linha só (sem quebras): acha cada cue pelo cabeçalho, sem grudar o índice seguinte', () => {
    // Trecho real do episódio j5Qie7aCg7c (DEV), gravado sem nenhuma quebra de linha.
    const srt =
      '1 00:00:00,040 --> 00:00:03,240 Quando a gente fala de problemas de sala  2 00:00:01,719 --> 00:00:05,720 de guerra, ' +
      '3 00:00:31,000 --> 00:00:33,000 outro grupo 10 4 00:00:33,500 --> 00:00:35,000 fim'
    expect(compactTranscript(srt)).toBe(
      '[00:00:00] Quando a gente fala de problemas de sala de guerra,\n[00:00:31] outro grupo 10 fim'
    )
  })

  it('cabeçalho com minuto inválido no meio do achatado: o cue é descartado e não contamina o anterior', () => {
    const srt = '1 00:00:01,000 --> 00:00:02,000 bom 2 00:61:00,000 --> 00:61:01,000 lixo 3 00:00:03,000 --> 00:00:04,000 ok'
    expect(compactTranscript(srt)).toBe('[00:00:01] bom ok')
  })

  it('SRT sem linha em branco entre os cues: separa cada cue', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\num\n2\n00:00:40,000 --> 00:00:41,000\ndois\n3\n00:00:45,000 --> 00:00:46,000\ntrês'
    expect(compactTranscript(srt)).toBe('[00:00:01] um\n[00:00:40] dois três')
  })

  it('linha em branco dentro do texto de um cue não descarta o resto', () => {
    const srt = '1\n00:00:01,000 --> 00:00:05,000\nantes\n\ndepois da linha em branco\n\n2\n00:00:06,000 --> 00:00:07,000\nseguinte\n'
    expect(compactTranscript(srt)).toBe('[00:00:01] antes depois da linha em branco seguinte')
  })

  it('cue fora de ordem (início antes do grupo atual) abre grupo novo', () => {
    const srt = '1\n00:01:00,000 --> 00:01:02,000\nnormal\n\n2\n00:00:50,000 --> 00:00:52,000\nvoltou no tempo\n\n3\n00:00:55,000 --> 00:00:56,000\nmesmo grupo\n'
    expect(compactTranscript(srt)).toBe('[00:01:00] normal\n[00:00:50] voltou no tempo mesmo grupo')
  })

  it('formato não reconhecido (VTT MM:SS.mmm) compacta vazio', () => {
    expect(compactTranscript('WEBVTT\n\n00:01.000 --> 00:04.000\nOlá\n')).toBe('')
  })
})

describe('siteTranscriptInput (o que vai ao LLM no texto do site)', () => {
  it('SRT reconhecido → compactada', () => {
    expect(siteTranscriptInput('1\n00:00:01,000 --> 00:00:02,000\nOlá\n')).toEqual({ text: '[00:00:01] Olá', mode: 'compacted' })
  })

  it('formato não reconhecido (VTT) → SRT cru, como antes', () => {
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:04.000\nOlá\n'
    expect(siteTranscriptInput(vtt)).toEqual({ text: vtt, mode: 'raw' })
  })

  it('vazio, em branco ou ausente → empty', () => {
    expect(siteTranscriptInput('')).toEqual({ text: '', mode: 'empty' })
    expect(siteTranscriptInput('  \n ')).toEqual({ text: '', mode: 'empty' })
    expect(siteTranscriptInput(undefined)).toEqual({ text: '', mode: 'empty' })
  })
})
