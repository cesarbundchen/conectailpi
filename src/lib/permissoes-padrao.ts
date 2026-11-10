// ═══════════════════════════════════════════════════════════════════
// PERMISSÕES PADRÃO POR PAPEL (legado)
//
// Usuários criados pela tela de Configurações ainda recebem só o campo
// "papel" (admin, coordenador, tecnico, cuidador), sem perfil de acesso.
// Até a tela de usuários passar a escolher o perfil, estes conjuntos valem
// como perfil. São os mesmos da migração 005, com a tela rápida de registro
// (registro:ver/incluir) liberada para técnico e cuidador.
// A função SQL permissoes_por_papel() da migração 007 espelha esta lista
// (teste: tests/seguranca.test.ts).
// ═══════════════════════════════════════════════════════════════════
import { todasPermissoes } from './modulos'

const ASSISTENCIAL_BASE = [
  'residentes:ver', 'medicamentos:ver', 'medicamentos:incluir',
  'ocorrencias:ver', 'ocorrencias:incluir', 'restricoes:ver',
  'plantao:ver', 'plantao:incluir', 'plantao:editar',
  'cuidados:ver', 'cuidados:incluir', 'nutricao:ver', 'leitos:ver',
  'registro:ver', 'registro:incluir',
  'solicitacoes:ver', 'solicitacoes:incluir',
]

const COORDENACAO = [
  'residentes:ver', 'residentes:incluir', 'residentes:editar',
  'medicamentos:ver', 'medicamentos:incluir', 'medicamentos:editar',
  'ocorrencias:ver', 'ocorrencias:incluir', 'ocorrencias:editar',
  'atendimentos:ver', 'atendimentos:incluir', 'atendimentos:editar',
  'restricoes:ver', 'restricoes:incluir', 'restricoes:editar',
  'avaliacoes:ver', 'avaliacoes:incluir',
  'leitos:ver', 'leitos:incluir', 'leitos:editar',
  'plantao:ver', 'plantao:incluir', 'plantao:editar',
  'cuidados:ver', 'cuidados:incluir',
  'nutricao:ver', 'nutricao:incluir', 'nutricao:editar',
  'financeiro:ver', 'financeiro:incluir', 'financeiro:editar',
  'documentos:ver', 'documentos:incluir', 'documentos:editar',
  'responsaveis:ver', 'responsaveis:incluir', 'responsaveis:editar',
  'relatorios:ver', 'dados:ver', 'dados:incluir', 'historico:ver',
  'registro:ver', 'registro:incluir',
  'usuarios:ver', 'solicitacoes:ver', 'solicitacoes:incluir',
]

export const PERMISSOES_POR_PAPEL: Record<string, readonly string[]> = {
  admin: todasPermissoes(),
  coordenador: COORDENACAO,
  tecnico: [...ASSISTENCIAL_BASE, 'avaliacoes:ver', 'avaliacoes:incluir', 'nutricao:incluir'],
  cuidador: ASSISTENCIAL_BASE,
}

export function permissoesDoPapel(papel?: string | null): string[] {
  return [...(PERMISSOES_POR_PAPEL[papel ?? ''] ?? [])]
}
