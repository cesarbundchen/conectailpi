import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_ROUTES = ['/login', '/cadastro', '/api/cadastro', '/api/auth/login', '/api/auth/callback']
const PORTAL_PREFIX = '/portal/'

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // O app não usa o otimizador de imagens do Next; o endpoint fica fechado
  // (falhas conhecidas de RCE/DoS nesse componente em várias versões).
  if (pathname.startsWith('/_next/image')) return new NextResponse(null, { status: 404 })

  if (PUBLIC_ROUTES.some(r => pathname === r || pathname.startsWith(r + '/'))) return NextResponse.next()
  if (pathname.startsWith(PORTAL_PREFIX)) return NextResponse.next()
  if (pathname.startsWith('/_next/') || pathname.startsWith('/favicon') || /\.[a-z0-9]+$/i.test(pathname)) {
    return NextResponse.next()
  }

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return request.cookies.getAll() },
        setAll(lista) {
          lista.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          lista.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        },
      },
    }
  )

  // getUser() valida o token no Supabase; getSession() só leria o cookie.
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json({ ok: false, erro: 'Não autenticado' }, { status: 401 })
    }
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('next', pathname)
    return NextResponse.redirect(loginUrl)
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|favicon.ico).*)'],
}
