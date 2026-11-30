/**
 * Acesso ao YouTube SEM sessão: usa o OAuth do dono do canal guardado no banco
 * (podcasts/{id}/users/{userId}/tokens/oauth), renovando quando expirado.
 *
 * Extraído do coletor do mídia kit (Epic 30) para uso comum com o job de Sync
 * (story 33.30). Cada consumidor informa a env que fixa o usuário
 * (`MEDIAKIT_YOUTUBE_USER_ID`, `SYNC_YOUTUBE_USER_ID`); sem ela, vale o PRIMEIRO
 * usuário com refresh token guardado que a busca no banco devolver (ordem não
 * garantida — em produção, fixar a env).
 */
import { getAdminDb } from '@/lib/firebase/admin'
import { PODCAST_ID } from '@/lib/firebase/config'
import { getUserTokens, saveUserTokens } from '@/lib/firebase/tokens'
import { isTokenExpired, refreshAccessToken } from '@/lib/auth/refresh-token'
import { log } from '@/lib/logger'

export class StoredAccessTokenError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StoredAccessTokenError'
  }
}

export interface StoredAccessTokenOptions {
  /** Nome da env que fixa o usuário (ex.: `SYNC_YOUTUBE_USER_ID`). */
  userIdEnv: string
  /** Quem pede o token — só para o log de renovação. */
  consumer: string
}

/** Usuário do dono do canal: env de override, senão o primeiro com refresh token. */
export async function resolveStoredUserId(userIdEnv: string): Promise<string> {
  const fromEnv = process.env[userIdEnv]
  if (fromEnv) {
    log('INFO', 'Stored YouTube access: user resolved', { userId: fromEnv, source: 'env', userIdEnv })
    return fromEnv
  }

  const db = getAdminDb()
  const users = await db.collection('podcasts').doc(PODCAST_ID).collection('users').get()
  for (const doc of users.docs) {
    const tokens = await getUserTokens(doc.id)
    if (tokens?.refreshToken) {
      log('INFO', 'Stored YouTube access: user resolved', { userId: doc.id, source: 'busca', userIdEnv })
      return doc.id
    }
  }
  throw new StoredAccessTokenError(
    `no user with stored OAuth tokens found (set ${userIdEnv} or sign in)`
  )
}

/**
 * Access token válido do dono do canal. Renova e grava o token novo quando
 * expirado; falha de renovação (`RefreshTokenError`) propaga sem tratamento.
 */
export async function resolveStoredAccessToken({
  userIdEnv,
  consumer,
}: StoredAccessTokenOptions): Promise<string> {
  const userId = await resolveStoredUserId(userIdEnv)
  const tokens = await getUserTokens(userId)
  if (!tokens) throw new StoredAccessTokenError(`no tokens for user ${userId}`)

  if (!isTokenExpired(tokens.expiresAt)) return tokens.accessToken

  if (!tokens.refreshToken) {
    throw new StoredAccessTokenError(`token expired and no refresh token for user ${userId}`)
  }
  const refreshed = await refreshAccessToken(tokens.refreshToken)
  await saveUserTokens(userId, {
    accessToken: refreshed.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: refreshed.expiresAt,
  })
  log('INFO', `YouTube token refreshed for ${consumer}`, { userId })
  return refreshed.accessToken
}
