#!/usr/bin/env bash
#
# Comprueba en el simulador de la Mac que la app ARRANCA y sigue viva, antes de
# gastar una subida a la App Store (y una ronda de revision).
#
#   bash scripts/ios/probar-simulador.sh        # el iOS mas nuevo que haya (27)
#   bash scripts/ios/probar-simulador.sh 26     # un iOS concreto
#
# Se lanza DESPUES del comando del PASO 5 de docs/SUBIR-VERSION.md (git, npm
# run build y cap sync ya hechos): este script no compila la web.
#
# Nace del 20-10-2026: compilada con Xcode 27 sin el ciclo de vida UIScene, la
# app se cierra al abrirse en cualquier iPhone con iOS 27 (le paso a Gonper
# Socio). El simulador de iOS 27 lo caza en un minuto.
#
# Lo que hace: compila para el simulador, instala limpio, arranca, espera y mira
# si la app sigue viva y si la web se ha cargado una sola vez. Luego prueba un
# enlace de restaurante con la app abierta y con la app cerrada (arranque en
# frio), que es lo que cambia con UIScene. Deja capturas en el Escritorio.
#
# NO usa `log show`: en esta Mac se quedo colgado el 20-10-2026.
# No borra nada del entorno (regla 1): compila en su propia carpeta de /tmp.

set -euo pipefail

BUNDLE="co.median.ios.bnlkxpx"
ENLACE_PRUEBA="com.pidoo.app://r/duende-burger"
IOS_PEDIDO="${1:-}"

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$RAIZ"
DD="/tmp/${BUNDLE}-simulador"
CONSOLA="/tmp/${BUNDLE}-consola.log"

echo "==> 1/4  Buscando simulador"
# `simctl list` agrupa por version: "-- iOS 27.0 --" y debajo los aparatos con
# su UDID entre parentesis. Se queda con un iPhone del iOS mas alto (o del pedido).
UDID_Y_VERSION="$(xcrun simctl list devices available | awk -v pedido="$IOS_PEDIDO" '
  /^-- iOS / { version = $3; next }
  /^-- /     { version = ""; next }
  version != "" && /iPhone/ && match($0, /\([0-9A-F]+-[0-9A-F]+-[0-9A-F]+-[0-9A-F]+-[0-9A-F]+\)/) {
    if (pedido == "" || version == pedido || index(version, pedido ".") == 1) {
      print version, substr($0, RSTART + 1, RLENGTH - 2)
    }
  }' | sort -t. -k1,1n -k2,2n | tail -1)"

if [ -z "$UDID_Y_VERSION" ]; then
  echo "ERROR: no hay ningun simulador de iPhone${IOS_PEDIDO:+ con iOS $IOS_PEDIDO}."
  echo "       Runtimes instalados:"
  xcrun simctl list runtimes available | sed 's/^/         /'
  exit 1
fi
VERSION_SIM="${UDID_Y_VERSION%% *}"
UDID="${UDID_Y_VERSION##* }"
echo "    iPhone con iOS $VERSION_SIM ($UDID)"

echo "==> 2/4  Compilando para el simulador (la primera vez tarda 5-10 min; no cierres la ventana)"
# CAPACITOR_DEBUG=true solo para esta prueba: con el Capacitor de SPM es lo que
# hace que la app escriba "Loading app at" en la consola, que es como se sabe
# que la web ha cargado. El archive de la tienda no lo lleva.
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -destination "id=$UDID" -derivedDataPath "$DD" \
  CODE_SIGNING_ALLOWED=NO CAPACITOR_DEBUG=true -quiet build
APP="$DD/Build/Products/Debug-iphonesimulator/App.app"

ESCENA="$(/usr/libexec/PlistBuddy -c 'Print :UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName' "$APP/Info.plist" 2>/dev/null || true)"
if [ "$ESCENA" != "App.SceneDelegate" ]; then
  echo "FALLO: la app compilada no declara escenas (UISceneDelegateClassName='$ESCENA')."
  exit 1
fi
echo "    escenas en el binario: $ESCENA"

# Sin `| grep -q`: con pipefail, grep cierra el pipe al encontrarlo, launchctl
# muere con SIGPIPE y daria "se ha cerrado" justo cuando esta viva.
sigue_viva() {
  local procesos
  procesos="$(xcrun simctl spawn "$UDID" launchctl list 2>/dev/null || true)"
  [[ "$procesos" == *"UIKitApplication:$BUNDLE"* ]]
}

