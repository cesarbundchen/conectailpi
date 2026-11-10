# ConectaILPI — Segurança para o go-live do piloto

Guia de configuração e verificação para publicar o ConectaILPI com dados reais de uma ILPI. Vale para a branch `seguranca-go-live`.

## 1. O que a aplicação passou a fazer

| Controle | Como funciona |
| --- | --- |
| CAPTCHA no login e no cadastro | Cloudflare Turnstile. No login, o próprio Supabase Auth exige o token: sem ele, nem uma chamada direta à API do Supabase consegue testar uma senha. No cadastro de ILPI, o servidor confere o token na Cloudflare. |
| Bloqueio após 3 tentativas erradas seguidas | `/api/auth/login` conta as falhas no banco (função atômica). Na 3ª, a conta é marcada como bloqueada e o usuário é **banido no Supabase Auth**, o que vale também para chamadas diretas. Um acerto antes da 3ª zera o contador. E-mails inexistentes recebem a mesma resposta (não revela quem tem conta). |
| Desbloqueio | Administrador da ILPI: Configurações → Usuários → **Desbloquear**. Fica registrado no histórico e em `seguranca_eventos`. |
| Limite por rede | 20 falhas em 15 minutos a partir do mesmo IP bloqueiam novas tentativas dessa rede. O IP é guardado só como hash. |
| Login fecha se o controle falhar | Se as funções de bloqueio não responderem (ex.: migração 007 não aplicada), o login responde "indisponível" em vez de aceitar tentativas sem limite. |
| Permissão por módulo em todas as rotas | As 24 rotas da API com dados conferem `modulo:acao` do perfil (antes, só 9 checavam algum papel ou permissão; as demais aceitavam qualquer pessoa logada da ILPI). Usuários sem perfil de acesso vinculado usam o conjunto padrão do papel. O menu esconde o que o perfil não acessa. |
| Permissão também no banco | Financeiro, documentos, atendimentos, responsáveis e histórico só aparecem para quem tem a permissão, mesmo consultando o Supabase direto. |
| Desligamento | Desativar um usuário também o bane no Supabase Auth. Perfil inativo, vínculo vencido ou ILPI suspensa deixam de ver qualquer linha no banco. |
| Sessão por inatividade | Sai sozinho após 15 minutos sem uso (aviso 1 minuto antes), contando todas as abas. |
| Auditoria | Gatilho em 23 tabelas grava antes/depois, autor e origem em `auditoria.log_alteracao`, fora do alcance da API pública. |
| Exclusão | A API pública não apaga residentes, medicação, administrações, ocorrências, atendimentos, restrições, avaliações, sinais vitais, histórico, financeiro e documentos. |
| Cabeçalhos | CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy; respostas da API sem cache. |
| Portal da família | Desligado (`PORTAL_FAMILIA_ATIVO=false`) até ganhar prazo, revogação e registro de acesso. |
| Dependências | Next.js 15.5.28 e React 19, Supabase SSR 0.12.7; `npm audit` sem falhas. Otimizador de imagens do Next fechado. |
| Erros | Erros internos não mostram detalhes do banco ao navegador. |
| CI | GitHub Actions: `gitleaks`, `npm audit`, 68 testes, migrações e 17 testes de segurança do banco em PostgreSQL real, build. |

## 2. Supabase de produção

1. Criar um projeto **novo** no plano **Pro**, região **South America (São Paulo)**. O projeto atual vira homologação (só dados fictícios).
2. SQL Editor: aplicar `supabase/migrations/001` a `007`, em ordem.
3. Authentication → Sign In / Providers → Email: **desligar "Allow new users to sign up"** (contas só são criadas pela aplicação). Manter confirmação de e-mail ligada.
4. Authentication → Attack Protection:
   - **CAPTCHA**: ligar, provedor Cloudflare Turnstile, colar a Secret Key do widget.
   - **Prevent use of leaked passwords**: ligar.
   - **Senha mínima**: 10 caracteres, exigindo letras e números.
5. Authentication → Sessions: inatividade de 30 minutos e sessão máxima de 12 horas (um plantão).
6. JWT: expiração do token de acesso em 900 segundos (um usuário banido perde o acesso em até 15 minutos).
7. Authentication → URL Configuration: Site URL `https://app.conectailpi.com.br`; Redirect URLs só desse domínio.
8. Database → Settings: **Enforce SSL** ligado. Database → Backups: conferir backup diário.
9. Project Settings → API Keys: chaves novas deste projeto; nunca colar a `sb_secret_` em print, chat ou arquivo de exemplo.
10. Organização no Supabase: só Gabriel e César como membros, ambos com MFA.

## 3. Cloudflare Turnstile

