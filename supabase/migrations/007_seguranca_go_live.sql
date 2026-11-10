-- ═══════════════════════════════════════════════════════════════════
-- 007_seguranca_go_live.sql — endurecimento para o piloto com dados reais
--
--  1. Usuário inativo, vínculo vencido ou ILPI suspensa = nenhuma linha (RLS)
--  2. Login: bloqueio após 3 tentativas erradas, limite por IP e registro de acessos
--  3. Permissão do perfil conferida pelo banco nas tabelas mais sensíveis
--     (financeiro, documentos, atendimentos, responsáveis, histórico)
--  4. Tela rápida de registro liberada nos perfis padrão de técnico e cuidador
--  5. Auditoria por gatilho (antes/depois, autor), fora do alcance da API pública
--  6. Nada clínico é apagado pela API; o papel anônimo não lê tabela nenhuma
--
-- Aplicar no SQL Editor do Supabase, primeiro na HOMOLOGAÇÃO. Idempotente
-- nas partes de função/política; tabelas usam IF NOT EXISTS.
-- ═══════════════════════════════════════════════════════════════════

-- ─── 1. Isolamento ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION minha_ilpi_id() RETURNS UUID
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = public AS $$
  SELECT p.ilpi_id
  FROM perfis p JOIN ilpis i ON i.id = p.ilpi_id
  WHERE p.id = auth.uid()
    AND p.ativo = true
    AND i.ativo = true
    AND (p.vinculo_expira_em IS NULL OR p.vinculo_expira_em >= CURRENT_DATE)
$$;

-- ─── 2. Segurança do login ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seguranca_login (
  email             TEXT PRIMARY KEY CHECK (email = lower(email)),
  user_id           UUID,
  falhas            INT NOT NULL DEFAULT 0,
  bloqueado_em      TIMESTAMPTZ,
  ultima_falha_em   TIMESTAMPTZ,
  ultimo_sucesso_em TIMESTAMPTZ,
  desbloqueado_em   TIMESTAMPTZ,
  desbloqueado_por  UUID
);
CREATE INDEX IF NOT EXISTS idx_seguranca_login_user ON seguranca_login (user_id);

CREATE TABLE IF NOT EXISTS seguranca_login_ip (
  ip_hash       TEXT PRIMARY KEY,
  janela_inicio TIMESTAMPTZ NOT NULL DEFAULT now(),
  falhas        INT NOT NULL DEFAULT 0
);

-- Registro de acessos (Marco Civil, art. 15: guardar por no mínimo 6 meses)
CREATE TABLE IF NOT EXISTS seguranca_eventos (
  id      BIGSERIAL PRIMARY KEY,
  em      TIMESTAMPTZ NOT NULL DEFAULT now(),
  tipo    TEXT NOT NULL CHECK (tipo IN ('login_ok','login_falha','bloqueio','desbloqueio')),
  email   TEXT,
  user_id UUID,
  ip_hash TEXT,
  por     UUID
);
CREATE INDEX IF NOT EXISTS idx_seguranca_eventos_em ON seguranca_eventos (em DESC);
CREATE INDEX IF NOT EXISTS idx_seguranca_eventos_user ON seguranca_eventos (user_id, em DESC);

-- Só o servidor (chave de serviço) lê e grava estas tabelas
ALTER TABLE seguranca_login    ENABLE ROW LEVEL SECURITY;
ALTER TABLE seguranca_login_ip ENABLE ROW LEVEL SECURITY;
ALTER TABLE seguranca_eventos  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON seguranca_login, seguranca_login_ip, seguranca_eventos FROM anon, authenticated;

CREATE OR REPLACE FUNCTION login_estado(p_email TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'bloqueado', COALESCE(bool_or(bloqueado_em IS NOT NULL), false),
    'falhas',    COALESCE(max(falhas), 0))
  FROM seguranca_login WHERE email = lower(trim(p_email))
$$;

CREATE OR REPLACE FUNCTION login_ip_bloqueado(p_ip_hash TEXT, p_max INT DEFAULT 20) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT falhas >= p_max FROM seguranca_login_ip
                   WHERE ip_hash = p_ip_hash AND janela_inicio > now() - interval '15 minutes'), false)
$$;

-- Conta a falha de forma atômica; na falha número p_limite bloqueia a conta
CREATE OR REPLACE FUNCTION login_registrar_falha(p_email TEXT, p_ip_hash TEXT, p_limite INT DEFAULT 3) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE
  v_email TEXT := lower(trim(p_email));
  v_uid UUID;
  v_reg seguranca_login%ROWTYPE;
  v_bloqueou BOOLEAN := false;
