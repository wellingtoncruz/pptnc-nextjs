import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDocGet = vi.fn()
// Escritas passam por transação: tx.get lê o mesmo mock de get; tx.update grava aqui.
const mockDocUpdate = vi.fn()
const mockRef = {
  get: mockDocGet,
  update: vi.fn(),
  firestore: {
    runTransaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        get: () => mockDocGet(),
        update: (_ref: unknown, data: unknown) => mockDocUpdate(data),
      }),
  },
}

vi.mock('./video-doc-ref', () => ({
  getVideoDocRef: vi.fn(() => mockRef),
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'MOCK_SERVER_TIMESTAMP',
  },
}))

import {
  getSitePackage,
  markSitePackageReviewed,
  patchSitePackageFields,
  saveGeneratedSitePackage,
  saveGeneratedSitePackageIfAbsent,
  SitePackageStateError,
} from './site-package-admin'

const timestamp = { toDate: () => new Date('2026-11-28T10:00:00Z') }
const keyPoints = ['Ponto 1', 'Ponto 2', 'Ponto 3', 'Ponto 4', 'Ponto 5']
const content = { summary: 'Resumo', keyPoints, guestsText: 'Convidados' }

describe('getSitePackage', () => {
  beforeEach(() => vi.clearAllMocks())

  it('retorna o pacote quando o campo existe', async () => {
    const pkg = { status: 'reviewed', ...content, generatedAt: timestamp, reviewedAt: timestamp }
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep', sitePackage: pkg }) })
    await expect(getSitePackage('v1')).resolves.toEqual(pkg)
  })

  it('retorna null sem o campo (Novo)', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep' }) })
    await expect(getSitePackage('v1')).resolves.toBeNull()
  })

  it('retorna null quando o documento não existe', async () => {
    mockDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(getSitePackage('v1')).resolves.toBeNull()
  })

  it('retorna null quando o dado é inválido', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'draft' } }) })
    await expect(getSitePackage('v1')).resolves.toBeNull()
  })
})

describe('saveGeneratedSitePackage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep' }) })
  })

  it('devolve o estado anterior (null sem pacote; reviewed quando era Revisado)', async () => {
    await expect(saveGeneratedSitePackage('v1', content)).resolves.toEqual({ previousStatus: null })
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'reviewed' } }) })
    await expect(saveGeneratedSitePackage('v1', content)).resolves.toEqual({ previousStatus: 'reviewed' })
  })

  it('substitui o pacote inteiro como draft, com generatedAt e sem reviewedAt', async () => {
    await saveGeneratedSitePackage('v1', content)

    expect(mockDocUpdate).toHaveBeenCalledTimes(1)
    const update = mockDocUpdate.mock.calls[0][0]
    expect(update).toEqual({
      sitePackage: {
        status: 'draft',
        summary: 'Resumo',
        keyPoints,
        guestsText: 'Convidados',
        generatedAt: 'MOCK_SERVER_TIMESTAMP',
      },
    })
    expect(update.sitePackage).not.toHaveProperty('reviewedAt')
  })

  it('grava como Rascunho ponto acima de 160 caracteres vindo do LLM (30/11/2026)', async () => {
    const long = [...keyPoints.slice(0, 4), 'x'.repeat(200)]
    await saveGeneratedSitePackage('v1', { ...content, keyPoints: long })
    expect(mockDocUpdate.mock.calls[0][0].sitePackage).toMatchObject({ status: 'draft', keyPoints: long })
  })

  it('não toca status nem updatedAt do vídeo', async () => {
    await saveGeneratedSitePackage('v1', content)
    const update = mockDocUpdate.mock.calls[0][0]
    expect(Object.keys(update)).toEqual(['sitePackage'])
  })

  it('rejeita conteúdo inválido sem gravar', async () => {
    await expect(
      saveGeneratedSitePackage('v1', { ...content, keyPoints: keyPoints.slice(0, 4) })
    ).rejects.toThrow()
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })
})

