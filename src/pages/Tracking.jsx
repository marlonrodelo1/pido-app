import { useState, useEffect } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  ArrowLeft, Star, Phone, MapPin, Check, X as XIcon, Search, Bike, AlertTriangle,
  Store, CreditCard, Banknote, Navigation, ChevronRight, MessageSquare, Receipt,
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import MapaReparto from '../components/MapaReparto'
import CreadoresCTA from '../components/CreadoresCTA'

// Paleta directa (la misma de siempre: cream / terracota / salvia)
const C = {
  cream: '#F7F3EC', cream2: '#EFE9DD', paper: '#FBF8F2', white: '#FFFFFF',
  ink: '#1A1815', ink2: '#2B2823', stone: '#6B6356', stone2: '#8A8174',
  terracotta: '#C5562C', terracotta2: '#A8451F', terracottaSoft: '#F1D9CC',
  sage: '#8B9D7A', sage2: '#6F8460', sageSoft: '#DDE3D3',
  warning: '#C99551', warning2: '#8B6126', warningSoft: '#F0E1C8',
  danger: '#B5564A', dangerSoft: '#F1D0CB',
  border: '#E8E1D3',
}

const card = {
  background: C.white, border: `1px solid ${C.border}`,
  borderRadius: 14, padding: 16, marginBottom: 12,
}

// index.css fuerza `button { font-size: 16px !important }`: los botones
// pequeños de esta pantalla necesitan su propia clase con !important.
const CSS = `
  @keyframes fadeIn { from{opacity:0;transform:translateY(6px)} to{opacity:1;transform:translateY(0)} }
  @keyframes trkIndet { 0%{transform:translateX(-110%)} 100%{transform:translateX(260%)} }
  @keyframes trkPop { 0%{transform:scale(0.6);opacity:0} 70%{transform:scale(1.08);opacity:1} 100%{transform:scale(1)} }
  @keyframes trkDot { 0%,100%{opacity:1} 50%{opacity:.35} }
  .trk-sm { font-size: 13px !important; }
  .trk-xs { font-size: 12px !important; }
`

const fmt = (n) => `${(Number(n) || 0).toFixed(2).replace('.', ',')} €`

// Hora en Canarias, que es donde están todos los pedidos.
function hora(iso) {
  if (!iso) return null
  try {
    return new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Atlantic/Canary' })
  } catch { return null }
}
function horaMas(iso, minutos) {
  if (!iso || !minutos) return null
  return hora(new Date(new Date(iso).getTime() + minutos * 60000).toISOString())
}

// "Bacon (+1.00€)" → "Bacon": en la lista solo hace falta el nombre del extra.
const limpiarExtra = (e) => String(e || '').replace(/\s*\(\+[^)]*\)\s*$/, '').trim()

// Qué le decimos al cliente sobre su pago. Solo `tarjeta` está cobrado de
// verdad; datáfono y efectivo se pagan al recibir, y un método desconocido se
// trata como pendiente antes que decirle "ya pagado" y que luego le cobren.
function textoPagoCliente(metodo, esPickup = false) {
  const alRecibir = esPickup ? 'al recoger' : 'al recibir'
  if (metodo === 'tarjeta') return 'Pagado con tarjeta'
  if (metodo === 'pagado_local') return 'Ya pagado'
  if (metodo === 'datafono') return `Pago con datáfono ${alRecibir}`
  return `Pago en efectivo ${alRecibir}`
}

function estadoToStep(estado, esPickup) {
  if (estado === 'nuevo' || estado === 'aceptado') return 0
  if (estado === 'preparando') return 1
  if (estado === 'listo') return esPickup ? 2 : 1
  if (estado === 'recogido' || estado === 'en_camino') return esPickup ? 3 : 2
  if (estado === 'entregado') return 3
  return 0
}

function riderAsignado(pedido) {
  const st = (pedido.shipday_status || '').toUpperCase()
  return !!pedido.shipday_tracking_url && !['', 'NOT_ASSIGNED', 'NOT_ACCEPTED', 'CREATED'].includes(st)
}

