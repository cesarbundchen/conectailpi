'use client'
// Verificação "não sou um robô" (Cloudflare Turnstile).
// Sem NEXT_PUBLIC_TURNSTILE_SITE_KEY o componente não aparece (desenvolvimento local).
// O token é de uso único: mude a prop `reiniciar` após cada tentativa para gerar outro.
import { useEffect, useRef } from 'react'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string
      reset: (id?: string) => void
      remove: (id?: string) => void
    }
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
const SCRIPT_ID = 'cf-turnstile-script'

export const captchaAtivo = Boolean(SITE_KEY)

export default function Captcha({ onToken, reiniciar = 0 }: { onToken: (t: string) => void; reiniciar?: number }) {
  const caixa = useRef<HTMLDivElement>(null)
  const widget = useRef<string | null>(null)
  const callback = useRef(onToken)
  callback.current = onToken

  useEffect(() => {
    if (!SITE_KEY) return
    let cancelado = false
    function desenhar() {
      if (cancelado || !caixa.current || !window.turnstile || widget.current) return
      widget.current = window.turnstile.render(caixa.current, {
        sitekey: SITE_KEY,
        language: 'pt-br',
        callback: (t: string) => callback.current(t),
        'expired-callback': () => callback.current(''),
        'error-callback': () => callback.current(''),
      })
    }
    if (window.turnstile) desenhar()
    else {
      let s = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null
      if (!s) {
        s = document.createElement('script')
        s.id = SCRIPT_ID
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
        s.async = true
        document.head.appendChild(s)
      }
      s.addEventListener('load', desenhar)
    }
    return () => {
      cancelado = true
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current)
      widget.current = null
    }
  }, [])

  useEffect(() => {
    if (reiniciar > 0 && widget.current && window.turnstile) {
      callback.current('')
      window.turnstile.reset(widget.current)
    }
  }, [reiniciar])

  if (!SITE_KEY) return null
  return <div ref={caixa} className="captcha" aria-label="Verificação de segurança" />
}
