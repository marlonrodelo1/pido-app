import { Globe } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import { Browser } from '@capacitor/browser'

// Redes del socio en SU tienda (pidoo.es/s/<slug>), debajo de la cabecera.
//
// 1-dic-2026 (Marlon): el socio rellena Instagram, TikTok y web en «Mi marketplace»
// (socios.redes) y get-socio-marketplace ya las devolvía, pero ninguna pantalla las
// enseñaba (el SocioHeader de Home.jsx que las pintaba no se usa en ningún sitio).
//
// El socio escribe lo que quiere: «@candi2546», «dual-tenerife», «www.dual-tenerife.com»
// o la URL entera. Por eso aquí se NORMALIZA: de un usuario se hace el enlace bueno, y lo
// que no se puede convertir en un enlace válido no se pinta (mejor nada que un enlace roto).

function usuarioDe(valor, dominio) {
  let s = String(valor || '').trim()
  if (!s) return null
  // Pegaron la URL entera: instagram.com/usuario, tiktok.com/@usuario…
  const m = s.match(new RegExp(`${dominio.replace('.', '\\.')}/@?([^/?#\\s]+)`, 'i'))
  if (m) s = m[1]
  s = s.replace(/^@+/, '').replace(/\/+$/, '')
  return /^[A-Za-z0-9._-]{1,40}$/.test(s) ? s : null
}

function webDe(valor) {
  let s = String(valor || '').trim()
  if (!s) return null
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  try {
    const u = new URL(s)
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return null
    return { href: u.href, label: u.hostname.replace(/^www\./i, '') }
  } catch (_) {
    return null
  }
}

export function enlacesRedes(redes) {
  const r = redes || {}
  const out = []
  const ig = usuarioDe(r.instagram, 'instagram.com')
  if (ig) out.push({ k: 'instagram', href: `https://www.instagram.com/${ig}/`, label: `@${ig}`, nombre: 'Instagram' })
  const tt = usuarioDe(r.tiktok, 'tiktok.com')
  if (tt) out.push({ k: 'tiktok', href: `https://www.tiktok.com/@${tt}`, label: `@${tt}`, nombre: 'TikTok' })
  const fb = usuarioDe(r.facebook, 'facebook.com')
  if (fb) out.push({ k: 'facebook', href: `https://www.facebook.com/${fb}`, label: fb, nombre: 'Facebook' })
  const web = webDe(r.web)
  if (web) out.push({ k: 'web', href: web.href, label: web.label, nombre: 'Web' })
  return out
}

function Icono({ k }) {
  const p = { width: 15, height: 15, viewBox: '0 0 24 24', 'aria-hidden': true, style: { flexShrink: 0 } }
  if (k === 'instagram') {
    return (
      <svg {...p} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="0.6" fill="currentColor" />
      </svg>
    )
  }
  if (k === 'tiktok') {
    return (
      <svg {...p} fill="currentColor">
        <path d="M16.6 5.82s.51.5 0 0A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5 2.59 2.59 0 0 1 0-5.17c.14 0 .28.02.41.04v-3.13a5.7 5.7 0 0 0-.41-.01 5.66 5.66 0 0 0 0 11.32 5.66 5.66 0 0 0 5.66-5.66V9.14a7.3 7.3 0 0 0 4.26 1.36V7.38a4.28 4.28 0 0 0-3.18-1.56z" />
      </svg>
    )
  }
  if (k === 'facebook') {
    return (
      <svg {...p} fill="currentColor">
        <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.84 3.44 8.87 8 9.8V15H8v-3h2V9.5C10 7.57 11.57 6 13.5 6H16v3h-2c-.55 0-1 .45-1 1v2h3v3h-3v6.95c5.05-.5 9-4.76 9-9.95z" />
      </svg>
    )
  }
  return <Globe size={15} strokeWidth={2} aria-hidden="true" style={{ flexShrink: 0 }} />
}

export default function RedesSocio({ redes }) {
  const enlaces = enlacesRedes(redes)
  if (!enlaces.length) return null

  async function abrir(e, href) {
    // En la app nativa, navegador dentro de la app (como BannerSocios); un enlace normal
    // sacaría al cliente de Pidoo. En la web el <a> abre solo en otra pestaña.
    if (!Capacitor.isNativePlatform()) return
    e.preventDefault()
    try { await Browser.open({ url: href }) } catch (_) { window.open(href, '_blank', 'noopener') }
  }

  // Margen dentro del componente (como BannerSocios): si no hay redes, no queda hueco.
  return (
    <div className="shell-max" style={{ padding: '12px 20px 0' }}>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}>
        {enlaces.map(l => (
          <a key={l.k} href={l.href} target="_blank" rel="noopener noreferrer"
            onClick={(e) => abrir(e, l.href)}
            aria-label={`${l.nombre} de la tienda: ${l.label}`}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0,
              height: 32, padding: '0 12px', borderRadius: 999,
              background: 'var(--c-surface2)', border: '1px solid var(--c-border)',
              color: 'var(--c-text)', textDecoration: 'none',
              fontSize: 12.5, fontWeight: 700, whiteSpace: 'nowrap', maxWidth: 220,
            }}>
            <Icono k={l.k} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.label}</span>
          </a>
        ))}
      </div>
    </div>
  )
}
