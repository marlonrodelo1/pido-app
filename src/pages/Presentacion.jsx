import { useEffect, useRef, useState } from 'react'
import { Check, ChefHat, House, Motorbike, ShoppingBag, Store } from 'lucide-react'
import { PROMO_GRADIENTES } from '../lib/promo'
import './presentacion.css'

/**
 * Presentación de Pidoo para el cliente, la primera vez que abre la app
 * descargada (4 dic 2026). Pedida por Marlon «como la de Pidoo Socio»: misma
 * receta (tres pantallas que se pasan con el dedo y, arriba, dos filas de fotos
 * que pasan solas), pero aquí SOLO PLATOS, sin logos: un plato abre el apetito y
 * un logo no le dice nada a quien aún no conoce el sitio.
 *
 * DÓNDE SALE
 * ----------
 * Solo en la app nativa y una sola vez (marca `pido_onboarded`, la misma que
 * usaba el selector Comida/Farmacia/Marketplace, así quien ya tenía la app no la
 * ve al actualizar). En la web no sale; para verla allí: /app?presentacion.
 * Si la app se abre desde el enlace de un restaurante, no sale (AppShell).
 *
 * LAS FOTOS VAN DENTRO DE LA APP (public/presentacion/, 320 px)
 * -------------------------------------------------------------
 * Es lo primero que ve alguien que acaba de instalar, a veces sin cobertura. Son
 * platos de los restaurantes visibles en pidoo.es (las mismas de la presentación
 * del socio sin el kebab de Ali Doner, que ya no está, más carbonara y lasaña de
 * Roma Nuda). Cambiarlas = nueva versión de la app.
 *
 * LO QUE SE PROMETE EXISTE
 * ------------------------
 * Domicilio y recogida, el seguimiento con el mapa del repartidor (Tracking) y
 * las ofertas: el 4 dic, 5 de los 6 restaurantes visibles tenían promociones
 * activas. Las tarjetas copian las de «Ofertas Irresistibles» de la Home (mismos
 * degradados de lib/promo.js) con dos promos reales sin nombre del restaurante.
 * La tercera pantalla era «Paga como prefieras» (tarjeta / efectivo / datáfono);
 * a Marlon no le gustó y se cambió por las ofertas el mismo día.
 *
 * El botón final lleva a la Home, que es la que pide la ubicación y ordena por
 * cercanía: por eso se llama «Ver restaurantes cerca de mí».
 */

const P = (n) => `/presentacion/plato-${String(n).padStart(2, '0')}.webp`

// Cada fila mezcla restaurantes para que no pasen dos hamburguesas seguidas.
const FILAS = [
  [1, 9, 15, 13, 5, 12, 4, 7],
  [2, 16, 14, 10, 6, 3, 11, 8],
]