BEGIN
  SELECT id INTO v_uid FROM auth.users WHERE lower(email) = v_email LIMIT 1;

  INSERT INTO seguranca_login AS s (email, user_id, falhas, ultima_falha_em)
  VALUES (v_email, v_uid, 1, now())
  ON CONFLICT (email) DO UPDATE
    SET falhas = s.falhas + 1, ultima_falha_em = now(), user_id = COALESCE(EXCLUDED.user_id, s.user_id)
  RETURNING * INTO v_reg;

  INSERT INTO seguranca_eventos (tipo, email, user_id, ip_hash) VALUES ('login_falha', v_email, v_uid, p_ip_hash);

  IF v_reg.falhas >= p_limite AND v_reg.bloqueado_em IS NULL THEN
    UPDATE seguranca_login SET bloqueado_em = now() WHERE email = v_email RETURNING * INTO v_reg;
    v_bloqueou := true;
    INSERT INTO seguranca_eventos (tipo, email, user_id, ip_hash) VALUES ('bloqueio', v_email, v_uid, p_ip_hash);
  END IF;

  INSERT INTO seguranca_login_ip AS i (ip_hash, janela_inicio, falhas) VALUES (p_ip_hash, now(), 1)
  ON CONFLICT (ip_hash) DO UPDATE SET
    falhas        = CASE WHEN i.janela_inicio < now() - interval '15 minutes' THEN 1 ELSE i.falhas + 1 END,
    janela_inicio = CASE WHEN i.janela_inicio < now() - interval '15 minutes' THEN now() ELSE i.janela_inicio END;

  RETURN jsonb_build_object('falhas', v_reg.falhas, 'bloqueado', v_reg.bloqueado_em IS NOT NULL,
                            'bloqueou_agora', v_bloqueou, 'user_id', v_uid);
END $$;

CREATE OR REPLACE FUNCTION login_registrar_sucesso(p_email TEXT, p_ip_hash TEXT) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE v_email TEXT := lower(trim(p_email)); v_uid UUID;
BEGIN
  SELECT id INTO v_uid FROM auth.users WHERE lower(email) = v_email LIMIT 1;
  UPDATE seguranca_login SET falhas = 0, ultimo_sucesso_em = now(), user_id = COALESCE(v_uid, user_id)
   WHERE email = v_email AND bloqueado_em IS NULL;
  INSERT INTO seguranca_eventos (tipo, email, user_id, ip_hash) VALUES ('login_ok', v_email, v_uid, p_ip_hash);
END $$;

CREATE OR REPLACE FUNCTION login_desbloquear(p_user_id UUID, p_por UUID) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE v_email TEXT;
BEGIN
  SELECT lower(email) INTO v_email FROM auth.users WHERE id = p_user_id;
  UPDATE seguranca_login
     SET falhas = 0, bloqueado_em = NULL, desbloqueado_em = now(), desbloqueado_por = p_por, user_id = p_user_id
   WHERE user_id = p_user_id OR email = v_email;
  INSERT INTO seguranca_eventos (tipo, email, user_id, por) VALUES ('desbloqueio', v_email, p_user_id, p_por);
END $$;

