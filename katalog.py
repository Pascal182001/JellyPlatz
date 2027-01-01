#!/usr/bin/env python3
"""Trägt ein gebautes Paket in manifest.json ein (Katalog für Jellyfin). Aufruf: katalog.py <Paket.zip> "<Was ist neu>"
Ältere Fassungen bleiben stehen. Danach manifest.json hochladen und das ZIP an das Release v<Version> hängen."""
import hashlib, json, os, re, sys, time
REPO = 'Pascal182001/JellyPlatz'
here = os.path.dirname(os.path.abspath(__file__))
path, news = sys.argv[1:3]
version = re.search(r'_(\d+\.\d+\.\d+\.\d+)\.zip$', path).group(1)
target = os.path.join(here, 'manifest.json')
m = json.load(open(target, encoding='utf-8')) if os.path.exists(target) else [{'guid': '5b0f1a86-9d0c-4b1e-8a63-7d1f3c2e9a54', 'name': 'JellyPlatz',
    'overview': 'Netflix-artige Oberfläche für Jellyfin', 'owner': 'Pascal182001', 'category': 'General',
    'description': 'Netflix-artige Oberfläche für Fernseher und Browser: Reihen, Trailer, Bewertungen, Filmstart. Einstellungen im Dashboard unter JellyPlatz.',
    'imageUrl': 'https://raw.githubusercontent.com/%s/main/Web/stern-klein.png' % REPO, 'versions': []}]
entry = {'version': version, 'changelog': news, 'targetAbi': '12.4.0.0',
    'sourceUrl': 'https://github.com/%s/releases/download/v%s/%s' % (REPO, version, os.path.basename(path)),
    'checksum': hashlib.md5(open(path, 'rb').read()).hexdigest(), 'timestamp': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
m[0]['versions'] = [entry] + [v for v in m[0]['versions'] if v['version'] != version]
json.dump(m, open(target, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print('eingetragen:', version, entry['checksum'])
