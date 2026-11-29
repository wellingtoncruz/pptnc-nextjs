import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDocGet = vi.fn()
const mockDocUpdate = vi.fn()

vi.mock('./video-doc-ref', () => ({
  getVideoDocRef: vi.fn(() => ({ get: mockDocGet, update: mockDocUpdate })),
}))

vi.mock('@/lib/logger', () => ({
  log: vi.fn(),
}))

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'MOCK_SERVER_TIMESTAMP',
  },
}))

import { getSitePackage, patchSitePackageFields, saveGeneratedSitePackage } from './site-package-admin'

const timestamp = { toDate: () => new Date('2026-11-28T10:00:00Z') }
const keyPoints = [60, 120, 180, 240, 300].map((time, i) => ({ time, text: `Ponto ${i + 1}` }))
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
  beforeEach(() => vi.clearAllMocks())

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

describe('patchSitePackageFields', () => {
  beforeEach(() => vi.clearAllMocks())

  it('grava só os campos informados, por caminho com ponto', async () => {
    await patchSitePackageFields('v1', { summary: 'Novo resumo' })
    expect(mockDocUpdate).toHaveBeenCalledWith({ 'sitePackage.summary': 'Novo resumo' })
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
