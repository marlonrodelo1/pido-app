import { useState, useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { getCurrentPosition } from '../lib/geolocation'
import { MapPin, CreditCard, Tag, Settings, HelpCircle, LogOut, ChevronRight, X, Check, Camera, User, Phone, Mail, Navigation, Plus, Trash2, Star, AlertTriangle, Video } from 'lucide-react'
import AddressInput from '../components/AddressInput'
import CreadoresSection from '../components/CreadoresSection'
import { normalizarTelefono, MSG_TELEFONO_INVALIDO } from '../lib/telefono'
import { direccionDeNominatim } from '../lib/direccion'

export default function Perfil({ initialSub = null, onInitialSubConsumed }) {
  const { user, perfil, logout, updatePerfil, fetchPerfil } = useAuth()
  const [nombre, setNombre] = useState('')
  const [apellido, setApellido] = useState('')
  const [telefono, setTelefono] = useState('')
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState(null)
  const [subSeccion, setSubSeccion] = useState(null)
  const [promos, setPromos] = useState([])
  const avatarRef = useRef()

  // Eliminar cuenta
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState(null)

  async function handleEliminarCuenta() {
    if (deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR') return
    setDeleting(true)
    setDeleteError(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Sesión no válida')
      const { data, error } = await supabase.functions.invoke('eliminar_cuenta', {
        body: {},
        headers: { Authorization: `Bearer ${token}` },
      })
      if (error) throw error
      if (data?.error) throw new Error(data.error)
      try { localStorage.clear() } catch (e) { console.error('[Perfil] clear localStorage', e) }
      await logout()
      window.location.href = '/'
    } catch (e) {
      console.error('[Perfil] eliminar_cuenta', e)
      setDeleteError(e.message || 'No se pudo eliminar la cuenta')
      setDeleting(false)
    }
  }

  // Direcciones múltiples
  const [direcciones, setDirecciones] = useState([])
  const [loadingDirs, setLoadingDirs] = useState(false)
  const [addingDir, setAddingDir] = useState(false)
  const [nuevaDir, setNuevaDir] = useState('')
  const [nuevaEtiqueta, setNuevaEtiqueta] = useState('Casa')
  const [geoLoading, setGeoLoading] = useState(false)
  const [savingDir, setSavingDir] = useState(false)

  // Subir avatar
  async function subirAvatar(file) {
    if (!file || !perfil?.id) return
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
    if (!allowedTypes.includes(file.type)) { setMsg('Solo se permiten imágenes (JPG, PNG, WebP, GIF)'); return }
    if (file.size > 5 * 1024 * 1024) { setMsg('La imagen no puede superar 5MB'); return }
    // La subida directa a Storage por SDK falla (Storage no valida el JWT ES256 → te
    // trata como anónimo y la policy la bloquea). Subimos por edge con service_role,
    // mismo patrón que las imágenes de productos/socios.
    try {
      const form = new FormData()
      form.append('file', file)
      const { data, error } = await supabase.functions.invoke('subir-avatar', { body: form })
      if (error) {
        const emsg = error?.context ? await error.context.json().catch(() => null) : null
        setMsg(emsg?.error || 'Error al subir foto'); return
      }
      if (!data?.publicUrl) { setMsg('Error al subir foto'); return }
      await updatePerfil({ avatar_url: data.publicUrl })
      setMsg('Foto actualizada')
      setTimeout(() => setMsg(null), 1500)
    } catch {
      setMsg('Error al subir foto')
    }
  }

  const handleGuardar = async () => {
    // El teléfono no se puede borrar ni dejar mal escrito: el restaurante y el
    // repartidor lo necesitan para avisar del pedido (ver CompletarTelefono).
    const telNormal = normalizarTelefono(telefono)
    if (!telNormal) { setMsg('Error: ' + MSG_TELEFONO_INVALIDO); return }
    setSaving(true)
    setMsg(null)
    try {
      // Solo actualizamos los campos editables. NO incluir `rol` ni hacer upsert:
      // la fila siempre existe para un usuario logueado, y un upsert con
      // rol:'cliente' degradaba a restaurantes/socios que entran a la app cliente
      // (les rompía el acceso a su propio panel). Un update simple lo evita.
      const { data, error } = await supabase
        .from('usuarios')
        .update({
          nombre: nombre.trim() || perfil?.nombre || '',
          apellido: apellido.trim() || null,
          telefono: telNormal,
        })
        .eq('id', user.id)
        .select()
        .single()
      if (error) throw error
      fetchPerfil(user.id)  // Refresh perfil state
      setMsg('Perfil actualizado')
      setTimeout(() => { setMsg(null) }, 1200)
    } catch { setMsg('Error al guardar') }
    finally { setSaving(false) }
  }

  async function fetchDirecciones() {
    if (!perfil?.id) return
    setLoadingDirs(true)
    const { data } = await supabase.from('direcciones_usuario').select('*')
      .eq('usuario_id', perfil.id).order('principal', { ascending: false }).order('created_at', { ascending: false })
    setDirecciones(data || [])
    setLoadingDirs(false)
  }

  // Abrir subsección inicial desde navegación externa (ej. "Configura tu dirección" en Home)
  useEffect(() => {
    if (!initialSub) return
    setSubSeccion(initialSub)
    if (initialSub === 'direcciones') fetchDirecciones()
    onInitialSubConsumed?.()
  }, [initialSub])

  async function guardarDireccion(addr, lat, lng, etiqueta) {
    if (!perfil?.id) return
    setSavingDir(true)
    try {
      const esFirst = direcciones.length === 0
      // Insertar en direcciones_usuario
      const { data: newDir } = await supabase.from('direcciones_usuario').insert({
        usuario_id: perfil.id, etiqueta: etiqueta || 'Casa',
        direccion: addr, latitud: lat, longitud: lng, principal: esFirst,
      }).select().single()
      // Si es la primera o no hay principal, establecer como principal en usuarios
      if (esFirst || !direcciones.some(d => d.principal)) {
        await updatePerfil({ direccion: addr, latitud: lat, longitud: lng })
      }
      await fetchDirecciones()
      setAddingDir(false); setNuevaDir(''); setNuevaEtiqueta('Casa')
      setMsg('Dirección guardada')
      setTimeout(() => setMsg(null), 1500)
    } catch { setMsg('Error al guardar dirección') }
    finally { setSavingDir(false) }
  }

  async function setPrincipal(dir) {
    if (!perfil?.id) return
    // Quitar principal de todas
    await supabase.from('direcciones_usuario').update({ principal: false }).eq('usuario_id', perfil.id)
    // Poner principal a la seleccionada
    await supabase.from('direcciones_usuario').update({ principal: true }).eq('id', dir.id)
    // Actualizar perfil con esta dirección
    await updatePerfil({ direccion: dir.direccion, latitud: dir.latitud, longitud: dir.longitud })
    await fetchDirecciones()
    setMsg('Dirección principal actualizada')
    setTimeout(() => setMsg(null), 1500)
  }

  async function eliminarDireccion(dir) {
    await supabase.from('direcciones_usuario').delete().eq('id', dir.id)
    // Si era la principal, asignar otra
    if (dir.principal) {
      const rest = direcciones.filter(d => d.id !== dir.id)
      if (rest.length > 0) {
        await supabase.from('direcciones_usuario').update({ principal: true }).eq('id', rest[0].id)
        await updatePerfil({ direccion: rest[0].direccion, latitud: rest[0].latitud, longitud: rest[0].longitud })
      } else {
        await updatePerfil({ direccion: null, latitud: null, longitud: null })
      }
    }
    await fetchDirecciones()
    setMsg('Dirección eliminada')
    setTimeout(() => setMsg(null), 1500)
  }

  const handleGeolocalizar = async () => {
    setGeoLoading(true)
    try {
      const pos = await getCurrentPosition()
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${pos.lat}&lon=${pos.lng}&format=json&addressdetails=1`)
      const data = await res.json()
      // Calle primero: ver direccionDeNominatim (lib/direccion.js).
      const addr = direccionDeNominatim(data) || `${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}`
      await guardarDireccion(addr, pos.lat, pos.lng, nuevaEtiqueta || 'Mi ubicación')
    } catch { setMsg('No se pudo obtener la ubicación') }
    finally { setGeoLoading(false) }
  }

  // Creadores va PRIMERO y con la cámara en naranja: es el diferencial de Pidoo
  // frente a cualquier otro marketplace, y enterrado entre direcciones y ajustes
  // no lo encontraba nadie. Es la única entrada destacada de la lista — si se
  // destacan dos, no destaca ninguna.
  const menuItems = [
    { icon: Video, label: 'Mis historias y premios', action: () => setSubSeccion('creadores'), destacado: true },
    { icon: MapPin, label: 'Mis direcciones', action: () => { setSubSeccion('direcciones'); fetchDirecciones() } },
    { icon: CreditCard, label: 'Método de pago', action: () => setSubSeccion('pagos') },
    { icon: Tag, label: 'Promociones', action: () => setSubSeccion('promos') },
    { icon: Settings, label: 'Configuración del perfil', action: () => { setNombre(perfil?.nombre || ''); setApellido(perfil?.apellido || ''); setTelefono(perfil?.telefono || ''); setSubSeccion('config') } },
    { icon: HelpCircle, label: 'Ayuda', action: () => setSubSeccion('ayuda') },
  ]

  // Sub-secciones
  if (subSeccion) {
    return (
      <div className="shell-lista" style={{ animation: 'fadeIn 0.3s ease' }}>
        <button onClick={() => { setSubSeccion(null); setMsg(null) }} style={{
          display: 'flex', alignItems: 'center', gap: 6, background: 'none', border: 'none',
          color: 'var(--c-primary)', fontSize: 14, fontWeight: 700, cursor: 'pointer',
          fontFamily: 'inherit', marginBottom: 20, padding: 0,
        }}>← Volver</button>

        {subSeccion === 'direcciones' && (
          <>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>Mis direcciones</h2>

            {loadingDirs && <div style={{ textAlign: 'center', padding: 30, color: 'var(--c-muted)' }}>Cargando...</div>}

            {!loadingDirs && direcciones.length === 0 && !addingDir && (
              <div style={{ ...glass, padding: 24, textAlign: 'center' }}>
                <MapPin size={32} strokeWidth={1.5} color="var(--c-muted)" style={{ marginBottom: 12 }} />
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Sin direcciones guardadas</div>
                <div style={{ fontSize: 12, color: 'var(--c-muted)', marginBottom: 16 }}>Agrega tu primera direccion para hacer pedidos a domicilio</div>
              </div>
            )}

            {/* Lista de direcciones guardadas */}
            {!loadingDirs && direcciones.map(dir => (
              <div key={dir.id} style={{
                ...glass, padding: '14px 16px', marginBottom: 10,
                border: dir.principal ? '1.5px solid rgba(255,107,44,0.4)' : '1px solid rgba(0,0,0,0.08)',
                background: dir.principal ? 'rgba(255,107,44,0.06)' : 'rgba(0,0,0,0.06)',
              }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{
                    width: 38, height: 38, borderRadius: 10, flexShrink: 0,
                    background: dir.principal ? 'rgba(255,107,44,0.15)' : 'rgba(0,0,0,0.06)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    <MapPin size={18} strokeWidth={1.8} color={dir.principal ? 'var(--c-primary)' : 'var(--c-muted)'} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: dir.principal ? 'var(--c-primary)' : '#1A1815' }}>{dir.etiqueta}</span>
                      {dir.principal && (
                        <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 6px', borderRadius: 4, background: 'rgba(255,107,44,0.2)', color: 'var(--c-primary)' }}>PRINCIPAL</span>
                      )}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--c-muted)', lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>
                      {dir.direccion}
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-end' }}>
                  {!dir.principal && (
                    <button onClick={() => setPrincipal(dir)} style={{
                      padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(255,107,44,0.3)',
                      background: 'transparent', color: 'var(--c-primary)', fontSize: 11, fontWeight: 700,
                      cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4,
                    }}>
                      <Star size={12} /> Usar como principal
                    </button>
                  )}
                  <button onClick={() => eliminarDireccion(dir)} style={{
                    padding: '6px 12px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.2)',
                    background: 'transparent', color: '#EF4444', fontSize: 11, fontWeight: 700,
                    cursor: 'pointer', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: 4,
                  }}>
                    <Trash2 size={12} /> Eliminar
                  </button>
                </div>
              </div>
            ))}

            {/* Formulario añadir nueva dirección */}
            {addingDir ? (
              <div style={{ ...glass, padding: 16, marginTop: 10 }}>
                <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 12, color: '#1A1815' }}>Nueva direccion</div>

                {/* Etiqueta */}
                <label style={labelStyle}>Etiqueta</label>
                <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
                  {['Casa', 'Trabajo', 'Otro'].map(e => (
                    <button key={e} onClick={() => setNuevaEtiqueta(e)} style={{
                      padding: '8px 14px', borderRadius: 12, fontSize: 12, fontWeight: 700,
                      cursor: 'pointer', fontFamily: 'inherit',
                      border: nuevaEtiqueta === e ? '2px solid var(--c-primary)' : '1px solid rgba(0,0,0,0.08)',
                      background: nuevaEtiqueta === e ? 'rgba(255,107,44,0.12)' : 'rgba(0,0,0,0.04)',
                      color: nuevaEtiqueta === e ? 'var(--c-primary)' : '#1A1815',
                    }}>{e === 'Casa' ? '🏠 Casa' : e === 'Trabajo' ? '💼 Trabajo' : '📍 Otro'}</button>
                  ))}
                </div>

                {/* Geolocalización */}
                <button onClick={handleGeolocalizar} disabled={geoLoading} style={{
                  width: '100%', padding: '12px 16px', borderRadius: 10, marginBottom: 10,
                  background: 'rgba(255,107,44,0.1)', border: '1px solid rgba(255,107,44,0.2)',
                  color: 'var(--c-primary)', fontSize: 13, fontWeight: 700, cursor: geoLoading ? 'default' : 'pointer',
                  fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                }}>
                  <Navigation size={16} strokeWidth={2} />
                  {geoLoading ? 'Obteniendo ubicacion...' : 'Usar mi ubicacion actual'}
                </button>

                {/* Búsqueda manual */}
                <label style={labelStyle}>O buscar direccion</label>
                <div style={{ position: 'relative', marginBottom: 12 }}>
                  <MapPin size={15} strokeWidth={1.8} style={{ position: 'absolute', left: 12, top: 13, color: 'var(--c-muted)', zIndex: 1 }} />
                  <AddressInput
                    value={nuevaDir}
                    onChange={setNuevaDir}
                    onSelect={async (place) => {
                      if (place.lat && place.lng) {
                        await guardarDireccion(place.direccion, place.lat, place.lng, nuevaEtiqueta)
                      }
                    }}
                    placeholder="Buscar direccion..."
                    style={{ ...inputDark, paddingLeft: 38 }}
                  />
                </div>

                <button onClick={() => { setAddingDir(false); setNuevaDir(''); setNuevaEtiqueta('Casa') }} style={{
                  width: '100%', padding: '10px', borderRadius: 10, border: '1px solid rgba(0,0,0,0.08)',
                  background: 'transparent', color: 'var(--c-muted)', fontSize: 12, cursor: 'pointer', fontFamily: 'inherit',
                }}>Cancelar</button>
              </div>
            ) : (
              <button onClick={() => setAddingDir(true)} style={{
                width: '100%', padding: '14px 16px', borderRadius: 14, marginTop: 10,
                border: '1.5px dashed rgba(255,107,44,0.3)', background: 'rgba(255,107,44,0.04)',
                color: 'var(--c-primary)', fontSize: 13, fontWeight: 700, cursor: 'pointer',
                fontFamily: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              }}>
                <Plus size={16} strokeWidth={2.5} /> Agregar nueva direccion
              </button>
            )}

            {msg && <div style={{ textAlign: 'center', fontSize: 12, color: 'var(--c-primary)', marginTop: 12, fontWeight: 600 }}>{msg}</div>}

            <div style={{ marginTop: 12, fontSize: 11, color: 'var(--c-muted)', textAlign: 'center', lineHeight: 1.5 }}>
              La direccion principal se usa automaticamente para tus pedidos a domicilio
            </div>
          </>
        )}

        {subSeccion === 'pagos' && (
          <>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>Método de pago</h2>
            <div style={{ fontSize: 13, color: 'var(--c-muted)', marginBottom: 16 }}>Elige tu método preferido para próximos pedidos</div>
            {[
              { id: 'tarjeta', label: 'Tarjeta', desc: 'Pago seguro con Stripe' },
              { id: 'efectivo', label: 'Efectivo', desc: 'Paga al recibir tu pedido' },
            ].map(m => {
              const sel = perfil?.metodo_pago_preferido === m.id
              return (
                <button key={m.id} onClick={async () => { await updatePerfil({ metodo_pago_preferido: m.id }) }} style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '16px 18px',
                  borderRadius: 14, marginBottom: 10, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                  border: sel ? '2px solid var(--c-primary)' : '1px solid rgba(0,0,0,0.08)',
                  background: sel ? 'rgba(255,107,44,0.1)' : 'rgba(0,0,0,0.04)',
                }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: sel ? 'var(--c-primary)' : '#1A1815' }}>{m.label}</div>
                    <div style={{ fontSize: 12, color: 'var(--c-muted)' }}>{m.desc}</div>
                  </div>
                  {sel && <Check size={18} color="var(--c-primary)" />}
                </button>
              )
            })}
          </>
        )}

        {subSeccion === 'promos' && <PromosSection />}

        {subSeccion === 'creadores' && <CreadoresSection />}

        {subSeccion === 'config' && (
          <>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>Configuración del perfil</h2>
            <div style={{ marginBottom: 14 }}>
              <label style={labelStyle}>Nombre</label>
              <input value={nombre} onChange={e => setNombre(e.target.value)} placeholder="Nombre" style={inputDark} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={labelStyle}>Apellido</label>
              <input value={apellido} onChange={e => setApellido(e.target.value)} placeholder="Apellido" style={inputDark} />
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={labelStyle}>Teléfono</label>
              <input value={telefono} onChange={e => setTelefono(e.target.value)} placeholder="Teléfono" style={inputDark} />
            </div>
            <div style={{ marginBottom: 20 }}>
              <label style={labelStyle}>Email</label>
              <input value={user?.email || perfil?.email || ''} disabled style={{ ...inputDark, opacity: 0.6, cursor: 'not-allowed' }} />
            </div>
            {msg && (
              <div style={{
                textAlign: 'center', fontSize: 12, fontWeight: 600, marginBottom: 14,
                color: msg.includes('Error') ? '#EF4444' : '#22C55E',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
              }}>
                <Check size={14} /> {msg}
              </div>
            )}
            <button onClick={handleGuardar} disabled={saving} style={{
              width: '100%', padding: '14px', borderRadius: 12, border: 'none',
              background: saving ? 'rgba(0,0,0,0.06)' : 'var(--c-btn-gradient)', color: saving ? '#6B6356' : '#fff',
              fontSize: 15, fontWeight: 700, cursor: saving ? 'default' : 'pointer', fontFamily: 'inherit',
            }}>
              {saving ? 'Guardando...' : 'Guardar cambios'}
            </button>
          </>
        )}

        {subSeccion === 'ayuda' && (
          <>
            <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>Ayuda</h2>
            <div style={glass}>
              {[
                { q: '¿Cómo hago un pedido?', a: 'Elige un restaurante, añade productos al carrito, confirma tu dirección y paga. Te llega a domicilio o lo recoges tú.' },
                { q: '¿Qué métodos de pago hay?', a: 'Puedes pagar con tarjeta (pago seguro con Stripe) o en efectivo al recibir el pedido, según lo que acepte cada restaurante.' },
                { q: '¿Cómo sigo mi pedido?', a: 'En "Pedidos" ves el estado en tiempo real: aceptado, en preparación, en camino y entregado.' },
                { q: '¿Entrega a domicilio o recogida?', a: 'Si hay repartidor disponible puedes pedir a domicilio; si no, puedes recogerlo tú en el restaurante. La opción disponible se muestra en el carrito.' },
                { q: '¿Puedo cancelar un pedido?', a: 'Sí, puedes cancelar antes de que el restaurante lo acepte. Si pagaste con tarjeta, el reembolso es automático.' },
                { q: '¿Cómo cambio mi dirección?', a: 'Entra en Perfil → Mis direcciones para añadir, cambiar o eliminar tus direcciones de entrega.' },
              ].map((item, i) => (
                <details key={i} style={{ padding: '14px 16px' }}>
                  <summary style={{ fontSize: 14, fontWeight: 600, cursor: 'pointer', listStyle: 'none', display: 'flex', justifyContent: 'space-between' }}>
                    {item.q} <ChevronRight size={14} color="var(--c-muted)" />
                  </summary>
                  <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 8, lineHeight: 1.5 }}>{item.a}</div>
                </details>
              ))}
            </div>

            {/* Contacto directo con soporte */}
            <div style={{ ...glass, marginTop: 16, padding: 16, textAlign: 'center' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--c-text)', marginBottom: 4 }}>¿No encuentras tu respuesta?</div>
              <div style={{ fontSize: 12, color: 'var(--c-muted)', marginBottom: 12 }}>Escríbenos y te ayudamos con cualquier duda.</div>
              <a href="mailto:soporte@pidoo.es" style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                width: '100%', padding: '14px', borderRadius: 12, textDecoration: 'none',
                background: 'var(--c-btn-gradient)', color: '#fff', fontSize: 14, fontWeight: 700,
                boxSizing: 'border-box',
              }}>
                <Mail size={16} strokeWidth={2} /> Contactar con soporte
              </a>
              <div style={{ fontSize: 11, color: 'var(--c-muted)', marginTop: 10 }}>soporte@pidoo.es</div>
            </div>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="shell-lista" style={{ animation: 'fadeIn 0.3s ease' }}>
      {/* Avatar y datos */}
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: 24 }}>
        <input ref={avatarRef} type="file" accept="image/*" hidden onChange={e => e.target.files[0] && subirAvatar(e.target.files[0])} />
        <div style={{ position: 'relative', marginBottom: 12 }}>
          <div style={{
            width: 80, height: 80, borderRadius: 22, background: 'var(--c-primary)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 30, fontWeight: 800, color: '#fff', overflow: 'hidden',
          }}>
            {perfil?.avatar_url
              ? <img src={perfil.avatar_url} alt="" style={{ width: 80, height: 80, objectFit: 'cover' }} />
              : (perfil?.nombre?.[0] || 'U').toUpperCase()
            }
          </div>
          <button onClick={() => avatarRef.current?.click()} style={{
            position: 'absolute', bottom: -4, right: -4, width: 28, height: 28,
            borderRadius: 10, background: 'rgba(0,0,0,0.06)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', border: '2px solid rgba(0,0,0,0.08)',
            cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <Camera size={13} strokeWidth={2} color="var(--c-primary)" />
          </button>
        </div>
        <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--c-text)' }}>
          {perfil?.nombre} {perfil?.apellido || ''}
        </div>
        <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>{user?.email || perfil?.email}</div>
        {perfil?.telefono && <div style={{ fontSize: 12, color: 'var(--c-muted)', marginTop: 2 }}>{perfil.telefono}</div>}
      </div>

      {/* Menu */}
      <div style={{ ...glass, borderRadius: 14 }}>
        {menuItems.map((item, i) => (
          <button key={i} onClick={item.action} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            width: '100%', padding: '14px 16px', border: 'none', background: 'transparent',
            cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 14, fontWeight: 600, color: 'var(--c-text)', textAlign: 'left',
          }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {item.destacado ? (
                // Misma cámara con punto de "grabando" que en la ficha del
                // restaurante: la misma cosa tiene que verse igual en toda la app.
                <span style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
                  <item.icon size={18} strokeWidth={1.8} color="#E4671F" className="pidoo-cam"
                    style={{ animation: 'pidooCamGuino 4.5s ease-in-out infinite' }} />
                  <span className="pidoo-rec" aria-hidden="true" style={{
                    position: 'absolute', top: -1, right: -2,
                    width: 5, height: 5, borderRadius: '50%', background: '#E03B3B',
                    animation: 'pidooRecPulso 1.6s ease-in-out infinite',
                  }} />
                </span>
              ) : (
                <item.icon size={18} strokeWidth={1.8} color="var(--c-muted)" />
              )}
              {item.label}
            </span>
            <ChevronRight size={16} strokeWidth={1.8} color="var(--c-muted)" />
          </button>
        ))}
        <button onClick={logout} style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          width: '100%', padding: '14px 16px', border: 'none', background: 'transparent',
          cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, fontWeight: 600,
          color: '#EF4444', textAlign: 'left',
        }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <LogOut size={18} strokeWidth={1.8} color="#EF4444" />
            Cerrar sesión
          </span>
          <ChevronRight size={16} strokeWidth={1.8} color="var(--c-muted)" />
        </button>
      </div>

      {/* Eliminar cuenta — sutil, no dominante */}
      <div style={{ marginTop: 24, marginBottom: 12, textAlign: 'center' }}>
        <button onClick={() => { setShowDeleteModal(true); setDeleteConfirmText(''); setDeleteError(null) }} style={{
          background: 'transparent', border: 'none', color: 'var(--c-muted)',
          fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
          textDecoration: 'underline', padding: 6, opacity: 0.7,
        }}>
          Eliminar mi cuenta
        </button>
      </div>

      {/* Modal Eliminar Cuenta */}
      {showDeleteModal && (
        <div className="modal-overlay" style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0,0,0,0.8)', zIndex: 1100,
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center',
        }} onClick={e => { if (e.target === e.currentTarget && !deleting) setShowDeleteModal(false) }}>
          <div className="modal-sheet" style={{
            width: '100%', maxWidth: 420, background: '#FFFFFF',
            borderRadius: '20px 20px 0 0', padding: 24, animation: 'slideUp 0.3s ease',
            boxShadow: '0 -8px 32px rgba(0,0,0,0.18)',
            border: '1px solid rgba(239,68,68,0.25)', borderBottom: 'none',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div style={{
                width: 38, height: 38, borderRadius: 12,
                background: 'rgba(239,68,68,0.15)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <AlertTriangle size={20} color="#EF4444" strokeWidth={2} />
              </div>
              <h3 style={{ fontSize: 17, fontWeight: 800, color: '#1A1815' }}>Eliminar cuenta</h3>
            </div>

            <p style={{ fontSize: 13, color: 'var(--c-muted)', lineHeight: 1.5, marginBottom: 16 }}>
              Esta acción es <strong style={{ color: '#EF4444' }}>permanente y no se puede deshacer</strong>. Se eliminarán tu perfil, direcciones, notificaciones y datos de la app. Tu historial de pedidos se conserva de forma anónima por obligación legal/contable. No podrás recuperar la cuenta.
            </p>

            <label style={{ ...labelStyle, color: 'rgba(239,68,68,0.7)' }}>Escribe ELIMINAR para confirmar</label>
            <input
              value={deleteConfirmText}
              onChange={e => setDeleteConfirmText(e.target.value)}
              placeholder="ELIMINAR"
              autoCapitalize="characters"
              autoComplete="off"
              style={{ ...inputDark, borderBottom: '2px solid rgba(239,68,68,0.4)', marginBottom: 14 }}
            />

            {deleteError && (
              <div style={{
                fontSize: 12, color: '#EF4444', marginBottom: 12,
                padding: 10, background: 'rgba(239,68,68,0.08)', borderRadius: 8,
              }}>{deleteError}</div>
            )}

            <button
              onClick={handleEliminarCuenta}
              disabled={deleting || deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR'}
              style={{
                width: '100%', padding: '14px', borderRadius: 12, border: 'none',
                background: (deleting || deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR')
                  ? 'rgba(220,38,38,0.20)'
                  : '#B5564A',
                color: (deleting || deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR') ? '#9A1F1F' : '#fff', fontSize: 14, fontWeight: 700,
                cursor: (deleting || deleteConfirmText.trim().toUpperCase() !== 'ELIMINAR') ? 'default' : 'pointer',
                fontFamily: 'inherit', marginBottom: 8,
              }}>
              {deleting ? 'Eliminando...' : 'Eliminar mi cuenta definitivamente'}
            </button>
            <button
              onClick={() => !deleting && setShowDeleteModal(false)}
              disabled={deleting}
              style={{
                width: '100%', padding: '12px', borderRadius: 12,
                border: '1px solid rgba(0,0,0,0.08)',
                background: 'transparent', color: 'var(--c-muted)',
                fontSize: 13, cursor: deleting ? 'default' : 'pointer', fontFamily: 'inherit',
              }}>
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

function PromosSection() {
  const { perfil } = useAuth()
  const [promos, setPromos] = useState([])
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    supabase.from('promociones_visibles').select('*, establecimientos(nombre, logo_url, latitud, longitud, radio_cobertura_km, activo, estado, visible_en_marketplace)')
      .eq('activa', true)
      .or('fecha_fin.is.null,fecha_fin.gt.' + new Date().toISOString())
      .then(({ data }) => { setPromos(data || []); setLoading(false) })
  }, [])

  // Solo mostrar promos de restaurantes que le APARECEN al usuario en el listado:
  // activos (Abierto/Cerrado toggle), verificados (estado='activo') y dentro del radio
  // que el propio restaurante configuró (si el usuario tiene ubicación guardada). Mismo
  // criterio que el Home, para no anunciar promos de sitios que no puede pedir.
  const RADIO_DEFAULT = 15
  const promosVisibles = promos.filter(p => {
    const e = p.establecimientos
    if (!e) return false
    if (e.activo !== true || e.estado !== 'activo') return false
    // Fuera del marketplace (Max's): su promo no se anuncia aquí, igual que en el Home.
    if (e.visible_en_marketplace !== true) return false
    if (perfil?.latitud && perfil?.longitud && e.latitud && e.longitud) {
      const dist = haversineKm(perfil.latitud, perfil.longitud, e.latitud, e.longitud)
      if (dist > (e.radio_cobertura_km || RADIO_DEFAULT)) return false
    }
    return true
  })

  return (
    <>
      <h2 style={{ fontSize: 18, fontWeight: 800, marginBottom: 16 }}>Promociones</h2>
      {loading && <div style={{ textAlign: 'center', padding: 30, color: 'var(--c-muted)' }}>Cargando...</div>}
      {!loading && promosVisibles.length === 0 && (
        <div style={{ background: 'rgba(0,0,0,0.05)', borderRadius: 14, padding: 24, textAlign: 'center', border: '1px solid rgba(0,0,0,0.06)' }}>
          <Tag size={32} strokeWidth={1.5} color="var(--c-muted)" style={{ marginBottom: 12 }} />
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>Sin promociones activas</div>
          <div style={{ fontSize: 12, color: 'var(--c-muted)' }}>Las promociones aparecen aqui cuando los restaurantes las publican</div>
        </div>
      )}
      {promosVisibles.map(p => (
        <div key={p.id} style={{
          background: 'rgba(0,0,0,0.05)', borderRadius: 14, padding: '14px 16px',
          border: '1px solid rgba(220,38,38,0.2)', marginBottom: 10,
          display: 'flex', alignItems: 'center', gap: 12,
        }}>
          <div style={{ width: 44, height: 44, borderRadius: 12, overflow: 'hidden', background: 'rgba(0,0,0,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>
            {p.establecimientos?.logo_url ? <img src={p.establecimientos.logo_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : '🍽️'}
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 14, color: '#EF4444' }}>{p.titulo}</div>
            <div style={{ fontSize: 12, color: 'var(--c-muted)' }}>{p.establecimientos?.nombre}</div>
            {p.minimo_compra > 0 && <div style={{ fontSize: 11, color: 'var(--c-muted)' }}>Min. {p.minimo_compra}€</div>}
          </div>
          <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: 'rgba(220,38,38,0.12)', color: '#EF4444' }}>
            {p.tipo === 'descuento_porcentaje' || (p.tipo === 'oferta' && p.valor) ? `${p.valor}%` : p.tipo === 'descuento_fijo' ? `${p.valor}€` : p.tipo === '2x1' ? '2x1' : p.tipo === 'oferta' ? 'Oferta' : 'Gratis'}
          </span>
        </div>
      ))}
    </>
  )
}

const glass = {
  background: 'rgba(0,0,0,0.06)', borderRadius: 14,
  border: '1px solid rgba(0,0,0,0.08)',
  backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
}

const inputDark = {
  width: '100%', padding: '14px 16px', borderRadius: 14,
  border: '1px solid #E8E1D3', fontSize: 14, fontFamily: 'inherit',
  background: '#EFE9DD', color: '#1A1815', outline: 'none',
  boxSizing: 'border-box',
}

const labelStyle = {
  fontSize: 11, fontWeight: 700, color: '#6B6356',
  marginBottom: 6, display: 'block', letterSpacing: '0.05em', textTransform: 'uppercase',
}
