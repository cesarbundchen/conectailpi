// ═══════════════════════════════════════════════════════════════════
// Funções de segurança usadas pelas rotas de acesso (login, cadastro)
// ═══════════════════════════════════════════════════════════════════
import { createHash, timingSafeEqual } from 'crypto'

/** Tentativas erradas seguidas antes de bloquear a conta. */
export const MAX_TENTATIVAS_LOGIN = 3

/** Falhas por IP numa janela de 15 minutos antes de recusar novas tentativas. */
export const MAX_FALHAS_POR_IP = 20

/** Duração do banimento no Supabase Auth ao bloquear (efetivamente até desbloqueio). */
export const DURACAO_BLOQUEIO = '87600h'

export function normalizarEmail(email: unknown): string {
  return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 254) : ''
}

export function emailValido(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/** Só aceita caminhos internos ("/dashboard"), nunca "//site", "/\\site" ou URLs completas. */
export function destinoSeguro(next: string | null | undefined, padrao = '/dashboard'): string {
  if (!next || typeof next !== 'string') return padrao
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return padrao
  if (/[\r\n\t]/.test(next) || next.includes('@')) return padrao
  return next
}

/** IP do cliente atrás do proxy da hospedagem; guardamos só o hash (minimização LGPD). */
export function ipDaRequisicao(headers: { get(n: string): string | null }): string {
  return headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    || headers.get('x-real-ip')?.trim()
    || 'desconhecido'
}

export function hashIp(ip: string): string {
  const sal = process.env.SEGURANCA_SAL_IP ?? 'conectailpi'
  return createHash('sha256').update(`${sal}:${ip}`).digest('hex').slice(0, 32)
}

/** Comparação em tempo constante (evita descobrir o convite medindo o tempo de resposta). */
export function iguaisSeguro(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb) && a.length === b.length
}

export function mensagemFalhaLogin(falhas: number, bloqueado: boolean): string {
  if (bloqueado) return 'Conta bloqueada após 3 tentativas incorretas. Peça ao administrador da sua ILPI para desbloquear.'
  const restam = Math.max(MAX_TENTATIVAS_LOGIN - falhas, 0)
  return restam === 1
    ? 'E-mail ou senha incorretos. Resta 1 tentativa antes do bloqueio da conta.'
    : `E-mail ou senha incorretos. Restam ${restam} tentativas antes do bloqueio da conta.`
}

/**
 * Valida o token do Cloudflare Turnstile no servidor (usado no cadastro, que não
 * passa pelo login do Supabase). Sem TURNSTILE_SECRET_KEY configurada, a checagem
 * é ignorada — o checklist de publicação exige a chave em produção.
 */
export async function verificarCaptcha(token: unknown, ip?: string): Promise<boolean> {
  const segredo = process.env.TURNSTILE_SECRET_KEY
  if (!segredo) return true
  if (typeof token !== 'string' || !token) return false
  try {
    const corpo = new URLSearchParams({ secret: segredo, response: token })
    if (ip && ip !== 'desconhecido') corpo.set('remoteip', ip)
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: corpo })
    const j = await r.json() as { success?: boolean }
    return j.success === true
  } catch {
    return false
  }
}