Cloudflare → Turnstile → Add widget: domínio `app.conectailpi.com.br`, modo **Managed**. A **Site Key** vai na Vercel (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`); a **Secret Key** vai na Vercel (`TURNSTILE_SECRET_KEY`) e no Supabase (passo 2.4). Em homologação e localmente, usar as chaves de teste da Cloudflare listadas no `.env.local.example`.

## 4. Vercel (plano Pro, uso comercial)

| Variável | Produção | Prévia (branches) |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | projeto de produção | projeto de homologação |
| `SUPABASE_SERVICE_ROLE_KEY` | secret de produção | secret de homologação |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | widget real | chaves de teste |
| `INVITE_SECRET` | novo, 32+ caracteres | outro valor |
| `SEGURANCA_SAL_IP` | texto aleatório, 32+ caracteres | outro valor |
| `SUPER_ADMIN_EMAILS` | e-mails da equipe da plataforma | idem |
| `NEXT_PUBLIC_INATIVIDADE_MIN` | 15 | 15 |
| `PORTAL_FAMILIA_ATIVO` | false | false |

Também: região das funções em São Paulo (`gru1`), domínio `app.conectailpi.com.br` com HTTPS, **Deployment Protection** nas prévias e MFA na conta. Mudou variável → fazer **Redeploy**.

## 5. Roteiro de verificação (homologação e, depois, produção)

| # | Teste | Resultado esperado |
| --- | --- | --- |
| S1 | Abrir `/login` | Caixa de verificação da Cloudflare aparece |
| S2 | Entrar sem completar a verificação | "Confirme a verificação de segurança" |
| S3 | Senha errada 1 vez, depois 2 | "Restam 2 tentativas", depois "Resta 1 tentativa" |
| S4 | 3ª senha errada | "Conta bloqueada após 3 tentativas…"; botão Entrar desativa |
| S5 | Senha **certa** com a conta bloqueada | Continua bloqueada |
| S6 | Admin → Configurações → Desbloquear | Usuário entra de novo com a senha certa |
| S7 | Desativar um usuário e tentar entrar | Bloqueado |
| S8 | Entrar como cuidadora | Menu sem Financeiro, Documentos, Histórico, Configurações |
| S9 | Cuidadora abre `/api/financeiro` no navegador | 403 "não tem permissão" |
| S10 | Ficar 15 minutos sem mexer | Aviso aos 14 minutos e volta ao login |
| S11 | Abrir `/portal/qualquer-coisa` | Página não encontrada |
| S12 | securityheaders.com no domínio | Nota A ou superior |
| S13 | ssllabs.com no domínio | Nota A ou superior |
| S14 | Supabase → Table editor → `auditoria.log_alteracao` após um registro | Linha com autor e antes/depois |

## 6. Procedimentos

**Administrador da ILPI bloqueado** (só a equipe da plataforma, no SQL Editor do Supabase):

```sql
update auth.users set banned_until = null where lower(email) = 'email@instituicao.com.br';
select login_desbloquear(id, null) from auth.users where lower(email) = 'email@instituicao.com.br';
```

**Colaborador desligado:** Configurações → Usuários → Desativar no mesmo dia. O login é bloqueado na hora; o acesso já aberto cai em até 15 minutos.

**Suspeita de incidente** (acesso indevido, chave vazada, dados expostos):
1. Conter: trocar a chave secreta do Supabase, redeploy, desativar contas envolvidas.
2. Registrar: o que, quando, quem descobriu, quais dados e titulares.
3. Avisar a ILPI em até 24 horas. A ILPI (controladora) comunica a ANPD e os titulares em até 3 dias úteis quando houver risco relevante.
4. Guardar o registro do incidente por pelo menos 5 anos.

**Restauração de backup (teste mensal):** `pg_dump` do banco de produção (formato `-Fc`) → `pg_restore` num projeto separado → conferir contagem de residentes, medicamentos e administrações → anotar tempo gasto. O arquivo de dump contém dados de saúde: guardar criptografado e apagar após o teste.

**Troca da chave secreta:** a cada 6 meses, sempre que alguém sair da equipe e sempre que a chave aparecer em tela compartilhada.

## 7. Riscos que continuam abertos (aceitos para o piloto, com prazo)

| Risco | Mitigação no piloto | Fechar até |
| --- | --- | --- |
| Sem MFA para administradores | Poucos administradores, senha forte, bloqueio em 3 tentativas, CAPTCHA | 30/11 |
| Permissão no banco só nas 5 tabelas mais sensíveis; nas tabelas assistenciais vale o isolamento por ILPI + permissão na API | Todos os perfis padrão já veem essas tabelas; auditoria registra toda escrita | 30/11 |
| Portal da família desligado | Comunicação com famílias pelos canais atuais da ILPI | Após o piloto |
| Documentos como links externos | Não cadastrar documentos no piloto | Após o piloto |
| Sem teste de invasão externo | Roteiro S1–S14, varredura OWASP ZAP em homologação | Antes de cobrar |
| Sem recuperação a qualquer ponto (PITR) | Backup diário do Pro + dump lógico semanal | Com 3 ou mais ILPIs |