function CarruselPlatos() {
  return (
    <div aria-hidden className="pres-carrusel">
      <div className="pres-fundido">
        {FILAS.map((fotos, i) => (
          <div key={i} className="pres-fila">
            <div className={'pres-pista' + (i === 1 ? ' pres-pista-inversa' : '')}>
              {[0, 1].map((copia) => (
                <div key={copia} className="pres-tanda">
                  {fotos.map((n) => (
                    <img key={n} src={P(n)} alt="" draggable={false} decoding="async" className="pres-foto" />
                  ))}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function Pieza({ orden, style, children }) {
  return <div className="pres-pieza" style={{ '--orden': orden, ...style }}>{children}</div>
}

// Bandera de Canarias en su mástil, ondeando con un brillo que la recorre como
// si fuera tela (presentacion.css: .pres-bandera). Colores oficiales.
function BanderaCanarias() {
  return (
    <span className="pres-bandera">
      <span className="pres-mastil" />
      <span className="pres-tela">
        <span style={{ background: '#FFFFFF' }} />
        <span style={{ background: '#0768A9' }} />
        <span style={{ background: '#FFCC00' }} />
      </span>
    </span>
  )
}

function PiezasRestaurantes() {
  const seg = (activo) => ({
    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
    height: 44, borderRadius: 10, fontSize: 14, fontWeight: 800,
    background: activo ? 'var(--c-primary)' : 'transparent',
    color: activo ? '#FFFFFF' : 'var(--c-muted)',
  })
  return (
    <>
      <Pieza orden={1} style={{ display: 'flex', gap: 6, padding: 6 }}>
        <span style={seg(true)}><Motorbike size={17} strokeWidth={2.3} />A domicilio</span>
        <span style={seg(false)}><ShoppingBag size={16} strokeWidth={2.3} />Para recoger</span>
      </Pieza>
      <Pieza orden={2} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <BanderaCanarias />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ fontSize: 15, fontWeight: 800, letterSpacing: '-0.01em' }}>Hecho en Canarias</span>
          <span style={{ fontSize: 12.5, color: 'var(--c-muted)' }}>Restaurantes y repartidores de Tenerife</span>
        </span>
      </Pieza>
    </>
  )
}

function PiezasSeguimiento() {
  const pasos = [
    { icono: Check, texto: 'Pedido aceptado', hecho: true },
    { icono: ChefHat, texto: 'En la cocina', hecho: true },
    { icono: Motorbike, texto: 'De camino a tu casa', hecho: false },
  ]
  // Ruta del mini mapa: del restaurante (izquierda) a la casa (derecha).
  const ruta = 'M 30 62 C 80 62, 90 22, 150 26 S 230 58, 290 34'
  return (
    <>
      <Pieza orden={1} style={{ padding: 0, overflow: 'hidden', position: 'relative' }}>
        <svg viewBox="0 0 320 88" style={{ display: 'block', width: '100%', height: 'auto', background: 'var(--c-surface2)' }}>
          {/* Calles de fondo */}
          <g stroke="var(--c-bg)" strokeWidth="7" fill="none" strokeLinecap="round">
            <path d="M -10 44 H 330" />
            <path d="M 110 -10 V 100" />
            <path d="M 215 -10 V 100" />
            <path d="M -10 80 L 120 70 L 330 84" />
          </g>
          <path d={ruta} fill="none" stroke="var(--c-primary)" strokeWidth="3.5" strokeLinecap="round" strokeDasharray="1 7" />
          <circle cx="30" cy="62" r="11" fill="var(--c-text)" />
          <circle cx="290" cy="34" r="11" fill="var(--c-primary)" />
          <g>
            <circle r="8" fill="#FFFFFF" stroke="var(--c-primary)" strokeWidth="3" />
            <animateMotion dur="7s" repeatCount="indefinite" path={ruta} keyPoints="0;0.85;0.85" keyTimes="0;0.8;1" calcMode="linear" />
          </g>
        </svg>
        {/* Iconos encima de los círculos del mapa, en % del dibujo (que escala con el ancho) */}
        <span className="pres-pin" style={{ left: `${(30 / 320) * 100}%`, top: `${(62 / 88) * 100}%` }}><Store size={12} strokeWidth={2.6} color="#FFFFFF" /></span>
        <span className="pres-pin" style={{ left: `${(290 / 320) * 100}%`, top: `${(34 / 88) * 100}%` }}><House size={12} strokeWidth={2.6} color="#FFFFFF" /></span>
      </Pieza>
      <Pieza orden={2} style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
        {pasos.map(({ icono, texto, hecho }) => {
          const Icono = icono
          return (
          <span key={texto} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, fontWeight: hecho ? 600 : 800 }}>
            <span style={{
              width: 24, height: 24, borderRadius: 999, flex: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: hecho ? 'var(--c-success)' : 'var(--c-primary)',
            }}>
              <Icono size={13} strokeWidth={2.8} color="#FFFFFF" />
            </span>
            <span style={{ color: hecho ? 'var(--c-muted)' : 'var(--c-text)' }}>{texto}</span>
            {!hecho && <span className="pres-latido" />}
          </span>
          )
        })}
      </Pieza>
    </>
  )
}

function PiezasOfertas() {
  // Mismo dibujo que las tarjetas de «Ofertas Irresistibles» de la Home: quien
  // termina la presentación se las encuentra iguales nada más entrar.
  const ofertas = [
    { badge: 'GRATIS', texto: '2 pizzas = refresco gratis', emoji: '🎁', fondo: PROMO_GRADIENTES[0] },
    { badge: 'OFERTA', texto: 'Menús de arepas desde 9,50 €', emoji: '🏷️', fondo: PROMO_GRADIENTES[1] },
  ]
  return (
    <Pieza orden={1} style={{
      background: 'none', border: 'none', boxShadow: 'none', padding: 0,
      display: 'flex', gap: 12, overflow: 'visible',
    }}>
      {ofertas.map((o) => (
        <div key={o.badge} style={{
          flex: '0 0 84%', position: 'relative', overflow: 'hidden', borderRadius: 22, height: 120,
          display: 'flex', alignItems: 'center', padding: '0 22px', background: o.fondo,
        }}>
          <div style={{ position: 'relative', zIndex: 1, width: '72%' }}>
            <div style={{ fontSize: 24, fontWeight: 900, color: '#FFFFFF', lineHeight: 1.2, textTransform: 'uppercase', fontStyle: 'italic' }}>{o.badge}</div>
            <div style={{ color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: 500, lineHeight: 1.35, marginTop: 2 }}>{o.texto}</div>
          </div>
          <span style={{ position: 'absolute', right: -14, bottom: -18, opacity: 0.3, fontSize: 104, lineHeight: 1 }}>{o.emoji}</span>
        </div>
      ))}
    </Pieza>
  )
}

const PANTALLAS = [
  {
    titulo: 'Los restaurantes de tu zona, en una app',
    texto: 'Hamburguesas, pizzas, pollo, comida italiana… Pide a domicilio o pásate a recogerlo.',
    piezas: <PiezasRestaurantes />,
  },
  {
    titulo: 'Sigue tu pedido en el mapa',
    texto: 'Ves cuándo lo aceptan, cuándo sale de la cocina y por dónde va tu repartidor.',
    piezas: <PiezasSeguimiento />,
  },
  {
    titulo: 'Ofertas en tus restaurantes',
    texto: 'Regalos, menús, 3x2… Los tienes a la vista en el inicio y en la ficha de cada restaurante.',
    piezas: <PiezasOfertas />,
  },
]

export default function Presentacion({ onTerminar }) {
  const carril = useRef(null)
  const [actual, setActual] = useState(0)

  useEffect(() => {
    const el = carril.current
    if (!el || typeof IntersectionObserver === 'undefined') {
      el?.querySelectorAll('[data-indice]').forEach((n) => { n.dataset.visible = 'true' })
      return
    }
    const obs = new IntersectionObserver((entradas) => {
      for (const e of entradas) {
        if (e.isIntersecting) {
          e.target.dataset.visible = 'true'
          setActual(Number(e.target.dataset.indice))
        }
      }
    }, { root: el, threshold: 0.6 })
    el.querySelectorAll('[data-indice]').forEach((n) => obs.observe(n))
    return () => obs.disconnect()
  }, [])

  const ultima = actual === PANTALLAS.length - 1

  function siguiente() {
    const el = carril.current
    if (!el) return
    if (ultima) return onTerminar?.()
    el.scrollTo({ left: el.clientWidth * (actual + 1), behavior: 'smooth' })
  }

  return (
    <div className="pres-raiz">
      <div className="pres-arriba">
        <img src="/logo-cliente-t.png" alt="Pidoo" height={26} style={{ display: 'block', height: 26, width: 'auto' }} />
        <button type="button" className="pres-saltar" onClick={() => onTerminar?.()}>Saltar</button>
      </div>

      <CarruselPlatos />

      <div ref={carril} className="pres-carril">
        {PANTALLAS.map((p, i) => (
          <section key={p.titulo} data-indice={i} className="pres-pantalla"
            aria-roledescription="pantalla" aria-label={`${i + 1} de ${PANTALLAS.length}`}>
            <div className="pres-pantalla-dentro">
              <div aria-hidden className="pres-piezas">{p.piezas}</div>
              <div className="pres-texto">
                <h1 className="pres-titulo">{p.titulo}</h1>
                <p className="pres-parrafo">{p.texto}</p>
              </div>
            </div>
          </section>
        ))}
      </div>

      <div className="pres-abajo">
        <div className="pres-puntos" role="img" aria-label={`Pantalla ${actual + 1} de ${PANTALLAS.length}`}>
          {PANTALLAS.map((p, i) => (
            <span key={p.titulo} className={'pres-punto' + (i === actual ? ' pres-punto-activo' : '')} />
          ))}
        </div>
        <button type="button" className={'pres-boton' + (ultima ? ' pres-boton-final' : '')} onClick={siguiente}>
          {ultima ? 'Ver restaurantes cerca de mí' : 'Siguiente'}
        </button>
      </div>
    </div>
  )
}