async function abrirUrl(url) {
  if (!url) return
  if (Capacitor.isNativePlatform()) {
    const { Browser } = await import('@capacitor/browser')
    await Browser.open({ url, presentationStyle: 'popover', windowName: '_self' })
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

// ==================== PIEZAS ====================

function Cabecera({ codigo, onClose }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
      <button onClick={onClose} aria-label="Volver" style={{
        width: 40, height: 40, borderRadius: 10, border: `1px solid ${C.border}`,
        background: C.white, display: 'flex', alignItems: 'center', justifyContent: 'center',
        cursor: 'pointer', flexShrink: 0, padding: 0,
      }}>
        <ArrowLeft size={18} strokeWidth={2.2} color={C.ink} />
      </button>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 19, fontWeight: 800, color: C.ink, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Tu pedido</div>
        {codigo && <div style={{ fontSize: 12, color: C.stone, fontWeight: 600, marginTop: 2, letterSpacing: '0.02em' }}>{codigo}</div>}
      </div>
    </div>
  )
}

function IconoCaja({ icon, bg, color, size = 38, iconSize = 18 }) {
  const Icon = icon
  return (
    <div style={{
      width: size, height: size, borderRadius: 10, background: bg, color,
      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>
      <Icon size={iconSize} strokeWidth={2.2} />
    </div>
  )
}

function FilaRestaurante({ restaurante, sub }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      {restaurante?.logo_url ? (
        <img src={restaurante.logo_url} alt="" style={{
          width: 42, height: 42, borderRadius: 10, objectFit: 'cover',
          border: `1px solid ${C.border}`, background: C.white, flexShrink: 0,
        }} />
      ) : (
        <IconoCaja icon={Store} bg={C.cream2} color={C.stone} size={42} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {restaurante?.nombre || 'Tu restaurante'}
        </div>
        <div style={{ fontSize: 12, color: C.stone, marginTop: 1 }}>{sub}</div>
      </div>
    </div>
  )
}

// Barra de progreso por tramos: los hechos en terracota, el actual con una
// franja que avanza (se nota que "está pasando algo") y los pendientes en crema.
function Progreso({ pasos, actual, completo = false }) {
  const cols = `repeat(${pasos.length}, 1fr)`
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 6 }}>
        {pasos.map((_, i) => {
          const hecho = completo || i < actual
          const ahora = !completo && i === actual
          return (
            <div key={i} style={{
              height: 6, borderRadius: 3, position: 'relative', overflow: 'hidden',
              background: hecho ? (completo ? C.sage : C.terracotta) : ahora ? C.terracottaSoft : C.cream2,
            }}>
              {ahora && (
                <div style={{
                  position: 'absolute', top: 0, bottom: 0, left: 0, width: '45%', borderRadius: 3,
                  background: C.terracotta, animation: 'trkIndet 1.6s ease-in-out infinite',
                }} />
              )}
            </div>
          )
        })}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 6, marginTop: 8 }}>
        {pasos.map((p, i) => {
          const ahora = !completo && i === actual
          const hecho = completo || i < actual
          return (
            <div key={i} style={{
              fontSize: 11, textAlign: 'center', lineHeight: 1.2,
              fontWeight: ahora ? 800 : 600,
              color: ahora ? C.ink : hecho ? C.stone : C.stone2,
            }}>{p}</div>
          )
        })}
      </div>
    </div>
  )
}

// Aviso de una línea con icono: reparto, recogida, reembolso…
function Aviso({ icon, bg, color, titulo, texto, accion, pulso = false }) {
  // La acción va DEBAJO del texto y no al lado: en un móvil de 375 px el
  // botón a la derecha partía el título en dos líneas.
  return (
    <div style={{ ...card, display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px' }}>
      <div style={{ position: 'relative', flexShrink: 0 }}>
        <IconoCaja icon={icon} bg={bg} color={color} />
        {pulso && (
          <span style={{
            position: 'absolute', top: -2, right: -2, width: 10, height: 10, borderRadius: 5,
            background: color, border: `2px solid ${C.white}`, animation: 'trkDot 1.4s ease-in-out infinite',
          }} />
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0, paddingTop: texto ? 0 : 9 }}>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink, lineHeight: 1.25 }}>{titulo}</div>
        {texto && <div style={{ fontSize: 12, color: C.stone, marginTop: 2, lineHeight: 1.4 }}>{texto}</div>}
        {accion && <div style={{ display: 'flex', marginTop: 10 }}>{accion}</div>}
      </div>
    </div>
  )
}

function BotonPeque({ onClick, icon: Icon, children }) {
  return (
    <button onClick={onClick} className="trk-sm" style={{
      display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0,
      padding: '9px 12px', borderRadius: 10, border: 'none',
      background: C.terracotta, color: C.white, fontWeight: 700,
      cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
    }}>
      {Icon && <Icon size={14} strokeWidth={2.4} />} {children}
    </button>
  )
}