REVOKE EXECUTE ON FUNCTION login_estado(TEXT), login_ip_bloqueado(TEXT, INT),
  login_registrar_falha(TEXT, TEXT, INT), login_registrar_sucesso(TEXT, TEXT),
  login_desbloquear(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION login_estado(TEXT), login_ip_bloqueado(TEXT, INT),
  login_registrar_falha(TEXT, TEXT, INT), login_registrar_sucesso(TEXT, TEXT),
  login_desbloquear(UUID, UUID) TO service_role;

-- ─── 3. Permissão do perfil no banco ────────────────────────────────
-- Espelha src/lib/permissoes-padrao.ts (conferido por tests/seguranca.test.ts).
-- Vale para usuários sem perfil de acesso vinculado (criados pela tela de Configurações).
CREATE OR REPLACE FUNCTION permissoes_por_papel(p_papel TEXT) RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_papel
    WHEN 'coordenador' THEN ARRAY[
      'residentes:ver','residentes:incluir','residentes:editar',
      'medicamentos:ver','medicamentos:incluir','medicamentos:editar',
      'ocorrencias:ver','ocorrencias:incluir','ocorrencias:editar',
      'atendimentos:ver','atendimentos:incluir','atendimentos:editar',
      'restricoes:ver','restricoes:incluir','restricoes:editar',
      'avaliacoes:ver','avaliacoes:incluir',
      'leitos:ver','leitos:incluir','leitos:editar',
      'plantao:ver','plantao:incluir','plantao:editar',
      'cuidados:ver','cuidados:incluir',
      'nutricao:ver','nutricao:incluir','nutricao:editar',
      'financeiro:ver','financeiro:incluir','financeiro:editar',
      'documentos:ver','documentos:incluir','documentos:editar',
      'responsaveis:ver','responsaveis:incluir','responsaveis:editar',
      'relatorios:ver','dados:ver','dados:incluir','historico:ver',
      'registro:ver','registro:incluir',
      'usuarios:ver','solicitacoes:ver','solicitacoes:incluir']
    WHEN 'tecnico' THEN ARRAY[
      'residentes:ver','medicamentos:ver','medicamentos:incluir',
      'ocorrencias:ver','ocorrencias:incluir','restricoes:ver',
      'plantao:ver','plantao:incluir','plantao:editar',
      'cuidados:ver','cuidados:incluir','nutricao:ver','leitos:ver',
      'registro:ver','registro:incluir',
      'solicitacoes:ver','solicitacoes:incluir',
      'avaliacoes:ver','avaliacoes:incluir','nutricao:incluir']
    WHEN 'cuidador' THEN ARRAY[
      'residentes:ver','medicamentos:ver','medicamentos:incluir',
      'ocorrencias:ver','ocorrencias:incluir','restricoes:ver',
      'plantao:ver','plantao:incluir','plantao:editar',
      'cuidados:ver','cuidados:incluir','nutricao:ver','leitos:ver',
      'registro:ver','registro:incluir',
      'solicitacoes:ver','solicitacoes:incluir']
    ELSE ARRAY[]::TEXT[]
  END
$$;

-- Perfil de acesso vinculado manda; sem vínculo, vale o papel (admin = tudo)
CREATE OR REPLACE FUNCTION tenho_permissao_efetiva(p_permissao TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT tenho_permissao(p_permissao) OR EXISTS (
    SELECT 1 FROM perfis pf
    WHERE pf.id = auth.uid() AND pf.ativo = true AND pf.perfil_acesso_id IS NULL
      AND (pf.vinculo_expira_em IS NULL OR pf.vinculo_expira_em >= CURRENT_DATE)
      AND (pf.papel = 'admin' OR p_permissao = ANY (permissoes_por_papel(pf.papel))))
$$;

-- Financeiro
DROP POLICY IF EXISTS fin_select ON financeiro;
DROP POLICY IF EXISTS fin_write  ON financeiro;
DROP POLICY IF EXISTS fin_update ON financeiro;
DROP POLICY IF EXISTS fin_select ON financeiro;
CREATE POLICY fin_select ON financeiro FOR SELECT
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('financeiro:ver'));
DROP POLICY IF EXISTS fin_write ON financeiro;
CREATE POLICY fin_write ON financeiro FOR INSERT
  WITH CHECK (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('financeiro:incluir'));
DROP POLICY IF EXISTS fin_update ON financeiro;
CREATE POLICY fin_update ON financeiro FOR UPDATE
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('financeiro:editar'))
  WITH CHECK (ilpi_id = minha_ilpi_id());

-- Documentos, atendimentos e responsáveis: leitura e escrita por permissão
DROP POLICY IF EXISTS doc_all ON documentos;
DROP POLICY IF EXISTS doc_select ON documentos;
CREATE POLICY doc_select ON documentos FOR SELECT
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('documentos:ver'));
DROP POLICY IF EXISTS doc_insert ON documentos;
CREATE POLICY doc_insert ON documentos FOR INSERT
  WITH CHECK (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('documentos:incluir'));
DROP POLICY IF EXISTS doc_update ON documentos;
CREATE POLICY doc_update ON documentos FOR UPDATE
  USING (ilpi_id = minha_ilpi_id() AND (tenho_permissao_efetiva('documentos:editar') OR tenho_permissao_efetiva('documentos:arquivar')))
  WITH CHECK (ilpi_id = minha_ilpi_id());

DROP POLICY IF EXISTS at_all ON atendimentos;
DROP POLICY IF EXISTS at_select ON atendimentos;
CREATE POLICY at_select ON atendimentos FOR SELECT
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('atendimentos:ver'));
DROP POLICY IF EXISTS at_insert ON atendimentos;
CREATE POLICY at_insert ON atendimentos FOR INSERT
  WITH CHECK (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('atendimentos:incluir'));
