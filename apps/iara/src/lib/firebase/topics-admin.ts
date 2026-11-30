/**
 * Topics Firestore operations using Admin SDK.
 *
 * Reads podcast topics for LLM categorization (Story 20.1).
 * Topics are stored at podcasts/{podcastId}/topics.
 *
 * Story 33.10: introdução do tema para o site (`siteIntro`). As funções de
 * gravação só escrevem `siteIntro.*` (caminho com ponto): nunca criam,
 * renomeiam ou apagam temas, nem tocam os demais campos do documento.
 */

import { FieldValue } from 'firebase-admin/firestore'

import { log } from '@/lib/logger'
import { SiteTopicIntroSchema, SiteTopicIntroTextSchema } from '@/lib/schemas/site-package'
import type { SitePackageStatus, SiteTopicIntro } from '@/types/site-package'

import { getAdminDb } from './admin'

/**
 * Topic document structure.
 */
export interface Topic {
  id: string
  name: string
  slug?: string
  episodeCount?: number
}

/**
 * Reads all topic names from the podcast's topics collection.
 *
 * @param podcastId - The podcast ID
 * @returns Array of topic names, sorted alphabetically
 */
export async function listTopicNames(podcastId: string): Promise<string[]> {
  const db = getAdminDb()

  const snapshot = await db
    .collection('podcasts')
    .doc(podcastId)
    .collection('topics')
    .get()

  const names = snapshot.docs
    .map((doc) => {
      const data = doc.data()
      return (data.name as string) || doc.id
    })
    .filter(Boolean)
    .sort()

  log('INFO', 'Topics listed', { podcastId, count: names.length })

  return names
}

// ---------------------------------------------------------------------------
// Introdução do tema (Epic 33, story 33.10)
// ---------------------------------------------------------------------------

/** Tema na aba Site: nome, quantidade de episódios e a introdução (null = Novo). */
export interface SiteTopic {
  id: string
  name: string
  episodeCount: number
  siteIntro: SiteTopicIntro | null
  /**
   * Estado cru gravado em `siteIntro.status` (null = sem introdução). Pode vir
   * preenchido com `siteIntro` null quando a introdução gravada é inválida: a
   * tela não a trata como Nova (não gera por cima sozinha).
   */
  siteIntroStatus: SitePackageStatus | null
}

/** Tema com os títulos dos seus episódios (insumo da geração). */
export interface SiteTopicWithEpisodes extends SiteTopic {
  /** Títulos dos episódios do tema, do mais novo para o mais antigo. */
  episodeTitles: string[]
}

/** Estado da introdução que impede a operação pedida. */
export class SiteTopicIntroStateError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'TOPIC_NOT_FOUND' | 'NOT_DRAFT',
    message: string
  ) {
    super(message)
    this.name = 'SiteTopicIntroStateError'
  }
}

function topicsCollection(podcastId: string) {
  return getAdminDb().collection('podcasts').doc(podcastId).collection('topics')
}

function topicName(id: string, data: Record<string, unknown> | undefined): string {
  const name = data?.name
  return typeof name === 'string' && name.trim() !== '' ? name : id
}

function parseSiteIntro(raw: unknown, topicId: string): SiteTopicIntro | null {
  if (raw === undefined || raw === null) return null
  const parsed = SiteTopicIntroSchema.safeParse(raw)
  if (!parsed.success) {
    log('WARN', 'Invalid topic site intro skipped', { topicId, issues: parsed.error.issues })
    return null
  }
  return parsed.data
}

function readIntroStatus(raw: unknown): SitePackageStatus | null {
  if (!raw || typeof raw !== 'object') return null
  const status = (raw as { status?: unknown }).status
  return status === 'draft' || status === 'reviewed' ? status : null
}

interface EpisodeLight {
  title: string
  topics: string[]
  publishedAtMs: number
}

function toMillis(value: unknown): number {
  if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
    const date = (value as { toDate: () => Date }).toDate()
    return Number.isNaN(date.getTime()) ? 0 : date.getTime()
  }
  return 0
}