function SocioBanner({ socio }) {
  if (!socio) return null
  const color = socio.color_primario || C.terracotta
  const initials = (socio.nombre_comercial || '?').charAt(0).toUpperCase()
  const abrirSocio = () => { if (socio.slug) window.location.hash = `#/s/${socio.slug}` }
  return (
    <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px' }}>
      {socio.logo_url ? (
        <img src={socio.logo_url} alt={socio.nombre_comercial} style={{
          width: 38, height: 38, borderRadius: 10, objectFit: 'cover',
          background: C.white, border: `1px solid ${C.border}`, flexShrink: 0,
        }} />
      ) : (
        <div style={{
          width: 38, height: 38, borderRadius: 10, background: color, color: C.white,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontWeight: 800, fontSize: 15, flexShrink: 0,
        }}>{initials}</div>
      )}
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: C.stone, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Entregado por</div>
        <div style={{ fontSize: 14, fontWeight: 700, color: C.ink, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {socio.nombre_comercial}
        </div>
      </div>
      {socio.slug && (
        <button onClick={abrirSocio} className="trk-xs" style={{
          display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0,
          background: 'none', border: 'none', padding: '6px 0',
          fontWeight: 700, color: C.terracotta2, cursor: 'pointer', fontFamily: 'inherit',
        }}>
          Volver a pedir <ChevronRight size={14} strokeWidth={2.4} />
        </button>
      )}
    </div>
  )
}

function FilaDato({ icon, titulo, texto }) {
  const Icon = icon
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 0' }}>
      <div style={{ width: 20, paddingTop: 1, color: C.stone, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
        <Icon size={17} strokeWidth={2} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: C.stone, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{titulo}</div>
        <div style={{ fontSize: 14, color: C.ink, marginTop: 2, lineHeight: 1.35, wordBreak: 'break-word' }}>{texto}</div>
      </div>
    </div>
  )
}

function LineaTotal({ label, valor, fuerte = false, color }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', gap: 12,
      fontSize: fuerte ? 15 : 13, fontWeight: fuerte ? 800 : 500,
      color: color || (fuerte ? C.ink : C.stone), padding: '3px 0',
    }}>
      <span>{label}</span><span style={{ fontVariantNumeric: 'tabular-nums' }}>{valor}</span>
    </div>
  )
}

// Detalle del pedido: dónde, cómo se paga, qué se pidió y cuánto. Antes la
// pantalla de seguimiento no decía nada de esto y el cliente tenía que salir
// a "Mis pedidos" para ver qué había pedido.
function Detalles({ pedido, items, restaurante, esPickup }) {
  const [verTodo, setVerTodo] = useState(false)
  const visibles = verTodo ? items : items.slice(0, 3)
  const efectivo = pedido.metodo_pago === 'efectivo'
  const descuento = Number(pedido.descuento) || 0
  const propina = Number(pedido.propina) || 0
  const lugar = esPickup
    ? (restaurante?.direccion || restaurante?.nombre)
    : pedido.direccion_entrega

  return (
    <div style={{ ...card, padding: '6px 16px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 0 4px' }}>
        <Receipt size={16} strokeWidth={2.2} color={C.ink} />
        <div style={{ fontSize: 15, fontWeight: 800, color: C.ink }}>Detalles del pedido</div>
      </div>

      {lugar && <FilaDato icon={esPickup ? Store : MapPin} titulo={esPickup ? 'Recoger en' : 'Entrega en'} texto={lugar} />}
      <FilaDato icon={efectivo ? Banknote : CreditCard} titulo="Pago" texto={textoPagoCliente(pedido.metodo_pago, esPickup)} />
      {pedido.notas && <FilaDato icon={MessageSquare} titulo="Notas" texto={pedido.notas} />}

      {items.length > 0 && (
        <div style={{ borderTop: `1px solid ${C.border}`, marginTop: 4, paddingTop: 10 }}>
          {visibles.map(it => {
            const extras = (Array.isArray(it.extras) ? it.extras : []).map(limpiarExtra).filter(Boolean)
            const sub = [it.tamano, ...extras].filter(Boolean).join(' · ')
            const precio = (Number(it.precio_unitario) || 0) * (Number(it.cantidad) || 1)
            return (
              <div key={it.id} style={{ display: 'flex', gap: 10, padding: '6px 0', alignItems: 'flex-start' }}>
                <div style={{
                  minWidth: 26, height: 22, borderRadius: 6, background: C.cream2, color: C.ink,
                  fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  padding: '0 5px', flexShrink: 0,
                }}>{it.cantidad}×</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: C.ink, lineHeight: 1.3 }}>{it.nombre_producto}</div>
                  {sub && <div style={{ fontSize: 12, color: C.stone, marginTop: 2, lineHeight: 1.35 }}>{sub}</div>}
                  {it.notas && <div style={{ fontSize: 12, color: C.stone, marginTop: 2, fontStyle: 'italic' }}>“{it.notas}”</div>}
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, color: precio > 0 ? C.ink : C.sage2, flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                  {precio > 0 ? fmt(precio) : 'Regalo'}
                </div>
              </div>
            )
          })}
          {items.length > 3 && (
            <button onClick={() => setVerTodo(v => !v)} className="trk-sm" style={{
              background: 'none', border: 'none', padding: '6px 0', cursor: 'pointer',
              fontWeight: 700, color: C.terracotta2, fontFamily: 'inherit',
            }}>
              {verTodo ? 'Ver menos' : `Ver los ${items.length} productos`}
            </button>
          )}
        </div>
      )}

      {pedido.total != null && (
        <div style={{ borderTop: `1px solid ${C.border}`, marginTop: 8, paddingTop: 10 }}>
          {pedido.subtotal != null && <LineaTotal label="Productos" valor={fmt(pedido.subtotal)} />}
          {!esPickup && pedido.coste_envio != null && <LineaTotal label="Envío" valor={fmt(pedido.coste_envio)} />}
          {descuento > 0 && <LineaTotal label={pedido.promo_titulo || 'Descuento'} valor={`−${fmt(descuento)}`} color={C.sage2} />}
          {propina > 0 && <LineaTotal label="Propina" valor={fmt(propina)} />}
          <div style={{ height: 4 }} />
          <LineaTotal label="Total" valor={fmt(pedido.total)} fuerte />
        </div>
      )}
    </div>
  )
}