echo "==> 3/4  Arrancando en iOS $VERSION_SIM"
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b >/dev/null
open -a Simulator 2>/dev/null || true
xcrun simctl uninstall "$UDID" "$BUNDLE" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"

# Sin esto, el primer `simctl openurl` de un esquema propio saca el dialogo
# "Abrir en App?" y la app no se abre hasta que alguien pulsa Abrir. Ajuste
# interno de iOS, no documentado: si deja de valer, el arranque en frio solo AVISA.
ESQUEMA="${ENLACE_PRUEBA%%://*}"
xcrun simctl spawn "$UDID" defaults write com.apple.launchservices.schemeapproval \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->$ESQUEMA" -string "$BUNDLE" 2>/dev/null || true

# --console-pty: la salida de la app sale linea a linea al archivo. simctl se
# queda enganchado hasta que la app muere, por eso va en segundo plano.
xcrun simctl launch --console-pty "$UDID" "$BUNDLE" >"$CONSOLA" 2>&1 &
sleep 12

FALLOS=0
AVISOS=0
if sigue_viva; then
  echo "    OK: la app sigue abierta a los 12 segundos"
else
  echo "    FALLO: la app se ha cerrado sola. Final de la consola:"
  tail -20 "$CONSOLA" | sed 's/^/      /'
  FALLOS=1
fi

# Que siga viva no basta: con la ventana mal enganchada puede quedarse abierta
# en negro, sin web. La web tiene que cargarse UNA vez: 0 es pantalla negra, 2
# son dos ventanas.
CARGAS="$(grep -c "Loading app at" "$CONSOLA" || true)"
CARGAS="${CARGAS:-0}"
if [ "$CARGAS" -eq 1 ]; then
  echo "    OK: la web se ha cargado una vez"
elif [ "$CARGAS" -eq 0 ]; then
  echo "    FALLO: la web no se ha cargado (pantalla negra). Mira la captura."
  FALLOS=1
else
  echo "    FALLO: la web se ha cargado $CARGAS veces (dos ventanas). Revisar el SceneDelegate."
  FALLOS=1
fi
xcrun simctl io "$UDID" screenshot "$HOME/Desktop/prueba-pidoo-ios${VERSION_SIM}-arranque.png" >/dev/null 2>&1 || true

echo "==> 4/4  Enlaces ($ENLACE_PRUEBA)"
if [ "$FALLOS" -eq 0 ]; then
  # Con la app abierta: llega por scene(_:openURLContexts:).
  xcrun simctl openurl "$UDID" "$ENLACE_PRUEBA"
  sleep 5
  if sigue_viva; then
    echo "    OK: enlace con la app abierta"
  else
    echo "    FALLO: la app se cerro al recibir el enlace con la app abierta"
    FALLOS=1
  fi
  xcrun simctl io "$UDID" screenshot "$HOME/Desktop/prueba-pidoo-ios${VERSION_SIM}-enlace-abierta.png" >/dev/null 2>&1 || true

  # Con la app cerrada: arranca desde el enlace (connectionOptions.urlContexts).
  xcrun simctl terminate "$UDID" "$BUNDLE" 2>/dev/null || true
  sleep 2
  xcrun simctl openurl "$UDID" "$ENLACE_PRUEBA"
  sleep 10
  if sigue_viva; then
    echo "    OK: enlace con la app cerrada (arranque en frio)"
  else
    echo "    AVISO: la app no arranco desde el enlace con la app cerrada."
    echo "           Si en el simulador sale el dialogo \"Abrir en\", pulsa Abrir y"
    echo "           comprueba que la app abre en Duende Burger. Si no sale, es un fallo."
    AVISOS=1
  fi
  xcrun simctl io "$UDID" screenshot "$HOME/Desktop/prueba-pidoo-ios${VERSION_SIM}-enlace-cerrada.png" >/dev/null 2>&1 || true
else
  echo "    saltado: la app no arranca"
fi

echo
echo "Consola de la app: $CONSOLA"
echo "Capturas: ~/Desktop/prueba-pidoo-ios${VERSION_SIM}-*.png"
if [ "$FALLOS" -ne 0 ]; then
  echo "RESULTADO: FALLA en iOS $VERSION_SIM. No subas esta version."
  exit 1
fi
if [ "$AVISOS" -ne 0 ]; then
  echo "RESULTADO: arranca bien en iOS $VERSION_SIM, con un AVISO (mira arriba)."
  exit 0
fi
echo "RESULTADO: arranca bien en iOS $VERSION_SIM."
