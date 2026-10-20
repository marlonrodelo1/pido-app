#!/usr/bin/env bash
#
# Solo LEE. Lista los archives de Xcode de esta Mac (de todas las apps) con su
# version, el Xcode y el SDK con que se compilaron y si adoptan UIScene.
#
#   bash scripts/ios/mirar-archives.sh
#
# Lo que hay que buscar: una linea con "iphoneos27" y "escenas: NO" es un build
# que se cierra al abrirse en los iPhone con iOS 27 (pantalla negra, siempre).
# Con iphoneos26 o anterior y "escenas: NO" todavia abre.

PB=/usr/libexec/PlistBuddy
ESC=':UIApplicationSceneManifest:UISceneConfigurations:UIWindowSceneSessionRoleApplication:0:UISceneDelegateClassName'

shopt -s nullglob
ARCHIVES=("$HOME"/Library/Developer/Xcode/Archives/*/*.xcarchive "$HOME"/Desktop/*.xcarchive)
if [ ${#ARCHIVES[@]} -eq 0 ]; then
  echo "No hay archives en esta Mac."
  exit 0
fi

for A in "${ARCHIVES[@]}"; do
  P="$(ls -d "$A"/Products/Applications/*.app 2>/dev/null | head -1)/Info.plist"
  [ -f "$P" ] || continue
  BUNDLE="$($PB -c 'Print :CFBundleIdentifier' "$P" 2>/dev/null)"
  VERSION="$($PB -c 'Print :CFBundleShortVersionString' "$P" 2>/dev/null)"
  BUILD="$($PB -c 'Print :CFBundleVersion' "$P" 2>/dev/null)"
  XCODE="$($PB -c 'Print :DTXcode' "$P" 2>/dev/null)"
  SDK="$($PB -c 'Print :DTSDKName' "$P" 2>/dev/null)"
  ESCENA="$($PB -c "Print $ESC" "$P" 2>/dev/null || echo NO)"
  FECHA="$(stat -f '%Sm' -t '%Y-%m-%d %H:%M' "$A")"
  echo "$FECHA  $BUNDLE  $VERSION ($BUILD)  Xcode $XCODE  $SDK  escenas: $ESCENA"
done | sort
