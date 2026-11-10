-- Testes da migração 007 contra PostgreSQL real (dentro de uma transação desfeita no fim).
-- Rodar: psql -v ON_ERROR_STOP=1 -f supabase/tests/007_seguranca.test.sql
-- Cada ASSERT que falhar interrompe o script com a mensagem do teste.
\set ON_ERROR_STOP 1
BEGIN;

-- Cenário ───────────────────────────────────────────────────────────
INSERT INTO ilpis (id, nome) VALUES
 ('00000000-0000-0000-0000-00000000000a', 'ILPI A'),
 ('00000000-0000-0000-0000-00000000000b', 'ILPI B');
INSERT INTO auth.users (id, email) VALUES
 ('00000000-0000-0000-0000-0000000000a1', 'admin@a.com'),
 ('00000000-0000-0000-0000-0000000000c1', 'cuida@a.com'),
 ('00000000-0000-0000-0000-0000000000e1', 'recepcao@a.com'),
 ('00000000-0000-0000-0000-0000000000b1', 'admin@b.com');
INSERT INTO perfis_acesso (id, ilpi_id, nome, permissoes) VALUES
 ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a', 'Recepção', '["residentes:ver"]'),
 ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-00000000000a', 'Cuidador(a)', '["residentes:ver"]');
INSERT INTO perfis (id, ilpi_id, nome, papel, perfil_acesso_id) VALUES
 ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'Admin A', 'admin', NULL),
 ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-00000000000a', 'Cuidadora A', 'cuidador', NULL),
 ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000a', 'Recepção A', 'cuidador', '00000000-0000-0000-0000-0000000000f1'),
 ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'Admin B', 'admin', NULL);
INSERT INTO residentes (id, ilpi_id, nome) VALUES
 ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-00000000000a', 'Residente A'),
 ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-00000000000b', 'Residente B');
INSERT INTO financeiro (ilpi_id, residente_id, mes, ano, mensalidade) VALUES
 ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000d1', 11, 2026, 3500);
INSERT INTO atendimentos (ilpi_id, residente_id, tipo_atendimento, data_hora) VALUES
 ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000d1', 'Consulta', now());

-- Atua como um usuário logado
CREATE OR REPLACE FUNCTION pg_temp.como(uid TEXT) RETURNS VOID LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', uid, true),
         set_config('request.jwt.claims', '{"role":"authenticated"}', true);
$$;

-- T1–T4: cuidadora (papel, sem perfil vinculado) ────────────────────
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000c1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM residentes) = 1, 'T1 cuidadora deve ver só a residente da própria ILPI';
  ASSERT (SELECT count(*) FROM financeiro) = 0, 'T2 cuidadora não deve ver o financeiro';
  ASSERT (SELECT count(*) FROM atendimentos) = 0, 'T3 cuidadora não deve ver atendimentos (diagnósticos)';
  ASSERT (SELECT count(*) FROM historico) = 0, 'T4 cuidadora não deve ler o histórico';
  BEGIN
    INSERT INTO financeiro (ilpi_id, residente_id, mes, ano) VALUES
      ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000d1', 12, 2026);
    RAISE EXCEPTION 'T5 cuidadora conseguiu lançar no financeiro';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- T6: perfil vinculado "Recepção" só com residentes:ver ──────────────
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000e1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM residentes) = 1, 'T6a recepção vê residentes';
  ASSERT (SELECT count(*) FROM financeiro) = 0, 'T6b recepção não vê financeiro';
END $$;
RESET ROLE;

-- T7–T9: administrador ─────────────────────────────────────────────
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM financeiro) = 1, 'T7 admin vê o financeiro da própria ILPI';
  ASSERT (SELECT count(*) FROM atendimentos) = 1, 'T7b admin vê atendimentos';
  BEGIN
    DELETE FROM residentes;
    RAISE EXCEPTION 'T8 admin conseguiu apagar residentes pela API';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE residentes SET quarto = '12' WHERE nome = 'Residente A';
END $$;
RESET ROLE;

-- Admin da ILPI B não enxerga nada da A
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000b1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM residentes WHERE nome = 'Residente A') = 0, 'T9 isolamento entre ILPIs';
  ASSERT (SELECT count(*) FROM financeiro) = 0, 'T9b financeiro de outra ILPI';
END $$;
RESET ROLE;

-- T10: anônimo não lê tabela nenhuma ───────────────────────────────
SET LOCAL ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM count(*) FROM residentes;
    RAISE EXCEPTION 'T10 anônimo leu residentes';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- T11: desativar e suspender cortam o acesso no banco ──────────────