function Estrellas({ valor, onChange, size = 34 }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', gap: 6, margin: '12px 0 2px' }}>
      {[1, 2, 3, 4, 5].map(i => (
        <button key={i} onClick={() => onChange(i)} aria-label={`${i} estrellas`} style={{
          width: size + 12, height: size + 12, borderRadius: 10, padding: 0,
          border: 'none', background: 'transparent', cursor: 'pointer',
          color: C.warning, display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <Star size={size} strokeWidth={1.4} fill={i <= valor ? C.warning : 'none'} />
        </button>
      ))}
    </div>
  )
}

function LlamarRestaurante({ restaurante }) {
  if (!restaurante?.telefono) return null
  return (
    <a href={`tel:${restaurante.telefono}`} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      width: '100%', padding: '13px 16px', borderRadius: 10, marginBottom: 12,
      border: `1px solid ${C.border}`, background: C.white, color: C.ink,
      fontSize: 14, fontWeight: 700, textDecoration: 'none', boxSizing: 'border-box',
    }}>
      <Phone size={16} strokeWidth={2.2} /> Llamar a {restaurante.nombre || 'el restaurante'}
    </a>
  )
}

// ==================== PANTALLA ====================

export default function Tracking({ pedido: pedidoInicial, onClose }) {
  const { user } = useAuth()
  const [pedido, setPedido] = useState(pedidoInicial)
  const [socio, setSocio] = useState(null)
  const [items, setItems] = useState([])
  const [valoracion, setValoracion] = useState(0)
  const [textoResena, setTextoResena] = useState('')
  const [resenaEnviada, setResenaEnviada] = useState(false)
  const [yaValorado, setYaValorado] = useState(false)
  const [errorResena, setErrorResena] = useState(null)
  // Valoración del REPARTO (al socio que lo llevó). `pedidos.socio_id` es el
  // socio que repartió: comprobado el 4 dic 2026, en los 241 domicilios
  // entregados del último mes con socio_id coincide con el rider asignado
  // (`socio_responsable_id` NO sirve: es el primero al que se le ofreció).
  const [valoracionSocio, setValoracionSocio] = useState(0)
  const [yaValoradoSocio, setYaValoradoSocio] = useState(false)
  const [enviandoResena, setEnviandoResena] = useState(false)
  // Restaurantes que reparten por su cuenta (Max's Pizza): Pidoo no les busca
  // repartidor NUNCA, así que "Buscando repartidor…" era mentira. El criterio
  // bueno es `establecimientos.delivery_sin_socio`, no "no tiene riders
  // vinculados": Australia, Octava Isla y Mamma Mia tienen 0 riders vinculados
  // y sin embargo reparten con socios.
  const [restaurante, setRestaurante] = useState(null)

  const esTerminado = pedido.estado === 'entregado' || pedido.estado === 'cancelado' || pedido.estado === 'fallido'
  const esDelivery = pedido.modo_entrega === 'delivery'
  const esPickup = pedido.modo_entrega === 'pickup' || pedido.modo_entrega === 'recogida'

  // Pedido hecho SIN CUENTA: la RLS de `pedidos` no le deja leer nada, así que
  // se consulta por el RPC con el código y el token que le dio el servidor.
  const esInvitado = !user && !!pedidoInicial?.tracking_token

  useEffect(() => {
    const cargarSocio = (socioId) => {
      if (!socioId) return
      supabase.from('socios')
        .select('nombre_comercial, slug, logo_url, color_primario')
        .eq('id', socioId).maybeSingle()
        .then(({ data: socioData }) => { if (socioData) setSocio(socioData) })
    }

    if (esInvitado) {
      supabase.rpc('pedido_invitado_estado', {
        p_codigo: pedidoInicial.codigo,
        p_token: pedidoInicial.tracking_token,
      }).then(({ data }) => {
        if (!data) return
        setPedido(prev => ({ ...prev, ...data }))
        cargarSocio(data.socio_id)
      })
      return
    }

    supabase.from('pedidos').select('*').eq('id', pedidoInicial.id).single()
      .then(({ data }) => {
        if (data) {
          setPedido(data)
          cargarSocio(data.socio_id)
        }
      })
  }, [pedidoInicial.id, esInvitado])

  // Los productos del pedido. Sin cuenta la RLS de `pedido_items` no los deja
  // leer, así que el invitado ve el detalle sin la lista (sí con el total).
  useEffect(() => {
    if (esInvitado || !pedidoInicial?.id) return
    supabase.from('pedido_items')
      .select('id, nombre_producto, cantidad, precio_unitario, tamano, extras, notas')
      .eq('pedido_id', pedidoInicial.id)
      .then(({ data }) => { if (Array.isArray(data)) setItems(data) })
  }, [pedidoInicial.id, esInvitado])

  // Consulta directa, NO un embed dentro del select de `pedidos`: en PostgREST
  // un filtro sobre tabla embebida se come las filas con la columna a NULL
  // (misma trampa que ya está documentada en super-admin/Dispatch.jsx).
  useEffect(() => {
    const estId = pedido?.establecimiento_id
    if (!estId) return
    supabase.from('establecimientos')
      .select('nombre, delivery_sin_socio, logo_url, telefono, direccion, latitud, longitud')
      .eq('id', estId).maybeSingle()
      .then(({ data }) => { if (data) setRestaurante(data) })
  }, [pedido?.establecimiento_id])

  useEffect(() => {
    const uid = user?.id || pedido.usuario_id
    if (pedido.id && uid) {
      supabase.from('resenas').select('id').eq('pedido_id', pedido.id).eq('usuario_id', uid).maybeSingle()
        .then(({ data }) => { if (data) setYaValorado(true) })
      if (pedido.socio_id) {
        supabase.from('resenas_socio').select('id').eq('pedido_id', pedido.id).eq('usuario_id', uid).maybeSingle()
          .then(({ data }) => { if (data) setYaValoradoSocio(true) })
      }
    }
  }, [pedido.id, pedido.socio_id, user?.id])

  useEffect(() => {
    // Sin cuenta no hay realtime: Realtime respeta la RLS y no le llegaría
    // ningún cambio. Se pregunta por el RPC cada pocos segundos.
    if (esInvitado) {
      const pollInvitado = setInterval(async () => {
        const { data } = await supabase.rpc('pedido_invitado_estado', {
          p_codigo: pedidoInicial.codigo,
          p_token: pedidoInicial.tracking_token,
        })
        if (data) setPedido(prev => ({ ...prev, ...data }))
      }, 5000)
      return () => clearInterval(pollInvitado)
    }

    const channel = supabase.channel(`tracking-${pedido.id}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'pedidos',
        filter: `id=eq.${pedido.id}`,
      }, payload => {
        setPedido(prev => ({ ...prev, ...payload.new }))
      })
      .subscribe()

    const pollInterval = setInterval(async () => {
      const { data } = await supabase
        .from('pedidos')
        .select('estado, motivo_cancelacion, metodo_pago, shipday_status, shipday_tracking_url, minutos_preparacion, modo_entrega, aceptado_at, recogido_at, entregado_at, cancelado_at')
        .eq('id', pedido.id)
        .single()
      if (data) setPedido(prev => ({ ...prev, ...data }))
    }, 4000)

    return () => {
      supabase.removeChannel(channel)
      clearInterval(pollInterval)
    }
  }, [pedido.id, esTerminado, esInvitado])

  // (Auto-cierre ELIMINADO) Antes, al entregar, un contador cerraba la pantalla en
  // unos segundos y escondía el prompt de reseña → casi nadie llegaba a valorar
  // (0 reseñas reales en todo el sistema). Ahora el pedido entregado NO se cierra
  // solo: el formulario de valoración se muestra directo y el usuario cierra a mano.

  // Botón "Ver en el mapa" cuando hay tracking_url y el rider ya aceptó
  const mostrarBotonTrackingMapa = !!pedido.shipday_tracking_url && riderAsignado(pedido)

  const faltaResenaRest = !yaValorado
  const faltaResenaSocio = !!pedido.socio_id && esDelivery && !yaValoradoSocio

  // Un solo botón para las dos valoraciones. Cada una se guarda por su lado:
  // si una falla, la otra no se pierde y el cliente solo repite la que falta.
  async function enviarValoracion() {
    if (enviandoResena || resenaEnviada) return
    const quiereRest = faltaResenaRest && valoracion > 0
    const quiereSocio = faltaResenaSocio && valoracionSocio > 0
    if (!quiereRest && !quiereSocio) return
    const uid = user?.id || pedido.usuario_id
    if (!uid) {
      setErrorResena('No se pudo identificar al usuario. Inicia sesión de nuevo.')
      return
    }
    setErrorResena(null)
    setEnviandoResena(true)
    let fallo = false
    if (quiereRest) {
      const { error } = await supabase.from('resenas').insert({
        usuario_id: uid,
        establecimiento_id: pedido.establecimiento_id,
        pedido_id: pedido.id,
        rating: valoracion,
        texto: textoResena.trim() || null,
      })
      // 23505 = `resenas_pedido_usuario_unique`: ya estaba valorado.
      if (error && error.code !== '23505') fallo = true
      else setYaValorado(true)
    }
    if (quiereSocio) {
      // RLS `resenas_socio_insert_cliente`: el pedido tiene que ser suyo y con
      // ese mismo socio_id. El trigger recalcula socios.rating / total_resenas.
      const { error } = await supabase.from('resenas_socio').insert({
        socio_id: pedido.socio_id,
        pedido_id: pedido.id,
        usuario_id: uid,
        puntuacion: valoracionSocio,
        comentario: null,
      })
      // 23505 = índice único (pedido_id, socio_id): ya lo había valorado (doble
      // toque o pantalla reabierta). Eso no es un error para el cliente.
      if (error && error.code !== '23505') fallo = true
      else setYaValoradoSocio(true)
    }
    setEnviandoResena(false)
    if (fallo) {
      setErrorResena('No se pudo enviar la valoración. Inténtalo de nuevo.')
      return
    }
    setResenaEnviada(true)
    setTimeout(() => onClose(), 1200)
  }

  const nItems = items.reduce((s, it) => s + (Number(it.cantidad) || 0), 0)
  const subRestaurante = [
    esPickup ? 'Para recoger' : esDelivery ? 'A domicilio' : null,
    nItems > 0 ? `${nItems} ${nItems === 1 ? 'producto' : 'productos'}` : null,
  ].filter(Boolean).join(' · ')

  // ==================== CANCELADO / FALLIDO ====================
  if (pedido.estado === 'cancelado' || pedido.estado === 'fallido') {
    const cancelado = pedido.estado === 'cancelado'
    const cuando = hora(pedido.cancelado_at)
    return (
      <div className="shell-lista" style={{ animation: 'fadeIn 0.3s ease' }}>
        <style>{CSS}</style>
        <Cabecera codigo={pedido.codigo} onClose={onClose} />

        <div style={card}>
          <FilaRestaurante restaurante={restaurante} sub={subRestaurante} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 16 }}>
            <IconoCaja icon={XIcon} bg={C.dangerSoft} color={C.danger} size={44} iconSize={22} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: C.ink, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                {cancelado ? 'Pedido cancelado' : 'Entrega fallida'}
              </div>
              {cuando && <div style={{ fontSize: 13, color: C.stone, marginTop: 2 }}>{cancelado ? 'Cancelado' : 'Actualizado'} a las {cuando}</div>}
            </div>
          </div>
          {pedido.motivo_cancelacion && (
            <div style={{
              marginTop: 14, fontSize: 13, color: C.ink, lineHeight: 1.45,
              background: C.cream, borderRadius: 10, padding: '10px 12px',
            }}>
              {pedido.motivo_cancelacion}
            </div>
          )}
        </div>

        <Aviso
          icon={CreditCard} bg={C.cream2} color={C.stone}
          titulo={pedido.metodo_pago === 'tarjeta' ? 'Reembolso automático' : 'Sin cobro'}
          texto={pedido.metodo_pago === 'tarjeta'
            ? 'Si se realizó el cobro, el reembolso se procesará automáticamente.'
            : 'No se ha realizado ningún cobro.'}
        />

        <Detalles pedido={pedido} items={items} restaurante={restaurante} esPickup={esPickup} />
        <LlamarRestaurante restaurante={restaurante} />

        <button onClick={onClose} style={{
          width: '100%', padding: '14px 0', borderRadius: 10, border: 'none',
          background: 'var(--c-btn-gradient)', color: C.white, fontWeight: 700,
          cursor: 'pointer', fontFamily: 'inherit',
        }}>
          Volver al inicio
        </button>
      </div>
    )
  }

  // ==================== ENTREGADO ====================
  if (pedido.estado === 'entregado') {
    const cuando = hora(pedido.entregado_at)
    return (
      <div className="shell-lista" style={{ animation: 'fadeIn 0.3s ease' }}>
        <style>{CSS}</style>
        <Cabecera codigo={pedido.codigo} onClose={onClose} />

        <div style={card}>
          <FilaRestaurante restaurante={restaurante} sub={subRestaurante} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '16px 0' }}>
            <div style={{
              width: 44, height: 44, borderRadius: 10, background: C.sageSoft, color: C.sage2,
              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              animation: 'trkPop 0.5s ease-out',
            }}>
              <Check size={24} strokeWidth={2.8} />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: C.ink, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                {esPickup ? 'Pedido recogido' : 'Pedido entregado'}
              </div>
              <div style={{ fontSize: 13, color: C.stone, marginTop: 2 }}>
                {cuando ? `${esPickup ? 'Recogido' : 'Entregado'} a las ${cuando} · ` : ''}¡Que aproveche!
              </div>
            </div>
          </div>
          <Progreso
            pasos={esPickup ? ['Recibido', 'Preparando', 'Listo', 'Recogido'] : ['Recibido', 'Preparando', 'En camino', 'Entregado']}
            actual={3} completo
          />
        </div>

        {/* Valoración — al entregar, salvo pedido sin cuenta: `resenas` exige
            usuario_id, así que enseñarla sería un callejón. */}
        {!esInvitado && (
          <div style={{ ...card, padding: 18 }}>
            {resenaEnviada || (!faltaResenaRest && !faltaResenaSocio) ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <IconoCaja icon={Star} bg={C.sageSoft} color={C.sage2} />
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: C.ink }}>Gracias por tu valoración</div>
                  <div style={{ fontSize: 12, color: C.stone, marginTop: 2 }}>Tu opinión ayuda a otros clientes</div>
                </div>
              </div>
            ) : (
              <>
                {faltaResenaRest && (
                  <>
                    <div style={{ fontSize: 15, fontWeight: 800, color: C.ink, letterSpacing: '-0.01em' }}>
                      ¿Qué tal tu pedido{restaurante?.nombre ? ` de ${restaurante.nombre}` : ''}?
                    </div>
                    <div style={{ fontSize: 12, color: C.stone, marginTop: 3 }}>Tu valoración ayuda a otros clientes a elegir</div>
                    <Estrellas valor={valoracion} onChange={setValoracion} />
                  </>
                )}
                {faltaResenaRest && valoracion > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <textarea
                      value={textoResena} onChange={e => setTextoResena(e.target.value)}
                      placeholder="Cuéntanos qué tal (opcional)" rows={3}
                      style={{
                        width: '100%', padding: '12px 14px', borderRadius: 10,
                        border: `1px solid ${C.border}`, background: C.cream,
                        fontFamily: 'inherit', color: C.ink,
                        outline: 'none', boxSizing: 'border-box', resize: 'vertical',
                      }}
                    />
                  </div>
                )}

                {faltaResenaSocio && (
                  <div style={faltaResenaRest ? { borderTop: `1px solid ${C.border}`, marginTop: 14, paddingTop: 14 } : undefined}>
                    <div style={{ fontSize: faltaResenaRest ? 14 : 15, fontWeight: 800, color: C.ink, letterSpacing: '-0.01em' }}>
                      {faltaResenaRest ? '¿Y el reparto?' : '¿Qué tal el reparto?'}
                    </div>
                    <div style={{ fontSize: 12, color: C.stone, marginTop: 3 }}>
                      Valora a {socio?.nombre_comercial || 'tu repartidor'}
                    </div>
                    <Estrellas valor={valoracionSocio} onChange={setValoracionSocio} size={30} />
                  </div>
                )}

                {((faltaResenaRest && valoracion > 0) || (faltaResenaSocio && valoracionSocio > 0)) && (
                  <div style={{ marginTop: 12 }}>
                    {errorResena && (
                      <div style={{ fontSize: 12, color: C.danger, textAlign: 'center', marginBottom: 10, fontWeight: 600 }}>
                        {errorResena}
                      </div>
                    )}
                    <button onClick={enviarValoracion} disabled={enviandoResena} style={{
                      width: '100%', padding: '13px 0', borderRadius: 10, border: 'none',
                      background: 'var(--c-btn-gradient)', color: C.white, fontWeight: 700,
                      cursor: enviandoResena ? 'default' : 'pointer', fontFamily: 'inherit',
                      opacity: enviandoResena ? 0.7 : 1,
                    }}>
                      {enviandoResena ? 'Enviando…' : 'Enviar valoración'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Pidoo Creadores. Va DESPUÉS de la valoración a propósito: dejar una
            reseña es un toque y ya está ahí; grabar un vídeo es mucho más
            trabajo y no debe robarle el sitio al gesto barato. Si el
            restaurante no tiene el programa abierto, esto no pinta nada. */}
        {!esInvitado && (
          <CreadoresCTA pedido={pedido} establecimientoNombre={pedido?.establecimientos?.nombre || restaurante?.nombre} />
        )}

        <SocioBanner socio={socio} />
        <Detalles pedido={pedido} items={items} restaurante={restaurante} esPickup={esPickup} />
      </div>
    )
  }

  // ==================== EN CURSO ====================
  const currentStep = estadoToStep(pedido.estado, esPickup)
  const riderOk = riderAsignado(pedido)
  const enCamino = pedido.estado === 'recogido' || pedido.estado === 'en_camino'
  // `shipday_status === 'reparto_propio'` queda solo como red de seguridad por
  // si falla la consulta de arriba. No sirve como criterio único: el trigger
  // `tg_pedido_reparto_propio` solo lo estampa cuando el dispatcher se rinde
  // (`no_rider` / `error_crear_orden`), y hasta ese momento — que puede ser un
  // buen rato — el cliente seguiría viendo el texto viejo.
  const esRepartoPropio = esDelivery && (
    restaurante?.delivery_sin_socio === true || pedido.shipday_status === 'reparto_propio'
  )

  const stepLabels = esPickup
    ? ['Recibido', 'Preparando', 'Listo', 'Recogido']
    : ['Recibido', 'Preparando', 'En camino', 'Entregado']

  // Titular y línea de tiempo según el estado. Solo horas que de verdad
  // conocemos: nada de inventarse una hora de llegada.
  const listoHacia = horaMas(pedido.aceptado_at, pedido.minutos_preparacion)
  let titular, subtitulo
  if (pedido.estado === 'nuevo' || pedido.estado === 'aceptado') {
    titular = 'Esperando al restaurante'
    subtitulo = hora(pedido.created_at)
      ? `Pedido a las ${hora(pedido.created_at)} · Te avisamos en cuanto lo acepten`
      : 'Te avisamos en cuanto lo acepten'
  } else if (pedido.estado === 'preparando') {
    titular = 'Preparando tu pedido'
    subtitulo = listoHacia
      ? `Estará listo hacia las ${listoHacia}`
      : pedido.minutos_preparacion ? `Unos ${pedido.minutos_preparacion} min` : 'Ya está en la cocina'
  } else if (pedido.estado === 'listo') {
    titular = esPickup ? 'Ya puedes recogerlo' : 'Tu pedido está listo'
    subtitulo = esPickup
      ? 'Te esperan en el restaurante'
      : esRepartoPropio ? 'Sale hacia ti enseguida'
        : riderOk ? 'El repartidor lo recoge en unos minutos' : 'Esperando a que lo recoja el repartidor'
  } else if (enCamino) {
    titular = esDelivery ? 'Tu pedido va de camino' : 'Pedido recogido'
    subtitulo = hora(pedido.recogido_at)
      ? `Salió del restaurante a las ${hora(pedido.recogido_at)}`
      : 'Sigue al repartidor en el mapa'
  } else {
    titular = 'Tu pedido'
    subtitulo = null
  }

  const hayCoords = restaurante?.latitud != null && restaurante?.longitud != null
  const urlComoLlegar = hayCoords
    ? `https://www.google.com/maps/dir/?api=1&destination=${restaurante.latitud},${restaurante.longitud}`
    : null

  // Aviso del reparto mientras el pedido aún está en el restaurante.
  let avisoReparto = null
  if (esDelivery && !enCamino && pedido.estado !== 'nuevo' && pedido.estado !== 'aceptado') {
    if (esRepartoPropio) {
      // El restaurante sale a repartir con su propia gente: aquí no hay
      // ninguna búsqueda de repartidor que contarle al cliente.
      avisoReparto = (
        <Aviso icon={Bike} bg={C.sageSoft} color={C.sage2}
          titulo="Lo reparte el propio restaurante"
          texto={`${restaurante?.nombre || 'El restaurante'} lo lleva con su repartidor.`} />
      )
    } else if (riderOk) {
      avisoReparto = (
        <Aviso icon={Bike} bg={C.terracottaSoft} color={C.terracotta2}
          titulo="Repartidor asignado"
          texto="Recogerá tu pedido en cuanto esté listo."
          accion={mostrarBotonTrackingMapa
            ? <BotonPeque icon={MapPin} onClick={() => abrirUrl(pedido.shipday_tracking_url)}>Ver mapa</BotonPeque>
            : null} />
      )
    } else if (pedido.shipday_status === 'no_rider') {
      // Se agotaron los intentos de asignación: sin esta rama el cliente
      // veía "Buscando repartidor…" indefinidamente.
      avisoReparto = (
        <Aviso icon={AlertTriangle} bg={C.dangerSoft} color={C.danger}
          titulo="Estamos gestionando tu envío"
          texto={`Ningún repartidor ha podido aceptarlo todavía. Si tarda, escríbenos por soporte con el código ${pedido.codigo}.`} />
      )
    } else {
      avisoReparto = (
        <Aviso icon={Search} bg={C.warningSoft} color={C.warning2} pulso
          titulo="Buscando repartidor"
          texto="Te avisaremos en cuanto uno acepte tu pedido." />
      )
    }
  }

  return (
    <div className="shell-lista" style={{ animation: 'fadeIn 0.3s ease' }}>
      <style>{CSS}</style>
      <Cabecera codigo={pedido.codigo} onClose={onClose} />

      {/* Estado: restaurante + titular + hora + progreso */}
      <div style={card}>
        <FilaRestaurante restaurante={restaurante} sub={subRestaurante} />
        <div style={{ margin: '16px 0 14px' }}>
          <div style={{ fontSize: 21, fontWeight: 800, color: C.ink, letterSpacing: '-0.02em', lineHeight: 1.2 }}>{titular}</div>
          {subtitulo && <div style={{ fontSize: 13, color: C.stone, marginTop: 4, lineHeight: 1.4 }}>{subtitulo}</div>}
        </div>
        <Progreso pasos={stepLabels} actual={currentStep} />
      </div>

      {/* Mapa NATIVO del reparto (estilo Uber/Glovo): restaurante + repartidor
          en vivo + tu casa, todo dentro de la app, sin iframe ni URL externa. */}
      {enCamino && esDelivery && (
        <div style={{ marginBottom: 12 }}>
          <MapaReparto pedido={pedido} />
        </div>
      )}

      {avisoReparto}

      {pedido.estado === 'listo' && esPickup && (
        <Aviso icon={Store} bg={C.sageSoft} color={C.sage2}
          titulo="Pasa a recogerlo"
          texto={restaurante?.direccion || restaurante?.nombre || 'En el restaurante'}
          accion={urlComoLlegar
            ? <BotonPeque icon={Navigation} onClick={() => abrirUrl(urlComoLlegar)}>Cómo llegar</BotonPeque>
            : null} />
      )}

      <SocioBanner socio={socio} />
      <Detalles pedido={pedido} items={items} restaurante={restaurante} esPickup={esPickup} />
      <LlamarRestaurante restaurante={restaurante} />
    </div>
  )
}