/** Episódios do podcast (só título, temas e data), do mais novo para o mais antigo. */
async function listEpisodesLight(podcastId: string): Promise<EpisodeLight[]> {
  const snapshot = await getAdminDb()
    .collection('podcasts')
    .doc(podcastId)
    .collection('videos')
    .where('videoType', '==', 'episode')
    .select('title', 'topics', 'publishedAt')
    .get()

  return snapshot.docs
    .map((doc) => {
      const data = doc.data()
      const topics = Array.isArray(data.topics)
        ? (data.topics as unknown[]).filter((t): t is string => typeof t === 'string')
        : []
      return {
        title: typeof data.title === 'string' ? data.title : '',
        topics,
        publishedAtMs: toMillis(data.publishedAt),
      }
    })
    .sort((a, b) => b.publishedAtMs - a.publishedAtMs)
}

/**
 * Episódios que contam para um tema: os que têm o tema e título não vazio.
 * Critério único da contagem da lista e dos títulos enviados ao LLM.
 */
function topicEpisodes(episodes: EpisodeLight[], topic: string): EpisodeLight[] {
  return episodes.filter((episode) => episode.topics.includes(topic) && episode.title.trim() !== '')
}

/**
 * Temas da aba Site: só os que têm ao menos um episódio, em ordem de número de
 * episódios, do maior para o menor (empate: nome). Cada um com o estado da
 * introdução.
 */
export async function listSiteTopics(podcastId: string): Promise<SiteTopic[]> {
  const [topicsSnapshot, episodes] = await Promise.all([
    topicsCollection(podcastId).get(),
    listEpisodesLight(podcastId),
  ])

  const topics = topicsSnapshot.docs
    .map((doc): SiteTopic => {
      const data = doc.data()
      const name = topicName(doc.id, data)
      return {
        id: doc.id,
        name,
        episodeCount: topicEpisodes(episodes, name).length,
        siteIntro: parseSiteIntro(data.siteIntro, doc.id),
        siteIntroStatus: readIntroStatus(data.siteIntro),
      }
    })
    .filter((topic) => topic.episodeCount > 0)
    .sort((a, b) => b.episodeCount - a.episodeCount || a.name.localeCompare(b.name, 'pt-BR'))

  log('INFO', 'Site topics listed', { podcastId, count: topics.length })
  return topics
}

/**
 * Um tema com os títulos dos seus episódios. Retorna null se o tema não existe.
 */
export async function getSiteTopicWithEpisodes(
  podcastId: string,
  topicId: string
): Promise<SiteTopicWithEpisodes | null> {
  const [snapshot, episodes] = await Promise.all([
    topicsCollection(podcastId).doc(topicId).get(),
    listEpisodesLight(podcastId),
  ])

  if (!snapshot.exists) return null

  const data = snapshot.data()
  const name = topicName(snapshot.id, data)
  const episodeTitles = topicEpisodes(episodes, name).map((episode) => episode.title)

  return {
    id: snapshot.id,
    name,
    episodeCount: episodeTitles.length,
    siteIntro: parseSiteIntro(data?.siteIntro, snapshot.id),
    siteIntroStatus: readIntroStatus(data?.siteIntro),
    episodeTitles,
  }
}

/**
 * Um tema, sem a contagem de episódios: nome e introdução (`siteIntro` null =
 * sem introdução, ou dado inválido). Retorna null se o tema não existe.
 */
export async function getSiteTopic(
  podcastId: string,
  topicId: string
): Promise<{
  id: string
  name: string
  siteIntro: SiteTopicIntro | null
  siteIntroStatus: SitePackageStatus | null
} | null> {
  const snapshot = await topicsCollection(podcastId).doc(topicId).get()
  if (!snapshot.exists) return null
  const data = snapshot.data()
  return {
    id: topicId,
    name: topicName(topicId, data),
    siteIntro: parseSiteIntro(data?.siteIntro, topicId),
    siteIntroStatus: readIntroStatus(data?.siteIntro),
  }
}

/**
 * Grava o resultado de uma geração: `siteIntro` volta a `draft`, com o texto
 * novo e `generatedAt` do servidor; o `reviewedAt` anterior some.
 *
 * @returns o estado anterior (`null` = não havia introdução).
 * @throws SiteTopicIntroStateError `TOPIC_NOT_FOUND` se o tema não existe.
 */
export async function saveGeneratedTopicIntro(
  podcastId: string,
  topicId: string,
  text: string
): Promise<{ previousStatus: SitePackageStatus | null }> {
  const validated = SiteTopicIntroTextSchema.parse(text)
  const ref = topicsCollection(podcastId).doc(topicId)

  const previousStatus = await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) {
      throw new SiteTopicIntroStateError('TOPIC_NOT_FOUND', 'Tema não encontrado')
    }
    const previous = readIntroStatus(snapshot.data()?.siteIntro)
    tx.update(ref, {
      'siteIntro.status': 'draft',
      'siteIntro.text': validated,
      'siteIntro.generatedAt': FieldValue.serverTimestamp(),
      'siteIntro.reviewedAt': FieldValue.delete(),
    })
    return previous
  })

  log('INFO', 'Topic site intro generated and saved', { podcastId, topicId, previousStatus })
  return { previousStatus }
}

