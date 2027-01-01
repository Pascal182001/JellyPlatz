#!/bin/bash
# Baut das Add-on. Aufruf: plugin/bauen.sh <Zielordner>   (Quelle wird kopiert, weil macOS auf Netzlaufwerken ._-Dateien anlegt)
set -e
Q="$(cd "$(dirname "$0")" && pwd)"; Z="${1:?Zielordner fehlt}"; T="$Z/quelle"; export DOTNET_CLI_TELEMETRY_OPTOUT=1
rm -rf "$T" "$Z/fertig"; mkdir -p "$T"; rsync -a --exclude '._*' --exclude bauen.sh --exclude .git --exclude ausgabe --exclude docs "$Q/" "$T/"
"$(command -v dotnet || echo "$HOME/.dotnet/dotnet")" build "$T/Jellyfin.Plugin.JellyPlatz.csproj" -c Release -o "$Z/fertig" --nologo -v q
ls -la "$Z/fertig/"*.dll
# Paket für den Plugin-Katalog: ZIP und manifest.json. ADRESSE = wo beide später liegen
V=$(sed -n 's:.*<Version>\(.*\)</Version>.*:\1:p' "$Q/Jellyfin.Plugin.JellyPlatz.csproj")
A="${ADRESSE:-http://127.0.0.1:18098}"; rm -rf "$Z/paket"; mkdir -p "$Z/paket"; cp "$Z/fertig/Jellyfin.Plugin.JellyPlatz.dll" "$Z/paket/"; cp "$Q/Web/stern-klein.png" "$Z/paket/jellyplatz.png"
(cd "$Z/paket" && zip -qX "jellyplatz_$V.zip" Jellyfin.Plugin.JellyPlatz.dll && rm Jellyfin.Plugin.JellyPlatz.dll)
M=$(md5 -q "$Z/paket/jellyplatz_$V.zip" 2>/dev/null || md5sum "$Z/paket/jellyplatz_$V.zip" | cut -d' ' -f1)
cat > "$Z/paket/manifest.json" <<J
[{"guid":"5b0f1a86-9d0c-4b1e-8a63-7d1f3c2e9a54","name":"JellyPlatz","description":"Netflix-artige Oberfläche für Fernseher und Browser: Reihen, Trailer, Bewertungen, Filmstart. Einstellungen im Dashboard unter JellyPlatz.","overview":"Netflix-artige Oberfläche für Jellyfin","owner":"JellyPlatz","category":"General","imageUrl":"$A/jellyplatz.png",
"versions":[{"version":"$V","changelog":"Erste Fassung als Add-on","targetAbi":"12.4.0.0","sourceUrl":"$A/jellyplatz_$V.zip","checksum":"$M","timestamp":"$(date -u +%Y-%m-%dT%H:%M:%SZ)"}]}]
J
ls -la "$Z/paket"
