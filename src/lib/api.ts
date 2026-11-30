// Helper compartilhado por todas as API Routes
import { NextResponse } from 'next/server'
import { createServerSupabase } from '@/lib/supabase'
import { exigir, type Contexto } from '@/lib/permissoes'
import { permissoesDoPapel } from '@/lib/permissoes-padrao'
import type { Acao } from '@/lib/modulos'

export async function requireUser() {
  const sb = await createServerSupabase()
  const { data: { user }, error } = await sb.auth.getUser()
  if (error || !user) return { erro: NextResponse.json({ ok: false, erro: 'Não autenticado' }, { status: 401 }) }

  // Nível 1 — equipe da plataforma (Conecta ILPI)
  const { data: plat } = await sb.from('plataforma_usuarios')
    .select('nivel, ativo').eq('id', user.id).maybeSingle()

  // Níveis 2 e 3 — usuário de uma instituição, com seu perfil de acesso
  const { data: perfil } = await sb.from('perfis')
    .select('ilpi_id, papel, nome, ativo, operador_dados, vinculo_expira_em, perfil_acesso_id, perfis_acesso(nome, permissoes, ativo), ilpis(ativo)')
    .eq('id', user.id).maybeSingle()

  if (!perfil && !plat) return { erro: NextResponse.json({ ok: false, erro: 'Perfil não encontrado' }, { status: 403 }) }
  if (perfil?.ativo === false) return { erro: NextResponse.json({ ok: false, erro: 'Usuário desativado' }, { status: 403 }) }

  const ilpi: any = perfil?.ilpis
  if (perfil && ilpi?.ativo === false) {
    return { erro: NextResponse.json({ ok: false, erro: 'O acesso desta instituição está suspenso.' }, { status: 403 }) }
  }

  // Vínculo temporário vencido (voluntário/terceirizado) = acesso negado
  if (perfil?.vinculo_expira_em && new Date(perfil.vinculo_expira_em) < new Date(new Date().toDateString())) {
    return { erro: NextResponse.json({ ok: false, erro: 'Seu vínculo com a instituição expirou. Procure o administrador.' }, { status: 403 }) }
  }

  const pa: any = perfil?.perfis_acesso
  if (perfil && pa?.ativo === false) {
    return { erro: NextResponse.json({ ok: false, erro: 'Seu perfil de acesso foi desativado.' }, { status: 403 }) }
  }

  // Sem perfil de acesso vinculado: vale o conjunto padrão do papel (legado)
  const permissoes: string[] = perfil?.perfil_acesso_id && pa
    ? (pa.permissoes ?? [])
    : permissoesDoPapel(perfil?.papel)

  return {
    sb, user,
    ilpi_id: perfil?.ilpi_id as string,
    papel: perfil?.papel as string,                       // legado — remover pós-piloto
    permissoes,
    operador_dados: Boolean(perfil?.operador_dados),
    plataforma: (plat?.ativo ? plat.nivel : null) as 'master' | 'operacao' | 'suporte' | null,
    perfil_nome: (pa?.nome ?? perfil?.papel ?? 'sem perfil') as string,
  }
}

/**
 * Autentica e exige a permissão do módulo. Aceita alternativas:
 * requireAcesso([['medicamentos','ver'], ['registro','ver']]) passa com qualquer uma.
 */
type Falha = { erro: NextResponse }
type CtxOk = Extract<Awaited<ReturnType<typeof requireUser>>, { sb: unknown }>

export async function requireAcesso(a: string | [string, Acao][], acao?: Acao): Promise<Falha | CtxOk> {
  return verificarAcesso(await requireUser(), a, acao)
}

/** Parte pura de requireAcesso (testável sem banco). */
export function verificarAcesso<T extends object>(ctx: T | Falha, a: string | [string, Acao][], acao?: Acao): T | Falha {
  if ('erro' in ctx) return ctx
  const lista: [string, Acao][] = typeof a === 'string' ? [[a, acao as Acao]] : a
  const negados = lista.map(([m, ac]) => exigir(ctx as unknown as Contexto, m, ac))
  if (negados.some(n => n === null)) return ctx
  return { erro: negados[0] as NextResponse }
}

export function respOk(dados: unknown) { return NextResponse.json({ ok: true, dados }) }

// Erros de validação (4xx) mostram a mensagem; erros internos (5xx) não
// expõem detalhes do banco ao navegador — o detalhe vai só para o log do servidor.
export class ErroUsuario extends Error {}

export function respErro(e: unknown, status = 500) {
  if (e instanceof ErroUsuario) return NextResponse.json({ ok: false, erro: e.message }, { status: status >= 500 ? 400 : status })
  if (status >= 500) {
    console.error('[api] erro interno:', e)
    return NextResponse.json({ ok: false, erro: 'Erro interno. Tente de novo; se persistir, avise o suporte.' }, { status })
  }
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : 'Requisição inválida'
  return NextResponse.json({ ok: false, erro: msg }, { status })
}
