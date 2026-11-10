// Testes de segurança para o go-live: login com bloqueio, CAPTCHA, permissões por
// módulo em todas as rotas, uso restrito da chave de serviço e redirecionamentos.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import path from 'path'
import { permissoesDoPapel, PERMISSOES_POR_PAPEL } from '@/lib/permissoes-padrao'
import { destinoSeguro, mensagemFalhaLogin, iguaisSeguro, normalizarEmail } from '@/lib/seguranca'
import { verificarAcesso } from '@/lib/api'

const raiz = path.resolve(__dirname, '..')
const ler = (p: string) => readFileSync(path.join(raiz, p), 'utf8')
function arquivos(dir: string): string[] {
  return readdirSync(path.join(raiz, dir)).flatMap(n => {
    const rel = path.join(dir, n)
    return statSync(path.join(raiz, rel)).isDirectory() ? arquivos(rel) : [rel]
  })
}

// ─── Login: CAPTCHA + bloqueio após 3 tentativas ─────────────────────
const sim: any = {}
vi.mock('@/lib/supabase', () => ({
  createServerSupabase: async () => sim.servidor,
  createAdminSupabase: () => sim.admin,
}))
import { POST as loginPOST } from '@/app/api/auth/login/route'

function novoBanco(opts: { erroLogin?: any; falhas?: number; bloqueado?: boolean; ipBloqueado?: boolean } = {}) {
  let falhas = opts.falhas ?? 0
  let bloqueado = opts.bloqueado ?? false
  const chamadas: any[] = []
  sim.chamadas = chamadas
  sim.banidos = [] as any[]
  sim.servidor = {
    auth: {
      signInWithPassword: async (d: any) => { chamadas.push(['login', d]); return { error: opts.erroLogin ?? null } },
    },
  }
  sim.admin = {
    rpc: async (nome: string, args: any) => {
      chamadas.push([nome, args])
      if (nome === 'login_ip_bloqueado') return { data: opts.ipBloqueado ?? false, error: null }
      if (nome === 'login_estado') return { data: { bloqueado, falhas }, error: null }
      if (nome === 'login_registrar_falha') {
        falhas++
        const bloqueou = falhas >= args.p_limite && !bloqueado
        if (falhas >= args.p_limite) bloqueado = true
        return { data: { falhas, bloqueado, bloqueou_agora: bloqueou, user_id: 'user-1' }, error: null }
      }
      if (nome === 'login_registrar_sucesso') { falhas = 0; return { data: null, error: null } }
      return { data: null, error: null }
    },
    auth: { admin: { updateUserById: async (id: string, d: any) => { sim.banidos.push([id, d]); return { error: null } } } },
  }
}
const reqLogin = (b: any, ip = '200.1.1.1') => ({
  json: async () => b,
  headers: { get: (n: string) => (n === 'x-forwarded-for' ? ip : null) },
} as any)
const senhaErrada = { code: 'invalid_credentials', status: 400, message: 'Invalid login credentials' }

describe('Login com bloqueio após 3 tentativas', () => {
  it('senha certa entra e zera o contador', async () => {
    novoBanco()
    const r = await loginPOST(reqLogin({ email: 'Ana@ILPI.com ', senha: 'senha-certa-123', captchaToken: 'tok' }))
    expect(r.status).toBe(200)
    const login = sim.chamadas.find((c: any) => c[0] === 'login')[1]
    expect(login.email).toBe('ana@ilpi.com')
    expect(login.options.captchaToken).toBe('tok')
    expect(sim.chamadas.some((c: any) => c[0] === 'login_registrar_sucesso')).toBe(true)
  })

  it('1ª e 2ª falhas avisam quantas tentativas restam; a 3ª bloqueia e bane no Supabase Auth', async () => {
    novoBanco({ erroLogin: senhaErrada })
    const r1 = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect(r1.status).toBe(401)
    expect((await r1.json()).erro).toContain('Restam 2')
    const r2 = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect((await r2.json()).erro).toContain('Resta 1')
    const r3 = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect(r3.status).toBe(423)
    const j3 = await r3.json()
    expect(j3.bloqueado).toBe(true)
    expect(j3.erro).toContain('bloqueada')
    expect(sim.banidos).toEqual([['user-1', { ban_duration: '87600h' }]])
  })

  it('conta bloqueada não chega a testar a senha (nem a certa)', async () => {
    novoBanco({ bloqueado: true, falhas: 3 })
    const r = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'senha-certa-123' }))
    expect(r.status).toBe(423)
    expect(sim.chamadas.some((c: any) => c[0] === 'login')).toBe(false)
  })

  it('CAPTCHA recusado pelo Supabase não conta como tentativa de senha', async () => {
    novoBanco({ erroLogin: { code: 'captcha_failed', status: 400 } })
    const r = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect(r.status).toBe(400)
    expect((await r.json()).captcha).toBe(true)
    expect(sim.chamadas.some((c: any) => c[0] === 'login_registrar_falha')).toBe(false)
  })

  it('usuário banido (bloqueado ou desativado) recebe a mensagem de bloqueio', async () => {
    novoBanco({ erroLogin: { code: 'user_banned', status: 400 } })
    const r = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect(r.status).toBe(423)
  })

  it('IP com muitas falhas é recusado antes de qualquer tentativa', async () => {
    novoBanco({ ipBloqueado: true })
    const r = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }))
    expect(r.status).toBe(429)
    expect(sim.chamadas.some((c: any) => c[0] === 'login')).toBe(false)
  })

  it('o IP é guardado só como hash', async () => {
    novoBanco({ erroLogin: senhaErrada })
    await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'x' }, '177.10.20.30'))
    const f = sim.chamadas.find((c: any) => c[0] === 'login_registrar_falha')[1]
    expect(f.p_ip_hash).toMatch(/^[a-f0-9]{32}$/)
    expect(JSON.stringify(sim.chamadas)).not.toContain('177.10.20.30')
  })

  it('e-mail inválido ou senha vazia → 400 sem consultar o banco', async () => {
    novoBanco()
    const r = await loginPOST(reqLogin({ email: 'nao-e-email', senha: '' }))
    expect(r.status).toBe(400)
    expect(sim.chamadas.length).toBe(0)
  })
})

