import { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { Capacitor } from '@capacitor/core'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import { useCart } from '../context/CartContext'
import { crearPagoStripe, listarTarjetas, pagarConTarjetaGuardada, TARJETAS_GUARDADAS_HABILITADO } from '../lib/stripe'
import { sendPush } from '../lib/webPush'
import { estaAbierto } from '../lib/horario'
import { getCurrentPosition } from '../lib/geolocation'
import { CreditCard, Lock, X, ArrowLeft, Check, Navigation, MapPin, Trash2 } from 'lucide-react'
import AddressInput from '../components/AddressInput'
import { FoodIcon } from '../lib/food'
import { tieneNumeroCasa, componerDireccion, direccionCorta, direccionDeNominatim } from '../lib/direccion'
import { normalizarTelefono, telefonoValido, MSG_TELEFONO_INVALIDO } from '../lib/telefono'
import { registrarEventoPago, nuevaSesionPago, codigoErrorStripe } from '../lib/eventosPago'
import { ahorroOfertas } from '../lib/oferta'

const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY)

/* ─── Estilos reutilizables ──────────────────────────────── */
// Paleta directa (cream/terracotta/sage)
const C = {
  cream: '#F7F3EC', cream2: '#EFE9DD', paper: '#FBF8F2',
  ink: '#1A1815', ink2: '#2B2823', stone: '#6B6356',
  terracotta: '#C5562C', terracotta2: '#A8451F', terracottaSoft: '#F1D9CC',
  burnt: '#E4671F', burntText: '#A85018', burntGlaze: 'linear-gradient(180deg,#FDE8D6 0%,#F7CFB2 100%)',
  sage: '#8B9D7A', sage2: '#6F8460', sageSoft: '#DDE3D3',
  warning: '#C99551', warningSoft: '#F0E1C8',
  danger: '#B5564A', dangerSoft: '#F1D0CB',
  border: '#E8E1D3',
}
const SH = {
  sm: '0 1px 2px rgba(26,24,21,0.06)',
  glossy: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 4px 10px rgba(0,0,0,0.18)',
}
const fmt = (n) => `${(n || 0).toFixed(2).replace('.', ',')} €`

const S = {
  label: { fontSize: 11, fontWeight: 700, color: C.stone, letterSpacing: '0.04em', textTransform: 'uppercase', marginBottom: 8 },
  selBtn: (active) => ({
    flex: 1, padding: '12px 0', borderRadius: 12,
    border: active ? `1.5px solid ${C.burnt}` : `1px solid ${C.border}`,
    background: active ? C.burntGlaze : C.paper,
    fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
    color: active ? C.burntText : C.ink,
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    transition: 'all 0.15s ease',
  }),
  input: {
    width: '100%', padding: '11px 14px', borderRadius: 10,
    border: `1px solid ${C.border}`, background: '#fff',
    fontSize: 14, color: C.ink, fontFamily: 'inherit', outline: 'none',
    boxSizing: 'border-box',
  },
}

/* ─── FormularioPago ─────────────────────────────────────── */
// Cada paso deja rastro en eventos_pago (lib/eventosPago.js): sin eso, un pago que
// "no hacía nada" era imposible de explicar después.
function FormularioPago({ clientSecret, total, pedido, onSuccess, onCancel }) {
  const stripe = useStripe()
  const elements = useElements()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  // El formulario de Stripe tarda en pintarse. Hasta que avisa de que está listo
  // el botón se ve GRIS y lo dice: antes se veía naranja y entero y, pulsado, no
  // hacía nada (un `return` mudo). Así fallaban los primeros intentos.
  const [listo, setListo] = useState(false)
  const listoRef = useRef(false)
  const errorCargaRef = useRef(false)
  const [errorCarga, setErrorCarga] = useState(null)
  const [lento, setLento] = useState(false)
  const [metodo, setMetodo] = useState(null)
  const sesion = useRef(nuevaSesionPago())
  const evento = (etapa, datos = {}) =>
    registrarEventoPago(etapa, { pedido, sesion: sesion.current, importe: total, metodo, ...datos })

  useEffect(() => {
    evento('formulario_abierto')
    // Si a los 20 s sigue sin pintarse, se avisa (y queda apuntado).
    const t = setTimeout(() => {
      if (!listoRef.current && !errorCargaRef.current) { setLento(true); evento('formulario_no_carga', { mensaje: 'Sin cargar a los 20 s' }) }
    }, 20000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const puedePagar = !!stripe && !!elements && listo && !errorCarga

  const handlePagar = async () => {
    if (loading) return
    if (!puedePagar) {
      evento('pagar_sin_stripe', { mensaje: errorCarga || (listo ? 'stripe/elements sin cargar' : 'formulario sin cargar') })
      setError(errorCarga
        ? 'El formulario de pago no se ha cargado. Vuelve al carrito e inténtalo de nuevo.'
        : 'El formulario de pago todavía se está cargando. Espera un momento.')
      return
    }
    setLoading(true); setError(null)
    evento('pulsa_pagar')
    // Stripe devuelve {error} cuando el pago falla, pero un fallo de integración
    // llega como promesa RECHAZADA: sin este try el botón se quedaba en
    // "Procesando pago..." para siempre y sin rastro. La rama de éxito va fuera a
    // propósito: una excepción tras un cobro bueno no debe reactivar el botón.
    let submitError = null, stripeError = null, paymentIntent = null
    try {
      ({ error: submitError } = await elements.submit())
      if (!submitError) {
        ({ error: stripeError, paymentIntent } = await stripe.confirmPayment({
          elements,
          clientSecret,
          redirect: 'if_required',
        }))
      }
    } catch (e) {
      evento('error_pago', { codigo_error: 'excepcion/' + (e?.name || 'Error'), mensaje: e?.message })
      setError('No se pudo procesar el pago. Inténtalo de nuevo.')
      setLoading(false)
      return
    }
    if (submitError) {
      evento('error_datos', { codigo_error: codigoErrorStripe(submitError), mensaje: submitError.message })
      setError(submitError.message || 'Completa los datos del método de pago')
      setLoading(false)
      return
    }
    if (stripeError) {
      evento('error_pago', {
        codigo_error: codigoErrorStripe(stripeError),
        mensaje: stripeError.message,
        metodo: stripeError.payment_method?.type || metodo,
      })
      setError(stripeError.message || 'Error al procesar el pago')
      setLoading(false)
    } else if (paymentIntent && paymentIntent.status === 'succeeded') {
      evento('pago_ok')
      onSuccess(paymentIntent.id)
    } else {
      evento('estado_inesperado', { codigo_error: paymentIntent?.status || 'sin_payment_intent' })
      setError('El pago no se pudo completar')
      setLoading(false)
    }
  }

  return (
    <div style={{ animation: 'fadeIn 0.3s ease' }}>
      <button onClick={onCancel} style={{
        display: 'flex', alignItems: 'center', gap: 6,
        background: 'none', border: 'none', color: 'var(--c-text)',
        fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
        marginBottom: 20, padding: 0,
      }}>
        <ArrowLeft size={16} strokeWidth={2.5} /> Volver al carrito
      </button>

      <div style={{ marginBottom: 16 }}>
        <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--c-text)', marginBottom: 4 }}>Elige cómo pagar</div>
        <div style={{ fontSize: 12, color: 'var(--c-muted)' }}>Tarjeta, Bizum, Apple Pay o Google Pay</div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <PaymentElement
          options={{
            layout: { type: 'accordion', defaultCollapsed: false, radios: 'always', spacedAccordionItems: true },
            wallets: { applePay: 'auto', googlePay: 'auto' },
          }}
          // setError(null): antes de estar listo el único error posible es el de
          // "todavía se está cargando", que ya no es verdad.
          onReady={() => { listoRef.current = true; setListo(true); setLento(false); setError(null); evento('formulario_listo') }}
          onLoadError={(e) => {
            errorCargaRef.current = true
            const msg = e?.error?.message || 'No se ha podido cargar'
            setErrorCarga(msg)
            evento('formulario_no_carga', { codigo_error: codigoErrorStripe(e?.error), mensaje: msg })
          }}
          onChange={(e) => { if (e?.value?.type) setMetodo(e.value.type) }}
        />
        {!listo && !errorCarga && (
          <div style={{ fontSize: 12, color: 'var(--c-muted)', textAlign: 'center', padding: '14px 0' }}>
            {lento ? 'El formulario de pago está tardando. Comprueba tu conexión…' : 'Cargando las formas de pago…'}
          </div>
        )}
        {errorCarga && (
          <div style={{
            background: 'rgba(239,68,68,0.1)', color: 'var(--c-danger)',
            fontSize: 12, padding: '10px 14px', borderRadius: 10, fontWeight: 600, lineHeight: 1.4,
          }}>
            No se ha podido cargar el formulario de pago. Revisa tu conexión, vuelve al carrito e inténtalo de nuevo.
          </div>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 20, justifyContent: 'center' }}>
        <Lock size={12} strokeWidth={2} color="var(--c-muted)" />
        <span style={{ fontSize: 11, color: 'var(--c-muted)' }}>Pago seguro con cifrado SSL</span>
      </div>

      {error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)', color: 'var(--c-danger)',
          fontSize: 12, padding: '10px 14px', borderRadius: 10,
          marginBottom: 14, textAlign: 'center', fontWeight: 600,
        }}>{error}</div>
      )}

      {/* Sin `disabled`: pulsarlo antes de tiempo explica qué pasa (y queda
          apuntado) en vez de no hacer nada. El aspecto sí dice que aún no vale. */}
      <button onClick={handlePagar} aria-disabled={loading || !puedePagar} style={{
        width: '100%', padding: '16px 0', borderRadius: 12, border: 'none',
        background: loading || !puedePagar ? '#E8E1D3' : 'var(--c-btn-gradient)',
        color: loading || !puedePagar ? '#6B6356' : '#fff',
        fontSize: 15, fontWeight: 700, cursor: loading || !puedePagar ? 'default' : 'pointer',
        fontFamily: 'inherit', letterSpacing: '0.01em',
      }}>
        {loading ? 'Procesando pago...' : !puedePagar && !errorCarga ? 'Cargando el pago…' : `Pagar ${fmt(total)}`}
      </button>
    </div>
  )
}

/* ─── Número de la casa ──────────────────────────────────── */
// Sale debajo de la dirección cuando a esta le falta el número (ver
// lib/direccion.js). Sin número no se puede pedir a domicilio; la casa que de
// verdad no tiene número se marca como tal y se explica cómo encontrarla.
function CamposNumeroCasa({ numero, setNumero, piso, setPiso, sinNumero, setSinNumero, indicacion, setIndicacion, numeroNoValido }) {
  return (
    <div style={{ marginTop: 8, padding: 12, borderRadius: 12, background: '#FFF6EF', border: '1px solid #F3C9A8' }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, color: C.ink, marginBottom: 2 }}>¿Qué número es tu casa?</div>
      <div style={{ fontSize: 11, color: C.stone, marginBottom: 10, lineHeight: 1.4 }}>
        Sin él, el repartidor llega a tu calle pero no sabe a qué puerta llamar.
      </div>
      {sinNumero ? (
        <input
          value={indicacion}
          onChange={e => setIndicacion(e.target.value.slice(0, 80))}
          placeholder="¿Cómo la encuentra? Ej.: casa blanca, portón verde *"
          style={S.input}
        />
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <input
            value={numero}
            onChange={e => setNumero(e.target.value.slice(0, 10))}
            placeholder="Número *"
            style={{ ...S.input, flex: '0 0 36%' }}
          />
          <input
            value={piso}
            onChange={e => setPiso(e.target.value.slice(0, 30))}
            placeholder="Piso, puerta (opcional)"
            style={{ ...S.input, flex: 1, minWidth: 0 }}
          />
        </div>
      )}
      {!sinNumero && numeroNoValido && (
        <div style={{ fontSize: 11, color: C.danger, marginTop: 6, lineHeight: 1.4 }}>
          Escribe solo el número del portal (ej.: 12 o 12B). Si tu casa solo tiene punto kilométrico, marca «Mi casa no tiene número» y explícalo.
        </div>
      )}
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: 12, color: C.ink, cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={sinNumero}
          onChange={e => setSinNumero(e.target.checked)}
          style={{ width: 16, height: 16, accentColor: C.burnt, margin: 0 }}
        />
        Mi casa no tiene número
      </label>
    </div>
  )
}

const brandIcon = { visa: '💳', mastercard: '💳', amex: '💳' }

// B2: edad máxima (min) de una fila 'pendiente_pago' para poder reusarla. Tiene que ir
// POR DEBAJO de auto_cancelar_min (10): los relojes del servidor cuentan desde
// created_at, así que reusar una fila vieja haría nacer el pedido pagado ya "caducado"
// para auto-cancelar-pedidos-no-aceptados (cancelación + reembolso al minuto) y lo
// acercaría a la guadaña de los 20 min de recuperar-pagos-huerfanos.
const REUSO_MAX_MIN = 8

function ResLine({ label, value, tone }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, padding: '3px 0' }}>
      <span style={{ color: C.stone }}>{label}</span>
      <span style={{
        color: tone === 'sage' ? C.sage2 : C.ink,
        fontWeight: 600,
      }}>{value}</span>
    </div>
  )
}

