import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'

const URL  = process.env.NEXT_PUBLIC_SUPABASE_URL!
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!

// Cliente com o token da usuária: a RLS do banco vale em todas as consultas
export async function createServerSupabase() {
  const cookieStore = await cookies()
  return createServerClient(URL, ANON, {
    cookies: {
      getAll() { return cookieStore.getAll() },
      setAll(lista) {
        try { lista.forEach(({ name, value, options }) => cookieStore.set(name, value, options)) } catch {}
      },
    },
  })
}

// Chave de serviço: ignora a RLS. Uso restrito à lista de ROTAS_COM_CHAVE_DE_SERVICO
// (verificada pelo teste tests/seguranca.test.ts).
export function createAdminSupabase() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada')
  return createClient(URL, key, { auth: { autoRefreshToken: false, persistSession: false } })
}