// ─── Cadastro: CAPTCHA verificado no servidor ────────────────────────
import { POST as cadastroPOST } from '@/app/api/cadastro/route'
describe('Cadastro de ILPI exige CAPTCHA quando configurado', () => {
  const fetchOriginal = globalThis.fetch
  beforeEach(() => { process.env.TURNSTILE_SECRET_KEY = 'segredo-turnstile'; process.env.INVITE_SECRET = 'convite-certo' })
  afterEach(() => { delete process.env.TURNSTILE_SECRET_KEY; globalThis.fetch = fetchOriginal })

  it('sem token de CAPTCHA → 400, sem checar o convite', async () => {
    globalThis.fetch = vi.fn(async () => ({ json: async () => ({ success: false }) })) as any
    const r = await cadastroPOST(reqLogin({ convite: 'convite-certo', ilpi_nome: 'Lar', admin_nome: 'Ana', email: 'a@a.com', senha: '1234567890' }, '10.9.9.1'))
    expect(r.status).toBe(400)
  })
  it('token recusado pela Cloudflare → 400', async () => {
    globalThis.fetch = vi.fn(async () => ({ json: async () => ({ success: false }) })) as any
    const r = await cadastroPOST(reqLogin({ captchaToken: 'falso', convite: 'convite-certo', ilpi_nome: 'Lar', admin_nome: 'Ana', email: 'a@a.com', senha: '1234567890' }, '10.9.9.2'))
    expect(r.status).toBe(400)
    expect((globalThis.fetch as any).mock.calls[0][0]).toContain('challenges.cloudflare.com/turnstile')
  })
})

