'use client'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import MarcaAcesso from '@/components/layout/MarcaAcesso'
import Captcha, { captchaAtivo } from '@/components/ui/Captcha'

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [verSenha, setVerSenha] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [load, setLoad] = useState(false)
  const [captcha, setCaptcha] = useState('')
  const [reiniciarCaptcha, setReiniciarCaptcha] = useState(0)
  const [bloqueado, setBloqueado] = useState(false)
  const router = useRouter()

  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const e = q.get('erro')
    if (e === 'desativado') setErro('Sua conta foi desativada. Fale com o administrador da ILPI.')
    if (e === 'suspensa') setErro('O acesso desta instituição está suspenso. Contate a Conecta ILPI.')
    if (e === 'inatividade') setAviso('Sua sessão foi encerrada por inatividade. Entre de novo.')
    if (q.get('cadastro') === 'ok') setAviso('Instituição cadastrada. Entre com o e-mail e a senha do administrador.')
  }, [])

  async function entrar(e: React.FormEvent) {
    e.preventDefault()
    setErro(''); setBloqueado(false)
    if (captchaAtivo && !captcha) { setErro('Confirme a verificação de segurança.'); return }
    setLoad(true)
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, senha, captchaToken: captcha || undefined }),
      })
      const j = await r.json().catch(() => ({ ok: false, erro: 'Não foi possível entrar agora.' }))
      if (!j.ok) {
        setErro(j.erro ?? 'Não foi possível entrar.')
        setBloqueado(Boolean(j.bloqueado))
        setSenha('')
        setReiniciarCaptcha(n => n + 1)   // o token do CAPTCHA vale uma vez só
        setLoad(false)
        return
      }
      const destino = new URLSearchParams(window.location.search).get('next')
      router.push(destino && destino.startsWith('/') && !destino.startsWith('//') ? destino : '/dashboard')
      router.refresh()
    } catch {
      setErro('Sem conexão com o servidor. Verifique a internet e tente de novo.')
      setReiniciarCaptcha(n => n + 1)
      setLoad(false)
    }
  }

  return (
    <div className="acesso">
      <MarcaAcesso
        titulo="A rotina da ILPI inteira, num só lugar."
        subtitulo="Residentes, medicamentos, cuidados, equipe, família e financeiro conectados." />

      <div className="acesso-form">
        <div className="acesso-card">
          <img src="/logo.png" alt="ConectaILPI" className="acesso-logo-mob" />
          <h1>Bem-vindo de volta</h1>
          <p className="sub">Entre com o acesso da sua equipe.</p>

          {aviso && <div className="alert alert-s">{aviso}</div>}

          <form onSubmit={entrar}>
            <div className="campo">
              <label htmlFor="email">E-mail</label>
              <input id="email" type="email" autoComplete="email" value={email}
                onChange={e => { setEmail(e.target.value); setBloqueado(false) }} required autoFocus placeholder="voce@instituicao.com.br" />
            </div>
            <div className="campo">
              <label htmlFor="senha">Senha</label>
              <div className="campo-senha">
                <input id="senha" type={verSenha ? 'text' : 'password'} autoComplete="current-password"
                  value={senha} onChange={e => setSenha(e.target.value)} required />
                <button type="button" onClick={() => setVerSenha(v => !v)}
                  aria-label={verSenha ? 'Ocultar senha' : 'Mostrar senha'}>
                  {verSenha ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
            </div>
            <Captcha onToken={setCaptcha} reiniciar={reiniciarCaptcha} />
            {erro && <div className="alert alert-d" role="alert">{erro}</div>}
            <button type="submit" className="btn btn-p btn-bloco" disabled={load || bloqueado}>
              {load ? 'Entrando...' : 'Entrar'}
            </button>
          </form>

          <div className="acesso-rodape">
            Acesso restrito à equipe. Sem conta? Solicite ao administrador da sua ILPI.
          </div>
        </div>
      </div>
    </div>
  )
}
