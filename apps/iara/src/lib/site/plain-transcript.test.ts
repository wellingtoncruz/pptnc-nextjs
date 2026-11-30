import { describe, expect, it } from 'vitest'

import { hasSiteTranscript, normalizePlainText, siteTranscriptText, srtToPlainText } from './plain-transcript'

describe('normalizePlainText', () => {
  it('junta as quebras de linha em texto corrido e colapsa espaços', () => {
    expect(normalizePlainText('Quando a gente\nfala de\r\nIA   generativa\n\n  no time  ')).toBe(
      'Quando a gente fala de IA generativa no time'
    )
  })

  it('vazio, só espaços, null e undefined viram string vazia', () => {
    expect(normalizePlainText('')).toBe('')
    expect(normalizePlainText(' \n\t ')).toBe('')
    expect(normalizePlainText(null)).toBe('')
    expect(normalizePlainText(undefined)).toBe('')
  })
})

describe('srtToPlainText', () => {
  it('remove índices e carimbos de tempo de um SRT normal', () => {
    const srt = [
      '1',
      '00:00:00,040 --> 00:00:03,240',
      'Quando a gente fala',
      'de arquitetura',
      '',
      '2',
      '00:00:03,240 --> 00:00:06,000',
      'o assunto é decisão.',
      '',
    ].join('\n')
    expect(srtToPlainText(srt)).toBe('Quando a gente fala de arquitetura o assunto é decisão.')
  })

  it('aceita CRLF e cues sem linha em branco entre eles', () => {
    const srt = '1\r\n00:00:00,000 --> 00:00:02,000\r\nPrimeira fala\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\nSegunda fala'
    expect(srtToPlainText(srt)).toBe('Primeira fala Segunda fala')
  })

  it('aceita o SRT achatado numa linha só', () => {
    const srt =
      '1 00:00:00,040 --> 00:00:03,240 Quando a gente começou  2 00:00:01,719 --> 00:00:05,000 eram 3 pessoas  3 00:00:05,000 --> 00:00:07,500 no time.'
    expect(srtToPlainText(srt)).toBe('Quando a gente começou eram 3 pessoas no time.')
  })

  it('preserva número no fim do texto do cue anterior', () => {
    const srt = '1\n00:00:00,000 --> 00:00:02,000\nforam 100\n\n2\n00:00:02,000 --> 00:00:04,000\nclientes'
    expect(srtToPlainText(srt)).toBe('foram 100 clientes')
  })

  it('aceita hora com 1 dígito, ponto nos milissegundos e o cabeçalho do VTT', () => {
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:04.000 align:start position:0%\nOlá\n\n1:00:04.000 --> 1:00:06.000\nmundo'
    expect(srtToPlainText(vtt)).toBe('Olá mundo')
  })

  it('configurações do VTT: só as chaves conhecidas saem; texto com ":" fica', () => {
    const vtt =
      '00:00:01.000 --> 00:00:02.000 line:0 size:50% region:r1 vertical:rl Olá\n\n' +
      '00:00:02.000 --> 00:00:03.000 https://exemplo.com.br\n\n' +
      '00:00:03.000 --> 00:00:04.000 Obs:fim do trecho'
    expect(srtToPlainText(vtt)).toBe('Olá https://exemplo.com.br Obs:fim do trecho')
  })

  it('SRT só com cabeçalhos, vazio ou ausente vira string vazia', () => {
    expect(srtToPlainText('1\n00:00:00,000 --> 00:00:02,000\n\n')).toBe('')
    expect(srtToPlainText('')).toBe('')
    expect(srtToPlainText(undefined)).toBe('')
  })
})

describe('siteTranscriptText', () => {
  const srt = '1\n00:00:00,000 --> 00:00:02,000\nTexto do SRT'

  it('usa o TXT normalizado quando existe', () => {
    expect(siteTranscriptText({ transcriptionTXT: 'Texto\ndo TXT', transcriptionSRT: srt })).toEqual({
      text: 'Texto do TXT',
      source: 'txt',
    })
  })

  it('TXT com cabeçalhos de cue vazados (SRT sem linha em branco): índices e tempos saem', () => {
    expect(siteTranscriptText({ transcriptionTXT: 'Primeira fala 2 00:00:02,000 --> 00:00:04,000 Segunda fala' })).toEqual({
      text: 'Primeira fala Segunda fala',
      source: 'txt',
    })
  })

  it('TXT só com cabeçalhos cai para o SRT', () => {
    expect(
      siteTranscriptText({ transcriptionTXT: '1 00:00:00,000 --> 00:00:02,000', transcriptionSRT: srt }).source
    ).toBe('srt')
  })

  it('sem TXT (ou só espaços), deriva do SRT', () => {
    expect(siteTranscriptText({ transcriptionTXT: '  \n ', transcriptionSRT: srt })).toEqual({
      text: 'Texto do SRT',
      source: 'srt',
    })
    expect(siteTranscriptText({ transcriptionSRT: srt }).source).toBe('srt')
  })

  it('TXT e SRT vazios: empty', () => {
    expect(siteTranscriptText({ transcriptionTXT: '', transcriptionSRT: '' })).toEqual({ text: '', source: 'empty' })
    expect(siteTranscriptText({})).toEqual({ text: '', source: 'empty' })
    expect(hasSiteTranscript({})).toBe(false)
    expect(hasSiteTranscript({ transcriptionTXT: 'algo' })).toBe(true)
  })
})
