// Gestão de usuários da equipe — exige a permissão do módulo "usuarios".
// Criação usa service role (auth.admin), mas SEMPRE vinculada à ILPI do solicitante.
import { NextRequest } from 'next/server'
import { requireAcesso, respOk, respErro } from '@/lib/api'
import { createAdminSupabase } from '@/lib/supabase'
import { normalizarEmail, emailValido, DURACAO_BLOQUEIO } from '@/lib/seguranca'

const PAPEIS = ['admin', 'coordenador', 'tecnico', 'cuidador']

type Ctx = { papel: string; operador_dados: boolean; plataforma: string | null }
// Só um administrador (ou o responsável pelos dados) cria ou promove outro administrador
const podeDarAdmin = (ctx: Ctx) => ctx.papel === 'admin' || ctx.operador_dados || ctx.plataforma === 'master'

export async function POST(req: NextRequest) {
  const ctx = await requireAcesso('usuarios', 'incluir'); if ('erro' in ctx) return ctx.erro
  try {
    const b = await req.json()
    const nome = typeof b.nome === 'string' ? b.nome.trim() : ''
    const email = normalizarEmail(b.email)
    const senha = typeof b.senha === 'string' ? b.senha : ''
    const papel = b.papel
    if (!nome || !emailValido(email) || senha.length < 10) return respErro('Preencha nome, e-mail válido e senha com pelo menos 10 caracteres', 400)
    if (!PAPEIS.includes(papel)) return respErro('Papel inválido', 400)
    if (papel === 'admin' && !podeDarAdmin(ctx)) return respErro('Somente um administrador pode criar outro administrador', 403)

    const admin = createAdminSupabase()
    const { data: user, error: e1 } = await admin.auth.admin.createUser({ email, password: senha, email_confirm: true })
    if (e1) return respErro(e1.message?.includes('already') ? 'E-mail já cadastrado' : 'Não foi possível criar o usuário. Verifique a senha (mínimo 10 caracteres).', 400)

    const { error: e2 } = await admin.from('perfis')
      .insert({ id: user.user.id, ilpi_id: ctx.ilpi_id, nome, papel })
    if (e2) { await admin.auth.admin.deleteUser(user.user.id); throw e2 }

    await ctx.sb.from('historico').insert({
      ilpi_id: ctx.ilpi_id, modulo: 'Sistema', acao: 'Novo usuário',
      descricao: `${nome} (${papel})`, usuario_id: ctx.user.id,
    })
    return respOk({ id: user.user.id })
  } catch (e) { return respErro(e) }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireAcesso('usuarios', 'editar'); if ('erro' in ctx) return ctx.erro
  try {
    const { id, ativo, papel, desbloquear } = await req.json()
    if (!id || typeof id !== 'string') return respErro('id obrigatório', 400)
    if (id === ctx.user.id && ativo === false) return respErro('Você não pode desativar a si mesmo', 400)
    if (papel === 'admin' && !podeDarAdmin(ctx)) return respErro('Somente um administrador pode promover outro administrador', 403)

    // O usuário precisa ser da mesma ILPI (a RLS também garante)
    const { data: alvo, error: e0 } = await ctx.sb.from('perfis')
      .select('id, nome, ativo').eq('id', id).eq('ilpi_id', ctx.ilpi_id).maybeSingle()
    if (e0) throw e0
    if (!alvo) return respErro('Usuário não encontrado nesta instituição', 404)

    const admin = createAdminSupabase()

    // Desbloqueio após 3 tentativas erradas
    if (desbloquear === true) {
      if (alvo.ativo === false) return respErro('Reative o usuário antes de desbloquear', 400)
      const { error: eBan } = await admin.auth.admin.updateUserById(id, { ban_duration: 'none' })
      if (eBan) throw eBan
      const { error: eDes } = await admin.rpc('login_desbloquear', { p_user_id: id, p_por: ctx.user.id })
      if (eDes) throw eDes
      await ctx.sb.from('historico').insert({
        ilpi_id: ctx.ilpi_id, modulo: 'Sistema', acao: 'Usuário desbloqueado',
        descricao: `${alvo.nome}: acesso liberado após bloqueio por tentativas`, usuario_id: ctx.user.id,
      })
      return respOk({ id, desbloqueado: true })
    }

    const campos: Record<string, unknown> = {}
    if (typeof ativo === 'boolean') campos.ativo = ativo
    if (papel && PAPEIS.includes(papel)) campos.papel = papel
    if (Object.keys(campos).length === 0) return respErro('Nada a atualizar', 400)

    const { data, error } = await ctx.sb.from('perfis')
      .update(campos).eq('id', id).eq('ilpi_id', ctx.ilpi_id).select().single()
    if (error) throw error

    // Desativado também não consegue mais entrar (nem pela API direta do Supabase)
    if (ativo === false) {
      const { error: eBan } = await admin.auth.admin.updateUserById(id, { ban_duration: DURACAO_BLOQUEIO })
      if (eBan) console.error('[usuarios] não foi possível banir usuário desativado:', eBan.message)
    }
    if (ativo === true) {
      const { error: eBan } = await admin.auth.admin.updateUserById(id, { ban_duration: 'none' })
      if (eBan) console.error('[usuarios] não foi possível reativar o login:', eBan.message)
      await admin.rpc('login_desbloquear', { p_user_id: id, p_por: ctx.user.id })
    }

    await ctx.sb.from('historico').insert({
      ilpi_id: ctx.ilpi_id, modulo: 'Sistema', acao: 'Usuário atualizado',
      descricao: `${data.nome}: ${JSON.stringify(campos)}`, usuario_id: ctx.user.id,
    })
    return respOk(data)
  } catch (e) { return respErro(e) }
}
