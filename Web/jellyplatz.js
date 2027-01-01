/* JellyPlatz: Oberfläche für Jellyfin 12.4 (TV und Browser). Nur ES5-nahe Syntax wegen webOS 5.6. */
(function () {
  'use strict';
  if (window.__nfHome) return;
  window.__nfHome = true;

  // ---- Einstellungen: kommen vom Add-on (window.JellyPlatzConfig), die Werte hier gelten nur, wenn dort etwas fehlt ----
  var C = window.JellyPlatzConfig || {};
  function opt(name, def) { return C[name] === undefined || C[name] === null ? def : C[name]; }
  var TARGET = opt('target', 'both');                 // both, tv oder browser
  var PER_ROW = opt('perRow', 50);                    // Titel je Reihe; Cover werden nur rund um den Cursor geladen
  var MAX_AGE = opt('reloadMinutes', 60) * 60000;     // Reihen danach neu laden, sonst Startseite nur aus-/einblenden
  var ROWS = opt('rows', []);                         // Reihen der Startseite in Reihenfolge: new:<Bibliothek>, suggest, genres, resume; leer = automatisch
  var SOURCES = opt('sourceLibraries', []);           // Bibliotheken für Vorschläge und Genres; leer = alle Filmbibliotheken
  var GENRES = opt('genres', []);
  var SUGGEST_MIN = opt('suggestMode', 'rating') === 'rating' ? opt('suggestMin', 6.5) : 0;
  var BAR_HIDDEN = opt('barHidden', []);              // Bibliotheken, die nicht in der oberen Leiste stehen
  var SORT = opt('sort', 'neu'), SORT_FIXED = opt('sortFixed', true), UNSEEN = opt('unseenOnly', false), CHECKS = opt('playedCheck', true);
  var COLS_TV = opt('columnsTv', 9), COLS_WEB = opt('columnsBrowser', 14);
  var TRAILERS = { home: opt('trailerHome', true), lib: opt('trailerLibrary', true), det: opt('trailerDetail', true) };
  var SOUND = opt('trailerSound', true);              // blockt der Browser den Ton, läuft der Trailer stumm
  var VOLUME = opt('trailerVolume', 80) / 100;        // nur Trailer, der Film selbst ist nicht betroffen
  var TRAILER_DELAY = Math.max(250, opt('trailerDelay', 0.25) * 1000);      // darunter würde beim schnellen Blättern jeder Trailer geladen
  // Detailseite am TV: Film startet so viele Sekunden nach dem Trailer (ohne Trailer: nach dem Öffnen), später in Vollbild
  var FILM = opt('film', true), FILM_DELAY = opt('filmDelay', 1), FILM_FULL = Math.max(1, opt('filmFullscreen', 60));
  // Von selbst zum nächsten Film, wenn niemand etwas drückt (Sekunden)
  var NEXT_AFTER_TRAILER = opt('nextAfterTrailer', 10), NEXT_WITHOUT_TRAILER = opt('nextWithoutTrailer', 30);
  var AUTO_LIMIT = opt('idleMinutes', 30) * 60;       // so lange ohne Eingabe, dann stehen bleiben (OLED, Bildschirmschoner)
  var RATINGS = opt('ratings', true), RATE_HOME = RATINGS && opt('ratingsHome', true), RATE_LIB = RATINGS && opt('ratingsLibrary', true);
  // Nummern in SCORES: unter den Covern (höchstens 3), oben neben dem Titel, Detailseite
  var PORTALS = { cover: opt('portalsCover', [0, 1, 2]), hero: opt('portalsHero', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), det: opt('portalsDetail', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) };

  var api = function () { return window.ApiClient; };
  var root = null, rows = [], r = 0, cols = [], timer = null, heroTimer = null, loading = false, builtFor = null, builtAt = 0, visible = false, stale = false;
  var picking = false;      // Startfilm wird gerade ausgewählt
  var trailerCache = {};
  var known = {};           // Filme der Startseite: die Detailseite hat Typ und Bild damit sofort

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;   // textContent: Filmtexte nie als HTML einsetzen
    return e;
  }
  // Nur TV-Ansicht oder breiter Desktop-Browser; Handy und Tablet behalten die normale Oberfläche
  function supported() {
    if (document.documentElement.classList.contains('layout-tv')) return TARGET !== 'browser';
    return TARGET !== 'tv' &&
      (window.innerWidth >= 1100 && !window.matchMedia('(pointer: coarse)').matches);
  }
  function isHome() { return /^#\/home(\.html)?(\?(?!.*tab=[1-9]).*)?$/.test(location.hash); }
  // Eigene Seiten: 'home' (Startseite), 'fav' (Favoriten, bei Jellyfin #/home?tab=1), 'lib:<Id>' (eine Bibliothek)
  var kind = 'home', savedHome = null, job = 0, favDirty = false, resumeAt = null;
  function isFav() { return /^#\/home(\.html)?\?(.*&)?tab=1(?!\d)/.test(location.hash); }
  function wanted() { if (isHome()) return 'home'; if (isFav()) return 'fav'; var v = libView(); return v ? 'lib:' + v.Id : null; }
  // Seite wechseln: die Startseite bleibt fertig im Hintergrund, Favoriten und Bibliotheken werden bei jedem Aufruf frisch geladen
  function switchTo(k) {
    if (k === kind) return;
    hide();
    if (loading || picking || kind !== 'home') destroy();
    if (kind === 'home') savedHome = root && { root: root, rows: rows, cols: cols, r: r, builtFor: builtFor, builtAt: builtAt };
    root = null; rows = []; cols = []; r = 0; L = null;
    kind = k; failedAt = 0; resumeAt = null;
    if (k === 'home' && savedHome) {
      root = savedHome.root; rows = savedHome.rows; cols = savedHome.cols; r = savedHome.r;
      builtFor = savedHome.builtFor; builtAt = savedHome.builtAt; savedHome = null;
    }
  }
  function setOn(on) {
    document.documentElement.classList.toggle('nf-on', on);
    document.documentElement.classList.toggle('nf-onlib', on && isLib());
  }
  function detailId() { var m = /^#\/details\?(?:.*&)?id=([0-9a-f]+)/i.exec(location.hash); return m && m[1]; }
  // Detailseite: Jellyfin fordert Cover, Besetzung und Logo viel größer an, als sie angezeigt werden.
  // Hier nur die Anfrage verkleinern (echte Pixel); die Originale auf dem Server bleiben unverändert.
  function sharp() { return window.innerWidth * (window.devicePixelRatio || 1) > 2000; }      // 4K, Retina: größere Bilder
  function smallerImages() {
    var a = api();
    if (!a || a.nfSmall || !a.getScaledImageUrl) return;
    var original = a.getScaledImageUrl, dpr = window.devicePixelRatio || 1;
    a.nfSmall = true;
    a.getScaledImageUrl = function (id, o) {
      if (o && !o.maxWidth && document.documentElement.classList.contains('nf-det')) {
        if (o.type === 'Logo' && !o.width && !o.fillWidth) {
          var n = {}, k;
          for (k in o) n[k] = o[k];
          n.maxWidth = Math.round((sharp() ? 640 : 400) / dpr); n.quality = 85;
          o = n;
        }
      }
      return original.call(this, id, o);
    };
  }
  // Kacheln und Cover: Jellyfin legt die Adresse in data-src ab und lädt erst, wenn die Kachel sichtbar wird.
  // Dazwischen wird die Größe in der Adresse ersetzt: Cover 480 px, kleine Hochkant-Kacheln 280 px breit.
  function shrinkCards(node) {
    if (node.nodeType !== 1) return;
    var list = [].slice.call(node.querySelectorAll('[data-src*="fillWidth="]'));
    if (node.getAttribute('data-src')) list.push(node);
    list.forEach(function (n) {
      var u = n.getAttribute('data-src'), w = /fillWidth=(\d+)/.exec(u), h = /fillHeight=(\d+)/.exec(u);
      if (!w || !h) return;
      w = +w[1]; h = +h[1];
      var dpr = window.devicePixelRatio || 1;
      var want = h > w ? (w / dpr >= 400 ? 480 : 280) : Math.round(w / dpr);
      if (want >= w) return;
      n.setAttribute('data-src', u.replace(/fillWidth=\d+/, 'fillWidth=' + want)
        .replace(/fillHeight=\d+/, 'fillHeight=' + Math.round(h * want / w)).replace(/quality=\d+/, 'quality=82'));
    });
  }
  var cardWatch = window.MutationObserver && new MutationObserver(function (ms) {
    ms.forEach(function (m) { [].forEach.call(m.addedNodes, shrinkCards); });
  });
  function watchCards(on) {
    if (!cardWatch) return;
    cardWatch.disconnect();
    if (!on) return;
    var pages = document.querySelector('.mainAnimatedPages') || document.body;
    shrinkCards(pages);
    cardWatch.observe(pages, { childList: true, subtree: true });
  }
  function img(id, type, tag, width) { return api().getScaledImageUrl(id, { type: type, tag: tag, maxWidth: Math.round(width / (window.devicePixelRatio || 1)), quality: 80 }); }
  function backdrop(it, width) {
    if (it.BackdropImageTags && it.BackdropImageTags.length) return img(it.Id, 'Backdrop', it.BackdropImageTags[0], width);
    if (it.ParentBackdropImageTags && it.ParentBackdropImageTags.length) return img(it.ParentBackdropItemId, 'Backdrop', it.ParentBackdropImageTags[0], width);
    return '';
  }
  function hasCover(it) { return !!(it.ImageTags && it.ImageTags.Primary); }
  // Breite der Cover in echten Pixeln: angezeigt werden bei 1920 höchstens etwa 190 (ausgewählte Kachel); 4K und Retina brauchen mehr
  var coverWidth = 200;
  function cardImage(it) {
    // Cover im Hochformat; bei Folgen das Cover der Serie. Ohne Cover: Querbild mit Titel
    if (it.SeriesId && it.SeriesPrimaryImageTag) return img(it.SeriesId, 'Primary', it.SeriesPrimaryImageTag, coverWidth);
    if (hasCover(it)) return img(it.Id, 'Primary', it.ImageTags.Primary, coverWidth);
    return backdrop(it, 480);
  }
  // liefert alle Trailer-Dateien eines Films (Liste) oder null
  function trailerUrl(id) {
    if (!trailerCache[id]) {
      var a = api(), user = a.getCurrentUserId();
      trailerCache[id] = a.getLocalTrailers(user, id).then(function (list) {
        if (list && list.length) return list;
        // Neue Filme haben ihre Trailer oft nur im Ordner "backdrops"; Jellyfin führt sie als Titelvideos
        return a.getJSON(a.getUrl('Items/' + id + '/ThemeVideos', { UserId: user })).then(function (res) { return res.Items; });
      }).then(function (list) {
        return list && list.length ? list.map(function (t) { return a.getUrl('Videos/' + t.Id + '/stream', { static: true, api_key: a.accessToken() }); }) : null;
      }).catch(function () { delete trailerCache[id]; return null; });
    }
    return trailerCache[id];
  }

  // ---- Feste Bühne für Bild und Trailer, gemeinsam für Start- und Detailseite ----
  // WICHTIG am LG: Ein laufendes Video darf nie im DOM umgehängt werden, webOS lädt es dann neu und
  // bleibt bei 0 s stehen. Darum bleibt die Bühne immer am selben Platz und wechselt nur die Klasse
  // (nf-m-home / nf-m-det); Position und Verläufe macht das CSS.
  var layer = null, mode = null;
  function part(cls) { return layer.querySelector('.' + cls); }
  function setMode(m) {
    if (!layer) {
      if (!m) return;
      layer = el('div'); layer.id = 'nf-layer';
      var stage = el('div', 'nf-stage');
      [el('img', 'nf-bg'), el('div', 'nf-vbox'), el('div', 'nf-shade-l'), el('div', 'nf-shade-b'), el('div', 'nf-dshade')].forEach(function (n) { stage.appendChild(n); });
      layer.appendChild(stage);
      document.body.insertBefore(layer, document.body.firstChild);
    }
    if (m === mode) return;
    mode = m;
    if (!m) stopTrailer();
    layer.classList.remove('nf-away');
    layer.className = m ? 'nf-m-' + m : '';
  }
  function setBg(url) {
    var bg = part('nf-bg');
    if (bg.getAttribute('src') === url) { bg.classList.add('on'); return; }
    bg.classList.remove('on');
    bg.onload = function () { bg.classList.add('on'); };
    if (url) bg.src = url; else bg.removeAttribute('src');
  }

  // ---- Trailer-Player: immer nur EIN Video ----
  // Alle Trailer eines Films laufen einmal nacheinander, nie in Schleife. Zwischen Kachel und
  // Detailseite desselben Films geht es an der alten Stelle weiter. Sind alle durch, bleibt das Bild stehen,
  // bis der Film erneut aufgerufen wird (andere Kachel und zurück, oder Film öffnen); dann wieder von vorn.
  var player = null, playerId = null;
  var seen = {};        // je Film unterbrochen bei: { i: Nummer des Trailers, t: Sekunde }
  var finished = null;  // Film, dessen Trailer gerade durch sind (oder der gestartet wurde)
  var playedId = null;  // Film, dessen Trailer wirklich lief (nicht nur Ladefehler)
  function boxClass(on) {
    player.classList.toggle('on', on);
    part('nf-stage').classList.toggle('playing', on);
  }
  function isRunning(id) { return !!player && playerId === id; }
  // Beenden, Stelle merken, Decoder freigeben (wichtig am TV)
  function stopTrailer() {
    if (!player) return;
    var v = player, id = playerId, src = v.getAttribute('src');
    if (src && v.currentTime > 0 && finished !== id) seen[id] = { i: v.nfIndex, t: v.currentTime };
    boxClass(false);
    player = null; playerId = null;
    if (src) { v.pause(); v.removeAttribute('src'); v.load(); }
    if (v.parentNode) v.parentNode.removeChild(v);
  }
  function startTrailer(id, urls) {
    if (finished === id) return;
    stopTrailer();
    var s = seen[id];
    var v = player = el('video');
    playerId = id;
    v.setAttribute('playsinline', '');
    part('nf-vbox').appendChild(v);
    if (s && s.i < urls.length) load(v, urls, s.i, s.t); else load(v, urls, 0, 0);
  }
  function endTrailers() { var id = playerId; finished = id; delete seen[id]; stopTrailer(); filmSoon(id); }
  // Spielt urls[i] ab Sekunde t und danach die übrigen. Manche Dateien sind am Anfang unsauber geschnitten
  // und brechen beim Start ab: dann dieselbe Datei ab Sekunde 6 versuchen, sonst den nächsten Trailer
  function load(v, urls, i, t) {
    v.nfIndex = i;
    v.src = urls[i] + (t ? '#t=' + t.toFixed(1) : '');
    v.muted = !SOUND;
    v.volume = VOLUME;
    v.onplaying = function () { if (v === player) { boxClass(true); playedId = playerId; } };
    v.onended = function () {
      if (v !== player) return;
      boxClass(false);                          // beim Wechsel zum nächsten Trailer kurz das Bild zeigen
      if (i + 1 < urls.length) load(v, urls, i + 1, 0); else endTrailers();
    };
    v.onerror = function () {
      if (v !== player || !v.getAttribute('src')) return;       // absichtlich gestoppt
      boxClass(false);
      if (!t) load(v, urls, i, 6);
      else if (i + 1 < urls.length) load(v, urls, i + 1, 0);
      else endTrailers();
    };
    var p = v.play();
    if (p && p.catch) p.catch(function (err) { if (v !== player || !err || err.name !== 'NotAllowedError') return; v.muted = true; var q = v.play(); if (q && q.catch) q.catch(function () {}); });
  }

  function mayTrailer() { return isLib() ? TRAILERS.lib : TRAILERS.home; }      // Favoriten zählen zur Hauptseite
  // ---- Hero ----
  function showHero(it) {
    // gleicher Film, Trailer läuft schon (z. B. zurück aus der Kopfzeile): nicht neu starten
    if (isRunning(it.Id) && root.getAttribute('data-item') === it.Id) return;
    var info = root.querySelector('.nf-info');
    clearTimeout(timer);
    clearTimeout(heroTimer);
    stopTrailer();
    if (root.getAttribute('data-item') !== it.Id) { seen = {}; finished = null; }   // anderer Film: Trailer beginnen wieder von vorn
    info.textContent = '';
    var logoId = it.ImageTags && it.ImageTags.Logo ? it.Id : it.ParentLogoItemId;
    var logoTag = it.ImageTags && it.ImageTags.Logo ? it.ImageTags.Logo : it.ParentLogoImageTag;
    if (logoTag) { var l = el('img', 'nf-logo'); l.alt = ''; info.appendChild(l); }
    else info.appendChild(el('h1', 'nf-title', it.SeriesName || it.Name));
    var meta = el('div', 'nf-meta');
    if (it.ProductionYear) meta.appendChild(el('span', '', it.ProductionYear));
    if (it.OfficialRating) meta.appendChild(el('span', 'nf-fsk', it.OfficialRating.replace(/^DE-/, 'FSK ')));
    if (it.RunTimeTicks) { var min = Math.round(it.RunTimeTicks / 600000000); meta.appendChild(el('span', '', (min >= 60 ? Math.floor(min / 60) + ' Std. ' : '') + (min % 60) + ' Min.')); }
    var sc = RATINGS ? scoresOf(it) : null;
    if (RATINGS && !sc && it.CommunityRating) meta.appendChild(el('span', '', '★ ' + it.CommunityRating.toFixed(1)));
    info.appendChild(meta);
    // alle Bewertungen: in der Bibliothek neben der Laufzeit (dort ist es flach), sonst als eigene Zeile darunter
    if (sc) (isLib() ? meta : info).appendChild(scoreRow(sc, 'nf-hs', PORTALS.hero));
    info.appendChild(el('p', 'nf-text', it.Overview || ''));

    // Beim schnellen Blättern nichts laden: Logo und Trailer-Adresse nach 120 ms, Hintergrundbild nach 200 ms,
    // Trailer nach TRAILER_DELAY. Das Bild ist der Fallback, der Trailer blendet sich darüber.
    var key = it.Id, bg = part('nf-bg');
    root.setAttribute('data-item', key);
    bg.onload = null;                         // verspätetes Bild des vorigen Films nicht mehr zeigen
    bg.classList.remove('on');
    heroTimer = setTimeout(function () {
      if (l) l.src = img(logoId, 'Logo', logoTag, sharp() ? 600 : 400);
      if (mayTrailer()) trailerUrl(key);
      if (it.Overview === undefined && isLib()) api().getItem(api().getCurrentUserId(), key).then(function (full) {
        it.Overview = full.Overview || '';
        var t = info.querySelector('.nf-text');
        if (t && root && root.getAttribute('data-item') === key) t.textContent = it.Overview;
      }, function () {});
      heroTimer = setTimeout(function () { setBg(backdrop(it, sharp() ? 1280 : 960)); }, 80);
    }, 120);
    if (mayTrailer()) timer = setTimeout(function () {
      trailerUrl(key).then(function (u) {
        if (u && visible && root && root.getAttribute('data-item') === key) startTrailer(key, u);
      });
    }, TRAILER_DELAY);
  }

  // ---- Reihen und Fokus ----
  // Eine Reihe kennt alle ihre Titel (row.items); Kacheln (row.nodes) gibt es nur rund um den Cursor. Bei 14 Reihen
  // mit je 50 Titeln wären es sonst 700 Kacheln auf einmal, zu viel für ältere Fernseher.
  var rowTimer = null;
  function drawRows() {
    rows.forEach(function (row, i) {
      var c = cols[i], near = i >= r - 1 && i <= r + 2, n;
      row.node.classList.toggle('nf-act', i === r);
      for (n in row.nodes) if (i < r - 2 || i > r + 3 || n < c - 6 || n > c + 15) { row.strip.removeChild(row.nodes[n]); delete row.nodes[n]; }
      if (near) for (n = Math.max(0, c - 4); n <= Math.min(row.items.length - 1, c + 12); n++) if (!row.nodes[n]) row.strip.appendChild(row.nodes[n] = rowCard(row, n));
    });
    // Bilder erst kurz danach: bei gedrückter Taste wird nicht jedes Cover geladen
    clearTimeout(rowTimer);
    rowTimer = setTimeout(function () {
      rows.forEach(function (row) {
        for (var n in row.nodes) {
          var u = row.nodes[n].getAttribute('data-bg');
          if (u) { row.nodes[n].style.backgroundImage = 'url("' + u + '")'; row.nodes[n].removeAttribute('data-bg'); }
        }
      });
    }, 50);
  }
  function rowCard(row, n) {
    var it = row.items[n], b = cardNode(it);
    b.style.left = (4 + n * 9.34).toFixed(2) + 'vw';
    b.addEventListener('focus', function () { r = rows.indexOf(row); cols[r] = row.items.indexOf(it); showHero(it); });
    return b;
  }
  // Steht der Cursor auf einer Kachel (oder nirgends)? Sonst bedient gerade jemand Leiste oder Kopfzeile
  function onCard() { var a = document.activeElement; return !a || a === document.body || a.classList.contains('nf-card'); }
  // quiet: nur die Reihen an die richtige Stelle schieben, den Fokus nicht holen
  function focusCard(quiet) {
    if (isLib()) { gridFocus(); return; }
    var row = rows[r];
    if (!row) { if (quiet) return; var lib = root.querySelector('.nf-lib'); if (lib) lib.focus({ preventScroll: true }); return; }   // leere Favoriten
    drawRows();
    // feste Maße aus dem CSS (Cover 8.64vw + 0.7vw Abstand = knapp 10 nebeneinander, Reihe 6vh + 14.9vw): kein Ausmessen, spart Layout pro Tastendruck
    row.strip.style.transition = Math.abs(cols[r] - (row.at || 0)) > 6 ? 'none' : '';      // weite Sprünge ohne Fahrt durch leere Stellen
    row.at = cols[r];
    row.strip.style.transform = 'translateX(' + (-Math.max(0, cols[r] - 1) * 9.34).toFixed(2) + 'vw)';
    root.querySelector('.nf-track').style.transform = 'translateY(calc(' + (-r * 6) + 'vh - ' + (r * 14.9).toFixed(2) + 'vw))';
    if (!quiet) row.nodes[cols[r]].focus({ preventScroll: true });
  }
  function open(it) {
    finished = null;                          // Film neu geöffnet: Trailer darf wieder laufen
    clearTimeout(timer); clearTimeout(heroWait);
    if (isLib()) root.setAttribute('data-item', it.Id);      // sehr schnell geöffnet: oben stand noch der vorige Film
    // läuft der Trailer schon, bleibt die Startseite stehen, bis die Detailseite ihn übernehmen kann
    if (isRunning(it.Id)) startHandoff(it.Id); else stopTrailer();
    location.hash = '#/details?id=' + it.Id + '&serverId=' + api().serverId();
  }
  // Eine Kachel; Bildadresse steht in data-bg und wird erst bei Bedarf geladen
  function cardNode(it) {
    known[it.Id] = it;
    var b = el('button', 'nf-card');
    b.type = 'button';
    var u = cardImage(it);
    if (u) b.setAttribute('data-bg', u);
    // Auf dem Cover steht der Titel schon; nur bei Folgen und ohne Cover einblenden
    if (it.SeriesName || !hasCover(it)) b.appendChild(el('b', '', it.SeriesName ? it.SeriesName + ' – ' + it.Name : it.Name));
    var pct = it.UserData && it.UserData.PlayedPercentage;
    if (pct) { var bar = el('i'); bar.style.width = pct + '%'; b.appendChild(bar); }
    b.addEventListener('mouseenter', function (e) { if (moved(e) && !(L && L.menu) && document.activeElement !== b) b.focus({ preventScroll: true }); }); // Magic Remote / Maus
    b.addEventListener('click', function () { open(it); });
    b.setAttribute('data-id', it.Id);
    var rate = ratings(it);
    if (rate) b.appendChild(rate);
    return b;
  }
  // spec = { key: Kennung, title, unplayed: nur Ungesehenes, mix: zählt zur Zufallsauswahl, at: Platz in der Reihenfolge }
  function addRow(spec, items) {
    if (!items.length) return;
    var node = el('section', 'nf-row'), strip = el('div', 'nf-strip'), i = 0;
    node.appendChild(el('h2', '', spec.title));
    node.appendChild(strip);
    while (i < rows.length && rows[i].spot <= spec.at) i++;
    var row = { node: node, strip: strip, items: items, nodes: {}, unplayedOnly: spec.unplayed, title: spec.title, key: spec.key, mix: spec.mix, spot: spec.at };
    root.querySelector('.nf-track').insertBefore(node, rows[i] ? rows[i].node : null);
    if (rows.length && i <= r) r++;                  // oberhalb des Cursors eingefügt
    rows.splice(i, 0, row); cols.splice(i, 0, 0);
  }
  // Nach einem Film nur "Weiterschauen" neu laden; alle anderen Reihen und die Position bleiben
  var resumeSpec = null;
  function refreshResume() {
    var mine = root;
    if (!resumeSpec) return;
    queryOrFail(RESUME).then(function (items) {
      if (root !== mine || !root) { stale = true; return; }      // inzwischen andere Seite: später nachholen
      var old = -1;
      rows.forEach(function (w, n) { if (w.key === 'resume') old = n; });
      if (old >= 0 && items.length) {
        var w = rows[old];
        w.items = items; w.nodes = {}; w.strip.textContent = '';
        cols[old] = Math.min(cols[old], items.length - 1);
      } else if (old >= 0) {
        rows[old].node.parentNode.removeChild(rows[old].node); rows.splice(old, 1); cols.splice(old, 1);
        if (r > old) r--;
      } else addRow(resumeSpec, items);
      r = Math.max(0, Math.min(rows.length - 1, r));
      if (visible) focusCard(!onCard());
    }, function () { stale = true; });               // Server antwortet nicht: alte Reihe behalten, später neu versuchen
  }
  // Auf der Detailseite als "gesehen" markiert: Kachel aus den Reihen mit ungesehenen Filmen nehmen
  var toggled = [];
  var failedAt = 0;        // Server nicht erreichbar: erst nach 30 s neu versuchen
  function dropIfPlayed(id) {
    api().getItem(api().getCurrentUserId(), id).then(function (it) {
      if (kind !== 'home') { toggled.push(id); return; }          // inzwischen andere Seite: später nachholen
      if (!root || !it.UserData || !it.UserData.Played) return;
      for (var i = rows.length - 1; i >= 0; i--) {
        var row = rows[i];
        if (!row.unplayedOnly) continue;
        var gone = -1;
        row.items.forEach(function (x, n) { if (x.Id === id) gone = n; });
        if (gone < 0) continue;
        row.items.splice(gone, 1);
        row.nodes = {}; row.strip.textContent = '';      // Kacheln rücken nach: focusCard() zeichnet sie neu
        if (cols[i] > gone) cols[i]--;
        if (!row.items.length) {      // nichts Ungesehenes mehr: Reihe fällt weg
          row.node.parentNode.removeChild(row.node);
          rows.splice(i, 1); cols.splice(i, 1);
          if (r > i || r >= rows.length) r = Math.max(0, r - 1);
        } else cols[i] = Math.max(0, Math.min(cols[i], row.items.length - 1));
      }
      if (!rows.length) builtAt = 0;                   // gar nichts mehr da: beim nächsten Aufruf neu laden
      if (visible) focusCard(!onCard());
    }, function () {});
  }
  var NEW_TITLE = 'Kürzlich hinzugefügt';
  var SUGGEST_TITLE = 'Vorschläge für dich';
  var RESUME_TITLE = 'Weiterschauen';
  var RESUME = { Filters: 'IsResumable', IncludeItemTypes: 'Movie,Episode', SortBy: 'DatePlayed', SortOrder: 'Descending' };
  function query(extra) { return queryOrFail(extra).then(null, function () { return []; }); }
  function queryOrFail(extra) {                     // wie query(), gibt Fehler aber weiter
    var o = { Recursive: true, IncludeItemTypes: 'Movie,Series', Limit: PER_ROW, Fields: 'Overview', EnableTotalRecordCount: false, EnableImageTypes: 'Primary,Backdrop,Thumb,Logo', ImageTypeLimit: 1 };
    for (var k in extra) o[k] = extra[k];
    return api().getItems(api().getCurrentUserId(), o).then(function (res) { return res.Items || []; });
  }
  function build() {
    if (loading) return;
    loading = true;
    coverWidth = sharp() ? 280 : 200;
    setOn(true);   // Jellyfins eigene Startseite gar nicht erst aufbauen
    builtFor = api().getCurrentUserId(); builtAt = Date.now();
    var my = ++job;
    function failed() { if (my === job) { failedAt = Date.now(); destroy(); } }
    if (kind === 'fav') {
      favDirty = false;
      Promise.all([libraries()].concat(FAVS.map(function (f) { return favorites(f[1], f[2]); }))).then(function (res) {
        assemble(res[0], FAVS.map(function (f, i) { return { key: 'fav' + i, title: f[0], mix: i < 2, at: i, load: function () { return Promise.resolve(res[i + 1]); } }; }), my);
      }).catch(failed);
    } else if (isLib()) {
      buildLib(my).catch(failed);
    } else {
      stale = false;
      Promise.all([libraries(), loadRatings()]).then(function (res) { assemble(res[0], rowPlan(res[0]), my); }).catch(failed);
    }
  }
  // Favoriten-Reihen: [Titel, Typ, Sortierung]; leere Reihen fallen weg
  var FAVS = [['Lieblingsfilme', 'Movie', 'SortName'], ['Lieblingsserien', 'Series', 'SortName'], ['Lieblingsfolgen', 'Episode', 'SeriesSortName,ParentIndexNumber,IndexNumber']];
  var FAV_MAX = 200;        // höchstens so viele Titel je Favoriten-Reihe
  // anders als query(): Fehler weitergeben, sonst sähe ein Serverfehler aus wie "keine Favoriten"
  function favorites(type, sort) {
    return api().getItems(api().getCurrentUserId(), { Recursive: true, Filters: 'IsFavorite', IncludeItemTypes: type, SortBy: sort, Limit: FAV_MAX, Fields: 'Overview',
      EnableTotalRecordCount: false, EnableImageTypes: 'Primary,Backdrop,Thumb,Logo', ImageTypeLimit: 1 }).then(function (res) { return res.Items || []; });
  }
  // Alle Bibliotheken des Benutzers
  function libraries() {
    // alle Bibliotheken des Benutzers in Jellyfins Reihenfolge (die Leiste oben zeigt alle; die Reihen suchen sich ihre per Namen heraus)
    return api().getUserViews({}, api().getCurrentUserId()).then(function (res) { viewsAt = Date.now(); return (views = res.Items || []); });
  }
  function libTypes(v) { return LIB_TYPES[v.CollectionType || '']; }
  // Welche Reihen die Startseite hat. Ohne Einstellung: zwei neue, Vorschläge, Genres, übrige neue, Weiterschauen
  function rowPlan(libs) {
    var video = libs.filter(libTypes), keys = ROWS;
    if (!keys.length) {
      var fresh = video.filter(function (v) { return v.CollectionType === 'movies'; }).concat(video.filter(function (v) { return v.CollectionType !== 'movies'; }))
        .map(function (v) { return 'new:' + v.Id; });
      keys = fresh.slice(0, 2).concat(['suggest', 'genres'], fresh.slice(2), ['resume']);
    }
    var from = video.filter(function (v) { return SOURCES.length ? SOURCES.indexOf(v.Id) >= 0 : v.CollectionType === 'movies'; });
    // aus einer oder mehreren Bibliotheken zufällig; derselbe Film in zwei Bibliotheken kommt nur einmal
    function random(extra) {
      return Promise.all(from.map(function (v) {
        var o = { ParentId: v.Id, IncludeItemTypes: libTypes(v), SortBy: 'Random' };
        for (var k in extra) o[k] = extra[k];
        return query(o);
      })).then(function (lists) {
        if (lists.length === 1) return lists[0];
        var all = [].concat.apply([], lists), had = {};
        all = all.filter(function (it) { var k = (it.Name || '') + '|' + (it.ProductionYear || ''); return had[k] ? false : (had[k] = true); });
        for (var i = all.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = all[i]; all[i] = all[j]; all[j] = t; }
        return all.slice(0, PER_ROW);
      });
    }
    var plan = [], news = 0;
    keys.forEach(function (key) {
      if (key === 'suggest') plan.push({ key: key, title: SUGGEST_TITLE, mix: true, load: function () { return random(SUGGEST_MIN ? { MinCommunityRating: SUGGEST_MIN } : {}); } });
      else if (key === 'genres') GENRES.forEach(function (g) { plan.push({ key: 'genre:' + g, title: g, load: function () { return random({ Genres: g }); } }); });
      else if (key === 'resume') plan.push({ key: key, title: RESUME_TITLE, load: function () { return query(RESUME); } });
      else if (key.slice(0, 4) === 'new:') {
        var v = video.filter(function (x) { return x.Id === key.slice(4); })[0];
        if (!v) return;                               // gelöscht oder für diesen Benutzer nicht freigegeben
        news++;
        plan.push({ key: key, title: news === 1 ? NEW_TITLE : v.CollectionType === 'movies' ? NEW_TITLE + ' – ' + v.Name : v.Name, unplayed: true, mix: news < 3, load: function () {
          return query({ ParentId: v.Id, IncludeItemTypes: libTypes(v), Filters: 'IsUnplayed', SortBy: 'DateCreated', SortOrder: 'Descending' });
        } });
      }
    });
    plan.forEach(function (s, i) { s.at = i; });
    resumeSpec = plan.filter(function (s) { return s.key === 'resume'; })[0] || null;
    return plan;
  }
  var hurry = null;
  // Baut die Seite aus den Reihen auf; my = Nummer des Auftrags, bei Seitenwechsel verfällt er
  // Die ersten drei Reihen sofort; die übrigen (unterhalb des Bildschirms) werden erst danach abgefragt
  function assemble(libs, plan, my) {
    var first = plan.slice(0, 3), rest = plan.slice(3);
    function wait(list) { return Promise.all(list.map(function (s) { return s.load(); })); }
    wait(first).then(function (lists) {
      if (my !== job) return;
      if (wanted() !== kind || root) { loading = false; return; }
      failedAt = 0;
      var mine = root = el('div'); root.id = 'nf-root';
      var area = el('div', 'nf-rows');
      area.appendChild(el('div', 'nf-track'));
      [el('div', 'nf-info'), document.documentElement.classList.contains('layout-tv') ? buttonBar(libs) : null, area].forEach(function (n) { if (n) root.appendChild(n); });
      root.style.display = 'none';
      document.body.appendChild(root);
      root.addEventListener('wheel', wheel);
      rows = []; cols = []; r = 0;
      lists.forEach(function (items, i) { addRow(first[i], items); });
      if (kind === 'fav' && !rows.length) {
        root.querySelector('.nf-info').appendChild(el('h1', 'nf-title', 'Noch keine Favoriten'));
        root.querySelector('.nf-info').appendChild(el('p', 'nf-text', 'Öffne einen Film oder eine Serie und drücke auf das Herz. Danach erscheint der Titel hier.'));
      }
      // Start auf einem zufälligen Film; route() wartet so lange mit dem Anzeigen
      picking = true;
      pickRandom(null).then(function (p) {
        if (my !== job || root !== mine) return;
        picking = false;
        if (!backTo(resumeAt) && p) aim(p);
        resumeAt = null;
        if ((rows.length || kind === 'fav') && !document.hidden && wanted() === kind) show();
      });
      // Übrige Reihen: 1,5 s nach dem Aufbau oder sobald jemand nach unten geht (hurry), immer drei auf einmal
      function more(k) {
        if (my !== job || root !== mine) return;
        var part = rest.slice(k, k + 3);
        if (part.length) {
          wait(part).then(function (lists) {
            if (my !== job || root !== mine) return;
            lists.forEach(function (items, i) { addRow(part[i], items); });
            if (visible) focusCard(true);
            more(k + 3);
          });
          return;
        }
        loading = false;
        if (!rows.length && kind === 'home') { failedAt = Date.now(); destroy(); return; }
        if (!visible) route();
        else if (stale && kind === 'home') { stale = false; refreshResume(); }
      }
      var begun = false;
      hurry = function () { if (!begun) { begun = true; more(0); } };
      if (rest.length && rows.length) setTimeout(hurry, 1500); else hurry();
    });
  }
  // Favoriten nach einer Änderung neu geladen: wieder auf denselben Titel, falls er noch da ist
  function backTo(id) {
    for (var i = 0; id && i < rows.length; i++) for (var n = 0; n < rows[i].items.length; n++) {
      if (rows[i].items[n].Id === id) { r = i; cols[i] = n; return true; }
    }
    return false;
  }
  // ==== Bibliotheksseite: alle Titel als Raster, oben kompakt Infos und kleiner Trailer ====
  // Alle Titel kommen auf einmal (ohne Beschreibung, 1300 Filme = 0,5 MB); Sortieren und Filtern geht dann ohne Server.
  // Im DOM stehen nur die Zeilen rund um den Cursor.
  var L = null, libPrefs = {};
  var LIB_TYPES = { movies: 'Movie', tvshows: 'Series', mixed: 'Movie,Series', '': 'Movie,Series' };   // alles andere (Musik, Fotos ...) bleibt bei Jellyfin
  var views = null, viewsAt = 0;
  function isLib() { return kind.slice(0, 4) === 'lib:'; }
  // Bibliothek zur aktuellen Adresse oder null; andere Reiter (tab=1 ...) und gefilterte Listen bleiben bei Jellyfin
  function libView() {
    var m = /^#\/(movies|tv|list)(?:\.html)?\?(.+)$/.exec(location.hash), q = {}, other = false;
    if (!m) return null;
    m[2].split('&').forEach(function (kv) {
      var p = kv.split('=');
      q[p[0]] = p[1];
      if (!/^(topParentId|parentId|serverId|collectionType|tab)$/.test(p[0])) other = true;
    });
    var id = m[1] === 'list' ? q.parentId : q.topParentId;
    if (!id || other || /^[1-9]/.test(q.tab || '')) return null;
    var v = (views || []).filter(function (x) { return x.Id === id; })[0];
    if (!v && Date.now() - viewsAt > 30000) {        // direkt aufgerufen oder neue Bibliothek: Liste (neu) holen
      viewsAt = Date.now();
      libraries().then(route, function () {});
    }
    return v && LIB_TYPES[v.CollectionType || ''] ? v : null;
  }
  var SORTS = [
    { id: 'az', label: 'A–Z' },
    { id: 'neu', label: 'Neu hinzugefügt', key: function (it) { return it.DateCreated || ''; } },
    { id: 'jahr', label: 'Erscheinungsjahr', key: function (it) { return it.PremiereDate || (it.ProductionYear ? String(it.ProductionYear) : ''); } },
    { id: 'wert', label: 'Bewertung', key: function (it) { var s = scoresOf(it); return (s && s[0]) || it.CommunityRating || 0; } }
  ];
  function letterOf(it) {
    var c = (it.SortName || it.Name || '').charAt(0).toUpperCase();
    if (c.normalize) c = c.normalize('NFD').charAt(0);
    return c >= 'A' && c <= 'Z' ? c : '#';
  }
  // zuletzt gewählte Sortierung, je Gerät und Bibliothek (nur, wenn keine feste Standard-Sortierung eingestellt ist)
  function stored(id, value) {
    try {
      var all = JSON.parse(localStorage.getItem('jellyplatz-sort') || '{}');
      if (value) { all[id] = value; localStorage.setItem('jellyplatz-sort', JSON.stringify(all)); }
      return SORTS.some(function (s) { return s.id === all[id]; }) ? all[id] : null;
    } catch (e) { return null; }
  }
  function buildLib(my) {
    var view = libView(), id = kind.slice(4), tv = document.documentElement.classList.contains('layout-tv'), mine;
    return Promise.all([libraries(), loadRatings()]).then(function (res) {
      var libs = res[0];
      if (my !== job) return null;
      view = view || libs.filter(function (v) { return v.Id === id; })[0];
      // n Spalten, h Zeilenhöhe in vw (passend zum CSS), more = Vorrat, seen = ganz sichtbare Zeilen unterhalb des Cursors
      var n = tv ? COLS_TV : COLS_WEB, gap = tv ? 0.7 : 0.5, w = (tv ? 89.1 : 88.9) / n - gap, h = w * 1.5 + (RATE_LIB ? (tv ? 2.6 : 2.72) : 1.2), seen = Math.max(1, Math.floor(39.1 / h) - 1);
      L = { id: id, all: null, items: [], i: 0, n: n, h: h, more: seen + 5, seen: seen, lines: {}, menu: null };
      if (w * 20.8 > 200) coverWidth = Math.round(w * 2.08 * (sharp() ? 1.4 : 1)) * 10;      // größere Kacheln brauchen mehr Pixel
      L.prefs = libPrefs[id] = libPrefs[id] || { sort: (!SORT_FIXED && stored(id)) || SORT, unseen: UNSEEN, genre: '' };
      mine = root = el('div', 'nf-islib' + (tv ? '' : ' nf-wide')); root.id = 'nf-root';
      var area = el('div', 'nf-grid');
      L.track = el('div', 'nf-gtrack'); area.appendChild(L.track);
      L.ctls = el('div', 'nf-ctls'); L.letters = el('div', 'nf-letters');
      [el('div', 'nf-info'), tv ? buttonBar(libs) : null, area, L.ctls, L.letters].forEach(function (n) { if (n) root.appendChild(n); });
      root.querySelector('.nf-info').appendChild(el('h1', 'nf-title', view ? view.Name : ''));
      root.appendChild(el('style', '', '#nf-root .nf-line .nf-card{flex:0 0 ' + w.toFixed(3) + 'vw;width:' + w.toFixed(3) + 'vw;height:' + (w * 1.5).toFixed(3) + 'vw}' +
        '#nf-root .nf-line .nf-rate{font-size:' + (tv ? 0.8 * Math.min(1, 9 / n) : 0.62 * Math.min(1, 14 / n)).toFixed(3) + 'vw}'));
      controls();
      root.style.display = 'none';
      document.body.appendChild(root);
      root.addEventListener('wheel', wheel);
      root.addEventListener('mousedown', function (e) { if (L && L.menu && !L.menu.contains(e.target)) closeMenu(false); });
      if (!document.hidden && wanted() === kind) show();
      return api().getItems(api().getCurrentUserId(), { ParentId: id, Recursive: true, IncludeItemTypes: view ? LIB_TYPES[view.CollectionType || ''] : 'Movie,Series',
        SortBy: 'SortName', Fields: 'SortName,Genres,DateCreated', EnableTotalRecordCount: false, EnableImageTypes: 'Primary,Backdrop,Logo', ImageTypeLimit: 1 });
    }).then(function (res) {
      if (!res || my !== job || root !== mine) return;
      loading = false; failedAt = 0;
      L.all = res.Items || [];
      var a = document.activeElement, go = !a || !root.contains(a) || a === L.parked;     // niemand hat sich inzwischen wegbewegt
      L.all.forEach(function (it, n) { it.nfN = n; });        // Reihenfolge A–Z, auch als Gleichstand (alte Browser sortieren nicht stabil)
      refilter(resumeAt);
      resumeAt = null;
      if (visible && go) focusCard();
    });
  }
  // Filter und Sortierung anwenden; der Cursor bleibt auf demselben Titel, sonst am Anfang
  function refilter(keep) {
    var p = L.prefs, sort = SORTS.filter(function (s) { return s.id === p.sort; })[0];
    L.items = L.all.filter(function (it) {
      return !(p.unseen && it.UserData && it.UserData.Played) && (!p.genre || (it.Genres || []).indexOf(p.genre) >= 0);
    });
    if (sort.key) L.items.sort(function (a, b) { var x = sort.key(a), y = sort.key(b); return x < y ? 1 : x > y ? -1 : a.nfN - b.nfN; });
    L.i = 0;
    if (keep) L.items.forEach(function (it, n) { if (it.Id === keep) L.i = n; });
    controls();
    letters();
    redraw();
    if (!L.items.length) emptyInfo();
    else if (visible && !root.getAttribute('data-item')) showHero(L.items[L.i]);      // vorher stand dort "Keine Titel"
  }
  function emptyInfo() {
    var info = root.querySelector('.nf-info');
    clearTimeout(heroWait);
    clearTimeout(timer); clearTimeout(heroTimer); stopTrailer();
    root.removeAttribute('data-item');
    if (layer) setBg('');
    info.textContent = '';
    info.appendChild(el('h1', 'nf-title', 'Keine Titel'));
    info.appendChild(el('p', 'nf-text', L.all.length ? 'Zu dieser Auswahl gibt es nichts. Ändere das Genre oder „Nur Ungesehene“.' : 'Diese Bibliothek ist leer.'));
  }
  function redraw() { L.track.textContent = ''; L.lines = {}; drawLines(); place(); restAfter(50); }
  // Raster so schieben, dass über der Zeile mit dem Cursor noch eine zu sehen ist.
  // Ein Druck: 0,3 s weich auslaufend. Schnell hintereinander oder gehalten: gleichmäßig, im Takt der Tasten.
  function place() {
    var top = Math.max(0, Math.floor(L.i / L.n) - 1), now = Date.now(), dt = now - (L.movedAt || 0), fast = dt < 350, far = Math.abs(top - (L.top || 0)) > 3;
    var ms = fast ? Math.max(120, Math.min(300, Math.round(dt * 1.15))) : 300;
    if (top === L.top) { if (L.row !== Math.floor(L.i / L.n)) { L.row = Math.floor(L.i / L.n); restAfter(300); } return; }      // ganz oben: nur der Cursor wandert
    L.row = Math.floor(L.i / L.n);
    L.track.style.transition = far ? 'none' : 'transform ' + ms + 'ms ' + (fast ? 'linear' : 'ease-out');      // weite Sprünge ohne Fahrt durch leere Zeilen
    L.track.style.transform = 'translateY(' + (-top * L.h).toFixed(2) + 'vw)';
    L.top = top; L.movedAt = now;
    L.track.classList.remove('nf-rest');
    restAfter(far ? 50 : ms + 40);
  }
  // Alles, was Arbeit macht, erst wenn das Raster steht: Vorrat an Zeilen, neue Cover, Kachel vergrößern, Vorladen
  function restAfter(ms) {
    var mine = L;
    clearTimeout(L.restTimer);
    L.resting = false;
    L.restTimer = setTimeout(function () {
      if (L !== mine) return;
      L.resting = true;
      L.track.classList.add('nf-rest');
      showReady(true);
      reserve();
      clearTimeout(preTimer);
      preTimer = setTimeout(preload, 100);
    }, ms);
  }
  // Cover zeigen: was schon geladen ist immer, den Rest nur in Sichtnähe (near)
  function showReady(near) {
    var cur = Math.floor(L.i / L.n);
    for (var k in L.lines) [].forEach.call(L.lines[k].children, function (c) {
      var u = c.getAttribute('data-bg');
      if (u && (fetched[u] || (near && k >= cur - 2 && k <= cur + L.seen + 1))) showCover(c);
    });
  }
  // Zeilen auf Vorrat bauen, eine nach der anderen; hört auf, sobald wieder gescrollt wird
  function reserve() {
    if (!L || !L.resting || !L.items.length) return;
    var mine = L, cur = Math.floor(L.i / L.n), last = Math.floor((L.items.length - 1) / L.n), k, j;
    for (k in L.lines) if (k < cur - 4 || k > cur + L.more + 1) { L.track.removeChild(L.lines[k]); delete L.lines[k]; }
    for (j = 1; j <= L.more; j++) {
      k = !L.lines[cur + j] && cur + j <= last ? cur + j : j <= 3 && cur - j >= 0 && !L.lines[cur - j] ? cur - j : -1;
      if (k >= 0) { needLine(k); setTimeout(function () { if (L === mine) reserve(); }, 20); return; }
    }
  }
  function needLine(k) { if (!L.lines[k]) L.track.appendChild(L.lines[k] = line(k)); }
  // Cover der nächsten Zeilen schon herunterladen (nur in den Zwischenspeicher, ohne Kacheln), sobald kurz niemand drückt.
  // Was schon da ist (fetched), zeigt line() sofort an, auch bei gedrückter Taste.
  var PRELOAD_LINES = 5;
  var fetched = {}, waiting = [], inFlight = 0, preTimer = null;
  function preload() {
    if (!visible || !L || !L.all) return;
    var cur = Math.floor(L.i / L.n), from = cur + L.seen, k, list = [];
    function add(line) { L.items.slice(line * L.n, (line + 1) * L.n).forEach(function (it) { var u = cardImage(it); if (u && !fetched[u]) list.push(u); }); }
    for (k = from + 1; k <= from + PRELOAD_LINES; k++) add(k);
    for (k = cur - 2; k >= Math.max(0, cur - 3); k--) add(k);
    waiting = list;                            // ersetzt, was von der vorigen Stelle noch übrig war
    preloadNext();
  }
  function preloadNext() {
    while (inFlight < 2 && waiting.length) fetchCover(waiting.shift());      // nur zwei zugleich: der Trailer hat Vorrang
  }
  function fetchCover(u) {
    var im = new Image();
    inFlight++;
    im.onload = im.onerror = function (e) { inFlight--; if (e.type === 'load') fetched[u] = true; im.onload = im.onerror = null; if (L && L.resting) showReady(false); preloadNext(); };
    im.src = u;
  }
  function drawLines() {                     // beim Bewegen nur, was gleich zu sehen ist
    var cur = Math.floor(L.i / L.n), last = Math.floor((L.items.length - 1) / L.n), k;
    for (k in L.lines) if (k < cur - 12 || k > cur + 12) { L.track.removeChild(L.lines[k]); delete L.lines[k]; }
    for (k = Math.max(0, cur - 2); k <= Math.min(last, cur + L.seen + 1); k++) needLine(k);
  }
  function showCover(c) { var u = c.getAttribute('data-bg'); fetched[u] = true; c.style.backgroundImage = 'url("' + u + '")'; c.removeAttribute('data-bg'); }
  // Trailer sofort anhalten, Titel und Bewertungen erst wechseln, wenn der Cursor kurz stehen bleibt
  var heroWait = null;
  function heroSoon(it) {
    var now = root.getAttribute('data-item');
    clearTimeout(heroWait);
    if (!now || now === it.Id) { showHero(it); return; }
    clearTimeout(timer); clearTimeout(heroTimer);
    stopTrailer();
    heroWait = setTimeout(function () { if (visible && L && L.items[L.i] === it) showHero(it); }, 200);
  }
  function line(k) {
    var node = el('div', 'nf-line');
    node.style.top = (k * L.h).toFixed(2) + 'vw';
    L.items.slice(k * L.n, (k + 1) * L.n).forEach(function (it, n) {
      var b = cardNode(it);
      if (fetched[b.getAttribute('data-bg')]) showCover(b);
      if (CHECKS && it.UserData && it.UserData.Played) b.appendChild(el('u', '', '✓'));
      b.addEventListener('focus', function () { L.i = k * L.n + n; heroSoon(it); });
      node.appendChild(b);
    });
    return node;
  }
  // ---- Bewertungen ----
  // window.__nfRatings holt loadRatings() einmal vom Add-on (nur angemeldet): { Titel-Id: [Werte in der Reihenfolge von SCORES] }.
  // Fehlt es oder ein Titel darin, zeigen die Cover, was Jellyfin selbst hat (CommunityRating, meist TMDb, und CriticRating).
  // [Name, Logo (CSS-Klasse nf-l-...), Nachkommastellen, Zusatz, Beschriftung]
  var SCORES = [['IMDb', 'imdb', 1], ['Rotten Tomatoes Kritiker', 'tomato', 0, '%'], ['Rotten Tomatoes Zuschauer', 'popcorn', 0, '%'], ['Metacritic', 'metacritic', 0],
    ['Metacritic Nutzer', 'metacritic', 1, '', 'Nutzer'], ['Trakt', 'trakt', 0, '%'], ['TMDb', 'tmdb', 1], ['Letterboxd', 'letterboxd', 1, '/5'], ['Roger Ebert', 'ebert', 1, '/4'], ['MyAnimeList', '', 1, '', 'MyAnimeList']];
  function has(v) { return v || v === 0; }
  var ratingsAt = 0, ratingsJob = null;
  // Seite wartet höchstens 1,5 s darauf; kommt die Antwort später, gilt sie ab der nächsten Kachel
  function loadRatings() {
    if (!RATINGS || !C.hasRatings) return Promise.resolve();
    if (!ratingsJob || Date.now() - ratingsAt > 6 * 3600000) {
      ratingsAt = Date.now();
      ratingsJob = api().getJSON(api().getUrl('JellyPlatz/Ratings')).then(function (m) { window.__nfRatings = m; }, function () { ratingsJob = null; });
    }
    return Promise.race([ratingsJob, new Promise(function (ok) { setTimeout(ok, 1500); })]);
  }
  function ownScores(it, box) {                // was Jellyfin selbst kennt
    if (it.CommunityRating) box.appendChild(score(6, it.CommunityRating));
    if (has(it.CriticRating)) box.appendChild(score(1, it.CriticRating));
  }
  function scoresOf(it) { var all = window.__nfRatings; return (all && (all[it.Id] || (it.SeriesId && all[it.SeriesId]))) || null; }   // Folgen: Werte der Serie
  function score(i, v) {                     // Logo und Wert
    var d = SCORES[i], s = el('span');
    s.title = d[0];
    if (d[1]) s.appendChild(el('i', 'nf-l nf-l-' + d[1]));
    s.appendChild(document.createTextNode((d[4] ? d[4] + ' ' : '') + v.toFixed(d[2]) + (d[3] || '')));
    return s;
  }
  function scoreRow(v, cls, which) {         // alle vorhandenen Werte der gewählten Portale nebeneinander
    var box = el('div', cls);
    SCORES.forEach(function (d, i) { if (has(v[i]) && which.indexOf(i) >= 0) box.appendChild(score(i, v[i])); });
    return box;
  }
  function ratings(it) {
    if (!(isLib() ? RATE_LIB : RATE_HOME)) return null;
    var box = el('em', 'nf-rate'), v = scoresOf(it);
    if (v) PORTALS.cover.forEach(function (i) { if (has(v[i])) box.appendChild(score(i, v[i])); });
    if (!v) ownScores(it, box);              // kein Schlüssel oder neuer Film, für den noch nichts geladen wurde
    return box.firstChild ? box : null;
  }
  // Detailseite: alle Bewertungen als eigene Zeile unter Jahr und Laufzeit (Filme und Serien)
  // Bis Jellyfin die Seite gefüllt hat, alle 60 ms nachsehen, damit die Zeile nicht erst nachträglich die Knöpfe verschiebt
  var scoreTimer = null;
  function scoresSoon() {
    var n = 0;
    clearInterval(scoreTimer);
    scoreTimer = setInterval(function () { if ((detailScores() && n > 8) || ++n > 50 || mode !== 'det') clearInterval(scoreTimer); }, 60);
  }
  function detailScores() {                  // true = Seite ist da und versorgt
    var page = mode === 'det' && dItem && pageReady() ? visiblePage() : null, wrap = page && page.querySelector('.infoWrapper');
    if (!wrap) return false;
    var old = wrap.querySelector('.nf-scores');
    if (old && old.getAttribute('data-id') === dId) return true;
    if (old) wrap.removeChild(old);
    var v = RATINGS && (dItem.Type === 'Movie' || dItem.Type === 'Series') ? scoresOf(dItem) : null;
    page.classList.toggle('nf-scored', !!v || !RATINGS);      // blendet Jellyfins eigene Werte aus
    if (!v) return true;
    var box = scoreRow(v, 'nf-scores', PORTALS.det);
    box.setAttribute('data-id', dId);
    wrap.appendChild(box);
    return true;
  }
  function gridFocus() {
    if (!L || !L.all) return;                          // lädt noch
    if (!L.items.length) { L.ctls.firstChild.focus({ preventScroll: true }); return; }
    drawLines();
    place();
    L.lines[Math.floor(L.i / L.n)].children[L.i % L.n].focus({ preventScroll: true });
  }
  // ---- Knöpfe: Sortierung, Nur Ungesehene, Genre ----
  function ctl(label, go, on) {
    var b = el('button', 'nf-ctl', label);
    b.type = 'button';
    if (on) b.setAttribute('data-on', '');
    b.addEventListener('mouseenter', function (e) { if (moved(e) && !L.menu) b.focus({ preventScroll: true }); });
    b.addEventListener('click', function () { if (L.all) go(b); });
    return b;
  }
  function controls() {
    var p = L.prefs, had = [].indexOf.call(L.ctls.children, document.activeElement);
    L.ctls.textContent = '';
    L.ctls.appendChild(ctl('Sortierung: ' + SORTS.filter(function (s) { return s.id === p.sort; })[0].label, function (b) {
      openMenu(b, SORTS.map(function (s) { return [s.id, s.label]; }), p.sort, function (v) { p.sort = v; if (!SORT_FIXED) stored(L.id, v); });
    }));
    L.ctls.appendChild(ctl((p.unseen ? '✓ ' : '') + 'Nur Ungesehene', function () { p.unseen = !p.unseen; refilter((L.items[L.i] || {}).Id); }, p.unseen));
    L.ctls.appendChild(ctl('Genre: ' + (p.genre || 'alle'), function (b) {
      var count = {};
      L.all.forEach(function (it) { (it.Genres || []).forEach(function (g) { count[g] = (count[g] || 0) + 1; }); });
      openMenu(b, [['', 'Alle Genres']].concat(Object.keys(count).sort(function (x, y) { return x.localeCompare(y); }).map(function (g) { return [g, g + ' (' + count[g] + ')']; })),
        p.genre, function (v) { p.genre = v; });
    }, p.genre));
    L.ctls.appendChild(el('span', 'nf-count', L.all ? L.items.length + ' Titel' : 'wird geladen …'));
    if (had >= 0) L.ctls.children[had].focus({ preventScroll: true });
  }
  function openMenu(btn, options, current, choose) {
    closeMenu(false);
    var m = L.menu = el('div', 'nf-menu'), start = null;
    L.menuBtn = [].indexOf.call(L.ctls.children, btn);
    m.style.left = btn.offsetLeft + L.ctls.offsetLeft + 'px';
    options.forEach(function (o) {
      var b = el('button', 'nf-mi', o[1]);
      b.type = 'button';
      if (o[0] === current) { b.setAttribute('data-on', ''); start = b; }
      b.addEventListener('mouseenter', function (e) { if (moved(e)) b.focus({ preventScroll: true }); });
      b.addEventListener('click', function () { choose(o[0]); closeMenu(true); refilter(); });
      m.appendChild(b);
    });
    root.appendChild(m);
    menuTo(start || m.firstChild);
  }
  function menuTo(b) {
    if (!b) return;
    b.focus({ preventScroll: true });
    L.menu.scrollTop = b.offsetTop - L.menu.clientHeight / 2;
  }
  function closeMenu(back) {
    if (!L || !L.menu) return;
    var m = L.menu; L.menu = null;
    root.removeChild(m);
    if (back) L.ctls.children[L.menuBtn].focus({ preventScroll: true });
  }
  // ---- Buchstaben am rechten Rand (nur bei A–Z), nur solche, zu denen es Titel gibt ----
  function letters() {
    var seen = {};
    L.letters.textContent = '';
    if (L.prefs.sort !== 'az') return;
    L.items.forEach(function (it, n) {
      var c = letterOf(it);
      if (seen[c]) return;
      seen[c] = true;
      var b = el('button', 'nf-letter', c);
      b.type = 'button';
      b.addEventListener('mouseenter', function (e) { if (moved(e) && !L.menu) b.focus({ preventScroll: true }); });
      b.addEventListener('click', function () { L.i = n; gridFocus(); });
      L.letters.appendChild(b);
    });
  }
  // Fernbedienung auf der Bibliotheksseite; true = erledigt
  function libKeys(k, a, header) {
    function to(n) { if (n) n.focus({ preventScroll: true }); }
    var bar = root.querySelectorAll('.nf-lib'), cls = a && root.contains(a) ? a.className : '';
    if (L.menu) {
      if (k === 38) menuTo(a.previousSibling); else if (k === 40) menuTo(a.nextSibling);
      else if (k === 13) a.click(); else if (k === 461 || k === 27 || k === 37) closeMenu(true);
      else return k === 39;
      return true;
    }
    if (header) {
      if (k === 37 && bar.length && a.classList.contains('headerSearchButton')) to(bar[bar.length - 1]);
      else if (k === 40) focusCard(); else return false;
      return true;
    }
    if (k === 13 && cls) { a.click(); return true; }
    if (k < 37 || k > 40) return false;
    if (cls === 'nf-lib') {
      if (k === 40) to(L.ctls.firstChild);
      else if (k === 39) { if (a.nextSibling) to(a.nextSibling); else toSearch(); }
      else if (k === 37 && a.previousSibling.className === 'nf-lib') to(a.previousSibling);
    } else if (cls === 'nf-ctl') {
      if (k === 40) focusCard();
      else if (k === 38) { if (bar.length) to(root.querySelector('.nf-lib[data-here]') || bar[0]); else toSearch(); }
      else { var next = k === 37 ? a.previousSibling : a.nextSibling; if (next && next.className === 'nf-ctl') to(next); }
    } else if (cls === 'nf-letter') {
      if (k === 37) focusCard(); else if (k !== 39) to(k === 38 ? a.previousSibling : a.nextSibling);
    } else if (cls === 'nf-card') {
      var col = L.i % L.n, end = L.items.length - 1;
      if (k === 37) { if (col > 0) { L.i--; gridFocus(); } }
      else if (k === 39) {
        if (col < L.n - 1 && L.i < end) { L.i++; gridFocus(); }
        else { var c = letterOf(L.items[L.i]); to([].filter.call(L.letters.children, function (b) { return b.textContent === c; })[0]); }
      }
      else if (k === 38) { if (L.i >= L.n) { L.i -= L.n; gridFocus(); } else to(L.ctls.firstChild); }
      else if (Math.floor(L.i / L.n) < Math.floor(end / L.n)) { L.i = Math.min(end, L.i + L.n); gridFocus(); }
    } else if (L.all) focusCard();
    else to(L.parked = root.querySelector('.nf-lib[data-here]') || L.ctls.firstChild);     // lädt noch: Leiste und Knöpfe bedienbar
    return true;
  }
  // Zurück vom Film: Fortschritt und "gesehen" dieses Titels nachziehen
  function refreshLibItem() {
    var id = root.getAttribute('data-item'), mine = root;
    if (!id || !L.all) return;
    api().getItem(api().getCurrentUserId(), id).then(function (full) {
      if (root !== mine || !L || !full.UserData) return;
      L.all.forEach(function (it) {
        var o = it.UserData || {}, n = full.UserData;
        if (it.Id !== id || (!!o.Played === !!n.Played && (o.PlayedPercentage || 0) === (n.PlayedPercentage || 0))) return;
        it.UserData = n;
        var at = L.i, card = onCard(), now = L.items[at] && L.items[at].Id;      // inzwischen evtl. weitergeblättert
        refilter(now);
        if (L.items[L.i] && L.items[L.i].Id !== now) L.i = Math.min(at, L.items.length - 1);     // herausgefiltert: an der Stelle bleiben
        if (visible && card) focusCard();
      });
    }, function () {});
  }

  // Obere Leiste wie in Jellyfins Browser-Kopfzeile: Logo, Favoriten, alle Bibliotheken mit Symbol
  // Symbole als SVG (Material-Pfade), damit sie nicht von der Icon-Schrift des Fernsehers abhängen
  var PATHS = {
    favorite: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
    movie: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z',
    tv: 'M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 1.99-.9 1.99-2L23 5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z',
    ondemand_video: 'M21 3H3c-1.11 0-2 .89-2 2v12c0 1.1.89 2 2 2h5v2h8v-2h5c1.1 0 1.99-.9 1.99-2L23 5c0-1.11-.9-2-2-2zm0 14H3V5h18v12zm-5-6l-7 4V7z',
    video_library: 'M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8 12.5v-9l6 4.5-6 4.5z',
    library_music: 'M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 5h-3v5.5c0 1.38-1.12 2.5-2.5 2.5S10 13.88 10 12.5s1.12-2.5 2.5-2.5c.57 0 1.08.19 1.5.51V5h4v2zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6z',
    folder: 'M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z'
  };
  var ICONS = { '': 'ondemand_video', mixed: 'ondemand_video', movies: 'movie', tvshows: 'tv', homevideos: 'video_library', boxsets: 'video_library', music: 'library_music', musicvideos: 'library_music' };
  function icon(name) {
    var NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'nf-ico');
    path.setAttribute('d', PATHS[name] || PATHS.folder); path.setAttribute('fill', 'currentColor');
    svg.appendChild(path);
    return svg;
  }
  function brand() { return el('div', 'nf-brand pageTitleWithDefaultLogo'); }   // das Logo setzt Jellyfin (bzw. unser Branding) über diese Klasse
  function topItem(ic, label, go) {
    var b = el('button', 'nf-lib');
    b.type = 'button';
    b.appendChild(icon(ic));
    b.appendChild(el('span', 'nf-lbl', label));
    b.addEventListener('mouseenter', function (e) { if (moved(e) && !(L && L.menu)) b.focus({ preventScroll: true }); });
    b.addEventListener('click', function () { clearTimeout(timer); stopTrailer(); go(); });
    return b;
  }
  function buttonBar(libs) {
    var bar = el('div', 'nf-top');
    var logo = brand(), fav = topItem('favorite', 'Favoriten', function () { if (kind === 'fav') focusCard(); else location.hash = '#/home?tab=1'; });
    logo.addEventListener('click', function () { if (kind !== 'home') location.hash = '#/home'; });
    if (kind === 'fav') fav.setAttribute('data-here', '');     // aktuelle Seite markieren
    bar.appendChild(logo);
    bar.appendChild(fav);
    libs.filter(function (l) { return BAR_HIDDEN.indexOf(l.Id) < 0; }).forEach(function (l) {
      var here = kind === 'lib:' + l.Id, b = topItem(ICONS[l.CollectionType || ''] || 'folder', l.Name, function () {
        if (here) { focusCard(); return; }
        var page = l.CollectionType === 'movies' ? 'movies' : l.CollectionType === 'tvshows' ? 'tv' : null;
        location.hash = page ? '#/' + page + '?topParentId=' + l.Id + '&collectionType=' + l.CollectionType
          : '#/list?parentId=' + l.Id + '&serverId=' + api().serverId();
      });
      if (here) b.setAttribute('data-here', '');
      bar.appendChild(b);
    });
    return bar;
  }
  var lastWheel = 0;
  function wheel(e) {
    if (Date.now() - lastWheel < (isLib() ? 120 : 250)) return;
    if (isLib()) {                               // im Raster zeilenweise; in einer offenen Liste scrollt der Browser selbst
      if (!L.menu && L.items.length && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { lastWheel = Date.now(); L.i = Math.max(0, Math.min(L.items.length - 1, L.i + (e.deltaY > 0 ? L.n : -L.n))); gridFocus(); }
      return;
    }
    lastWheel = Date.now();
    if (!rows.length) return;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) cols[r] = Math.max(0, Math.min(rows[r].items.length - 1, cols[r] + ((e.deltaX || e.deltaY) > 0 ? 1 : -1)));
    else { if (hurry) hurry(); r = Math.max(0, Math.min(rows.length - 1, r + (e.deltaY > 0 ? 1 : -1))); }
    focusCard();
  }
  function show() {
    visible = true;
    setMode(isLib() ? 'lib' : 'home');
    if (!rows.length && !root.getAttribute('data-item')) setBg('');
    root.style.display = '';
    setOn(true);
    focusCard();
    // zum Scrollen angehalten: weiterspielen
    if (player && player.paused && player.getAttribute('src')) { var p = player.play(); if (p && p.catch) p.catch(function () {}); }
    if (isLib()) refreshLibItem();
    if (kind !== 'home') return;
    toggled.splice(0).forEach(dropIfPlayed);
    if (stale && !loading) { stale = false; refreshResume(); }      // lädt noch: am Ende des Ladens
  }
  function hide() {
    if (!visible) { setOn(false); return; }
    visible = false;
    closeMenu(false);
    clearTimeout(timer); clearTimeout(heroTimer); clearTimeout(preTimer); clearTimeout(heroWait); waiting = [];
    if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur();
    root.style.display = 'none';
    if (mode && mode !== 'det') setMode(null);
    setOn(false);
  }
  function destroy() {
    visible = false; loading = picking = false; job++;
    clearTimeout(timer); clearTimeout(heroTimer);
    if (mode && mode !== 'det') setMode(null);
    if (root) { root.parentNode.removeChild(root); root = null; }
    setOn(false);
  }

  // ---- Zufallsauswahl für den Start und das automatische Weiterspringen ----
  // Zufälliger Film aus diesen Reihen, möglichst aus einer anderen als eben, zuletzt gezeigte ausgenommen.
  // Erst die Reihe auslosen, dann darin den Film; einer mit Trailer hat Vorrang. Antwortet der Server zu langsam, zählt der erste.
  var shown = [];
  function pickRandom(except) {
    var pool = rows.filter(function (w) { return w.mix && w.items.length; });
    if (pool.length > 1) pool = pool.filter(function (w) { return w.key !== except; });
    pool.sort(function () { return Math.random() - 0.5; });
    if (!pool.length) return Promise.resolve(null);
    // je Reihe bis zu 6 zufällige Filme; hat keiner einen Trailer, ist die nächste Reihe dran
    var current = root.getAttribute('data-item');
    function some(w) {
      var fresh = w.items.filter(function (it) { return shown.indexOf(it.Id) < 0; }), from = (fresh.length ? fresh : w.items).slice(), out = [];
      var other = from.filter(function (it) { return it.Id !== current; });
      if (other.length) from = other;            // nicht noch einmal denselben Titel
      while (from.length && out.length < 6) {
        var it = from.splice(Math.floor(Math.random() * from.length), 1)[0];
        out.push({ row: w, it: it, id: it.Id });
      }
      return out;
    }
    var first = null;
    function attempt(n) {
      if (n >= pool.length) return first;
      var list = some(pool[n]);
      first = first || list[0];
      if (!mayTrailer()) return first;
      return Promise.all(list.map(function (p) { return trailerUrl(p.id); })).then(function (urls) {
        for (var i = 0; i < urls.length; i++) if (urls[i]) return list[i];
        return attempt(n + 1);
      });
    }
    var late = new Promise(function (ok) { setTimeout(function () { ok(first); }, 1500); });
    return Promise.race([Promise.resolve(attempt(0)), late]);
  }
  function aim(p) {
    var i = rows.indexOf(p.row), n = p.row.items.indexOf(p.it);
    if (i < 0 || n < 0) return false;
    r = i; cols[i] = n;
    shown.push(p.id); if (shown.length > 25) shown.shift();
    return true;
  }
  // Gibt es etwas zum Weiterspringen? Bei den Zufallsreihen zählen auch die anderen (Favoriten: evtl. nur ein Film und eine Serie)
  function canMove(row) {
    return row.items.length > 1 || (row.mix && rows.some(function (w) { return w !== row && w.mix; }));
  }
  function goTo(p) { if (aim(p)) focusCard(); }

  // ---- Automatisch weiter: 10 s nach dem Trailer, ohne Trailer nach 30 s ----
  // Tasten, Mausbewegung, Klick und Scrollrad beginnen die Zeit neu. Nur wenn der Cursor auf einer Kachel steht.
  var quiet = Date.now(), lastInput = Date.now(), px = null, py = null;
  // Rutscht nur die Reihe unter dem ruhenden Zeiger weg, meldet der Browser auch Mausereignisse: die zählen nicht
  function moved(e) { return e.screenX !== px || e.screenY !== py; }
  function input() { quiet = lastInput = Date.now(); }
  ['keydown', 'mousedown', 'wheel', 'touchstart'].forEach(function (n) { window.addEventListener(n, input, { capture: true, passive: true }); });
  window.addEventListener('mousemove', function (e) { if (moved(e)) { px = e.screenX; py = e.screenY; input(); } }, { capture: true, passive: true });
  setInterval(function () {
    var now = Date.now(), a = document.activeElement, row = rows[r];
    if (!visible || document.hidden || !a || !row || a !== row.nodes[cols[r]] ||
      dialogOpen() ||
      (player && !player.paused && player.classList.contains('on'))) { quiet = now; return; }
    var id = root.getAttribute('data-item');
    var wait = finished === id && playedId === id ? NEXT_AFTER_TRAILER : NEXT_WITHOUT_TRAILER;
    if (now - quiet < wait * 1000 || now - lastInput > AUTO_LIMIT * 1000 || !canMove(row)) return;
    quiet = now;
    if (!row.mix) {             // andere Reihen: einfach nach rechts, am Ende von vorn
      cols[r] = (cols[r] + 1) % row.items.length;
      focusCard();
      return;
    }
    var since = lastInput, mine = root;
    pickRandom(row.key).then(function (p) {
      // inzwischen gedrückt, Film geöffnet oder Seite neu gebaut: nicht dazwischenfunken
      if (p && since === lastInput && visible && root === mine && document.activeElement === row.nodes[cols[r]]) goTo(p);
    });
  }, 1000);

  // ---- LG-Fernseher: Bildschirmschoner ablehnen, solange Trailer oder Film laufen ----
  // webOS fragt vor dem Start nach. Bei Pause, in Menüs und nach AUTO_LIMIT ohne Eingabe darf er kommen (OLED).
  function awake() {
    var v = document.querySelectorAll('video');
    for (var i = 0; i < v.length; i++) if (!v[i].paused && !v[i].ended && v[i].readyState > 1) return true;
    // Startseite: auch die kurze Wartezeit bis zum nächsten Film zählt
    var row = rows[r];
    return visible && !document.hidden && !!row && canMove(row) && document.activeElement === row.nodes[cols[r]] &&
      Date.now() - lastInput < AUTO_LIMIT * 1000;
  }
  function luna(method, args, cb) {
    var b = new window.PalmServiceBridge();
    b.onservicecallback = function (m) { var o = {}; try { o = JSON.parse(m); } catch (e) {} if (cb) cb(o); };
    b.call('luna://com.webos.service.tvpower/power/' + method, JSON.stringify(args));
    return b;
  }
  var saver = null, SAVER_ID = 'netflixHome';
  var saverLog = window.__nfSaver = [];       // letzte Anfragen, nur zur Fehlersuche
  function watchSaver() {
    if (typeof window.PalmServiceBridge === 'undefined') return;      // kein LG-Fernseher
    try {
      saver = luna('registerScreenSaverRequest', { subscribe: true, clientName: SAVER_ID }, function (m) {
        if (m.returnValue === false) { saverLog.push(m); setTimeout(watchSaver, 60000); return; }
        if (m.state !== 'Active') return;
        var stay = awake(), entry = { t: new Date().toISOString(), wach: stay };
        saverLog.push(entry); if (saverLog.length > 20) saverLog.shift();
        saverReply = luna('responseScreenSaverRequest', { clientName: SAVER_ID, ack: !stay, timestamp: m.timestamp }, function (a) { entry.antwort = a; });
      });
    } catch (e) { saverLog.push(String(e)); }
  }
  var saverReply = null;                      // Verweis halten, sonst räumt der Browser den Aufruf vorzeitig weg
  watchSaver();

  // Offener Dialog, Seitenmenü oder Menü der Kopfzeile (Mui): dann gehören die Tasten Jellyfin
  function dialogOpen() {
    return !!document.querySelector('.dialogContainer, .actionSheet, .mainDrawer-open, .drawer-open') ||
      [].some.call(document.querySelectorAll('.MuiModal-root'), function (n) { return n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden'; });
  }
  function toSearch() { var s = document.querySelector('.skinHeader .headerSearchButton'); if (s) s.focus(); }
  // Fernbedienung: Pfeile selbst behandeln (vor Jellyfins eigener Navigation)
  window.addEventListener('keydown', function (e) {
    if (!visible || dialogOpen()) return;
    var a = document.activeElement, inRows = a && root.contains(a);
    var header = a && a.closest && a.closest('.skinHeader');
    var k = e.keyCode, handled = true;
    if (isLib() && L && e.repeat && !L.menu && (k === 38 || k === 40) && a && a.className === 'nf-card' && Date.now() - (L.movedAt || 0) < 130) handled = true;
    else if (isLib()) handled = libKeys(k, a, header);
    else if (header) {
      var mine = root.querySelectorAll('.nf-lib');
      // links von der Suche: zurück zum letzten Eintrag der Leiste; runter: zu den Covern
      if (k === 37 && mine.length && a.classList.contains('headerSearchButton')) mine[mine.length - 1].focus({ preventScroll: true });
      else if (k === 40) focusCard();
      else return;
    }
    else if (!inRows) { if (k < 37 || k > 40) return; focusCard(); }
    else if (a.className === 'nf-lib') {
      var next = k === 37 ? a.previousSibling : k === 39 ? a.nextSibling : null;
      if (next && next.className === 'nf-lib') next.focus({ preventScroll: true });
      else if (k === 40) focusCard();
      else if (k === 39) toSearch();               // über den letzten Eintrag hinaus: Suche von Jellyfin
      else if (k === 13) a.click();
      else if (k !== 37 && k !== 38) handled = false;
    }
    else if (k === 37) { cols[r] = Math.max(0, cols[r] - 1); focusCard(); }
    else if (k === 39) { cols[r] = Math.min(rows[r].items.length - 1, cols[r] + 1); focusCard(); }
    else if (k === 40) { if (hurry) hurry(); r = Math.min(rows.length - 1, r + 1); focusCard(); }
    else if (k === 38) {
      if (r > 0) { r--; focusCard(); }
      else { var lib = root.querySelector('.nf-lib'); if (lib) lib.focus({ preventScroll: true }); else toSearch(); }
    }
    else if (k === 13) { a.click(); }
    else handled = false;
    if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ---- Detailseite: Bühne oben (Trailer oder Backdrop), Layout macht das CSS über html.nf-det ----
  // Jellyfins eigene Knöpfe, Texte und Reihen bleiben erhalten, dadurch auch Steuerkreuz und Funktionen.
  var DETAIL_TYPES = { Movie: 1, Series: 1, Season: 1, Episode: 1, Video: 1, MusicVideo: 1, BoxSet: 1 };
  var dId = null, dItem = null, dTimer = null, dStopped = false;
  function visiblePage() {
    var all = document.querySelectorAll('.itemDetailPage:not(.hide)');
    return all.length ? all[all.length - 1] : null;
  }
  // Trailer sofort beenden und Speicher freigeben (Abspielen, Zurück, Seitenwechsel)
  function stopDetailVideo() {
    clearTimeout(dTimer); clearTimeout(filmTimer);
    dStopped = true;
    if (mode === 'det') stopTrailer();
  }
  // Übergabe Startseite -> Detailseite: Startseite bleibt sichtbar, bis die Detailseite gefüllt ist (max. 2,5 s)
  var handoff = null;
  function startHandoff(id) {
    var end = Date.now() + 2500;
    if (handoff) clearInterval(handoff.poll);
    handoff = { id: id, poll: setInterval(function () {
      if (Date.now() > end) endHandoff();
      route();
    }, 60) };
  }
  function endHandoff() { if (handoff) { clearInterval(handoff.poll); handoff = null; } }
  function pageReady() {
    var page = visiblePage();
    return page && page.querySelector('.itemName') && page.querySelector('.mainDetailButtons .detailButton:not(.hide)');
  }
  // Zurück auf die Startseite zum selben Film: der Trailer darf ohne Unterbrechung weiterlaufen
  function homeFresh() { return !!root && builtFor === api().getCurrentUserId() && Date.now() - builtAt <= MAX_AGE && !(kind === 'fav' && favDirty); }
  function sameOnHome() { return mode === 'det' && homeFresh() && isRunning(dId) && root.getAttribute('data-item') === dId; }
  function detail(id) {
    if (id === dId) {
      if (dItem && mode !== 'det' && (!handoff || pageReady())) showDetail();   // auch, wenn die Seite länger als 2,5 s braucht
      return;
    }
    var keep = !id && wanted() === kind && sameOnHome();     // show() übernimmt gleich danach die laufende Bühne
    if (keep) clearTimeout(dTimer);
    else if (dId) stopDetailVideo();
    dItem = null; dStopped = false;
    dId = id;
    var html = document.documentElement;
    clearTimeout(filmTimer);
    if (mode === 'det' && !keep) setMode(null);
    watchCards(!!id);
    if (!id) { html.classList.remove('nf-det'); return; }
    html.classList.add('nf-det');
    function setup(it) {
      if (dId !== id) return;
      if (!DETAIL_TYPES[it.Type]) { html.classList.remove('nf-det'); return; }  // Personen, Musik usw. bleiben normal
      // Staffel/Folge: Logo gehört zur Serie, der eigene Titel muss zusätzlich sichtbar bleiben
      html.classList.toggle('nf-det-sub', it.Type === 'Season' || it.Type === 'Episode');
      html.classList.toggle('nf-det-logo', !!((it.ImageTags && it.ImageTags.Logo) || it.ParentLogoImageTag));
      dItem = it;
      if (filmDone !== id) filmDone = null;
      if (!handoff || handoff.id !== id || pageReady()) showDetail();
    }
    if (known[id]) setup(known[id]);
    else api().getItem(api().getCurrentUserId(), id).then(setup, function () { if (dId === id) html.classList.remove('nf-det'); });
  }
  // Bühne auf die Detailseite umschalten; ein laufender Trailer desselben Films spielt einfach weiter
  function showDetail() {
    var id = dId, moved = !!handoff;
    endHandoff();
    setMode('det');
    if (moved) layer.classList.add('nf-moved');
    scoresSoon();
    hide();
    setBg(backdrop(dItem, !moved ? 1920 : sharp() ? 1280 : 960));   // nach Übergabe das schon geladene Bild behalten
    // ... und das schärfere hinter dem laufenden Trailer nachladen, hier füllt es die ganze Breite
    if (moved && !sharp()) setTimeout(function () { if (dId === id && mode === 'det' && part('nf-stage').classList.contains('playing')) setBg(backdrop(dItem, 1280)); }, 3000);
    onScroll();
    if (moved) setTimeout(function () {
      // die Startseite hatte bis eben den Fokus: jetzt auf den ersten Knopf (Abspielen) setzen
      var pg = visiblePage(), a = document.activeElement, b = pg && pg.querySelector('.mainDetailButtons .detailButton:not(.hide)');
      if (b && !visible && !(a && pg.contains(a))) b.focus();
    }, 50);
    if (isRunning(id) && TRAILERS.det) return;
    stopTrailer();
    if (!TRAILERS.det || finished === id) { filmSoon(id); return; }
    var urls = trailerUrl(id);
    dTimer = setTimeout(function () {
      urls.then(function (u) { if (u && dId === id && mode === 'det' && !dStopped) { startTrailer(id, u); onScroll(); } else if (!u) filmSoon(id); });
    }, TRAILER_DELAY);
  }
  // ---- Film nach dem letzten Trailer oder ohne Trailer (nur TV) ----
  // Jellyfins eigener Player startet ohne seine Vollbild-Seite (fullscreen: false) und liegt hinter unserer Bühne.
  // Nach FILM_FULL Sekunden wechselt nur die Seite (#/video): dasselbe Video läuft ohne Unterbrechung weiter.
  // mini = { id, left: Sekunden bis Vollbild, held: angehalten, on: Bild läuft, full: Vollbild, tick, hint }
  var mini = null, jfPlayer = null;
  // Jellyfin gibt seinen Player nicht nach außen; er wird in den geladenen Programmteilen gesucht (ohne Fund: kein Filmstart)
  function findPlayer() {
    if (jfPlayer) return jfPlayer;
    try {
      var req = null;
      window.webpackChunk.push([['nf' + Date.now()], {}, function (q) { req = q; }]);
      for (var id in req.m) {
        if (String(req.m[id]).indexOf('.toggleAspectRatio=function') < 0) continue;
        var m = req(id);
        for (var k in m) if (m[k] && m[k].play && m[k].stop && m[k].isPlayingVideo && m[k].getCurrentPlayer) return (jfPlayer = m[k]);
      }
    } catch (e) { console.warn('JellyPlatz: Player nicht gefunden', e); }
    return null;
  }
  function filmBox() { return document.querySelector('.videoPlayerContainer'); }
  var FILM_TYPES = { Movie: 1, Episode: 1, Video: 1, MusicVideo: 1, Series: 1, Season: 1 };
  var filmTimer = null, filmDone = null;       // filmDone: auf dieser Seite lief der Film schon (oder wurde beendet), nicht noch einmal von selbst
  function filmSoon(id) {
    clearTimeout(filmTimer);
    if (!FILM || filmDone === id || mode !== 'det' || dId !== id || !document.documentElement.classList.contains('layout-tv')) return;
    var since = Date.now() + FILM_DELAY * 1000, seenInput = lastInput;
    filmTimer = setTimeout(function again() {
      if (dId !== id || mode !== 'det' || filmDone === id || mini || Date.now() - lastInput > AUTO_LIMIT * 1000) return;
      // Seite noch nicht fertig (kein Cursor auf den Knöpfen): kurz weiter versuchen, solange niemand etwas gedrückt hat
      if (!startMini(id) && seenInput === lastInput && Date.now() - since < 5000) filmTimer = setTimeout(again, 300);
    }, Math.max(50, FILM_DELAY * 1000));
  }
  // Was abgespielt wird: der Titel selbst; bei Serie und Staffel die angefangene, sonst die nächste ungesehene, sonst die erste Folge
  function filmItem() {
    var a = api(), user = a.getCurrentUserId(), it = dItem;
    function full(x) { return x && a.getItem(user, x.Id); }
    if (it.Type !== 'Series' && it.Type !== 'Season') return a.getItem(user, it.Id);
    var series = it.Type === 'Season' ? it.SeriesId : it.Id;
    function episodes() {
      var q = { UserId: user, IsMissing: false, EnableUserData: true };
      if (it.Type === 'Season') q.SeasonId = it.Id; else q.Limit = 1;
      return a.getJSON(a.getUrl('Shows/' + series + '/Episodes', q)).then(function (res) {
        var l = res.Items || [];
        function first(test) { return l.filter(function (e) { return e.UserData && test(e.UserData); })[0]; }
        return full(first(function (u) { return u.PlaybackPositionTicks > 0; }) || first(function (u) { return !u.Played; }) || l[0]);
      });
    }
    if (it.Type === 'Season') return episodes();
    return a.getJSON(a.getUrl('Shows/NextUp', { UserId: user, SeriesId: series, Limit: 1, EnableTotalRecordCount: false })).then(function (res) { return res.Items && res.Items[0] ? full(res.Items[0]) : episodes(); });
  }
  function startMini(id) {                     // true = gestartet
    var html = document.documentElement, page = visiblePage(), a = document.activeElement;
    if (mini || dId !== id || !dItem || !FILM_TYPES[dItem.Type]) return false;
    // nur, wenn der Cursor oben bei den Knöpfen steht und nichts anderes offen ist oder läuft
    if (!page || document.hidden || dialogOpen() || filmBox() || layer.classList.contains('nf-away') || !a || !a.closest || !a.closest('.mainDetailButtons')) return false;
    var jf = findPlayer();
    if (!jf || jf.getCurrentPlayer()) return false;
    filmDone = id;
    var mine = mini = { id: id, left: FILM_FULL, held: false, on: false, full: false, since: Date.now() };
    function chosen(cls) { var s = page.querySelector('select.' + cls); return s && s.value !== '' ? s.value : null; }
    html.classList.add('nf-mini');
    toggled.push(id);                         // Fortschritt ändert sich: Startseite danach auffrischen
    // frischer Stand, damit ein angefangener Film an der richtigen Stelle weiterläuft
    filmItem().then(function (it) {
      if (mini !== mine) return null;
      if (!it) { stopMini(); return null; }
      if (it.Id !== id) { toggled.push(it.Id); mine.label = (it.ParentIndexNumber != null && it.IndexNumber != null ? 'S' + it.ParentIndexNumber + ':E' + it.IndexNumber + ' ' : '') + it.Name; }
      var o = { items: [it], fullscreen: false, enableRemotePlayers: false, startPositionTicks: (it.UserData && it.UserData.PlaybackPositionTicks) || 0 };
      if (it.Id !== id) return jf.play(o);      // Auswahlfelder gehören nur zum Titel dieser Seite
      var src = chosen('selectSource'), au = chosen('selectAudio'), su = chosen('selectSubtitles');
      if (src) o.mediaSourceId = src;
      if (au !== null) o.audioStreamIndex = parseInt(au, 10);
      if (su !== null) o.subtitleStreamIndex = parseInt(su, 10);
      return jf.play(o);
    }).then(null, function () { if (mini === mine) stopMini(); });
    mini.tick = setInterval(miniTick, 250);
    return true;
  }
  function miniTick() {
    var box = filmBox(), v = box && box.querySelector('video'), now = Date.now(), dt = now - (mini.last || now);
    mini.last = now;
    if (mini.on && !box) { stopMini(); return; }                   // Film zu Ende oder Fehler
    if (!mini.on) {
      if (v && v.readyState > 2 && !v.paused && v.videoWidth) {
        mini.on = true;
        document.documentElement.classList.add('nf-mini-on');
        miniHint();
      } else if (now - mini.since > 30000) stopMini();             // startet nicht
      return;
    }
    if (mini.held || v.paused || v.readyState < 3 || document.hidden || dialogOpen()) return;
    mini.left -= Math.min(dt, 1000) / 1000;
    if (mini.left <= 0) miniFull(); else miniHint();
  }
  function miniHint() {
    if (!mini.hint) { mini.hint = el('div', 'nf-mini-hint'); document.body.appendChild(mini.hint); }
    var pg = visiblePage(), b = pg && pg.querySelector('.btnPlay');
    var t = mini.held ? ((b && b.title) || 'Abspielen') + ': Vollbild  ·  Zurück: beenden' : 'Vollbild in ' + Math.ceil(mini.left) + ' s  ·  Zurück: beenden';
    if (mini.label) t = mini.label + '  ·  ' + t;
    if (mini.hint.textContent !== t) mini.hint.textContent = t;
  }
  // Seite ausblenden, Bild an seinen Platz rücken, dann Jellyfins Player-Seite darüber öffnen
  function miniFull() {
    var mine = mini, html = document.documentElement;
    clearInterval(mini.tick);
    mini.full = true;
    html.classList.add('nf-mini-full');
    setTimeout(function () {
      if (mini !== mine) return;
      if (!filmBox()) { stopMini(); return; }
      try { var it = jfPlayer.currentItem(jfPlayer.getCurrentPlayer()); if (it && it.playOptions) it.playOptions.fullscreen = true; } catch (e) {}
      document.body.classList.add('hide-scroll');                  // räumt Jellyfin beim Beenden selbst weg
      mini.shown = true;
      location.hash = '#/video';
    }, 750);
  }
  // Film beenden (falls er noch läuft) und die Detailseite wieder normal zeigen
  function stopMini() {
    if (!mini) return;
    var m = mini, c = document.documentElement.classList;
    mini = null;
    clearInterval(m.tick);
    if (m.hint) document.body.removeChild(m.hint);
    c.remove('nf-mini'); c.remove('nf-mini-on'); c.remove('nf-mini-full');
    try { if (jfPlayer && jfPlayer.getCurrentPlayer()) jfPlayer.stop(); } catch (e) {}
  }
  // Seitenwechsel: gehört er zum Übergang in Vollbild, läuft der Film weiter, sonst endet er
  function miniRoute() {
    if (!mini) return;
    if (mini.shown) { if (!/^#\/video/.test(location.hash)) stopMini(); }
    else if (detailId() !== mini.id) stopMini();
  }
  // Zurück beendet den Film, Abspielen geht sofort ins Vollbild, jede andere Taste hält die Zeit an
  window.addEventListener('keydown', function (e) {
    if (!mini || mini.shown) return;
    var k = e.keyCode, a = document.activeElement;
    if (mini.full) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    if (dialogOpen()) return;
    if (k === 461 || k === 27) { e.preventDefault(); e.stopImmediatePropagation(); stopMini(); return; }
    if (k === 13 && a && a.closest && a.closest('.btnPlay')) return;                  // macht der Klick
    mini.held = true;
    if (mini.on) miniHint();
  }, true);
  document.addEventListener('click', function (e) {
    if (!mini || mini.shown || !e.target.closest) return;
    if (e.target.closest('.btnPlay')) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (mini.on && !mini.full) miniFull(); else mini.left = 0;                       // lädt noch: Vollbild, sobald das Bild da ist
      if (!mini.on) mini.held = false;
    } else if (e.target.closest('.btnReplay, .btnPlayTrailer, .btnShuffle, [data-action="play"], [data-action="resume"]')) stopMini();
  }, true);

  // Zu Schauspielern/Kapiteln gescrollt: Bühne ausblenden, der Trailer läuft unsichtbar weiter (man hört nur den Ton)
  function onScroll() {
    if (mode !== 'det') return;
    var away = window.pageYOffset > window.innerHeight * 0.12;
    if (away !== layer.classList.contains('nf-away')) layer.classList.toggle('nf-away', away);
    document.documentElement.classList.toggle('nf-mini-away', away);
    if (player && player.paused && !away) { var p = player.play(); if (p && p.catch) p.catch(function () {}); }
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  // Abspielen gedrückt: Trailer beenden, bevor der Player startet
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('.btnPlay, .btnReplay, .btnPlayTrailer, .btnShuffle, [data-action="play"], [data-action="resume"]');
    if (t && mode === 'det' && t.closest('.itemDetailPage')) { finished = filmDone = dId; delete seen[dId]; stopDetailVideo(); toggled.push(dId); }
    if (dId && e.target.closest && e.target.closest('.btnPlaystate')) toggled.push(dId);
    if (e.target.closest && e.target.closest('.btnUserRating')) favDirty = true;      // Herz gedrückt: Favoriten neu laden
  }, true);
  // Zurück-Taste (461 = LG): nicht erst auf den Seitenwechsel warten, außer die Startseite übernimmt den Trailer
  window.addEventListener('keydown', function (e) {
    if (mode === 'det' && (e.keyCode === 461 || e.keyCode === 27) && !document.querySelector('.dialogContainer') && !sameOnHome()) stopDetailVideo();
  }, true);
  // Fokus auf den Knöpfen: Seite ganz nach oben, damit die Bühne sichtbar ist
  document.addEventListener('focusin', function (e) {
    if (mode === 'det' && e.target.closest && e.target.closest('.mainDetailButtons, .trackSelections')) setTimeout(function () { window.scrollTo(0, 0); }, 0);
  });
  // Hoch/Runter auf der Detailseite: Knöpfe -> Video -> Audio -> Untertitel -> "Mehr anzeigen" -> Besetzung.
  // Zeilen mit nur einer Möglichkeit sperrt Jellyfin und überspringt sie; hier sind sie trotzdem anwählbar.
  function isShown(n) { return n && n.offsetParent !== null; }
  function detailStops(page) {
    var stops = [];
    [].forEach.call(page.querySelectorAll('.trackSelections .selectContainer'), function (box) {
      if (!isShown(box)) return;
      var sel = box.querySelector('select');
      if (sel && !sel.disabled) stops.push(sel);
      else { box.setAttribute('tabindex', '-1'); stops.push(box); }
    });
    var more = page.querySelector('.overview-expand');
    if (isShown(more)) stops.push(more);
    return stops;
  }
  function firstCards(page) {      // erste sichtbare Kachelreihe unter der Beschreibung (Besetzung, Staffeln ...)
    var all = page.querySelectorAll('.detailVerticalSection .card');
    for (var i = 0; i < all.length; i++) if (isShown(all[i])) return all[i];
    return null;
  }
  window.addEventListener('keydown', function (e) {
    var k = e.keyCode, a = document.activeElement, page = visiblePage();
    if (mode !== 'det' || visible || k < 37 || k > 40 || !page || !a || !page.contains(a)) return;
    if (dialogOpen()) return;
    var stops = detailStops(page), i = stops.indexOf(a), to = null, card = firstCards(page);
    var play = page.querySelector('.mainDetailButtons .detailButton:not(.hide)');
    if (a.closest('.mainDetailButtons')) { if (k === 40) to = stops[0] || card; }
    else if (i >= 0) {
      if (k === 40) to = stops[i + 1] || card;
      else if (k === 38) to = stops[i - 1] || play;
      else to = a;                                  // links/rechts: in der Zeile bleiben
    }
    else if (k === 38 && card && card.closest('.detailVerticalSection').contains(a)) {
      // nur aus der obersten Kachelzeile zurück nach oben (Staffeln können mehrere Zeilen haben)
      var c = a.closest('.card');
      if (c && c.offsetTop <= card.offsetTop + 5) to = stops[stops.length - 1] || play;
    }
    if (!to) return;                                // alles andere macht Jellyfin selbst
    e.preventDefault(); e.stopImmediatePropagation();
    if (to !== a) to.focus();
  }, true);

  // ---- Favoriten (#/home?tab=1): für Jellyfin ist das noch die Startseite, darum geht dort kein "Zurück",
  // und der Reiter "Startseite" lässt die Adresse stehen. Beides führt hier auf die eigene Startseite.
  function onFavorites() { return supported() && /^#\/home(\.html)?\?(.*&)?tab=[1-9]/.test(location.hash); }
  window.addEventListener('keydown', function (e) {
    if ((e.keyCode !== 461 && e.keyCode !== 27) || !document.documentElement.classList.contains('layout-tv') || !onFavorites()) return;
    if (document.querySelector('.dialogContainer, .actionSheet, .mainDrawer-open, .drawer-open, .videoPlayerContainer')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    location.hash = '#/home';
  }, true);
  // previousIndex gibt es nur beim echten Wechsel durch den Benutzer, nicht beim Aufbau der Seite
  document.addEventListener('beforetabchange', function (e) {
    var d = e.detail;
    if (d && d.selectedTabIndex === 0 && d.previousIndex > 0 && onFavorites()) location.hash = '#/home';
  }, true);

  // ---- Seitenwechsel überwachen ----
  function route(e) {
    if (document.hidden) return;               // App im Hintergrund: nichts starten
    if (!api() || !api().getCurrentUserId || !api().getCurrentUserId()) {
      stopMini();
      if (root || dId || loading) { destroy(); detail(null); }
      if (savedHome) { savedHome.root.parentNode.removeChild(savedHome.root); savedHome = null; }
      views = null; viewsAt = 0; libPrefs = {};
      trailerCache = {}; seen = {}; known = {}; fetched = {}; waiting = [];  // Adressen enthalten den alten Anmeldeschlüssel
      return;
    }
    smallerImages();
    miniRoute();
    var playing = /^#\/video/.test(location.hash) || (!mini && !!filmBox());
    detail(playing || !supported() ? null : detailId());
    detailScores();
    if (playing) stale = true;                 // danach "Weiterschauen" neu laden
    if (!playing && supported() && wanted()) {
      filmDone = null;
      switchTo(wanted());
      if (root && !visible && !picking && !homeFresh()) { if (kind !== 'home') resumeAt = root.getAttribute('data-item'); destroy(); }
      // nach einem Serverfehler: beim Seitenwechsel wieder versuchen, von selbst nur, wenn 30 s niemand etwas bedient hat
      if (!root) { if (Date.now() - failedAt > 30000 && (!failedAt || (e && e.type) || Date.now() - lastInput > 30000)) build(); }
      else if (!visible && !picking) show();
    } else if (!playing && handoff && handoff.id === dId && dItem) {
      return;                                  // Übergabe läuft: Startseite noch stehen lassen
    } else { endHandoff(); hide(); }
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('popstate', route);
  document.addEventListener('viewshow', route);
  document.addEventListener('visibilitychange', function () { if (document.hidden) { hide(); detail(null); } else route(); });
  setInterval(route, 1000);
})();