// ─── Permissões por módulo ───────────────────────────────────────────
describe('Permissão por módulo em todas as rotas da API', () => {
  const LIVRES = new Set([
    'src/app/api/auth/login/route.ts', 'src/app/api/auth/logout/route.ts', 'src/app/api/auth/callback/route.ts',
    'src/app/api/cadastro/route.ts',   // pública, protegida por convite + CAPTCHA
    'src/app/api/admin/route.ts',      // restrita à equipe da plataforma (SUPER_ADMIN_EMAILS)
    'src/app/api/meu-acesso/route.ts', // devolve as permissões do próprio usuário
  ])
  const rotas = arquivos('src/app/api').filter(f => f.endsWith('route.ts'))

  it('toda rota com dados exige permissão (requireAcesso ou exigir)', () => {
    for (const r of rotas) {
      if (LIVRES.has(r)) continue
      const s = ler(r)
      const handlers = (s.match(/export async function (GET|POST|PATCH|PUT|DELETE)/g) ?? []).length
      const checagens = (s.match(/requireAcesso\(|exigir\(/g) ?? []).length
      expect(checagens, `${r}: ${handlers} handler(s), ${checagens} checagem(ns) de permissão`).toBeGreaterThanOrEqual(handlers)
    }
  })

  it('nenhuma rota decide acesso pelo papel legado', () => {
    for (const r of rotas) expect(ler(r), r).not.toMatch(/includes\(ctx\.papel\)|ctx\.papel !== 'admin'/)
  })

  it('cuidadora não vê financeiro; alternativa registro:ver libera medicamentos', () => {
    const cuidadora = { permissoes: permissoesDoPapel('cuidador'), plataforma: null, perfil_nome: 'Cuidador(a)' }
    expect('erro' in verificarAcesso(cuidadora, 'financeiro', 'ver')).toBe(true)
    expect('erro' in verificarAcesso(cuidadora, [['medicamentos', 'editar'], ['registro', 'ver']])).toBe(false)
    expect('erro' in verificarAcesso({ ...cuidadora, plataforma: 'suporte' }, 'financeiro', 'ver')).toBe(true)
  })

  it('a lista de permissões por papel do banco (migração 007) é a mesma do código', () => {
    const sql = ler('supabase/migrations/007_seguranca_go_live.sql')
    for (const papel of ['coordenador', 'tecnico', 'cuidador']) {
      const m = sql.match(new RegExp(`WHEN '${papel}' THEN ARRAY\\[([\\s\\S]*?)\\]`))
      expect(m, `papel ${papel} ausente no SQL`).toBeTruthy()
      const doSql = new Set([...m![1].matchAll(/'([a-z_]+:[a-z]+)'/g)].map(x => x[1]))
      expect(doSql).toEqual(new Set(PERMISSOES_POR_PAPEL[papel]))
    }
  })
})

// ─── Chave de serviço só onde é indispensável ────────────────────────
describe('Uso da chave de serviço (ignora a RLS)', () => {
  const PERMITIDOS = new Set([
    'src/lib/supabase.ts',
    'src/app/api/auth/login/route.ts',       // contador de tentativas e bloqueio
    'src/app/api/cadastro/route.ts',         // cria ILPI + administrador
    'src/app/api/usuarios/route.ts',         // cria usuário, bane e desbloqueia
    'src/app/api/configuracoes/route.ts',    // lê situação de bloqueio
    'src/app/api/admin/route.ts',            // painel da plataforma
    'src/app/(protected)/admin/page.tsx',    // painel da plataforma
    'src/app/portal/[token]/page.tsx',       // portal (desligado por padrão)
  ])
  it('createAdminSupabase aparece só nos arquivos aprovados', () => {
    const usados = arquivos('src').filter(f => /\.(ts|tsx)$/.test(f) && ler(f).includes('createAdminSupabase'))
    for (const f of usados) expect(PERMITIDOS.has(f), `chave de serviço em arquivo não aprovado: ${f}`).toBe(true)
  })
  it('nenhuma variável sem NEXT_PUBLIC_ com segredo é lida em componente de navegador', () => {
    const clientes = arquivos('src').filter(f => /\.(tsx|ts)$/.test(f) && ler(f).startsWith("'use client'"))
    for (const f of clientes) expect(ler(f), f).not.toMatch(/process\.env\.(?!NEXT_PUBLIC_)/)
  })
  it('portal da família só responde com PORTAL_FAMILIA_ATIVO=true', () => {
    expect(ler('src/app/portal/[token]/page.tsx')).toContain("process.env.PORTAL_FAMILIA_ATIVO !== 'true'")
  })
})

// ─── Funções auxiliares ──────────────────────────────────────────────
describe('Funções de segurança', () => {
  it('redirecionamento só para caminhos internos', () => {
    expect(destinoSeguro('/residentes')).toBe('/residentes')
    for (const ruim of ['//evil.com', '/\\evil.com', 'https://evil.com', '@evil.com', '/x@evil.com', null, ''])
      expect(destinoSeguro(ruim as any)).toBe('/dashboard')
  })
  it('mensagens de falha', () => {
    expect(mensagemFalhaLogin(1, false)).toContain('Restam 2')
    expect(mensagemFalhaLogin(2, false)).toContain('Resta 1')
    expect(mensagemFalhaLogin(3, true)).toContain('bloqueada')
  })
  it('comparação do convite e normalização do e-mail', () => {
    expect(iguaisSeguro('abc', 'abc')).toBe(true)
    expect(iguaisSeguro('abc', 'abd')).toBe(false)
    expect(iguaisSeguro('abc', 'abcd')).toBe(false)
    expect(normalizarEmail('  Ana@ILPI.com ')).toBe('ana@ilpi.com')
  })
  it('cabeçalhos de segurança configurados', () => {
    const cfg = ler('next.config.js')
    for (const h of ['Content-Security-Policy', 'Strict-Transport-Security', 'X-Frame-Options', "frame-ancestors 'none'", 'no-store'])
      expect(cfg).toContain(h)
  })
})

describe('Login fica fechado se o controle de tentativas falhar', () => {
  it('erro no banco de bloqueios → 503 e a senha nem é testada', async () => {
    novoBanco()
    sim.admin.rpc = async () => ({ data: null, error: { message: 'function login_ip_bloqueado does not exist' } })
    const r = await loginPOST(reqLogin({ email: 'ana@ilpi.com', senha: 'senha-certa-123' }))
    expect(r.status).toBe(503)
    expect(sim.chamadas.some((c: any) => c[0] === 'login')).toBe(false)
  })
})
