import { NextRequest } from 'next/server'
import { requireAcesso, respOk, respErro } from '@/lib/api'
import { createAdminSupabase } from '@/lib/supabase'
import { pode, type Contexto } from '@/lib/permissoes'

export async function GET() {
  const ctx = await requireAcesso('configuracoes', 'ver'); if ('erro' in ctx) return ctx.erro
  try {
    const [ilpi, usuarios] = await Promise.all([
      ctx.sb.from('ilpis').select('*').eq('id', ctx.ilpi_id).single(),
      ctx.sb.from('perfis').select('id, nome, papel, ativo, criado_em').eq('ilpi_id', ctx.ilpi_id).order('nome'),
    ])
    if (ilpi.error) throw ilpi.error
    let lista = usuarios.data ?? []
    if (!pode(ctx as unknown as Contexto, 'usuarios', 'ver')) lista = []
    else if (lista.length) {
      // Situação de bloqueio por tentativas (tabela só acessível pelo servidor)
      const { data: bloqueios } = await createAdminSupabase().from('seguranca_login')
        .select('user_id, bloqueado_em').in('user_id', lista.map(u => u.id)).not('bloqueado_em', 'is', null)
      const bloq = new Set((bloqueios ?? []).map(b => b.user_id))
      lista = lista.map(u => ({ ...u, bloqueado: bloq.has(u.id) }))
    }
    return respOk({ ilpi: ilpi.data, usuarios: lista, meu_papel: ctx.papel })
  } catch (e) { return respErro(e) }
}

export async function PATCH(req: NextRequest) {
  const ctx = await requireAcesso('configuracoes', 'editar'); if ('erro' in ctx) return ctx.erro
  try {
    const { nome, cnpj, telefone, email, endereco, capacidade } = await req.json()
    const { data, error } = await ctx.sb.from('ilpis')
      .update({ nome, cnpj, telefone, email, endereco, capacidade })
      .eq('id', ctx.ilpi_id).select().single()
    if (error) throw error
    await ctx.sb.from('historico').insert({
      ilpi_id: ctx.ilpi_id, modulo: 'Sistema', acao: 'Configurações',
      descricao: 'Dados da ILPI atualizados', usuario_id: ctx.user.id,
    })
    return respOk(data)
  } catch (e) { return respErro(e) }
}