/**
 * Grava o resultado de uma geração só quando o tema ainda não tem introdução,
 * em qualquer estado (geração automática da aba Site, revisão de 30/11/2026):
 * nunca sobrescreve. Checagem e gravação na mesma transação, como
 * `saveGeneratedSitePackageIfAbsent`.
 *
 * @returns `saved: false` quando já havia introdução (nada é gravado).
 * @throws SiteTopicIntroStateError `TOPIC_NOT_FOUND` se o tema não existe.
 */
export async function saveGeneratedTopicIntroIfAbsent(
  podcastId: string,
  topicId: string,
  text: string
): Promise<{ saved: boolean }> {
  const validated = SiteTopicIntroTextSchema.parse(text)
  const ref = topicsCollection(podcastId).doc(topicId)

  const saved = await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) {
      throw new SiteTopicIntroStateError('TOPIC_NOT_FOUND', 'Tema não encontrado')
    }
    const existing = snapshot.data()?.siteIntro
    if (existing !== undefined && existing !== null) return false
    tx.update(ref, {
      'siteIntro.status': 'draft',
      'siteIntro.text': validated,
      'siteIntro.generatedAt': FieldValue.serverTimestamp(),
    })
    return true
  })

  log('INFO', saved ? 'Topic site intro generated and saved (was absent)' : 'Topic site intro not saved: already has one', {
    podcastId,
    topicId,
    saved,
  })
  return { saved }
}

/**
 * Guarda automática do Rascunho: grava só `siteIntro.text`, sem mudar estado
 * nem datas.
 *
 * @throws SiteTopicIntroStateError `TOPIC_NOT_FOUND` se o tema não existe;
 *   `NOT_FOUND` sem introdução; `NOT_DRAFT` se a introdução está Revisada (a
 *   alteração do Revisado só entra pelo "Salvar revisão").
 */
export async function patchTopicIntroText(podcastId: string, topicId: string, text: string): Promise<void> {
  const validated = SiteTopicIntroTextSchema.parse(text)
  const ref = topicsCollection(podcastId).doc(topicId)

  await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) {
      throw new SiteTopicIntroStateError('TOPIC_NOT_FOUND', 'Tema não encontrado')
    }
    const status = readIntroStatus(snapshot.data()?.siteIntro)
    if (!status) {
      throw new SiteTopicIntroStateError('NOT_FOUND', 'Tema sem introdução')
    }
    if (status !== 'draft') {
      throw new SiteTopicIntroStateError('NOT_DRAFT', 'A introdução já está Revisada: use "Salvar revisão"')
    }
    tx.update(ref, { 'siteIntro.text': validated })
  })

  log('INFO', 'Topic site intro text patched', { podcastId, topicId })
}

/**
 * "Salvar revisão": grava o texto editado e passa a Revisado, com `reviewedAt`
 * do servidor, numa escrita só. Mantém `generatedAt`.
 *
 * @throws SiteTopicIntroStateError `NOT_FOUND` se o tema não tem introdução;
 *   `TOPIC_NOT_FOUND` se o tema não existe.
 */
export async function markTopicIntroReviewed(
  podcastId: string,
  topicId: string,
  text: string
): Promise<void> {
  const validated = SiteTopicIntroTextSchema.parse(text)
  const ref = topicsCollection(podcastId).doc(topicId)

  await ref.firestore.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref)
    if (!snapshot.exists) {
      throw new SiteTopicIntroStateError('TOPIC_NOT_FOUND', 'Tema não encontrado')
    }
    if (!readIntroStatus(snapshot.data()?.siteIntro)) {
      throw new SiteTopicIntroStateError('NOT_FOUND', 'Tema sem introdução')
    }
    tx.update(ref, {
      'siteIntro.text': validated,
      'siteIntro.status': 'reviewed',
      'siteIntro.reviewedAt': FieldValue.serverTimestamp(),
    })
  })

  log('INFO', 'Topic site intro reviewed', { podcastId, topicId })
}
