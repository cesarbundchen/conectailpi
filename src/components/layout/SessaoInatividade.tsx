'use client'
// Encerra a sessão após um período sem uso (tablet do posto, celular esquecido).
// Padrão: 15 min (NEXT_PUBLIC_INATIVIDADE_MIN). Avisa 1 minuto antes.
// Vale entre abas: atividade em qualquer aba do mesmo navegador conta.
import { useEffect, useRef, useState } from 'react'

const MINUTOS = Math.max(Number(process.env.NEXT_PUBLIC_INATIVIDADE_MIN ?? 15) || 15, 2)
const LIMITE_MS = MINUTOS * 60_000
const AVISO_MS = 60_000
const CHAVE = 'conectailpi:ultima-atividade'

function lerUltima(): number {
  try { return Number(localStorage.getItem(CHAVE)) || Date.now() } catch { return Date.now() }
}
function gravarUltima(t: number) {
  try { localStorage.setItem(CHAVE, String(t)) } catch {}
}

export default function SessaoInatividade() {
  const [avisando, setAvisando] = useState(false)
  const saindo = useRef(false)
  const local = useRef(Date.now())

  useEffect(() => {
    gravarUltima(Date.now())
    let ultimoGravado = 0
    const ativo = () => {
      const agora = Date.now()
      local.current = agora
      if (agora - ultimoGravado > 5_000) { gravarUltima(agora); ultimoGravado = agora }
      setAvisando(false)
    }
    const eventos = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
    eventos.forEach(e => window.addEventListener(e, ativo, { passive: true }))

    const timer = window.setInterval(async () => {
      const ultima = Math.max(lerUltima(), local.current)
      const parado = Date.now() - ultima
      if (parado >= LIMITE_MS && !saindo.current) {
        saindo.current = true
        try { await fetch('/api/auth/logout', { method: 'POST', redirect: 'manual' }) } catch {}
        window.location.href = '/login?erro=inatividade'
      } else {
        setAvisando(parado >= LIMITE_MS - AVISO_MS)
      }
    }, 10_000)

    return () => {
      eventos.forEach(e => window.removeEventListener(e, ativo))
      window.clearInterval(timer)
    }
  }, [])

  if (!avisando) return null
  return (
    <div className="aviso-inatividade" role="alertdialog" aria-live="assertive">
      <strong>Sessão prestes a encerrar.</strong> Por segurança, você sairá em até 1 minuto sem uso.
      <button type="button" className="btn btn-p btn-sm" onClick={() => { gravarUltima(Date.now()); local.current = Date.now(); setAvisando(false) }}>
        Continuar conectado
      </button>
    </div>
  )
}