describe('saveGeneratedSitePackageIfAbsent (story 33.7)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep' }) })
  })

  it('grava como draft, com generatedAt, quando o episódio não tem pacote', async () => {
    await expect(saveGeneratedSitePackageIfAbsent('v1', content)).resolves.toEqual({ saved: true })
    expect(mockDocUpdate).toHaveBeenCalledWith({
      sitePackage: {
        status: 'draft',
        summary: 'Resumo',
        keyPoints,
        guestsText: 'Convidados',
        generatedAt: 'MOCK_SERVER_TIMESTAMP',
      },
    })
  })

  it('grava quando o campo existe mas é null', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep', sitePackage: null }) })
    await expect(saveGeneratedSitePackageIfAbsent('v1', content)).resolves.toEqual({ saved: true })
    expect(mockDocUpdate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['Rascunho', { status: 'draft' }],
    ['Revisado', { status: 'reviewed', ...content, generatedAt: timestamp, reviewedAt: timestamp }],
    ['inválido', { foo: 'bar' }],
  ])('não grava nada quando já há pacote (%s)', async (_label, sitePackage) => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ title: 'Ep', sitePackage }) })
    await expect(saveGeneratedSitePackageIfAbsent('v1', content)).resolves.toEqual({ saved: false })
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('recusa episódio inexistente sem gravar', async () => {
    mockDocGet.mockResolvedValue({ exists: false, data: () => undefined })
    await expect(saveGeneratedSitePackageIfAbsent('v1', content)).rejects.toBeInstanceOf(SitePackageStateError)
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('rejeita conteúdo inválido sem gravar', async () => {
    await expect(
      saveGeneratedSitePackageIfAbsent('v1', { ...content, keyPoints: keyPoints.slice(0, 4) })
    ).rejects.toThrow()
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })
})

describe('patchSitePackageFields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'draft' } }) })
  })

  it('recusa pacote Revisado sem gravar (story 33.5)', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'reviewed' } }) })
    const error = await patchSitePackageFields('v1', { summary: 'X' }).catch((e) => e)
    expect(error).toBeInstanceOf(SitePackageStateError)
    expect(error.code).toBe('NOT_DRAFT')
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('recusa episódio sem pacote', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({}) })
    const error = await patchSitePackageFields('v1', { summary: 'X' }).catch((e) => e)
    expect(error.code).toBe('NOT_FOUND')
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('grava só os campos informados, por caminho com ponto', async () => {
    await patchSitePackageFields('v1', { summary: 'Novo resumo' })
    expect(mockDocUpdate).toHaveBeenCalledWith({ 'sitePackage.summary': 'Novo resumo' })
  })

  it('guarda no Rascunho ponto acima de 160 caracteres (30/11/2026)', async () => {
    const long = [...keyPoints.slice(0, 4), 'x'.repeat(200)]
    await patchSitePackageFields('v1', { keyPoints: long })
    expect(mockDocUpdate).toHaveBeenCalledWith({ 'sitePackage.keyPoints': long })
  })

  it('não grava nada sem campos', async () => {
    await patchSitePackageFields('v1', {})
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('rejeita pontos fora da regra', async () => {
    await expect(patchSitePackageFields('v1', { keyPoints: keyPoints.slice(0, 2) })).rejects.toThrow()
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })
})

describe('markSitePackageReviewed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'draft' } }) })
  })

  it('grava o conteúdo, reviewed e reviewedAt numa escrita só, sem tocar generatedAt nem o vídeo', async () => {
    await markSitePackageReviewed('v1', content)
    expect(mockDocUpdate).toHaveBeenCalledTimes(1)
    expect(mockDocUpdate).toHaveBeenCalledWith({
      'sitePackage.summary': 'Resumo',
      'sitePackage.keyPoints': keyPoints,
      'sitePackage.guestsText': 'Convidados',
      'sitePackage.status': 'reviewed',
      'sitePackage.reviewedAt': 'MOCK_SERVER_TIMESTAMP',
    })
  })

  it('aceita nova revisão de um Revisado', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({ sitePackage: { status: 'reviewed' } }) })
    await markSitePackageReviewed('v1', content)
    expect(mockDocUpdate).toHaveBeenCalledTimes(1)
  })

  it('recusa episódio sem pacote', async () => {
    mockDocGet.mockResolvedValue({ exists: true, data: () => ({}) })
    await expect(markSitePackageReviewed('v1', content)).rejects.toBeInstanceOf(SitePackageStateError)
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('rejeita conteúdo inválido sem gravar', async () => {
    await expect(markSitePackageReviewed('v1', { ...content, guestsText: '' })).rejects.toThrow()
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })

  it('recusa ponto acima de 160 caracteres sem gravar (o Revisado exige o limite)', async () => {
    const long = [...keyPoints.slice(0, 4), 'x'.repeat(161)]
    await expect(markSitePackageReviewed('v1', { ...content, keyPoints: long })).rejects.toThrow(
      /160 caracteres/
    )
    expect(mockDocUpdate).not.toHaveBeenCalled()
  })
})
