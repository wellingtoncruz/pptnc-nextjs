/**
 * Respostas compartilhadas pelas rotas do pacote do site (Epic 33, stories 33.3 e 33.5).
 */
import { NextResponse } from 'next/server'
import type { z } from 'zod'

import type { SitePackage, SiteTopicIntro } from '@/types/site-package'

/** Pacote com as datas em ISO 8601, como a tela recebe. */
export function serializeSitePackage(pkg: SitePackage) {
  const { generatedAt, reviewedAt, ...rest } = pkg
  return {
    ...rest,
    generatedAt: generatedAt.toDate().toISOString(),
    ...(reviewedAt ? { reviewedAt: reviewedAt.toDate().toISOString() } : {}),
  }
}

/**
 * 400 de validação do conteúdo, com cada problema e o caminho do campo
 * (ex.: `keyPoints.4.time`), para a tela apontar o campo.
 */
export function sitePackageValidationResponse(error: z.ZodError): NextResponse {
  const issues = error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))
  const message = issues
    .map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message))
    .join('; ')
  return NextResponse.json(
    { error: { code: 'VALIDATION_ERROR', message: `Texto do site inválido: ${message}`, issues } },
    { status: 400 }
  )
}

/** Introdução do tema com as datas em ISO 8601 (story 33.10). */
export function serializeSiteTopicIntro(intro: SiteTopicIntro) {
  const { generatedAt, reviewedAt, ...rest } = intro
  return {
    ...rest,
    generatedAt: generatedAt.toDate().toISOString(),
    ...(reviewedAt ? { reviewedAt: reviewedAt.toDate().toISOString() } : {}),
  }
}

/**
 * Identificador do tema vindo do segmento da URL. É o id do documento (em
 * geral, o próprio nome, com espaço e acento): decodifica se ainda vier
 * codificado.
 */
export function decodeTopicId(raw: string): string {
  if (!raw.includes('%')) return raw
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}