UPDATE perfis SET ativo = false WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000c1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT (SELECT count(*) FROM residentes) = 0, 'T11a desativada não vê residentes'; END $$;
RESET ROLE;
UPDATE ilpis SET ativo = false WHERE id = '00000000-0000-0000-0000-00000000000a';
SELECT pg_temp.como('00000000-0000-0000-0000-0000000000a1');
SET LOCAL ROLE authenticated;
DO $$ BEGIN ASSERT (SELECT count(*) FROM residentes) = 0, 'T11b ILPI suspensa não vê residentes'; END $$;
RESET ROLE;
UPDATE ilpis SET ativo = true WHERE id = '00000000-0000-0000-0000-00000000000a';

-- T12–T15: bloqueio de login após 3 tentativas ─────────────────────
SET LOCAL ROLE authenticated;
DO $$ BEGIN
  BEGIN
    PERFORM login_registrar_falha('admin@a.com', 'ip1', 3);
    RAISE EXCEPTION 'T12 usuário logado conseguiu chamar a função de login';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM count(*) FROM seguranca_login;
    RAISE EXCEPTION 'T12b usuário logado leu a tabela de bloqueios';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

SET LOCAL ROLE service_role;
DO $$
DECLARE r JSONB;
BEGIN
  r := login_registrar_falha(' Admin@A.com ', 'ip1', 3);
  ASSERT (r->>'falhas')::int = 1 AND NOT (r->>'bloqueado')::boolean, 'T13 1ª falha não bloqueia';
  PERFORM login_registrar_sucesso('admin@a.com', 'ip1');
  ASSERT (login_estado('admin@a.com')->>'falhas')::int = 0, 'T13b acerto zera as falhas';
  PERFORM login_registrar_falha('admin@a.com', 'ip1', 3);
  PERFORM login_registrar_falha('admin@a.com', 'ip1', 3);
  r := login_registrar_falha('admin@a.com', 'ip1', 3);
  ASSERT (r->>'bloqueado')::boolean AND (r->>'bloqueou_agora')::boolean, 'T14 3ª falha seguida bloqueia';
  ASSERT r->>'user_id' = '00000000-0000-0000-0000-0000000000a1', 'T14b bloqueio identifica o usuário';
  ASSERT (login_estado('admin@a.com')->>'bloqueado')::boolean, 'T14c estado mostra bloqueado';
  r := login_registrar_falha('admin@a.com', 'ip1', 3);
  ASSERT NOT (r->>'bloqueou_agora')::boolean, 'T14d bloqueio não se repete';
  PERFORM login_registrar_sucesso('admin@a.com', 'ip1');
  ASSERT (login_estado('admin@a.com')->>'bloqueado')::boolean, 'T14e acerto não desbloqueia sozinho';
  PERFORM login_desbloquear('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000b1');
  ASSERT NOT (login_estado('admin@a.com')->>'bloqueado')::boolean, 'T15 administrador desbloqueia';
  -- e-mail inexistente também é contado (mesma resposta, sem revelar quem existe)
  PERFORM login_registrar_falha('nao-existe@x.com', 'ip2', 3);
  PERFORM login_registrar_falha('nao-existe@x.com', 'ip2', 3);
  r := login_registrar_falha('nao-existe@x.com', 'ip2', 3);
  ASSERT (r->>'bloqueado')::boolean AND r->>'user_id' IS NULL, 'T15b e-mail inexistente também bloqueia';
  ASSERT (SELECT count(*) FROM seguranca_eventos WHERE tipo = 'bloqueio') = 2, 'T15c eventos de bloqueio registrados';
  ASSERT NOT login_ip_bloqueado('ip1', 20), 'T15d IP abaixo do limite';
  ASSERT login_ip_bloqueado('ip1', 5), 'T15e IP acima do limite';
END $$;
RESET ROLE;

-- T16: auditoria por gatilho registra autor e origem ───────────────
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM auditoria.log_alteracao
          WHERE tabela = 'residentes' AND operacao = 'UPDATE'
            AND autor_id = '00000000-0000-0000-0000-0000000000a1' AND origem = 'authenticated') = 1,
         'T16 alteração da residente ficou no log com o autor';
END $$;

-- T17: perfis padrão de cuidador/técnico recebem a tela rápida (migração re-executada)
\i supabase/migrations/007_seguranca_go_live.sql
DO $$ BEGIN
  ASSERT (SELECT permissoes ? 'registro:incluir' FROM perfis_acesso WHERE id = '00000000-0000-0000-0000-0000000000f2'),
         'T17 perfil Cuidador(a) recebe registro:incluir';
END $$;

\echo 'OK: todos os testes de segurança do banco passaram'
ROLLBACK;