export default function Carrito({ onPedidoCreado, canal = 'pido', open: openProp, setOpen: setOpenProp, onRequireLogin, socioData = null }) {
  const { user, perfil, updatePerfil } = useAuth()
  const { carrito, addItem, removeItem, updateCantidad, clearCart, propina, setPropina, metodoPago, setMetodoPago, modoEntrega, setModoEntrega, entregaManual, elegirEntrega, totalItems, subtotal, envio, total, calcularEnvio, envioLoading, envioError, distanciaKm, origenPedido, setEnvio } = useCart()
  const [tarifaEnvioFija, setTarifaEnvioFija] = useState(null)
  const [pedidoMinimo, setPedidoMinimo] = useState(0)
  const [openInternal, setOpenInternal] = useState(false)
  const open = openProp !== undefined ? openProp : openInternal
  const setOpen = setOpenProp || setOpenInternal
  const [loading, setLoading] = useState(false)
  const [pasoTarjeta, setPasoTarjeta] = useState(false)
  const [clientSecret, setClientSecret] = useState(null)
  const [codigoPedido, setCodigoPedido] = useState(null)
  const [tarjetasGuardadas, setTarjetasGuardadas] = useState([])
  const [tarjetaSel, setTarjetaSel] = useState(null)
  const [loadingCards, setLoadingCards] = useState(false)
  const [pedidoPendiente, setPedidoPendiente] = useState(null)
  const isPaying = useRef(false)
  const pagoEnviado = useRef(false)
  // B2 (16 ago 2026): "firma" del carrito con la que se creó `pedidoPendiente`.
  // Si al reintentar el pago la firma no ha cambiado, se REUSA esa fila y su
  // código en vez de fabricar otra (una sesión de compra = un solo pedido en BD).
  const firmaPendiente = useRef(null)
  const [restCerrado, setRestCerrado] = useState(false)
  const [restCerradoMsg, setRestCerradoMsg] = useState('')
  const [promoActiva, setPromoActiva] = useState(null)
  // TODAS las promociones vigentes del restaurante con su estado, para enseñarlas
  // en el carrito. Antes solo se veía una, y la de "producto gratis" desaparecía en
  // cuanto se llegaba al mínimo si el producto no estaba ya en el carrito: el
  // cliente nunca se enteraba de que podía llevárselo.
  const [promosLista, setPromosLista] = useState([])
  const [descuento, setDescuento] = useState(0)
  // Pidoo Creadores. `cuponSel` es solo la INTENCIÓN del cliente: el descuento
  // de verdad lo fija el servidor en el BEFORE INSERT de `pedidos`, con la misma
  // fórmula que alimenta esta lista. Cupón y promo compiten y gana el mayor; si
  // gana la promo, el servidor suelta el cupón y NO se consume.
  const [cupones, setCupones] = useState([])
  const [cuponSel, setCuponSel] = useState(null)
  // El premio se marca SOLO, que es lo que la app le promete al cliente en la
  // tarjeta del cupón ("Se aplica solo al pagar") y en el aviso que recibe al
  // ganarlo. Antes había que tocarlo: quien no viera el bloque "Tus premios"
  // pagaba el precio entero con el cupón sin gastar.
  //
  // Esta bandera es "el cliente lo ha quitado a mano". Sin ella, desmarcarlo no
  // serviría de nada: al cambiar una cantidad el efecto se vuelve a disparar y
  // lo marcaría otra vez. Va en `useRef` y no en estado para no provocar una
  // consulta de más al servidor cada vez que lo quita.
  const cuponRechazado = useRef(false)
  const descuentoCupon = Number(cuponSel?.descuento || 0)
  // Compiten y gana el mayor: EXACTAMENTE lo que hace   // en el servidor. Si aquí y allí no se calculara igual, el cliente vería un
  // precio y pagaría otro.
  const cuponGana = descuentoCupon > descuento
  const descuentoEfectivo = cuponGana ? descuentoCupon : descuento
  // Lo que se ahorra con productos en oferta. Solo se ENSEÑA: ya va dentro del
  // precio de cada línea, así que no se resta del total (lib/oferta.js).
  const ahorroOferta = ahorroOfertas(carrito)
  // Regalo por cantidad ("2 pizzas = refresco gratis"). Va aparte del descuento
  // porque NO descuenta nada: el regalo entra como línea a 0 €. Ver el bloque
  // que lo calcula, más abajo.
  const [regalo, setRegalo] = useState(null)
  const [notas, setNotas] = useState('')
  // Teléfono de contacto del cliente. Si el perfil ya tiene teléfono se usa ese; si no,
  // se pide aquí (obligatorio) y se guarda en el perfil + en el pedido para que el
  // socio/rider pueda llamar al cliente. Resuelve el bug "no aparece el teléfono".
  const [telefonoInput, setTelefonoInput] = useState('')
  // El del perfil manda si es válido; si no (o no hay), el que se escribe aquí.
  const telContacto = telefonoValido(perfil?.telefono) ? perfil.telefono : telefonoInput
  // Número de la casa cuando la dirección no lo trae (ver CamposNumeroCasa).
  const [numCasa, setNumCasa] = useState('')
  const [pisoCasa, setPisoCasa] = useState('')
  const [sinNumCasa, setSinNumCasa] = useState(false)
  const [indicacionCasa, setIndicacionCasa] = useState('')
  // El cliente con cuenta pulsó "Cambiar" en "Entregar en".
  const [cambiarDir, setCambiarDir] = useState(false)
  // Al cerrar el carrito, el "Cambiar" a medias no se queda abierto para la próxima.
  useEffect(() => { if (!open) setCambiarDir(false) }, [open])
  const tieneDireccion = () => !!(perfil?.latitud && perfil?.longitud && perfil?.direccion)
  // Optimista: arranca en false (no mostrar aviso) hasta que perfil cargue
  // y confirme. Si arrancase en true cuando perfil aun es null, mostraria
  // el aviso "Anade tu direccion" durante el render inicial aunque el usuario
  // si tenga direccion guardada — bug que solo se "arreglaba" saliendo y
  // volviendo a la pagina.
  const [sinDireccion, setSinDireccion] = useState(false)
  const [fueraDeRadio, setFueraDeRadio] = useState(false)
  const [errorMsg, setErrorMsg] = useState(null)
  const [mostrarAddDir, setMostrarAddDir] = useState(false)
  const [nuevaDir, setNuevaDir] = useState('')
  const [geoLoading, setGeoLoading] = useState(false)
  const [dirMsg, setDirMsg] = useState(null)
  const [tieneDelivery, setTieneDelivery] = useState(true)
  const establecimientoCarritoId = carrito.length > 0 ? carrito[0].establecimiento_id : null
  // deliveryDisponible = tiene_delivery del establecimiento Y, si venimos del
  // marketplace de un socio, que ESE socio (= rider) esté online. El flag global
  // del establecimiento es compartido entre socios y no decide por-socio.
  const socioOnline = socioData ? !!socioData.rider_online : true
  const deliveryDisponible = tieneDelivery && socioOnline

  // Posición del restaurante: solo para sesgar el buscador de direcciones hacia
  // su zona. Consulta aparte a propósito: si fallara, no puede tumbar la de
  // tiene_delivery/pedido mínimo de abajo.
  const [restPos, setRestPos] = useState(null)
  const estIdCarrito = carrito[0]?.establecimiento_id
  useEffect(() => {
    if (!open || !estIdCarrito) return
    let cancel = false
    supabase.from('establecimientos').select('latitud, longitud').eq('id', estIdCarrito).maybeSingle()
      .then(({ data }) => {
        if (cancel) return
        const lat = Number(data?.latitud), lng = Number(data?.longitud)
        setRestPos(Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null)
      })
    return () => { cancel = true }
  }, [open, estIdCarrito])

  // Comprobar tiene_delivery + tarifa fija. Reactiva cuando el cron actualiza
  // tiene_delivery (Realtime sobre la fila concreta del establecimiento).
  useEffect(() => {
    if (!open || carrito.length === 0) return
    const estId = carrito[0].establecimiento_id
    let cancel = false
    function refetch() {
      supabase.from('establecimientos').select('tiene_delivery, tarifa_envio_fija, plan_pro, pedido_minimo').eq('id', estId).single()
        .then(({ data }) => {
          if (cancel) return
          setPedidoMinimo(Number(data?.pedido_minimo) || 0)
          const td = data?.tiene_delivery ?? true
          setTieneDelivery(td)
          if (!td) setModoEntrega('recogida')
          if (origenPedido === 'tienda_publica' && data?.tarifa_envio_fija != null) {
            setTarifaEnvioFija(Number(data.tarifa_envio_fija))
          } else {
            setTarifaEnvioFija(null)
          }
        })
    }
    refetch()
    const ch = supabase
      .channel(`carrito-est-${estId}`)
      .on('postgres_changes', {
        event: 'UPDATE', schema: 'public', table: 'establecimientos',
        filter: `id=eq.${estId}`,
      }, () => refetch())
      .subscribe()
    return () => { cancel = true; try { supabase.removeChannel(ch) } catch (_) {} }
  }, [open, carrito.length > 0 ? carrito[0]?.establecimiento_id : null, origenPedido])

  // Forzar recogida si se pierde el reparto mientras el carrito esta abierto
  // (socio se desconecto, restaurante quito delivery, o socio del marketplace offline).
  useEffect(() => {
    if (!deliveryDisponible && modoEntrega === 'delivery') {
      setModoEntrega('recogida')
    }
  }, [deliveryDisponible, modoEntrega])

  // Revertir a delivery si el reparto vuelve a estar disponible y el usuario NO
  // eligio recogida manualmente. Sin esto, el carrito quedaba ATRAPADO en recogida
  // tras un rato con el socio offline (recogida era un latch de una sola via),
  // aunque el socio se reconectara — provocando pedidos en recogida no deseados.
  useEffect(() => {
    if (deliveryDisponible && modoEntrega === 'recogida' && !entregaManual) {
      setModoEntrega('delivery')
    }
  }, [deliveryDisponible, modoEntrega, entregaManual])

  // Sincronizar sinDireccion con el perfil real cada vez que cambian sus campos
  // de direccion. Independiente de si el modal esta abierto, asi cuando el
  // perfil termina de cargar (AuthContext lo carga async tras login) el flag
  // se actualiza correctamente y NO aparece el aviso falso "Anade tu direccion"
  // mientras perfil aun era null.
  useEffect(() => {
    if (!perfil) return // perfil no cargado todavia → no decidir
    setSinDireccion(!tieneDireccion())
  }, [perfil?.latitud, perfil?.longitud, perfil?.direccion])

  useEffect(() => {
    if (!open || carrito.length === 0) return
    let cancelled = false
    const run = () => {
      const estId = carrito[0].establecimiento_id
      supabase.from('establecimientos').select('activo, horario, nombre').eq('id', estId).single()
        .then(({ data }) => {
          if (cancelled || !data) return
          const estado = estaAbierto(data)
          setRestCerrado(!estado.abierto)
          setRestCerradoMsg(
            estado.razon === 'sin_horario'
              ? `${data.nombre} no tiene horario configurado y no acepta pedidos en este momento.`
              : estado.proximaApertura
                ? `${data.nombre} está cerrado. ${estado.proximaApertura}.`
                : `${data.nombre} está cerrado ahora mismo.`
          )
        })
      supabase.from('promociones_visibles').select('*').eq('establecimiento_id', estId).eq('activa', true)
        .or('fecha_fin.is.null,fecha_fin.gt.' + new Date().toISOString())
        .then(async ({ data: promosTodas }) => {
          if (cancelled) return
          // Solo las que valen YA y en este canal (fecha_inicio y solo_origenes no
          // se miraban: una promo programada para mañana descontaba hoy).
          let socioMkt = null
          try { socioMkt = sessionStorage.getItem('pidoo_socio_id') } catch { /* sin storage */ }
          const origenActual = socioMkt ? 'marketplace_socio' : (origenPedido || 'pido')
          const ahora = Date.now()
          const promos = (promosTodas || []).filter(p =>
            (!p.fecha_inicio || new Date(p.fecha_inicio).getTime() <= ahora) &&
            (!Array.isArray(p.solo_origenes) || p.solo_origenes.length === 0 || p.solo_origenes.includes(origenActual)))
          // ── Regalo por cantidad ────────────────────────────────────────────
          // Quien REGALA de verdad es el servidor: el trigger trg_zz_regalo_por_cantidad
          // mete la línea a 0 € al crear el pedido, en cualquier canal. Esto de aquí NO
          // regala, solo lo ENSEÑA antes de pagar — hasta ahora el cliente pagaba sin
          // saber que se lo llevaba y el refresco le aparecía después, ya en el pedido.
          // Por eso el cálculo replica el del trigger: unidades del carrito cuya
          // CATEGORÍA está en condicion_categoria_ids, contra condicion_cantidad.
          // No toca el total ni `descuento`: el regalo vale 0.
          const promosRegalo = promos.filter(p =>
            p.tipo === 'regalo_por_cantidad' && p.producto_id &&
            Array.isArray(p.condicion_categoria_ids) && p.condicion_categoria_ids.length > 0)
          const estadoRegalo = {}
          if (promosRegalo.length === 0) {
            setRegalo(null)
          } else {
            // El carrito guarda nombres, no categorías: hay que preguntarlas.
            const ids = [...new Set(carrito.map(i => i.producto_id).filter(Boolean))]
            const { data: prods } = await supabase.from('productos').select('id, categoria_id').in('id', ids)
            if (cancelled) return
            const catDe = new Map((prods || []).map(p => [p.id, p.categoria_id]))
            for (const pr of promosRegalo) {
              const unidades = carrito.reduce((n, i) =>
                pr.condicion_categoria_ids.includes(catDe.get(i.producto_id)) ? n + i.cantidad : n, 0)
              const objetivo = pr.condicion_cantidad || 2
              estadoRegalo[pr.id] = {
                nombre: pr.producto_nombre || 'Regalo',
                titulo: pr.titulo,
                cumplido: unidades >= objetivo,
                faltan: Math.max(0, objetivo - unidades),
              }
            }
            // El desglose enseña el primero que se cumple (o el primero, si ninguno).
            setRegalo(Object.values(estadoRegalo).find(r => r.cumplido) || Object.values(estadoRegalo)[0])
          }

          // Descuento: se aplica UNA, la que más descuenta (igual que hasta ahora).
          const enCarrito = (pid) => carrito.find(i => i.producto_id === pid)
          const descuentoDe = (p) => {
            if (p.tipo === 'descuento_porcentaje') return subtotal * (p.valor / 100)
            if (p.tipo === 'descuento_fijo') return Number(p.valor) || 0
            if (p.tipo === '2x1') {
              const it = enCarrito(p.producto_id)
              return it && it.cantidad >= 2 ? it.precio_unitario * Math.floor(it.cantidad / 2) : 0
            }
            if (p.tipo === 'producto_gratis') {
              const it = enCarrito(p.producto_id)
              return it ? it.precio_unitario : 0
            }
            return 0
          }
          const llegaMinimo = (p) => subtotal + 0.0001 >= (Number(p.minimo_compra) || 0)
          let mejor = null, mejorDesc = 0
          for (const p of promos.filter(llegaMinimo)) {
            const d = descuentoDe(p)
            if (d > mejorDesc) { mejor = p; mejorDesc = d }
          }
          setPromoActiva(mejor); setDescuento(Math.round(mejorDesc * 100) / 100)

          // La lista que ve el cliente: todas, cada una con lo que le falta.
          setPromosLista(promos.map(p => {
            const base = { id: p.id, titulo: p.titulo || 'Promoción' }
            if (p.tipo === 'regalo_por_cantidad') {
              const r = estadoRegalo[p.id]
              if (!r) return { ...base, ok: false, texto: p.descripcion || '' }
              return r.cumplido
                ? { ...base, ok: true, texto: `Te llevas ${r.nombre} gratis` }
                : { ...base, ok: false, texto: `Te falta${r.faltan === 1 ? '' : 'n'} ${r.faltan} para llevarte ${r.nombre} gratis` }
            }
            // Oferta: no descuenta aquí, el descuento ya va en el precio de cada
            // producto (lib/oferta.js). Solo se dice cuánto se está ahorrando.
            if (p.tipo === 'oferta') {
              const ids = Array.isArray(p.condicion_producto_ids) ? p.condicion_producto_ids : []
              const ahorroPromo = ahorroOfertas(ids.length ? carrito.filter(i => ids.includes(i.producto_id)) : carrito)
              return ahorroPromo > 0
                ? { ...base, ok: true, texto: `Aplicada: −${fmt(ahorroPromo)}` }
                : { ...base, ok: false, texto: p.descripcion || (p.valor ? `−${p.valor} % en los productos de la oferta` : '') }
            }
            if (!llegaMinimo(p)) {
              const falta = (Number(p.minimo_compra) || 0) - subtotal
              return { ...base, ok: false, texto: `Te faltan ${fmt(falta)} (pedido mínimo ${fmt(p.minimo_compra)})` }
            }
            if (p.id === mejor?.id) return { ...base, ok: true, texto: `Aplicada: −${fmt(mejorDesc)}` }
            if (p.tipo === 'producto_gratis' && !enCarrito(p.producto_id)) {
              return { ...base, ok: false, texto: `Añade ${p.producto_nombre || 'el producto'} al carrito: te sale gratis`, anadir: p.producto_id }
            }
            if (p.tipo === '2x1' && !(enCarrito(p.producto_id)?.cantidad >= 2)) {
              return { ...base, ok: false, texto: `Pide 2 de ${p.producto_nombre || 'este producto'} y paga 1` }
            }
            // Vale, pero otra descuenta más: no se suman.
            return { ...base, ok: false, texto: 'No se suma: se aplica la promoción que más te descuenta' }
          }))
        })
    }
    run()
    return () => { cancelled = true }
  }, [open, carrito, subtotal, origenPedido])

  useEffect(() => {
    if (open && carrito.length > 0 && modoEntrega === 'delivery') {
      const lat = perfil?.latitud, lng = perfil?.longitud
      const hayDir = !!(lat && lng && perfil?.direccion)
      // `sinDireccion` es un concepto de usuario CON CUENTA: mira la dirección
      // guardada en su perfil. Sin cuenta no hay perfil que mirar, así que esto
      // daba `true` siempre y dejaba al invitado en un callejón sin salida: el
      // botón de pedir muerto ("Añade tu dirección para pedir") y, debajo, el
      // bloque rojo de dirección del usuario registrado — cuyos dos caminos
      // (GPS y buscador) llaman a updatePerfil, que sin sesión lanza y no
      // guarda nada. El invitado tiene su propio campo de dirección arriba y su
      // propia validación en guestValido(); ese es el que manda.
      setSinDireccion(user ? !hayDir : false); setFueraDeRadio(false)
      // Si es tienda pública y hay tarifa fija, saltar calcularEnvio
      if (tarifaEnvioFija != null) {
        if (typeof setEnvio === 'function') setEnvio(tarifaEnvioFija)
        return
      }
      if (hayDir) calcularEnvio(lat, lng).catch(err => { if (err?.fuera_de_radio) setFueraDeRadio(true) })
    }
  }, [open, modoEntrega, carrito.length, perfil?.latitud, perfil?.longitud, perfil?.direccion, tarifaEnvioFija])

  useEffect(() => {
    // Tarjetas guardadas deshabilitadas (backend no implementado). No llamar
    // a listarTarjetas para no mostrar un flujo que siempre devuelve [].
    if (!TARJETAS_GUARDADAS_HABILITADO) return
    if (open && user?.id && metodoPago === 'tarjeta') {
      setLoadingCards(true)
      listarTarjetas(user.id).then(cards => {
        setTarjetasGuardadas(cards)
        if (cards.length > 0) setTarjetaSel(cards[0].id)
        setLoadingCards(false)
      }).catch(() => setLoadingCards(false))
    }
  }, [open, metodoPago])

  // Cargar configuración del restaurante: métodos de pago aceptados + flag de registro.
  // Por defecto los 3 activos hasta que llegue la respuesta.
  const [restConfig, setRestConfig] = useState({
    acepta_efectivo: true,
    acepta_tarjeta_online: true,
    acepta_datafono: false,
    exige_registro_cliente: false,
  })
  // Hasta que no sabemos qué quiere el restaurante no se decide si se puede
  // pedir sin cuenta: si no, al abrir el carrito parpadearía el formulario de
  // invitado en un restaurante que sí exige registro.
  const [restConfigLista, setRestConfigLista] = useState(false)
  useEffect(() => {
    if (!open || carrito.length === 0) return
    const estId = carrito[0].establecimiento_id
    if (!estId) return
    let cancel = false
    setRestConfigLista(false)
    ;(async () => {
      const { data } = await supabase
        .from('establecimientos')
        .select('acepta_efectivo, acepta_tarjeta_online, acepta_datafono, exige_registro_cliente')
        .eq('id', estId)
        .maybeSingle()
      if (cancel) return
      if (data) {
        setRestConfig({
          acepta_efectivo: data.acepta_efectivo ?? true,
          acepta_tarjeta_online: data.acepta_tarjeta_online ?? true,
          acepta_datafono: data.acepta_datafono ?? false,
          exige_registro_cliente: data.exige_registro_cliente ?? false,
        })
      }
      // Si la lectura falla se sigue con los valores por defecto: el servidor
      // vuelve a comprobarlo (PD112), así que no se cuela nada.
      setRestConfigLista(true)
    })()
    return () => { cancel = true }
  }, [open, carrito[0]?.establecimiento_id])

  // Métodos disponibles según config del restaurante:
  //  · tarjeta  → Stripe en el checkout. Solo seleccionable con cuenta: el
  //               flujo necesita cuenta para el SCA 3DS y para los reembolsos.
  //               Al invitado el botón SÍ se le enseña (ver tarjetaConCuenta),
  //               pero tocarla avisa de que necesita cuenta en vez de activarla.
  //  · datáfono → tarjeta en mano, con el TPV del repartidor o del local.
  //  · efectivo → en mano al entregar o al recoger.
  const metodosDisponibles = useMemo(() => {
    const list = []
    if (restConfig.acepta_tarjeta_online && user) list.push({ id: 'tarjeta',  label: 'Tarjeta',  icon: 'card' })
    if (restConfig.acepta_datafono)               list.push({ id: 'datafono', label: 'Datáfono', icon: 'card' })
    if (restConfig.acepta_efectivo)               list.push({ id: 'efectivo', label: 'Efectivo', icon: null })
    return list
  }, [restConfig, user])

  // Si el método actual ya no está activo, cambiar al primero disponible
  useEffect(() => {
    if (metodosDisponibles.length === 0) return
    const stillValid = metodosDisponibles.some(m => m.id === metodoPago)
    if (!stillValid) setMetodoPago(metodosDisponibles[0].id)
  }, [metodosDisponibles, metodoPago, setMetodoPago])

  // Al abrir el carrito, pre-seleccionar el método de pago PREFERIDO del perfil
  // (Perfil → Método de pago) si está disponible en este restaurante. Se aplica
  // una sola vez por apertura; el usuario puede cambiarlo para este pedido.
  const prefMetodoAplicadaRef = useRef(false)
  useEffect(() => {
    if (!open) { prefMetodoAplicadaRef.current = false; return }
    if (prefMetodoAplicadaRef.current) return
    if (metodosDisponibles.length === 0) return
    const pref = perfil?.metodo_pago_preferido
    if (!pref) { prefMetodoAplicadaRef.current = true; return }
    if (metodosDisponibles.some(m => m.id === pref)) {
      setMetodoPago(pref)
      prefMetodoAplicadaRef.current = true
    }
  }, [open, metodosDisponibles, perfil?.metodo_pago_preferido, setMetodoPago])

  // Pedir SIN CUENTA. Solo en la tienda pública del restaurante abierta en el
  // navegador (el enlace del flyer y el QR): ahí crear cuenta es la fricción que
  // tira la venta. Dentro de la app instalada se sigue pidiendo cuenta.
  // El pedido no entra por la RLS normal sino por el RPC `crear_pedido_invitado`,
  // que vuelve a comprobar TODO en servidor — esto de aquí solo decide qué se
  // enseña. Sin cuenta no hay Stripe: el invitado paga en efectivo o datáfono.
  const guestPermitido = (
    !user &&
    !Capacitor.isNativePlatform() &&
    origenPedido === 'tienda_publica' &&
    restConfigLista &&
    !restConfig.exige_registro_cliente
  )
  // El invitado ve el botón de Tarjeta aunque no pueda usarla sin cuenta: si se
  // oculta, ni se entera de que la opción existe. Al tocarlo no se selecciona
  // nada — sale el aviso con el acceso al login (el carrito se conserva).
  const tarjetaConCuenta = guestPermitido && restConfig.acepta_tarjeta_online
  const [avisoTarjetaInvitado, setAvisoTarjetaInvitado] = useState(false)
  useEffect(() => { if (!open || user) setAvisoTarjetaInvitado(false) }, [open, user])
  const [guestNombre, setGuestNombre] = useState('')
  const [guestTelefono, setGuestTelefono] = useState('')
  const [guestEmail, setGuestEmail] = useState('')
  const [guestDireccion, setGuestDireccion] = useState('')
  const [guestLat, setGuestLat] = useState(null)
  const [guestLng, setGuestLng] = useState(null)
  // Persist guest data en localStorage para no perderla entre recargas
  useEffect(() => {
    if (!guestPermitido) return
    try {
      const raw = localStorage.getItem('pidoo_guest_data')
      if (raw) {
        const d = JSON.parse(raw)
        if (d.nombre && !guestNombre) setGuestNombre(d.nombre)
        if (d.telefono && !guestTelefono) setGuestTelefono(d.telefono)
        if (d.email && !guestEmail) setGuestEmail(d.email)
        if (d.direccion && !guestDireccion) setGuestDireccion(d.direccion)
        if (d.lat && !guestLat) setGuestLat(d.lat)
        if (d.lng && !guestLng) setGuestLng(d.lng)
      }
    } catch (_) {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guestPermitido])
  useEffect(() => {
    if (!guestPermitido) return
    try {
      localStorage.setItem('pidoo_guest_data', JSON.stringify({
        nombre: guestNombre, telefono: guestTelefono, email: guestEmail,
        direccion: guestDireccion, lat: guestLat, lng: guestLng,
      }))
    } catch (_) {}
  }, [guestPermitido, guestNombre, guestTelefono, guestEmail, guestDireccion, guestLat, guestLng])

  // ── Envío del INVITADO ───────────────────────────────────────────────────
  // El cálculo del envío colgaba solo de perfil.latitud/longitud, que sin cuenta
  // no existen: el invitado veía "Envío 0,00 €" y el restaurante regalaba el
  // reparto. Además nadie comprobaba el radio hasta que el pedido ya estaba en
  // el servidor. La dirección del invitado vive en guestLat/guestLng, así que se
  // recalcula en cuanto la fija desde las sugerencias.
  // (Va DESPUÉS de declarar guestLat/guestLng a propósito: citarlas en el efecto
  // de más arriba las leería antes de su inicialización y tumbaría el carrito.)
  useEffect(() => {
    if (!open || carrito.length === 0) return
    if (modoEntrega !== 'delivery') return
    if (user || !guestPermitido) return
    if (guestLat == null || guestLng == null) return
    if (tarifaEnvioFija != null) {
      if (typeof setEnvio === 'function') setEnvio(tarifaEnvioFija)
      return
    }
    setFueraDeRadio(false)
    calcularEnvio(guestLat, guestLng).catch(err => { if (err?.fuera_de_radio) setFueraDeRadio(true) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, carrito.length, modoEntrega, user, guestPermitido, guestLat, guestLng, tarifaEnvioFija])

  // Cupones de Pidoo Creadores que valen en este carrito. El importe del
  // descuento lo calcula el SERVIDOR con la misma función que usa el trigger al
  // cobrar (`creadores_valor_cupon`), no se replica aquí: si las dos cuentas no
  // dieran lo mismo, el cliente vería un precio y pagaría otro.
  //
  // ⚠️ ESTE HOOK TIENE QUE ESTAR AQUÍ, ANTES DEL `return null` DE ABAJO.
  // Estuvo colocado más abajo y tumbó el carrito en producción con React #300
  // ("se han renderizado menos hooks de los esperados"): con el carrito vacío el
  // componente sale por ese return y el hook no se ejecuta; al añadir el primer
  // producto aparecía un hook de más y React abortaba el árbol entero.
  useEffect(() => {
    let vivo = true
    const estId = carrito[0]?.establecimiento_id
    if (!user || !estId || subtotal <= 0) {
      setCupones([]); setCuponSel(null); cuponRechazado.current = false; return
    }
    supabase.rpc('creadores_cupones_para_carrito', {
      p_establecimiento_id: estId,
      p_subtotal: subtotal,
      p_coste_envio: modoEntrega === 'recogida' ? 0 : envio,
      p_modo_entrega: modoEntrega,
    }).then(({ data }) => {
      if (!vivo) return
      const lista = data || []
      setCupones(lista)

      // El que más descuente en ESTE pedido. A igualdad, el que caduque antes,
      // para que no se quede ninguno sin usar por el camino.
      const mejor = lista.slice().sort((a, b) =>
        Number(b.descuento) - Number(a.descuento) ||
        String(a.caduca_at || '').localeCompare(String(b.caduca_at || ''))
      )[0] || null

      setCuponSel(prev => {
        // El elegido sigue en la lista: se refresca su importe, que cambia con
        // el carrito.
        if (prev) return lista.find(c => c.id === prev.id) || mejor
        // Lo quitó a mano: se respeta y no se vuelve a poner.
        if (cuponRechazado.current) return null
        return mejor
      })
    })
    return () => { vivo = false }
  }, [user, carrito, subtotal, envio, modoEntrega])

  // ── Número de la casa ──────────────────────────────────────────────────
  // Se mira la dirección con la que se va a pedir: la del perfil con cuenta, la
  // que escribió el invitado sin ella. Si no lleva número, el pedido sale con la
  // dirección COMPUESTA ("Calle X 12, 2º B, …"); con cuenta, además, se guarda en
  // el perfil al pedir para no volver a preguntarlo.
  // ⚠️ El efecto tiene que ir ANTES del `return null` de abajo (ver el de cupones).
  const dirBase = (user ? perfil?.direccion : guestDireccion) || ''
  const faltaNumero = modoEntrega === 'delivery' && !!dirBase.trim() && !tieneNumeroCasa(dirBase)
  // El número se valida con el MISMO detector con el que se relee la dirección
  // guardada: si se aceptara "km 23" o "12345" y luego tieneNumeroCasa no lo
  // reconociera, se volvería a pedir en cada pedido y el perfil acumularía el
  // número repetido ("…, km 23, km 23, …").
  const numeroValido = !!numCasa.trim() && tieneNumeroCasa(componerDireccion(dirBase, { numero: numCasa }))
  const numeroNoValido = /\d/.test(numCasa) && !numeroValido
  const numeroCompleto = !faltaNumero || (sinNumCasa ? indicacionCasa.trim().length >= 3 : numeroValido)
  const dirEntregaFinal = !faltaNumero
    ? dirBase
    : numeroCompleto
      ? componerDireccion(dirBase, { numero: numCasa, piso: pisoCasa, sinNumero: sinNumCasa, indicacion: indicacionCasa })
      : null
  // Otra dirección, otro número: no arrastrar el de la anterior.
  useEffect(() => {
    setNumCasa(''); setPisoCasa(''); setSinNumCasa(false); setIndicacionCasa('')
  }, [dirBase])

  function guestValido() {
    if (!guestPermitido) return true
    if (!guestNombre.trim() || guestNombre.trim().length < 2) return false
    if (!telefonoValido(guestTelefono)) return false
    if (modoEntrega === 'delivery' && (!guestDireccion.trim() || guestLat == null || guestLng == null)) return false
    if (modoEntrega === 'delivery' && !numeroCompleto) return false
    return true
  }

  if (totalItems === 0) return null

  // "Añadir" de una promo de producto gratis: mete ese producto (precio de carta;
  // la promo lo descuenta). Si ya no está disponible, se dice.
  async function anadirProductoPromo(productoId) {
    const { data: p } = await supabase.from('productos')
      .select('id, nombre, precio, imagen_url, disponible').eq('id', productoId).maybeSingle()
    if (!p || p.disponible === false) {
      setErrorMsg('Ese producto no está disponible ahora mismo.')
      return
    }
    addItem({
      producto_id: p.id, nombre: p.nombre, imagen_url: p.imagen_url || null,
      tamano: null, extras: [], precio_unitario: Number(p.precio) || 0, cantidad: 1,
      establecimiento_id: carrito[0]?.establecimiento_id,
      establecimiento_nombre: carrito[0]?.establecimiento_nombre || '',
      coste_envio: 0,
    })
  }

  // Guarda la dirección elegida en "Mis direcciones" SIN duplicarla: con "Cambiar"
  // en el carrito cada búsqueda metía una fila nueva aunque ya existiera. Se da por
  // la misma si coincide el texto o si está a menos de ~30 m (el texto cambia en
  // cuanto se le compone el número de la casa). Best-effort: si falla, se sigue.
  async function guardarEnMisDirecciones({ direccion, lat, lng, etiqueta }) {
    if (!user?.id || !direccion) return
    try {
      const { data: existentes } = await supabase.from('direcciones_usuario')
        .select('id, direccion, latitud, longitud').eq('usuario_id', user.id)
      const lista = existentes || []
      const norm = (s) => String(s || '').trim().toLowerCase()
      const repetida = lista.some(d => norm(d.direccion) === norm(direccion)
        || (Math.abs(Number(d.latitud) - lat) < 0.0003 && Math.abs(Number(d.longitud) - lng) < 0.0003))
      if (repetida) return
      const { error: errDir } = await supabase.from('direcciones_usuario').insert({
        usuario_id: user.id, etiqueta, direccion, latitud: lat, longitud: lng, principal: lista.length === 0,
      })
      if (errDir) console.error('[Carrito] direcciones_usuario', errDir)
    } catch (e) { console.error('[Carrito] direcciones_usuario', e) }
  }

  async function generarCodigo() {
    try { const { data } = await supabase.functions.invoke('generar_codigo_pedido', { body: {} }); if (data?.codigo) return data.codigo } catch (e) { console.error('[Carrito] generar_codigo_pedido', e) }
    const n = Date.now() % 100000
    return `PD-${n.toString().padStart(5, '0')}`
  }

  // `codigoForzado`: solo para el caso edge de crearPedidoYFinalizar (el pago ya
  // salió con ese código dentro del PaymentIntent). Todo lo demás genera código
  // nuevo SIEMPRE: desde que `codigoPedido` sobrevive al "Volver al carrito"
  // (B2), heredarlo aquí pondría el código de una fila vieja en una fila nueva.
  async function insertarPedidoEnBD(estado, codigoForzado = null) {
    if (carrito.length === 0) { setErrorMsg('El carrito está vacío'); return null }
    // Validación dirección: usuario logueado o guest
    const tieneDireccionLogueado = !!(perfil?.latitud && perfil?.longitud && perfil?.direccion)
    const tieneDireccionGuest = !!(guestDireccion && guestLat != null && guestLng != null)
    if (modoEntrega === 'delivery' && !tieneDireccionLogueado && !tieneDireccionGuest) {
      if (user) {
        setSinDireccion(true); setMostrarAddDir(true)
      }
      setErrorMsg('Añade una direccion de entrega antes de confirmar el pedido')
      return null
    }
    if (modoEntrega === 'delivery' && !dirEntregaFinal) {
      setErrorMsg('Añade el número de tu casa para que el repartidor sepa a qué puerta llamar.')
      return null
    }
    const codigo = codigoForzado || await generarCodigo()
    setCodigoPedido(codigo)
    const totalFinal = Math.max(0, total - descuentoEfectivo)

    // Resolver datos de entrega y cliente (logueado o guest)
    let dirEntrega = null
    let latEntrega = null
    let lngEntrega = null
    if (modoEntrega === 'delivery') {
      // dirEntregaFinal = la dirección con el número de la casa ya metido.
      if (user && tieneDireccionLogueado) {
        dirEntrega = dirEntregaFinal
        latEntrega = perfil.latitud
        lngEntrega = perfil.longitud
      } else if (guestPermitido && tieneDireccionGuest) {
        dirEntrega = dirEntregaFinal
        latEntrega = guestLat
        lngEntrega = guestLng
      }
    }

    let socioIdTracking = null
    try {
      const raw = typeof window !== 'undefined' ? sessionStorage.getItem('pidoo_socio_id') : null
      if (raw) socioIdTracking = raw
    } catch (_) {}
    // Marketplace del socio: solo si hay pidoo_socio_id (lo setea TiendaSocio en
    // /s/:slug; /app y /:slug lo limpian). En ese caso el pedido va atado a ESE
    // socio: origen_pedido='marketplace_socio' → el dispatcher lo asigna solo a ese
    // socio y la factura le acredita la comision (incluso en recogida). Si no es
    // marketplace, socio_id=null y el dispatcher elige al socio mas cercano.
    const esMarketplaceSocio = !!socioIdTracking

    const insertPayload = {
      codigo, usuario_id: user?.id || null, establecimiento_id: carrito[0].establecimiento_id,
      canal, socio_id: esMarketplaceSocio ? socioIdTracking : null, estado, metodo_pago: metodoPago, modo_entrega: modoEntrega,
      stripe_payment_id: null, subtotal, coste_envio: envio, propina, total: totalFinal,
      descuento: descuentoEfectivo > 0 ? descuentoEfectivo : null,
      promo_titulo: cuponGana ? cuponSel.descripcion : (descuento > 0 && promoActiva ? promoActiva.titulo : null), notas,
      lat_entrega: latEntrega,
      lng_entrega: lngEntrega,
      direccion_entrega: dirEntrega,
      origen_pedido: esMarketplaceSocio ? 'marketplace_socio' : (origenPedido || 'pido'),
      // Solo la referencia: el importe lo calcula y lo impone el servidor.
      cupon_creador_id: cuponSel?.id || null,
      // Snapshot del teléfono de contacto EN el pedido → el socio lo lee sin tocar la RLS de usuarios.
      cliente_telefono: normalizarTelefono(telContacto) || (telContacto || '').trim() || null,
    }
    // Líneas del pedido (el pedido_id se añade después, cuando existe)
    const lineas = carrito.map(item => {
      let extrasFlat = null
      if (item.extras && item.extras.length > 0) {
        if (typeof item.extras[0] === 'object' && item.extras[0] !== null && 'opciones' in item.extras[0]) {
          extrasFlat = item.extras.flatMap(g =>
            (g.opciones || []).map(o => o.precio > 0 ? `${o.nombre} (+${o.precio.toFixed(2)}€)` : o.nombre)
          )
        } else {
          extrasFlat = item.extras
        }
      }
      return {
        producto_id: item.producto_id, nombre_producto: item.nombre,
        tamano: item.tamano, extras: extrasFlat,
        precio_unitario: item.precio_unitario, cantidad: item.cantidad,
        notas: item.notas || null,
      }
    })

    // ── Sin cuenta: una sola llamada al RPC, que crea pedido + líneas ───────
    // No pasa por la RLS de `pedidos` (que exige usuario_id = auth.uid()); el
    // RPC revalida el restaurante, el método de pago, y RECALCULA subtotal y
    // descuento en servidor, así que da igual lo que mande este navegador.
    if (!user && guestPermitido) {
      const { data: creado, error: rpcError } = await supabase.rpc('crear_pedido_invitado', {
        p_pedido: {
          ...insertPayload,
          guest_nombre: guestNombre.trim(),
          guest_telefono: normalizarTelefono(guestTelefono) || guestTelefono.trim(),
          guest_email: guestEmail.trim() || null,
        },
        p_items: lineas,
      })
      if (rpcError) throw new Error(rpcError.message || 'No se ha podido crear el pedido')
      if (!creado?.id) throw new Error('No se ha podido crear el pedido')
      // Guardado para poder seguirlo sin cuenta (código + token)
      try {
        const previos = JSON.parse(localStorage.getItem('pidoo_guest_pedidos') || '[]')
        localStorage.setItem('pidoo_guest_pedidos', JSON.stringify(
          [{ codigo: creado.codigo, token: creado.tracking_token, fecha: Date.now() }, ...previos].slice(0, 10)
        ))
      } catch (_) {}
      return creado
    }

    const { data: pedido, error: pedidoError } = await supabase.from('pedidos').insert(insertPayload).select().single()
    if (pedidoError) throw pedidoError
    const items = lineas.map(l => ({ ...l, pedido_id: pedido.id }))
    const { error: itemsError } = await supabase.from('pedido_items').insert(items)
    if (itemsError) throw itemsError
    return pedido
  }

  async function confirmarPago(pedido, stripePaymentId) {
    // El pago YA está cobrado: este update es lo que hace visible el pedido al
    // restaurante (filtra estado='nuevo'). Si falla y no se avisa, el cliente
    // paga y el pedido queda invisible en 'pendiente_pago'.
    const marcarNuevo = () => supabase.from('pedidos')
      .update({ estado: 'nuevo', stripe_payment_id: stripePaymentId })
      .eq('id', pedido.id)
      .select('id')
    let { data: filas, error } = await marcarNuevo()
    if (error || !filas?.length) {
      ({ data: filas, error } = await marcarNuevo())
    }
    if (error || !filas?.length) {
      setErrorMsg(`El pago se procesó correctamente pero hubo un problema al registrar el pedido. Contacta con soporte indicando el código: ${pedido.codigo}`)
      setPasoTarjeta(false); setClientSecret(null)
      isPaying.current = false; pagoEnviado.current = false
      return
    }
    finalizarPedido(pedido)
  }

  // B2 (16 ago 2026): la "firma" de la compra. Si NADA de esto cambia entre dos
  // intentos de pago con tarjeta, el pedido 'pendiente_pago' anterior sigue
  // representando fielmente la compra y se reusa (misma fila, mismo código y —
  // por la Idempotency-Key de crear_pago_stripe v30 — el MISMO PaymentIntent).
  // Cualquier cambio (producto, importes, entrega, dirección, teléfono, notas,
  // cupón, socio) invalida la fila anterior y fuerza una nueva.
  function firmaCarritoActual() {
    let socioMkt = null
    try { socioMkt = (typeof window !== 'undefined' && sessionStorage.getItem('pidoo_socio_id')) || null } catch (_) {}
    return JSON.stringify({
      items: carrito.map(i => [i.producto_id, i.cantidad, i.tamano, i.extras, i.precio_unitario, i.notas || null]),
      subtotal, envio, propina,
      total: Math.max(0, total - descuentoEfectivo),
      modo: modoEntrega,
      dir: modoEntrega === 'delivery'
        ? [dirEntregaFinal || null, perfil?.latitud ?? guestLat ?? null, perfil?.longitud ?? guestLng ?? null]
        : null,
      notas: notas || '',
      cupon: cuponSel?.id || null,
      socio: socioMkt,
      tel: normalizarTelefono(telContacto) || (telContacto || '').trim() || null,
    })
  }

  // B1 (16 ago 2026): descarta en el servidor la fila 'pendiente_pago' de un
  // intento de pago que ya no vale, y cancela su PaymentIntent en Stripe. Va por
  // edge function porque `pedidos_guard_update` solo le deja al cliente la
  // transición pendiente_pago→nuevo. Best-effort: si falla, devuelve null y el
  // cron de 20 min sigue haciendo de red de seguridad, como siempre.
  // Respuestas que importan: { ya_pagado: true } = el intento anterior SÍ se
  // cobró (lo rescató el webhook) — NO hay que cobrar ni crear otro pedido;
  // { procesando: true } = el banco aún no ha contestado — no tocar nada.
  async function descartarPendiente(pedido) {
    if (!pedido?.id) return null
    try {
      const { data, error } = await supabase.functions.invoke('descartar-pago-pendiente', {
        body: { pedido_id: pedido.id },
      })
      if (error) { console.warn('[Carrito] descartar-pago-pendiente', error); return null }
      return data
    } catch (e) {
      console.warn('[Carrito] descartar-pago-pendiente', e)
      return null
    }
  }

  function finalizarPedido(pedido) {
    clearCart(); setOpen(false); setPasoTarjeta(false); setClientSecret(null); setCodigoPedido(null)
    setPedidoPendiente(null); firmaPendiente.current = null
    setDescuento(0); setPromoActiva(null); setCuponSel(null); setNotas('')
    cuponRechazado.current = false
    setSinDireccion(false); setRestCerrado(false); setErrorMsg(null)
    sendPush({
      targetType: 'restaurante', targetId: pedido.establecimiento_id,
      // El importe sale del PEDIDO, no del carrito en pantalla: en los caminos
      // ya_pagado el carrito vigente puede ser otro distinto del pedido que se
      // está confirmando, y el restaurante vería un importe que no es.
      title: 'Nuevo pedido', body: `Pedido ${pedido.codigo} - ${(Number(pedido?.total) || Math.max(0, total - descuentoEfectivo)).toFixed(2)} €`,
      data: { pedido_id: pedido.id },
    })
    onPedidoCreado(pedido)
  }

  // Crea pedido con estado 'nuevo' + stripe_payment_id, luego finaliza.
  // Reusa `codigoPedido` a propósito: es el código que viaja en el PaymentIntent.
  async function crearPedidoYFinalizar(stripePaymentId) {
    const pedido = await insertarPedidoEnBD('nuevo', codigoPedido)
    if (!pedido) return
    if (stripePaymentId) {
      // El pedido ya es visible ('nuevo'); si falla el guardado del payment id,
      // reintenta una vez y sigue (no bloquea al cliente, pero queda avisado en consola).
      let { error } = await supabase.from('pedidos').update({ stripe_payment_id: stripePaymentId }).eq('id', pedido.id)
      if (error) {
        ({ error } = await supabase.from('pedidos').update({ stripe_payment_id: stripePaymentId }).eq('id', pedido.id))
        if (error) console.warn('[Carrito] no se pudo guardar stripe_payment_id', error)
      }
    }
    finalizarPedido(pedido)
  }

  async function iniciarPago() {
    if (isPaying.current) return
    // ⚠️ EL PESTILLO SE ECHA AQUÍ, EN LA PRIMERA LÍNEA, Y NO 87 LÍNEAS MÁS ABAJO.
    //
    // El 13 ago 2026 una clienta generó CINCO pedidos idénticos en 839 ms. El
    // pestillo se leía aquí pero no se cerraba hasta después de todas las
    // comprobaciones de red de abajo — entre ellas `check-socio-availability-now`,
    // que solo corre en pedidos a domicilio y tarda un par de segundos. Durante
    // ese rato el botón seguía naranja, pulsable y con el mismo texto. Cualquiera
    // vuelve a pulsar. Ya había pasado el 22 jun con 4 pedidos en 0,03 s.
    //
    // `setLoading(true)` va aquí por lo mismo: es lo que pone el botón en
    // "Procesando…" y lo deshabilita en el acto. Un pestillo que no se ve se
    // sigue percibiendo como "no ha hecho nada".
    //
    // ⚠️⚠️ Y POR ESO EL `try` EMPIEZA AQUÍ Y NO EN EL PAGO. Debajo hay SIETE
    // `return` tempranos (cerrado, mínimo, sin sesión, invitado inválido, sin
    // teléfono, sin dirección, sin repartidores). Si se cierra el pestillo sin
    // que esas salidas pasen por el `finally`, se queda echado PARA SIEMPRE: el
    // cliente rellena el teléfono, vuelve a pulsar y ya no puede pedir hasta
    // recargar la página. Sería peor que el bug original.
    isPaying.current = true
    pagoEnviado.current = false
    setLoading(true)
    setErrorMsg(null)
    // La fila de tarjeta que este intento está usando (reusada o recién creada).
    // Variable local a propósito: el `catch` la necesita y el estado de React
    // (pedidoPendiente) es una foto vieja dentro de esta misma llamada.
    let pedidoEnCurso = null

    try {
      // Blindaje: nunca crear un pedido a un restaurante cerrado, aunque el botón
      // se haya quedado habilitado (carrera de carga o carrito persistido en localStorage).
      if (restCerrado) {
        setErrorMsg('Este restaurante está cerrado ahora mismo. No se pueden hacer pedidos.')
        return
      }
      // Cambiando la dirección: la vieja ya no se ve, no se pide a ella.
      if (cambiandoDirUsuario) {
        setErrorMsg('Elige tu nueva dirección de la lista, o pulsa Cancelar para dejar la de antes.')
        return
      }
      // Blindaje pedido mínimo (por si el botón quedó habilitado por una carrera de carga).
      if (bajoMinimo) {
        setErrorMsg(`El pedido mínimo de este restaurante es ${fmt(pedidoMinimo)}. Te faltan ${fmt(faltaMinimo)}.`)
        return
      }
      // Sin cuenta solo se sigue si este restaurante lo permite y estamos en su
      // tienda pública; si no, a iniciar sesión.
      if (!user && !guestPermitido) {
        onRequireLogin?.()
        return
      }
      if (!user) {
        if (!guestValido()) {
          setErrorMsg(guestTelefono.trim() && !telefonoValido(guestTelefono)
            ? MSG_TELEFONO_INVALIDO
            : modoEntrega === 'delivery'
              ? (guestLat != null && !numeroCompleto
                  ? 'Añade el número de tu casa para que el repartidor sepa a qué puerta llamar.'
                  : 'Completa tu nombre, tu teléfono y la dirección de entrega.')
              : 'Completa tu nombre y tu teléfono.')
          return
        }
      } else {
        // Teléfono de contacto obligatorio y VÁLIDO: el socio/rider debe poder llamar
        // al cliente. Antes valía cualquier cosa con 6 cifras.
        if (!telefonoValido(telContacto)) {
          setErrorMsg((telContacto || '').trim()
            ? MSG_TELEFONO_INVALIDO
            : 'Añade un teléfono de contacto para que el repartidor pueda llamarte si hay algún problema.')
          return
        }
        if (!telefonoValido(perfil?.telefono)) {
          try { await updatePerfil({ telefono: normalizarTelefono(telContacto) }) } catch (_) {}
        }
      }
      if (user && modoEntrega === 'delivery' && !(perfil?.latitud && perfil?.longitud && perfil?.direccion)) {
        setSinDireccion(true); setMostrarAddDir(true); return
      }
      // Número de la casa: sin él no sale ningún pedido a domicilio. Con cuenta se
      // guarda en el perfil (y en su dirección guardada) para no volver a pedirlo.
      // Si guardarlo falla, el pedido sale igual: lleva la dirección compuesta.
      if (modoEntrega === 'delivery' && faltaNumero) {
        if (!numeroCompleto) {
          setErrorMsg('Añade el número de tu casa para que el repartidor sepa a qué puerta llamar.')
          return
        }
        if (user) {
          try {
            await updatePerfil({ direccion: dirEntregaFinal })
            await supabase.from('direcciones_usuario').update({ direccion: dirEntregaFinal })
              .eq('usuario_id', user.id).eq('direccion', dirBase)
          } catch (e) { console.warn('[Carrito] no se pudo guardar el número de la casa en el perfil', e) }
        }
      }
      // Revalidar rider del socio antes de iniciar el pago
      try {
        const socioIdCheck = typeof window !== 'undefined' ? sessionStorage.getItem('pidoo_socio_id') : null
        const socioSlugCheck = typeof window !== 'undefined' ? sessionStorage.getItem('pidoo_socio_slug') : null
        if (socioIdCheck && socioSlugCheck && modoEntrega === 'delivery') {
          const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || 'https://rmrbxrabngdmpgpfmjbo.supabase.co'
          const res = await fetch(`${SUPABASE_URL}/functions/v1/get-socio-marketplace?slug=${encodeURIComponent(socioSlugCheck)}&live=1`)
          if (res.ok) {
            const data = await res.json()
            if (data?.socio?.rider_online === false) {
              setErrorMsg('Este repartidor ya no está disponible. El pedido no puede completarse en este momento. Puedes pedir directamente desde Pidoo.')
              return
            }
          }
        }
      } catch (e) {
        console.warn('[Carrito] revalidación rider socio falló', e)
      }

      // Verificacion en tiempo real del estado propio del socio: el socio del
      // establecimiento tiene riders online ahora mismo. Bloquea el pago si no.
      if (modoEntrega === 'delivery' && carrito[0]?.establecimiento_id) {
        try {
          // Contexto MARKETPLACE del socio: si el pedido sale de /s/<slug>, hay que preguntar
          // por ESE socio y por su fuente 'marketplace' (check v11). Sin esto, la edge evaluaba
          // acepta_app de TODOS los socios del restaurante: un socio que hubiera pausado este
          // restaurante o apagado su marketplace dejaba pagar al cliente un pedido que el
          // dispatcher no podía asignar → no_rider → cancelación + reembolso.
          const socioIdMkt = typeof window !== 'undefined' ? sessionStorage.getItem('pidoo_socio_id') : null
          const { data: avail, error: availErr } = await supabase.functions.invoke(
            'check-socio-availability-now',
            {
              body: socioIdMkt
                ? { establecimiento_id: carrito[0].establecimiento_id, socio_id: socioIdMkt, fuente: 'marketplace' }
                : { establecimiento_id: carrito[0].establecimiento_id, fuente: 'app' },
            },
          )
          if (!availErr && avail && avail.disponible === false) {
            setErrorMsg('No hay repartidores disponibles en este momento. Vuelve a intentarlo en unos minutos o elige Recogida.')
            return
          }
        } catch (e) {
          console.warn('[Carrito] check-socio-availability-now falló', e)
          // Si la edge falla, dejamos que siga (no queremos bloquear pagos por
          // un fallo transitorio — el dispatcher (create-shipday-order) ya
          // manejará el caso 'no rider' al aceptar el restaurante).
        }
      }
      const totalConDescuento = Math.max(0, total - descuentoEfectivo)
      if (metodoPago === 'tarjeta') {
        if (tarjetaSel && tarjetasGuardadas.length > 0) {
          // Tarjeta guardada: cobrar primero, crear pedido DESPUÉS.
          // (Hoy es código muerto: crear_pago_stripe devuelve cards:[] y
          // 'pay_saved' está sin implementar.)
          // Código SIEMPRE nuevo: con B2, `codigoPedido` sobrevive entre
          // intentos apuntando a la fila pendiente — heredarlo aquí cobraría
          // contra esa fila y el insert posterior chocaría con unique(codigo).
          const codigo = await generarCodigo()
          setCodigoPedido(codigo)
          const result = await pagarConTarjetaGuardada({
            paymentMethodId: tarjetaSel, amount: totalConDescuento,
            pedidoCodigo: codigo, customerEmail: user?.email, userId: user?.id,
          })
          if (result.status === 'succeeded') {
            pagoEnviado.current = true
            await crearPedidoYFinalizar(result.paymentIntentId)
            return
          }
        }

        // Tarjeta nueva: pedido como 'pendiente_pago' (el panel restaurante
        // filtra solo 'nuevo' asi que NO lo ve), pedir clientSecret y mostrar
        // formulario. crear_pago_stripe exige que el pedido exista en BD para
        // validar total/propietario/radio. Al confirmarse el pago, onSuccess
        // llama a confirmarPago() → 'nuevo' + stripe_payment_id.
        //
        // B2: si esta misma sesión ya dejó un 'pendiente_pago' con la MISMA
        // firma de carrito, se reusa esa fila (y su PaymentIntent, por la
        // Idempotency-Key) en vez de fabricar un cadáver nuevo por reintento.
        const firma = firmaCarritoActual()
        let pedidoTmp = null
        if (pedidoPendiente && firmaPendiente.current === firma) {
          const { data: vivo } = await supabase.from('pedidos')
            .select('id, estado, created_at').eq('id', pedidoPendiente.id).maybeSingle()
          // Solo se reusa una fila JOVEN (< REUSO_MAX_MIN): los relojes del
          // servidor (auto-cancelador a los 10 min, cron de huérfanos a los 20)
          // cuentan desde created_at y el reuso no los resetea. Una fila vieja
          // se trata como cadáver: descarte + fila nueva con reloj fresco.
          const edadMin = vivo?.created_at
            ? (Date.now() - new Date(vivo.created_at).getTime()) / 60000
            : Infinity
          if (vivo?.estado === 'pendiente_pago' && edadMin < REUSO_MAX_MIN) {
            pedidoTmp = pedidoPendiente
          } else if (vivo?.estado && !['cancelado', 'fallido', 'rechazado', 'pendiente_pago'].includes(vivo.estado)) {
            // El intento anterior SÍ llegó a cobrarse (lo rescató el webhook
            // stripe-webhook-pagos). Cobrar otra vez sería un doble cobro: se
            // da por completado ese pedido y punto.
            finalizarPedido(pedidoPendiente)
            return
          }
        }
        if (pedidoTmp) {
          // El reuso se salta el INSERT y con él el candado PD101 del trigger
          // (restaurante cerrado), y `restCerrado` puede estar rancio si el
          // modal lleva abierto desde antes del cierre. Se relee la verdad:
          // si el restaurante cerró entre el primer intento y este, se
          // descarta la fila y NO se cobra una cena que nadie va a cocinar.
          const { data: est } = await supabase.from('establecimientos')
            .select('activo').eq('id', carrito[0].establecimiento_id).maybeSingle()
          if (est && est.activo === false) {
            descartarPendiente(pedidoTmp)
            setPedidoPendiente(null)
            firmaPendiente.current = null
            setRestCerrado(true)
            setErrorMsg('Este restaurante está cerrado ahora mismo. No se pueden hacer pedidos.')
            return
          }
        }
        if (!pedidoTmp) {
          // B1: la fila del intento anterior ya no vale (carrito distinto o la
          // canceló el cron). Se descarta EN EL SERVIDOR antes de crear la
          // nueva; si el descarte falla, se sigue igual y el cron de 20 min
          // hace de red de seguridad (PD117 no cuenta filas canceladas ni
          // 'pendiente_pago', así que nada de esto bloquea el pedido nuevo).
          const cadaver = pedidoPendiente
          if (cadaver) {
            const res = await descartarPendiente(cadaver)
            if (res?.ya_pagado) {
              // El pago de aquel intento SÍ entró. La edge v2 ya promocionó la
              // fila a 'nuevo'; si no pudo (promovido:false), lo hace la app —
              // pendiente_pago→nuevo es la única transición que el guard le
              // permite al cliente, y confirmarPago ya sabe reintentar y avisar.
              if (res.promovido === false && res.payment_intent) {
                await confirmarPago(cadaver, res.payment_intent)
              } else {
                finalizarPedido(cadaver)
              }
              return
            }
            if (res?.procesando) {
              setErrorMsg('Tu pago anterior todavía se está procesando en el banco. Espera un momento: si se completa, verás tu pedido confirmado sin pagar de nuevo.')
              return
            }
          }
          setPedidoPendiente(null)
          firmaPendiente.current = null
          pedidoTmp = await insertarPedidoEnBD('pendiente_pago')
          // El pestillo y el `loading` los suelta el `finally` de abajo: es el
          // ÚNICO sitio que los toca, para que no haya dos dueños.
          if (!pedidoTmp) return
        }
        pedidoEnCurso = pedidoTmp
        setPedidoPendiente(pedidoTmp)
        firmaPendiente.current = firma
        setCodigoPedido(pedidoTmp.codigo)
        const result = await crearPagoStripe({
          amount: totalConDescuento, pedidoCodigo: pedidoTmp.codigo,
          customerEmail: user?.email, userId: user?.id,
        })
        pagoEnviado.current = true
        setClientSecret(result.clientSecret)
        setPasoTarjeta(true)
        // El pedido pasa a 'nuevo' en onSuccess del FormularioPago
      } else {
        // Efectivo/datáfono: crear pedido directamente como 'nuevo'.
        // B1: si esta sesión dejó un intento de tarjeta a medias, se descarta
        // ANTES en el servidor. Si aquel pago en realidad SÍ entró (rescate del
        // webhook), aquí se corta: crear otro pedido sería cobrarle dos veces
        // la misma cena (patrón PD-7XK7V3 → PD-959EYI del 27 ago).
        const cadaver = pedidoPendiente
        if (cadaver) {
          const res = await descartarPendiente(cadaver)
          if (res?.ya_pagado) {
            // Aquel pago con tarjeta SÍ entró: ese pedido ya está en marcha.
            // La edge v2 promociona la fila; si no pudo, lo remata la app.
            if (res.promovido === false && res.payment_intent) {
              await confirmarPago(cadaver, res.payment_intent)
            } else {
              finalizarPedido(cadaver)
            }
            return
          }
          if (res?.procesando) {
            setErrorMsg('Tu pago con tarjeta anterior todavía se está procesando en el banco. Espera un momento: si se completa, verás tu pedido confirmado sin pagar de nuevo.')
            return
          }
          setPedidoPendiente(null)
          firmaPendiente.current = null
        }
        const pedido = await insertarPedidoEnBD('nuevo')
        // Aquí faltaba `isPaying.current = false` —a diferencia de su gemela de
        // tarjeta— así que un fallo al crear el pedido en efectivo dejaba el
        // pestillo echado y el cliente no podía volver a intentarlo. Lo cubre
        // el `finally`.
        if (!pedido) return
        finalizarPedido(pedido)
      }
    } catch (err) {
      // Con tarjeta queda apuntado: aquí caen los fallos de crear_pago_stripe
      // (fuera de radio, sin repartidor, mínimo…) antes de ver el formulario.
      if (metodoPago === 'tarjeta') {
        registrarEventoPago('crear_pago_error', {
          pedido: pedidoEnCurso, importe: Math.max(0, total - descuentoEfectivo), mensaje: err?.message,
        })
      }
      // Si el pago llegó a Stripe pero falló la creación del pedido en BD
      if (pagoEnviado.current && codigoPedido) {
        setErrorMsg(`El pago se procesó correctamente pero hubo un problema al guardar el pedido. Por favor contacta con soporte con el código: ${codigoPedido}`)
      } else {
        setErrorMsg(err.message || 'Error al procesar el pago')
      }
      setCodigoPedido(null)
      setClientSecret(null)
      // B2: `pedidoPendiente` NO se suelta en un error transitorio — el
      // siguiente intento lo reusa (y antes verifica su estado en BD). Solo se
      // suelta si el servidor dice que esa fila ya no se puede cobrar (p. ej.
      // la canceló el cron de 20 min): reusarla sería un bucle de errores.
      if (/no se puede cobrar/i.test(String(err?.message || ''))) {
        // Matiz del 409: también salta si la fila está VIVA ('nuevo',
        // 'aceptado'…) porque el webhook rescató el pago y el restaurante ya
        // la tiene. Ese cliente YA pagó: darle un error lo empuja a pagar la
        // misma cena dos veces. Se relee la verdad antes de decidir.
        if (pedidoEnCurso) {
          const { data: v } = await supabase.from('pedidos')
            .select('estado').eq('id', pedidoEnCurso.id).maybeSingle()
          if (v?.estado && !['cancelado', 'fallido', 'rechazado', 'pendiente_pago'].includes(v.estado)) {
            finalizarPedido(pedidoEnCurso)
            return
          }
        }
        setPedidoPendiente(null)
        firmaPendiente.current = null
      }
    }
    finally {
      // Solo resetear isPaying si el pago NO fue enviado a Stripe (errores previos)
      if (!pagoEnviado.current) {
        isPaying.current = false
      }
      setLoading(false)
    }
  }

  // Pedido mínimo del restaurante (0 = sin mínimo). Se compara con el subtotal de productos.
  // `+ 0.0001`: el subtotal se suma en coma flotante y 1,90 + 2,80 + 3,30 da
  // 7,999999999999999 → "Te faltan 0,00 €" con el pedido justo en el mínimo. Misma
  // tolerancia que el servidor (PD100 y crear_pago_stripe v37).
  const bajoMinimo = pedidoMinimo > 0 && subtotal + 0.0001 < pedidoMinimo
  const faltaMinimo = Math.max(0, pedidoMinimo - subtotal)
  // Sin cuenta, el botón espera a que estén el nombre, el teléfono y (si es a
  // domicilio) la dirección. Si el invitado NO está permitido el botón sigue
  // vivo: al pulsarlo es cuando se abre el login.
  // Con cuenta: sin teléfono válido o sin número de casa no se pide (el invitado
  // lo tiene dentro de guestValido).
  const faltaTelefonoUsuario = !!user && !telefonoValido(telContacto)
  const faltaNumeroUsuario = !!user && modoEntrega === 'delivery' && !sinDireccion && !numeroCompleto
  // Con "Cambiar" abierto la dirección vieja ya no se ve: pedir en ese momento la
  // mandaba ahí (también mientras el GPS de "Usar mi ubicación" sigue buscando).
  const cambiandoDirUsuario = !!user && cambiarDir && modoEntrega === 'delivery'
  const isDisabled = loading || envioLoading || restCerrado || bajoMinimo
    || ((sinDireccion || fueraDeRadio) && modoEntrega === 'delivery')
    || (!user && guestPermitido && !guestValido())
    || faltaTelefonoUsuario || faltaNumeroUsuario || cambiandoDirUsuario
    // Sin método de pago seleccionable no hay pedido: pasa si el restaurante
    // apaga todos los métodos, o para el invitado cuando solo hay tarjeta
    // (la tarjeta exige cuenta — PD113; el servidor lo re-valida igual).
    || metodosDisponibles.length === 0

  return (
    <>
      {/* ── Modal carrito (renderizado en portal a document.body para escapar stacking contexts) ── */}
      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="modal-overlay"
          style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(15,15,15,0.55)', zIndex: 9999, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
          onClick={() => {
            setOpen(false); setPasoTarjeta(false); setClientSecret(null)
            // B2: `pedidoPendiente` y `codigoPedido` se CONSERVAN a propósito.
            // Si vuelve a intentarlo con el mismo carrito, se reusa la fila (y
            // su PaymentIntent); si cambia algo o pide en efectivo, iniciarPago
            // la descarta en el servidor. Si no vuelve, el cron de 20 min la
            // cancela como siempre.
            // Mismo reset que "Volver al carrito": sin esto, cerrar tocando el
            // fondo durante el paso de tarjeta dejaba isPaying=true para siempre
            // y el botón de pagar quedaba muerto hasta recargar.
            isPaying.current = false; pagoEnviado.current = false
          }}
        >
          <div
            className="modal-sheet"
            onClick={e => e.stopPropagation()}
            style={{
              background: C.cream,
              borderRadius: '20px 20px 0 0',
              padding: '18px 18px 32px',
              width: '100%', maxWidth: 420,
              maxHeight: '88vh', overflowY: 'auto',
              animation: 'slideUp 0.3s ease',
              boxShadow: '0 -8px 32px rgba(15,15,15,0.12)',
            }}
          >
            {/* Handle. Va PEGADO arriba (sticky) con el fondo de la hoja: al bajar,
                el contenido pasaba hasta el mismo borde redondeado y se veía cortado
                (botones partidos). Así siempre queda un margen limpio arriba. */}
            <div style={{
              position: 'sticky', top: -18, zIndex: 5,
              margin: '-18px -18px 6px', padding: '10px 0 12px',
              background: C.cream, borderRadius: '20px 20px 0 0',
            }}>
              <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(0,0,0,0.10)', margin: '0 auto' }} />
            </div>

            {pasoTarjeta && clientSecret ? (
              <Elements stripe={stripePromise} options={{
                clientSecret,
                locale: 'es',
                appearance: {
                  theme: 'stripe',
                  variables: {
                    colorPrimary: '#E4671F',
                    colorBackground: '#FFFFFF',
                    colorText: '#1A1815',
                    colorDanger: '#B5564A',
                    fontFamily: "'Plus Jakarta Sans', sans-serif",
                    borderRadius: '12px',
                  },
                },
              }}>
                <FormularioPago
                  clientSecret={clientSecret}
                  total={Math.max(0, total - descuentoEfectivo)}
                  pedido={pedidoPendiente}
                  onSuccess={async (paymentId) => {
                    // Pago confirmado por Stripe → confirmar el pedido pendiente
                    // (pasarlo de 'pendiente_pago' a 'nuevo' + stripe_payment_id).
                    // Fallback: si por algun motivo no hay pedidoPendiente,
                    // crearlo ahora con estado 'nuevo' (caso edge).
                    try {
                      if (pedidoPendiente) {
                        await confirmarPago(pedidoPendiente, paymentId)
                      } else {
                        await crearPedidoYFinalizar(paymentId)
                      }
                    } catch (err) {
                      // Si el pago fue enviado pero falla la creación del pedido
                      if (codigoPedido) {
                        setErrorMsg(`El pago se procesó correctamente pero hubo un problema al guardar el pedido. Por favor contacta con soporte con el código: ${codigoPedido}`)
                      } else {
                        setErrorMsg(err.message || 'Error al crear el pedido')
                      }
                    } finally {
                      isPaying.current = false
                    }
                  }}
                  onCancel={() => {
                    // SÍ hay pedido en BD ('pendiente_pago', invisible para el
                    // restaurante) y se CONSERVA a propósito (B2): el reintento
                    // con el mismo carrito reusa fila, código y PaymentIntent.
                    // Si cambia el carrito o paga en efectivo, iniciarPago lo
                    // descarta en el servidor (B1); si no vuelve, lo cancela el
                    // cron de 20 min como siempre.
                    setPasoTarjeta(false); setClientSecret(null)
                    isPaying.current = false; pagoEnviado.current = false
                  }}
                />
              </Elements>
            ) : (
              <>
                {/* Header */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <h3 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: C.ink, letterSpacing: '-0.02em' }}>Tu pedido</h3>
                  <button onClick={() => setOpen(false)} style={{
                    width: 34, height: 34, borderRadius: '50%', background: C.cream2,
                    border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <X size={16} strokeWidth={2.4} color={C.stone} />
                  </button>
                </div>

                <div style={{ fontSize: 12, color: C.stone, marginBottom: 18 }}>{carrito[0]?.establecimiento_nombre}</div>

                {/* Items */}
                <div style={{ marginBottom: 18 }}>
                  {/* Cabecera lista: contador + vaciar */}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={S.label}>{totalItems} {totalItems === 1 ? 'artículo' : 'artículos'}</span>
                    <button
                      onClick={clearCart}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        background: 'none', border: 'none', color: C.stone,
                        fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0,
                      }}
                    >
                      <Trash2 size={13} strokeWidth={2} /> Vaciar
                    </button>
                  </div>

                  {carrito.map((item, idx) => {
                    // Extras aplanados a texto con su sobreprecio: "Bacon extra (+1,00 €)"
                    const extrasList = item.extras?.length > 0
                      ? (typeof item.extras[0] === 'object' && item.extras[0] !== null && 'opciones' in item.extras[0]
                          ? item.extras.flatMap(g => (g.opciones || []).map(o => o.precio > 0 ? `${o.nombre} (+${fmt(o.precio)})` : o.nombre))
                          : item.extras)
                      : []
                    return (
                    <div key={idx} style={{
                      display: 'flex', alignItems: 'center', gap: 12,
                      padding: 10, marginBottom: 8,
                      background: C.paper, borderRadius: 16,
                      border: `1px solid ${C.border}`,
                    }}>
                      {/* Miniatura del producto (imagen o icono de comida) */}
                      <div style={{
                        width: 56, height: 56, borderRadius: 12, overflow: 'hidden', flexShrink: 0,
                        background: C.cream2, display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        {item.imagen_url
                          ? <img src={item.imagen_url} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          : <FoodIcon kw={item.nombre} size={56} />}
                      </div>

                      {/* Info */}
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14, color: C.ink, lineHeight: 1.25 }}>{item.nombre}</div>
                        {item.tamano && <div style={{ fontSize: 11, color: C.stone, marginTop: 2 }}>{item.tamano}</div>}
                        {extrasList.length > 0 && (
                          <div style={{ fontSize: 11, color: C.stone, marginTop: 2, lineHeight: 1.4 }}>
                            {extrasList.join(' · ')}
                          </div>
                        )}
                        {item.notas && (
                          <div style={{ fontSize: 12, color: C.ink, marginTop: 3, lineHeight: 1.35, fontStyle: 'italic', wordBreak: 'break-word' }}>
                            «{item.notas}»
                          </div>
                        )}
                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          <span style={{ fontSize: 14, fontWeight: 800, color: C.burnt }}>
                            {fmt(item.precio_unitario * item.cantidad)}
                          </span>
                          {Number(item.precio_antes_unitario) > item.precio_unitario && (
                            <span style={{ fontSize: 11.5, color: C.stone, textDecoration: 'line-through' }}>
                              {fmt(item.precio_antes_unitario * item.cantidad)}
                            </span>
                          )}
                          {item.cantidad > 1 && (
                            <span style={{ fontSize: 11, color: C.stone }}>
                              {fmt(item.precio_unitario)} × {item.cantidad}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Acciones: eliminar + cantidad */}
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 8, flexShrink: 0 }}>
                        <button
                          onClick={() => removeItem(idx)}
                          aria-label="Eliminar"
                          style={{
                            background: 'none', border: 'none', cursor: 'pointer', padding: 2,
                            color: C.stone, display: 'flex',
                          }}
                        >
                          <Trash2 size={16} strokeWidth={2} />
                        </button>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <button
                            onClick={() => updateCantidad(idx, item.cantidad - 1)}
                            aria-label="Restar"
                            style={{
                              width: 26, height: 26, borderRadius: '50%',
                              border: `1px solid ${C.border}`, background: '#fff',
                              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              color: C.ink, fontFamily: 'inherit',
                            }}
                          >−</button>
                          <span style={{ minWidth: 14, textAlign: 'center', fontWeight: 700, fontSize: 14, color: C.ink }}>
                            {item.cantidad}
                          </span>
                          <button
                            onClick={() => updateCantidad(idx, item.cantidad + 1)}
                            aria-label="Sumar"
                            style={{
                              width: 26, height: 26, borderRadius: '50%',
                              border: 'none', background: C.burnt,
                              cursor: 'pointer', color: '#fff', fontFamily: 'inherit',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}
                          >+</button>
                        </div>
                      </div>
                    </div>
                  )})}
                </div>

                {/* Tipo de entrega */}
                <div style={{ marginBottom: 14 }}>
                  <div style={S.label}>Tipo de entrega</div>
                  {!tieneDelivery && (
                    <div style={{ fontSize: 11, color: C.stone, marginBottom: 8 }}>
                      Este restaurante solo ofrece recogida en local
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6 }}>
                    {(deliveryDisponible ? ['delivery', 'recogida'] : ['recogida']).map(m => (
                      <button key={m} onClick={() => elegirEntrega(m)} style={S.selBtn(modoEntrega === m)}>
                        {m === 'delivery' ? 'Delivery' : 'Recogida'}
                      </button>
                    ))}
                  </div>
                  {modoEntrega === 'recogida' && (
                    <div style={{ fontSize: 11, color: C.sage2, fontWeight: 600, marginTop: 6 }}>
                      Sin coste de envío
                    </div>
                  )}
                </div>

                {/* Entregar en — con cuenta. Hasta ahora el carrito no enseñaba a qué
                    dirección iba el pedido: el cliente pedía con la que el GPS guardó
                    al abrir la app, casi siempre sin número de casa, sin verla. */}
                {user && modoEntrega === 'delivery' && !sinDireccion && perfil?.direccion && !cambiarDir && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={S.label}>Entregar en</div>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '10px 12px', borderRadius: 12,
                      background: C.paper, border: `1px solid ${C.border}`,
                    }}>
                      <MapPin size={16} strokeWidth={2} color={C.burnt} style={{ flexShrink: 0 }} />
                      <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: C.ink, lineHeight: 1.35 }}>
                        {direccionCorta(dirEntregaFinal || dirBase)}
                      </div>
                      <button
                        onClick={() => { setCambiarDir(true); setMostrarAddDir(true); setDirMsg(null) }}
                        style={{
                          background: 'none', border: 'none', padding: 0, flexShrink: 0,
                          color: C.burntText, fontSize: 12, fontWeight: 700,
                          cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        Cambiar
                      </button>
                    </div>
                    {faltaNumero && (
                      <CamposNumeroCasa
                        numero={numCasa} setNumero={setNumCasa}
                        piso={pisoCasa} setPiso={setPisoCasa}
                        sinNumero={sinNumCasa} setSinNumero={setSinNumCasa}
                        indicacion={indicacionCasa} setIndicacion={setIndicacionCasa}
                        numeroNoValido={numeroNoValido}
                      />
                    )}
                  </div>
                )}

                {/* Propina */}
                <div style={{ marginBottom: 14 }}>
                  <div style={S.label}>{modoEntrega === 'recogida' ? 'Propina' : 'Propina al rider'}</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {[0, 1, 2, 3].map(p => {
                      const active = propina === p
                      return (
                        <button key={p} onClick={() => setPropina(p)} style={{
                          flex: 1, padding: '10px 0', borderRadius: 10, cursor: 'pointer',
                          border: active ? `1.5px solid ${C.burnt}` : `1px solid ${C.border}`,
                          background: active ? C.burntGlaze : C.paper,
                          color: active ? C.burntText : C.stone,
                          fontFamily: 'inherit', fontWeight: active ? 700 : 600, fontSize: 13,
                        }}>
                          {p === 0 ? '0 €' : `${p} €`}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* Datos del invitado (guest checkout) */}
                {guestPermitido && (
                  <div style={{
                    marginBottom: 14, padding: 14, borderRadius: 14,
                    background: C.paper, border: `1px solid ${C.border}`,
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 13, color: C.ink }}>Tus datos</div>
                        <div style={{ fontSize: 11, color: C.stone, marginTop: 2 }}>
                          Pide sin crear cuenta. Te enviaremos el seguimiento del pedido.
                        </div>
                      </div>
                      <button
                        onClick={() => onRequireLogin?.()}
                        style={{
                          background: 'transparent', border: 'none', padding: 0,
                          color: C.burnt, fontSize: 11, fontWeight: 700,
                          cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap',
                        }}
                      >
                        Iniciar sesión →
                      </button>
                    </div>

                    <input
                      value={guestNombre}
                      onChange={(e) => setGuestNombre(e.target.value)}
                      placeholder="Nombre y apellido *"
                      style={S.input}
                    />
                    <input
                      value={guestTelefono}
                      onChange={(e) => setGuestTelefono(e.target.value)}
                      placeholder="Teléfono *"
                      type="tel"
                      autoComplete="tel"
                      style={{ ...S.input, marginTop: 8 }}
                    />
                    {guestTelefono.replace(/\D/g, '').length >= 9 && !telefonoValido(guestTelefono) && (
                      <div style={{ fontSize: 11, color: C.danger, marginTop: 4 }}>{MSG_TELEFONO_INVALIDO}</div>
                    )}
                    <input
                      value={guestEmail}
                      onChange={(e) => setGuestEmail(e.target.value)}
                      placeholder="Email (opcional, para recibir tracking)"
                      type="email"
                      style={{ ...S.input, marginTop: 8 }}
                    />
                    {modoEntrega === 'delivery' && (
                      <div style={{ marginTop: 8 }}>
                        <AddressInput
                          value={guestDireccion}
                          // Cualquier cambio a mano suelta las coordenadas: si no, se
                          // podía elegir una dirección, editar el texto y pedir con el
                          // texto nuevo y el punto de la vieja. Al elegir sugerencia,
                          // AddressInput llama a onChange y luego a onSelect (que las fija).
                          onChange={(v) => { setGuestDireccion(v); setGuestLat(null); setGuestLng(null) }}
                          onSelect={(addr) => {
                            setGuestDireccion(addr.direccion || addr.formatted || '')
                            setGuestLat(addr.latitud ?? addr.lat ?? null)
                            setGuestLng(addr.longitud ?? addr.lng ?? null)
                          }}
                          placeholder="Dirección de entrega *"
                          style={S.input}
                          cerca={restPos}
                        />
                        {guestDireccion && guestLat == null && (
                          <div style={{ fontSize: 10, color: C.warning, marginTop: 4 }}>
                            Selecciona la dirección de las sugerencias para fijar la ubicación.
                          </div>
                        )}
                        {guestLat != null && faltaNumero && (
                          <CamposNumeroCasa
                            numero={numCasa} setNumero={setNumCasa}
                            piso={pisoCasa} setPiso={setPisoCasa}
                            sinNumero={sinNumCasa} setSinNumero={setSinNumCasa}
                            indicacion={indicacionCasa} setIndicacion={setIndicacionCasa}
                            numeroNoValido={numeroNoValido}
                          />
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Bloque login si el restaurante exige cuenta y no hay user.
                    Se espera a saber qué quiere el restaurante: si no, al abrir
                    el carrito parpadearía "inicia sesión" y luego "tus datos". */}
                {!user && !guestPermitido && restConfigLista && (
                  <div style={{
                    marginBottom: 14, padding: 14, borderRadius: 14,
                    background: C.burntGlaze, border: `1px solid ${C.burnt}`,
                    textAlign: 'center',
                  }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: C.ink, marginBottom: 8 }}>
                      Inicia sesión para hacer tu pedido
                    </div>
                    <button
                      onClick={() => onRequireLogin?.()}
                      style={{
                        padding: '10px 22px', borderRadius: 999, border: 'none',
                        background: C.burnt, color: '#fff',
                        fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                      }}
                    >
                      Iniciar sesión o registrarme
                    </button>
                  </div>
                )}

                {/* Teléfono de contacto — obligatorio si el perfil no tiene uno VÁLIDO (para que el socio pueda llamar) */}
                {user && !telefonoValido(perfil?.telefono) && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={S.label}>Teléfono de contacto</div>
                    <input
                      value={telefonoInput}
                      onChange={(e) => setTelefonoInput(e.target.value)}
                      placeholder="Tu teléfono *"
                      type="tel"
                      autoComplete="tel"
                      style={S.input}
                    />
                    {telefonoInput.replace(/\D/g, '').length >= 9 && !telefonoValido(telefonoInput) && (
                      <div style={{ fontSize: 11, color: C.danger, marginTop: 4 }}>{MSG_TELEFONO_INVALIDO}</div>
                    )}
                    <div style={{ fontSize: 11, color: C.stone, marginTop: 6 }}>
                      {modoEntrega === 'recogida'
                        ? 'El restaurante lo usará para avisarte cuando tu pedido esté listo.'
                        : 'El repartidor lo usará para llamarte si hay algún problema con la entrega.'}
                    </div>
                  </div>
                )}

                {/* Método pago — dinámico según restaurante */}
                <div style={{ marginBottom: 14 }}>
                  <div style={S.label}>Método de pago</div>
                  {metodosDisponibles.length === 0 && !tarjetaConCuenta ? (
                    <div style={{
                      padding: '10px 12px', borderRadius: 10,
                      background: 'rgba(239,68,68,0.10)', color: '#B5564A',
                      fontSize: 12, fontWeight: 600,
                    }}>
                      Este restaurante no tiene métodos de pago activos. No puedes pedir.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {/* Tarjeta para el invitado: se enseña pero no se activa;
                          al tocarla sale el aviso de que necesita cuenta. */}
                      {tarjetaConCuenta && (
                        <button onClick={() => setAvisoTarjetaInvitado(true)} style={S.selBtn(false)}>
                          <span style={{display:'inline-flex',gap:6,alignItems:'center'}}>
                            <CreditCard size={14}/> Tarjeta <Lock size={11} color={C.stone}/>
                          </span>
                        </button>
                      )}
                      {metodosDisponibles.map(m => (
                        <button key={m.id} onClick={() => setMetodoPago(m.id)} style={S.selBtn(metodoPago === m.id)}>
                          {m.icon === 'card' ? (
                            <span style={{display:'inline-flex',gap:6,alignItems:'center'}}>
                              <CreditCard size={14}/> {m.label}
                            </span>
                          ) : m.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* El aviso sale al tocar la tarjeta; si la tarjeta es el ÚNICO
                      método del restaurante, sale siempre (sin cuenta no se
                      puede pedir y el botón de pagar queda bloqueado). */}
                  {tarjetaConCuenta && (avisoTarjetaInvitado || metodosDisponibles.length === 0) && (
                    <div style={{
                      marginTop: 8, padding: '10px 12px', borderRadius: 10,
                      background: C.warningSoft, border: `1px solid ${C.warning}`,
                    }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: C.ink, marginBottom: 8 }}>
                        {metodosDisponibles.length === 0
                          ? 'Este restaurante solo acepta pago con tarjeta, y para eso necesitas una cuenta.'
                          : `Para pagar con tarjeta necesitas una cuenta. Sin cuenta puedes pedir igual y pagar${restConfig.acepta_efectivo && restConfig.acepta_datafono ? ' en efectivo o con datáfono' : restConfig.acepta_datafono ? ' con datáfono' : ' en efectivo'} al recibir tu pedido.`}
                      </div>
                      <button
                        onClick={() => onRequireLogin?.()}
                        style={{
                          padding: '8px 16px', borderRadius: 999, border: 'none',
                          background: C.burnt, color: '#fff',
                          fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
                        }}
                      >
                        Iniciar sesión o registrarme →
                      </button>
                    </div>
                  )}

                  {/* Tarjetas guardadas */}
                  {TARJETAS_GUARDADAS_HABILITADO && metodoPago === 'tarjeta' && tarjetasGuardadas.length > 0 && (
                    <div style={{ marginTop: 10 }}>
                      <div style={{ fontSize: 11, color: 'var(--c-muted)', marginBottom: 6 }}>Tarjetas guardadas</div>
                      {tarjetasGuardadas.map(c => (
                        <button key={c.id} onClick={() => setTarjetaSel(c.id)} style={{
                          width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                          padding: '12px 14px', borderRadius: 14, marginBottom: 6,
                          cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                          border: tarjetaSel === c.id ? '1.5px solid var(--c-primary)' : '1px solid rgba(0,0,0,0.06)',
                          background: tarjetaSel === c.id ? 'rgba(255,107,44,0.14)' : 'rgba(0,0,0,0.04)',
                        }}>
                          <div style={{ flex: 1 }}>
                            <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--c-text)', textTransform: 'capitalize' }}>{c.brand} </span>
                            <span style={{ fontSize: 13, color: 'var(--c-muted)' }}>•••• {c.last4}</span>
                          </div>
                          <span style={{ fontSize: 11, color: 'var(--c-muted)' }}>{c.exp_month}/{c.exp_year}</span>
                          {tarjetaSel === c.id && <Check size={16} color="var(--c-primary)" />}
                        </button>
                      ))}
                      <button onClick={() => setTarjetaSel(null)} style={{
                        width: '100%', padding: '8px', borderRadius: 12,
                        border: '1px dashed rgba(0,0,0,0.08)',
                        background: 'transparent', color: 'var(--c-muted)',
                        fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                      }}>
                        + Usar nueva tarjeta
                      </button>
                    </div>
                  )}
                </div>

                {/* Promociones: TODAS las vigentes del restaurante, cada una con su
                    estado (aplicada, cuánto falta, qué añadir). Descuento solo se aplica
                    una, la que más descuenta; el regalo por cantidad va aparte. */}
                {promosLista.length > 0 && (
                  <div style={{ marginBottom: 14 }}>
                    <div style={S.label}>{promosLista.length === 1 ? 'Promoción' : 'Promociones'}</div>
                    {promosLista.map(pr => (
                      <div key={pr.id} style={{
                        marginBottom: 6, padding: '10px 12px', borderRadius: 10,
                        // Verde oscuro sobre verde claro: el verde de la paleta sobre su
                        // fondo suave apenas se leía.
                        background: pr.ok ? 'rgba(34,197,94,0.12)' : 'var(--c-primary-soft)',
                        border: `1px solid ${pr.ok ? 'rgba(21,128,61,0.35)' : 'var(--c-primary)'}`,
                        display: 'flex', alignItems: 'center', gap: 10,
                      }}>
                        <span style={{ fontSize: 18 }}>{pr.ok ? '🎉' : '🏷️'}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 700, color: pr.ok ? '#15803D' : C.ink }}>{pr.titulo}</div>
                          {pr.texto && (
                            <div style={{ fontSize: 11.5, fontWeight: pr.ok ? 600 : 400, color: pr.ok ? '#15803D' : C.stone, marginTop: 1, lineHeight: 1.35 }}>{pr.texto}</div>
                          )}
                        </div>
                        {pr.anadir && (
                          <button onClick={() => anadirProductoPromo(pr.anadir)} style={{
                            padding: '7px 12px', borderRadius: 999, border: 'none', flexShrink: 0,
                            background: C.burnt, color: '#fff', fontSize: 12, fontWeight: 700,
                            cursor: 'pointer', fontFamily: 'inherit',
                          }}>Añadir</button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Premios de Pidoo Creadores que valen aquí. Solo aparece si el
                    cliente tiene alguno: para quien no participa, esto no existe. */}
                {cupones.length > 0 && (
                  <div style={{
                    background: C.paper, border: `1px solid ${C.border}`,
                    borderRadius: 14, padding: 12, marginTop: 8,
                  }}>
                    <div style={{ ...S.label, marginBottom: 8 }}>Tus premios</div>
                    {cupones.map(c => {
                      const activo = cuponSel?.id === c.id
                      const pierde = activo && !cuponGana
                      return (
                        <button
                          key={c.id}
                          onClick={() => {
                            cuponRechazado.current = activo
                            setCuponSel(activo ? null : c)
                          }}
                          style={{
                            width: '100%', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit',
                            display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6,
                            padding: '10px 12px', borderRadius: 11,
                            border: activo ? `1.5px solid ${C.burnt}` : `1px solid ${C.border}`,
                            background: activo ? C.burntGlaze : '#fff',
                          }}>
                          <div style={{
                            width: 20, height: 20, borderRadius: 6, flexShrink: 0,
                            border: `1.5px solid ${activo ? C.burnt : C.border}`,
                            background: activo ? C.burnt : 'transparent',
                            display: 'grid', placeItems: 'center', color: '#fff', fontSize: 12, fontWeight: 900,
                          }}>{activo ? '✓' : ''}</div>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: activo ? C.burntText : C.ink }}>
                              {c.descripcion}
                            </div>
                            <div style={{ fontSize: 11, color: C.stone, marginTop: 1 }}>{c.codigo}</div>
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 800, color: C.sage2, flexShrink: 0 }}>
                            −{fmt(c.descuento)}
                          </div>
                        </button>
                      )
                    })}
                    {/* Nunca se suman: si la promo del restaurante da más, se aplica
                        esa y el premio se queda sin gastar para otro día. */}
                    {cuponSel && !cuponGana && (
                      <div style={{ fontSize: 11.5, color: C.stone, marginTop: 4, lineHeight: 1.45 }}>
                        La promoción del restaurante te descuenta más, así que se aplica esa.
                        Tu premio <strong>no se gasta</strong>: lo guardas para otro pedido.
                      </div>
                    )}
                  </div>
                )}

                {/* Desglose (card paper) */}
                <div style={{
                  background: C.paper, border: `1px solid ${C.border}`,
                  borderRadius: 14, padding: 14, marginTop: 8,
                }}>
                  {/* Oferta: precio de antes y lo que se ahorra; la resta da el subtotal
                      que se cobra, así que el desglose cuadra con el total. */}
                  {ahorroOferta > 0 && <>
                    <ResLine label="Precio sin oferta" value={fmt(subtotal + ahorroOferta)} />
                    <ResLine label="Descuento de la oferta" value={'-' + fmt(ahorroOferta)} tone="sage" />
                  </>}
                  <ResLine label="Subtotal" value={fmt(subtotal)} />
                  {cuponGana && (
                    <ResLine label={`🎬 ${cuponSel.descripcion}`} value={'-' + fmt(descuentoCupon)} tone="sage" />
                  )}
                  {regalo?.cumplido && (
                    <ResLine label={`🎁 ${regalo.nombre}`} value="Gratis" tone="sage" />
                  )}
                  {descuento > 0 && (
                    <ResLine label="Descuento" value={'-' + fmt(descuento)} tone="sage" />
                  )}
                  <ResLine
                    label={`Envío${distanciaKm && modoEntrega === 'delivery' && tarifaEnvioFija == null ? ` (${Number(distanciaKm).toFixed(1).replace('.', ',')} km)` : ''}`}
                    value={modoEntrega === 'recogida' ? 'Gratis' : envioLoading ? 'Calculando...' : fmt(envio)}
                    tone={modoEntrega === 'recogida' ? 'sage' : undefined}
                  />
                  {tarifaEnvioFija != null && modoEntrega === 'delivery' && (
                    <div style={{ fontSize: 10, color: C.stone, marginTop: -2, marginBottom: 4, textAlign: 'right' }}>
                      Envío gestionado por el restaurante
                    </div>
                  )}
                  {propina > 0 && <ResLine label="Propina" value={fmt(propina)} />}
                  <div style={{ height: 1, background: C.border, margin: '8px 0' }} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 700, color: C.ink, fontSize: 16 }}>Total</span>
                    <span style={{ fontSize: 24, color: C.ink, fontWeight: 800 }}>{fmt(total - descuentoEfectivo)}</span>
                  </div>
                </div>

                {/* Notas */}
                <div style={{ marginTop: 16, marginBottom: 12 }}>
                  <div style={S.label}>Notas del pedido</div>
                  <input
                    value={notas} onChange={e => setNotas(e.target.value)}
                    placeholder="Ej: sin cebolla, piso 3.º izquierda..."
                    style={{
                      width: '100%', padding: '12px 14px', borderRadius: 14,
                      border: '1px solid var(--c-border)', background: 'var(--c-surface2)',
                      fontSize: 13, fontFamily: 'inherit', color: 'var(--c-text)',
                      outline: 'none', boxSizing: 'border-box',
                    }}
                  />
                </div>

                {/* Avisos envío */}
                {envioError && modoEntrega === 'delivery' && (
                  <div style={{ marginBottom: 10, padding: '10px 14px', borderRadius: 10, background: 'var(--c-warning-soft)', border: '1px solid var(--c-warning)', fontSize: 12, color: 'var(--c-warning)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 16 }}>⚠️</span> Envío estimado (2.50€). El coste final puede variar.
                  </div>
                )}

                {/* Error general */}
                {errorMsg && (
                  <div style={{ marginBottom: 10, padding: '12px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.15)', display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 16 }}>❌</span>
                    <div style={{ flex: 1, fontSize: 12, fontWeight: 700, color: 'var(--c-danger)' }}>{errorMsg}</div>
                    <button onClick={() => setErrorMsg(null)} style={{ background: 'none', border: 'none', color: 'var(--c-danger)', cursor: 'pointer', fontSize: 14, padding: 0 }}>×</button>
                  </div>
                )}

                {/* Fuera de radio */}
                {fueraDeRadio && modoEntrega === 'delivery' && !sinDireccion && !cambiarDir && (
                  <div style={{ marginBottom: 10, padding: '14px 16px', borderRadius: 12, background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.15)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 22 }}>🚫</span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-danger)', marginBottom: 2 }}>Fuera de la zona de entrega</div>
                        <div style={{ fontSize: 11, color: 'var(--c-muted)' }}>Este restaurante no hace delivery a tu ubicación. Puedes cambiar a recogida.</div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Sin dirección — SOLO con cuenta: es la dirección del perfil.
                    Sin cuenta, la dirección se pide arriba en "tus datos", y este
                    bloque salía además del otro (dos sitios para lo mismo) sin
                    poder guardar nada. Es también el que abre "Cambiar" en
                    "Entregar en" (cambiarDir), incluso fuera de zona: era la única
                    forma de arreglar desde el carrito una dirección que no vale. */}
                {user && (sinDireccion || cambiarDir) && modoEntrega === 'delivery' && (!fueraDeRadio || cambiarDir) && (
                  <div style={{ marginBottom: 10, padding: '14px 16px', borderRadius: 12, background: cambiarDir ? C.paper : 'rgba(239,68,68,0.06)', border: cambiarDir ? `1px solid ${C.border}` : '1px solid rgba(239,68,68,0.15)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: mostrarAddDir ? 12 : 0 }}>
                      <span style={{ fontSize: 22 }}>📍</span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: cambiarDir ? C.ink : 'var(--c-danger)', marginBottom: 2 }}>
                          {cambiarDir ? 'Cambia la dirección de entrega' : 'Añade tu dirección de entrega'}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--c-muted)' }}>
                          {cambiarDir ? 'Búscala y elígela de la lista, o usa tu ubicación' : 'Necesitas una ubicación guardada para pedir a domicilio'}
                        </div>
                      </div>
                      {!mostrarAddDir && (
                        <button onClick={() => setMostrarAddDir(true)} style={{
                          padding: '8px 14px', borderRadius: 8, border: 'none',
                          background: 'var(--c-btn-gradient)', color: '#fff',
                          fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0,
                        }}>Añadir</button>
                      )}
                    </div>

                    {mostrarAddDir && (
                      <div>
                        <button onClick={async () => {
                          setGeoLoading(true); setDirMsg(null)
                          let pos = null
                          try {
                            pos = await getCurrentPosition()
                            // Poner nombre a la calle es opcional: si Nominatim falla o se
                            // cuelga, antes se perdía el punto GPS y salía "no se pudo
                            // guardar". Ahora, a los 6 s, se guarda con las coordenadas.
                            let addr = null
                            try {
                              const ctrl = new AbortController()
                              const tope = setTimeout(() => ctrl.abort(), 6000)
                              const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${pos.lat}&lon=${pos.lng}&format=json&addressdetails=1`, { signal: ctrl.signal, headers: { 'Accept-Language': 'es' } })
                              clearTimeout(tope)
                              // Calle primero (direccionDeNominatim): el display_name empieza a
                              // veces por un local o un barrio y el número de la casa acababa
                              // pegado a eso.
                              if (res.ok) addr = direccionDeNominatim(await res.json())
                            } catch (err) { console.error('[Carrito] nombre de la ubicación', err) }
                            if (!addr) addr = `${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`
                            await updatePerfil({ direccion: addr, latitud: pos.lat, longitud: pos.lng })
                            await guardarEnMisDirecciones({ direccion: addr, lat: pos.lat, lng: pos.lng, etiqueta: 'Mi ubicacion' })
                            setSinDireccion(false); setMostrarAddDir(false); setCambiarDir(false); setDirMsg(null)
                            if (modoEntrega === 'delivery') calcularEnvio(pos.lat, pos.lng, null).catch(() => {})
                          } catch (e) {
                            // Distinguir "no me das el GPS" de "no pude guardarla": antes
                            // ambos decían lo mismo y mandaban al cliente a pelearse con
                            // los permisos del móvil cuando el fallo era al guardar.
                            console.error('[Carrito] ubicación actual', e)
                            // Sin GPS (permiso denegado en el móvil o sin señal) el cliente
                            // se quedaba con un "No se pudo obtener la ubicación" a secas y
                            // acababa escribiendo la dirección en las notas del pedido.
                            const denegado = e?.code === 1 || /denegad|denied/i.test(e?.message || '')
                            setDirMsg(pos ? 'No se pudo guardar la dirección. Inténtalo de nuevo.'
                              : denegado ? 'Tu navegador no nos deja ver tu ubicación. Escribe tu dirección en el buscador y elígela de la lista.'
                              : 'No pudimos localizarte. Escribe tu dirección en el buscador y elígela de la lista.')
                          }
                          finally { setGeoLoading(false) }
                        }} disabled={geoLoading} style={{
                          width: '100%', padding: '12px', borderRadius: 10, marginBottom: 8,
                          background: 'rgba(255,107,44,0.08)', border: '1px solid rgba(255,107,44,0.15)',
                          color: 'var(--c-primary-light)', fontSize: 12, fontWeight: 700,
                          cursor: geoLoading ? 'default' : 'pointer', fontFamily: 'inherit',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                        }}>
                          <Navigation size={14} strokeWidth={2} />
                          {geoLoading ? 'Obteniendo ubicación...' : 'Usar mi ubicación actual'}
                        </button>

                        <div style={{ position: 'relative', marginBottom: 8 }}>
                          <MapPin size={14} strokeWidth={1.8} style={{ position: 'absolute', left: 10, top: 11, color: 'var(--c-muted)', zIndex: 1 }} />
                          <AddressInput
                            value={nuevaDir} onChange={setNuevaDir}
                            onSelect={async (place) => {
                              if (place.lat && place.lng) {
                                setDirMsg(null)
                                // Si guardar falla, esto reventaba en silencio: el cliente
                                // pulsaba la sugerencia y no pasaba absolutamente nada.
                                try {
                                  await updatePerfil({ direccion: place.direccion, latitud: place.lat, longitud: place.lng })
                                } catch (e) {
                                  console.error('[Carrito] no se pudo guardar la dirección', e)
                                  setDirMsg('No se pudo guardar la dirección. Inténtalo de nuevo.')
                                  return
                                }
                                await guardarEnMisDirecciones({ direccion: place.direccion, lat: place.lat, lng: place.lng, etiqueta: 'Entrega' })
                                setSinDireccion(false); setMostrarAddDir(false); setCambiarDir(false)
                                if (modoEntrega === 'delivery') calcularEnvio(place.lat, place.lng, null).catch(() => {})
                              }
                            }}
                            placeholder="Buscar dirección..."
                            cerca={restPos}
                            style={{
                              width: '100%', padding: '10px 10px 10px 32px', borderRadius: 14,
                              border: '1px solid var(--c-border)', fontSize: 13, fontFamily: 'inherit',
                              background: 'var(--c-surface2)', color: 'var(--c-text)', outline: 'none', boxSizing: 'border-box',
                            }}
                          />
                        </div>

                        {dirMsg && <div style={{ fontSize: 11, color: 'var(--c-danger)', textAlign: 'center', marginBottom: 4 }}>{dirMsg}</div>}

                        <button onClick={() => { setMostrarAddDir(false); setCambiarDir(false); setDirMsg(null) }} style={{
                          width: '100%', padding: '8px', borderRadius: 12, border: '1px solid rgba(0,0,0,0.08)',
                          background: 'transparent', color: 'var(--c-muted)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
                        }}>Cancelar</button>
                      </div>
                    )}
                  </div>
                )}

                {/* Restaurante cerrado */}
                {restCerrado && (
                  <div style={{
                    marginBottom: 10, padding: '14px 16px', borderRadius: 12,
                    background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.15)',
                    display: 'flex', alignItems: 'center', gap: 10,
                  }}>
                    <span style={{ fontSize: 22 }}>🔒</span>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--c-danger)', marginBottom: 2 }}>Restaurante cerrado</div>
                      <div style={{ fontSize: 11, color: 'var(--c-muted)' }}>{restCerradoMsg}</div>
                    </div>
                  </div>
                )}

                {/* Pedido mínimo no alcanzado */}
                {bajoMinimo && (
                  <div style={{
                    marginBottom: 10, padding: '14px 16px', borderRadius: 12,
                    background: 'rgba(197,86,44,0.08)', border: '1px solid rgba(197,86,44,0.22)',
                    display: 'flex', alignItems: 'center', gap: 10,
                  }}>
                    <span style={{ fontSize: 22 }}>🛒</span>
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: C.burnt, marginBottom: 2 }}>
                        Pedido mínimo {fmt(pedidoMinimo)}
                      </div>
                      <div style={{ fontSize: 11, color: C.stone }}>
                        Te faltan {fmt(faltaMinimo)} para poder hacer el pedido.
                      </div>
                    </div>
                  </div>
                )}

                {/* CTA */}
                <button onClick={iniciarPago} disabled={isDisabled} style={{
                  width: '100%', marginTop: 14, padding: '16px 0', borderRadius: 14, border: 'none',
                  background: isDisabled ? C.cream2 : C.burnt,
                  color: isDisabled ? C.stone : '#fff', fontSize: 15, fontWeight: 700,
                  cursor: isDisabled ? 'default' : 'pointer',
                  fontFamily: 'inherit', letterSpacing: '0.01em',
                  boxShadow: isDisabled ? 'none' : SH.glossy,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10,
                  opacity: isDisabled ? 0.7 : 1,
                }}>
                  {restCerrado ? 'No disponible — restaurante cerrado'
                    : bajoMinimo ? `Te faltan ${fmt(faltaMinimo)} para el mínimo`
                    : (fueraDeRadio && modoEntrega === 'delivery') ? 'Fuera de zona — prueba recogida'
                    : (sinDireccion && modoEntrega === 'delivery') ? 'Añade tu dirección para pedir'
                    : cambiandoDirUsuario ? 'Elige la nueva dirección de la lista'
                    : faltaNumeroUsuario ? 'Añade el número de tu casa'
                    : faltaTelefonoUsuario ? 'Añade tu teléfono para pedir'
                    : (!user && guestPermitido && !guestValido())
                      ? (modoEntrega === 'delivery'
                          ? (guestLat != null && !numeroCompleto ? 'Añade el número de tu casa' : 'Completa tus datos y la dirección')
                          : 'Completa tu nombre y teléfono')
                    : loading ? 'Procesando...'
                    : (
                      <>
                        <Lock size={14} strokeWidth={2.4} />
                        {metodoPago === 'tarjeta' && tarjetaSel
                          ? `Pagar con •••• ${tarjetasGuardadas.find(c => c.id === tarjetaSel)?.last4} · ${fmt(total - descuentoEfectivo)}`
                          : metodoPago === 'tarjeta'
                            ? `Continuar al pago · ${fmt(total - descuentoEfectivo)}`
                            : `Pedir ahora · ${fmt(total - descuentoEfectivo)}`}
                      </>
                    )
                  }
                </button>
              </>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  )
}