DROP POLICY IF EXISTS at_update ON atendimentos;
CREATE POLICY at_update ON atendimentos FOR UPDATE
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('atendimentos:editar'))
  WITH CHECK (ilpi_id = minha_ilpi_id());

DROP POLICY IF EXISTS resp_all ON responsaveis;
DROP POLICY IF EXISTS resp_select ON responsaveis;
CREATE POLICY resp_select ON responsaveis FOR SELECT
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('responsaveis:ver'));
DROP POLICY IF EXISTS resp_insert ON responsaveis;
CREATE POLICY resp_insert ON responsaveis FOR INSERT
  WITH CHECK (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('responsaveis:incluir'));
DROP POLICY IF EXISTS resp_update ON responsaveis;
CREATE POLICY resp_update ON responsaveis FOR UPDATE
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('responsaveis:editar'))
  WITH CHECK (ilpi_id = minha_ilpi_id());

-- Histórico: leitura só com permissão; gravação continua pela ILPI
DROP POLICY IF EXISTS hist_select ON historico;
DROP POLICY IF EXISTS hist_select ON historico;
CREATE POLICY hist_select ON historico FOR SELECT
  USING (ilpi_id = minha_ilpi_id() AND tenho_permissao_efetiva('historico:ver'));

-- ─── 4. Tela rápida de registro nos perfis padrão ───────────────────
UPDATE perfis_acesso
   SET permissoes = (SELECT jsonb_agg(DISTINCT x) FROM jsonb_array_elements_text(permissoes || '["registro:ver","registro:incluir"]'::jsonb) x)
 WHERE nome IN ('Cuidador(a)', 'Técnico(a) de enfermagem') AND protegido = false
   AND NOT (permissoes ? 'registro:incluir');

-- ─── 5. Auditoria por gatilho ───────────────────────────────────────
CREATE SCHEMA IF NOT EXISTS auditoria;
CREATE TABLE IF NOT EXISTS auditoria.log_alteracao (
  id          BIGSERIAL PRIMARY KEY,
  ilpi_id     UUID,
  tabela      TEXT NOT NULL,
  registro_id UUID,
  operacao    TEXT NOT NULL CHECK (operacao IN ('INSERT','UPDATE','DELETE')),
  antes       JSONB,
  depois      JSONB,
  autor_id    UUID,          -- auth.uid(); nulo = servidor/rotina
  origem      TEXT,          -- papel do token: authenticated ou service_role
  em          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_log_ilpi_em ON auditoria.log_alteracao (ilpi_id, em DESC);
ALTER TABLE auditoria.log_alteracao ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA auditoria FROM PUBLIC, anon, authenticated;
REVOKE ALL ON auditoria.log_alteracao FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION auditoria.registrar() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auditoria AS $$
DECLARE v_antes JSONB; v_depois JSONB; v_ilpi TEXT; v_id TEXT;
BEGIN
  IF TG_OP <> 'INSERT' THEN v_antes  := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN v_depois := to_jsonb(NEW); END IF;
  v_ilpi := COALESCE(v_depois->>'ilpi_id', v_antes->>'ilpi_id');
  IF TG_TABLE_NAME = 'ilpis' THEN v_ilpi := COALESCE(v_depois->>'id', v_antes->>'id'); END IF;
  v_id := COALESCE(v_depois->>'id', v_antes->>'id');
  INSERT INTO auditoria.log_alteracao (ilpi_id, tabela, registro_id, operacao, antes, depois, autor_id, origem)
  VALUES (v_ilpi::uuid, TG_TABLE_NAME, v_id::uuid, TG_OP, v_antes, v_depois, auth.uid(),
          NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role');
  RETURN COALESCE(NEW, OLD);
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['ilpis','perfis','perfis_acesso','residentes','medicamentos','administracoes',
    'ocorrencias','atendimentos','restricoes','financeiro','documentos','responsaveis','saidas',
    'plantoes','plantao_itens','hidratacao','dietas','rondas','avaliacoes','sinais_vitais',
    'solicitacoes','acoes_criticas','plataforma_usuarios']
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_auditoria ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_auditoria AFTER INSERT OR UPDATE OR DELETE ON %I
                    FOR EACH ROW EXECUTE FUNCTION auditoria.registrar()', t);
  END LOOP;
END $$;

-- ─── 6. Exclusões e acesso anônimo ──────────────────────────────────
REVOKE DELETE ON residentes, medicamentos, administracoes, ocorrencias, atendimentos,
  restricoes, avaliacoes, sinais_vitais, historico, financeiro, documentos FROM authenticated;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
