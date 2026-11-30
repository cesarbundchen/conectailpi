// Login com CAPTCHA e bloqueio após 3 tentativas erradas seguidas.
//
// Camadas:
// 1. CAPTCHA (Cloudflare Turnstile) exigido pelo próprio Supabase Auth: sem token
//    válido, nem esta rota nem uma chamada direta ao Supabase conseguem tentar a senha.
// 2. Contador por e-mail no banco (função atômica): na 3ª falha seguida a conta é
//    bloqueada e o usuário é banido no Supabase Auth — vale também para chamadas diretas.
// 3. Limite por IP (20 falhas em 15 min) contra varredura de vários e-mails.
// O desbloqueio é feito pelo administrador da ILPI (Configurações → Usuários).
import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabase, createAdminSupabase } from '@/lib/supabase'
import {
  normalizarEmail, emailValido, ipDaRequisicao, hashIp, mensagemFalhaLogin,
  MAX_TENTATIVAS_LOGIN, MAX_FALHAS_POR_IP, DURACAO_BLOQUEIO,
} from '@/lib/seguranca'

const json = (status: number, corpo: Record<string, unknown>) => NextResponse.json(corpo, { status })

export async function POST(req: NextRequest) {
  try {
    return await entrar(req)
  } catch (e) {
    console.error('[login] falha inesperada:', e)
    return json(503, { ok: false, erro: 'Não foi possível entrar agora. Tente de novo em instantes.' })
  }
}

async function entrar(req: NextRequest) {
  let corpo: { email?: unknown; senha?: unknown; captchaToken?: unknown }
  try { corpo = await req.json() } catch { return json(400, { ok: false, erro: 'Requisição inválida.' }) }

  const email = normalizarEmail(corpo.email)
  const senha = typeof corpo.senha === 'string' ? corpo.senha : ''
  const captchaToken = typeof corpo.captchaToken === 'string' ? corpo.captchaToken : undefined
  if (!emailValido(email) || !senha || senha.length > 200) {
    return json(400, { ok: false, erro: 'Informe e-mail e senha.' })
  }

  const ipHash = hashIp(ipDaRequisicao(req.headers))
  const admin = createAdminSupabase()

  // Limite por IP. Se o controle de tentativas não responder (ex.: migração 007
  // não aplicada), o login fica fechado em vez de aceitar tentativas sem limite.
  const { data: ipBloqueado, error: eIp } = await admin.rpc('login_ip_bloqueado', { p_ip_hash: ipHash, p_max: MAX_FALHAS_POR_IP })
  if (eIp) throw new Error(`controle de tentativas indisponível: ${eIp.message}`)
  if (ipBloqueado === true) {
    return json(429, { ok: false, erro: 'Muitas tentativas a partir desta rede. Aguarde 15 minutos.' })
  }

  // Conta já bloqueada: nem tenta a senha
  const { data: estado, error: eEstado } = await admin.rpc('login_estado', { p_email: email })
  if (eEstado) throw new Error(`controle de tentativas indisponível: ${eEstado.message}`)
  if ((estado as { bloqueado?: boolean } | null)?.bloqueado) {
    return json(423, { ok: false, bloqueado: true, erro: mensagemFalhaLogin(MAX_TENTATIVAS_LOGIN, true) })
  }

  const sb = await createServerSupabase()
  const { error } = await sb.auth.signInWithPassword({ email, password: senha, options: { captchaToken } })

  if (!error) {
    await admin.rpc('login_registrar_sucesso', { p_email: email, p_ip_hash: ipHash })
    return json(200, { ok: true })
  }

  const codigo = (error as { code?: string }).code ?? ''
  if (codigo === 'captcha_failed') {
    return json(400, { ok: false, captcha: true, erro: 'Confirme a verificação de segurança e tente de novo.' })
  }
  if (codigo === 'user_banned') {
    return json(423, { ok: false, bloqueado: true, erro: mensagemFalhaLogin(MAX_TENTATIVAS_LOGIN, true) })
  }
  if (codigo === 'over_request_rate_limit' || error.status === 429) {
    return json(429, { ok: false, erro: 'Muitas tentativas. Aguarde alguns minutos.' })
  }
  if (codigo === 'email_not_confirmed') {
    return json(403, { ok: false, erro: 'E-mail ainda não confirmado. Fale com o administrador da ILPI.' })
  }
  if (codigo !== 'invalid_credentials' && error.status !== 400) {
    console.error('[login] erro inesperado do Supabase Auth:', codigo, error.status)
    return json(503, { ok: false, erro: 'Não foi possível entrar agora. Tente de novo em instantes.' })
  }

  // Senha (ou e-mail) incorretos: conta a falha de forma atômica no banco
  const { data: falha, error: eFalha } = await admin.rpc('login_registrar_falha', {
    p_email: email, p_ip_hash: ipHash, p_limite: MAX_TENTATIVAS_LOGIN,
  })
  if (eFalha) {
    console.error('[login] falha ao registrar tentativa:', eFalha.message)
    return json(401, { ok: false, erro: 'E-mail ou senha incorretos.' })
  }
  const f = falha as { falhas: number; bloqueado: boolean; bloqueou_agora: boolean; user_id: string | null }

  // Na 3ª falha: bane no Supabase Auth (bloqueia também quem tentar pela API direta)
  if (f.bloqueou_agora && f.user_id) {
    const { error: eBan } = await admin.auth.admin.updateUserById(f.user_id, { ban_duration: DURACAO_BLOQUEIO })
    if (eBan) console.error('[login] não foi possível banir após bloqueio:', eBan.message)
  }

  return json(f.bloqueado ? 423 : 401, { ok: false, bloqueado: f.bloqueado, erro: mensagemFalhaLogin(f.falhas, f.bloqueado) })
}
