import { NextRequest } from 'next/server'
import { requireAcesso, respOk, respErro } from '@/lib/api'
import { listarAtendimentos, salvarAtendimento } from '@/lib/db'

export async function GET(req: NextRequest) {
  const ctx = await requireAcesso('atendimentos', 'ver'); if ('erro' in ctx) return ctx.erro
  try {
    const p = req.nextUrl.searchParams
    const { data, error } = await listarAtendimentos(ctx.sb, ctx.ilpi_id, { residente_id: p.get('residente_id') ?? undefined })
    if (error) throw error
    return respOk(data)
  } catch (e) { return respErro(e) }
}

export async function POST(req: NextRequest) {
  const ctx = await requireAcesso('atendimentos', 'incluir'); if ('erro' in ctx) return ctx.erro
  try {
    const { data, error } = await salvarAtendimento(ctx.sb, ctx.ilpi_id, await req.json(), ctx.user.id)
    if (error) throw error
    return respOk(data)
  } catch (e) { return respErro(e) }
}
