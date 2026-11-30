import { NextRequest } from 'next/server'
import { requireAcesso, respOk, respErro } from '@/lib/api'
import { registrarSaida } from '@/lib/db'

export async function POST(req: NextRequest) {
  const ctx = await requireAcesso('residentes', 'editar')
  if ('erro' in ctx) return ctx.erro
  try {
    const body = await req.json()
    const { data, error, novoStatus } = await registrarSaida(ctx.sb, ctx.ilpi_id, body, ctx.user.id)
    if (error) throw error
    return respOk({ ...data, novoStatus })
  } catch (e) { return respErro(e) }
}
