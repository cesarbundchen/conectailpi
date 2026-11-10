'use client'
// Menu lateral — presente em todas as páginas autenticadas
// Em telas pequenas vira gaveta (aberta pelo botão de menu da barra superior)
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import Icone, { type NomeIcone } from '@/components/ui/Icone'
import { usePermissoes } from '@/lib/usePermissoes'

// modulo: permissão "<modulo>:ver" (ou incluir) necessária para o item aparecer
type Item = { href: string; icone: NomeIcone; label: string; modulo?: string; acao?: 'ver' | 'incluir' }

const MENU: { grupo: string; itens: Item[] }[] = [
  { grupo: 'Principal', itens: [
    { href: '/dashboard',   icone: 'painel',      label: 'Painel' },
    { href: '/residentes',  icone: 'residentes',  label: 'Residentes', modulo: 'residentes' },
    { href: '/admissao',    icone: 'admissao',    label: 'Nova admissão', modulo: 'residentes', acao: 'incluir' },
  ]},
  { grupo: 'Cuidado', itens: [
    { href: '/registro',     icone: 'registro',     label: 'Registro de cuidados', modulo: 'registro' },
    { href: '/medicamentos', icone: 'medicamentos', label: 'Medicamentos', modulo: 'medicamentos' },
    { href: '/ocorrencias',  icone: 'ocorrencias',  label: 'Ocorrências', modulo: 'ocorrencias' },
    { href: '/atendimentos', icone: 'atendimentos', label: 'Atendimentos', modulo: 'atendimentos' },
    { href: '/restricoes',   icone: 'restricoes',   label: 'Restrições', modulo: 'restricoes' },
    { href: '/plantao',      icone: 'plantao',      label: 'Plantão', modulo: 'plantao' },
    { href: '/cuidados',     icone: 'cuidados',     label: 'Cuidados diários', modulo: 'cuidados' },
    { href: '/dietas',       icone: 'dietas',       label: 'Dietas', modulo: 'nutricao' },
    { href: '/avaliacoes',   icone: 'avaliacoes',   label: 'Avaliações', modulo: 'avaliacoes' },
  ]},
  { grupo: 'Gestão', itens: [
    { href: '/financeiro',   icone: 'financeiro',   label: 'Financeiro', modulo: 'financeiro' },
    { href: '/documentos',   icone: 'documentos',   label: 'Documentos', modulo: 'documentos' },
    { href: '/responsaveis', icone: 'responsaveis', label: 'Responsáveis', modulo: 'responsaveis' },
    { href: '/historico',    icone: 'historico',    label: 'Histórico', modulo: 'historico' },
    { href: '/relatorios',   icone: 'relatorios',   label: 'Relatórios', modulo: 'relatorios' },
    { href: '/dados',        icone: 'dados',        label: 'Importar/Exportar', modulo: 'dados' },
  ]},
  { grupo: 'Sistema', itens: [
    { href: '/perfis',        icone: 'perfis',        label: 'Perfis de acesso', modulo: 'usuarios' },
    { href: '/configuracoes', icone: 'configuracoes', label: 'Configurações', modulo: 'configuracoes' },
  ]},
]

export default function Sidebar({ ilpiNome, superAdmin = false, onNavegar }: {
  ilpiNome: string; superAdmin?: boolean; onNavegar?: () => void
}) {
  const pathname = usePathname()
  const { pode, carregado } = usePermissoes()
  // Até as permissões chegarem, mostra só o Painel (evita links que dariam "sem permissão")
  const visivel = (i: Item) => !i.modulo || (carregado && pode(i.modulo, i.acao ?? 'ver'))

  return (
    <nav className="sidebar" aria-label="Menu principal">
      <div className="sidebar-head">
        <img src="/logo-escuro.png" alt="ConectaILPI" className="sidebar-logo" />
        <div className="sidebar-ilpi" title={ilpiNome}>
          <Icone nome="casa" tamanho={16} style={{ color: '#8FD9D2', flexShrink: 0 }} />
          <span>{ilpiNome}</span>
        </div>
      </div>

      {MENU.map(g => ({ ...g, itens: g.itens.filter(visivel) })).filter(g => g.itens.length > 0).map(g => (
        <div key={g.grupo}>
          <div className="sidebar-grupo">{g.grupo}</div>
          {g.itens.map(item => {
            const ativo = pathname === item.href || pathname.startsWith(item.href + '/')
            return (
              <Link key={item.href} href={item.href} onClick={onNavegar}
                className={`sidebar-link${ativo ? ' on' : ''}`} aria-current={ativo ? 'page' : undefined}>
                <Icone nome={item.icone} />
                {item.label}
              </Link>
            )
          })}
        </div>
      ))}

      {superAdmin && (
        <>
          <div className="sidebar-grupo">Plataforma</div>
          <Link href="/admin" onClick={onNavegar}
            className={`sidebar-link admin${pathname.startsWith('/admin') ? ' on' : ''}`}>
            <Icone nome="admin" />
            Painel do operador
          </Link>
        </>
      )}

      <div className="sidebar-foot"><i aria-hidden="true" /> ConectaILPI · v3.0</div>
    </nav>
  )
}
