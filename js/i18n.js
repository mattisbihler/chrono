// Interface language (English and German) for the landing, play and create pages.
// Exposed as window.chronoI18n. Static HTML text is marked with data-i18n (text) and
// data-i18n-aria-label, data-i18n-title, data-i18n-placeholder (attributes); JavaScript
// messages use t(key, params). User data (titles, artists, playlist names) is never translated.
"use strict";

(() => {
  const LANGUAGE_KEY = 'chrono.language';
  const LANGUAGES = ['en', 'de'];
  const DEFAULT_LANGUAGE = 'en';
  const ATTRIBUTES = ['aria-label', 'title', 'placeholder'];

  const plural = (count, one, other) => (count === 1 ? one : other);

  // Values are strings with {name} placeholders, or functions of the params object.
  const STRINGS = {
    en: {
      'common.playSettings': 'Play settings',
      'common.backHome': 'Back to home',
      'common.backPlay': 'Back to play',
      'common.error': 'Error: {message}',
      'common.storageError': 'Error: Browser storage is unavailable.',
      'common.unknown': 'Unknown',
      'common.materialSymbols': 'Material Symbols could not be loaded for card rendering.',

      'landing.actions': 'Actions',
      'landing.play': 'Play',
      'landing.createNew': 'Create new',
      'landing.imported': 'Imported playlists',
      'landing.empty': 'No imported playlists yet.',
      'landing.remove': 'Remove',
      'landing.removeNamed': 'Remove {name}',
      'landing.readError': 'Error: Could not read the saved playlists from this browser.',

      'play.pageTitle': 'Play · Chrono',
      'play.scanner': 'QR scanner',
      'play.controls': 'Playback controls',
      'play.cardPreview': 'Song card preview',
      'play.cardBack': 'Chrono card back with playback indicator',
      'play.indicator': 'Playback indicator',
      'play.cardFront': 'Chrono song card',
      'play.cardFrontNamed': p => `${p.playlist ? `${p.playlist}: ` : ''}Front of ${p.title} by ${p.artists}` +
        (p.stats ? `. ${p.stats}` : ''),
      'play.cardControls': 'Card and playback controls',
      'play.turnOver': 'Turn over card',
      'play.turnBack': 'Turn card back',
      'play.play': 'Play',
      'play.pause': 'Pause',
      'play.playOrPause': 'Play or pause',
      'play.next': 'Next Card',
      'play.openSpotify': 'Open Spotify',
      'play.switchAccount': 'Use another account',
      'play.connecting': 'Connecting to Spotify…',
      'play.opening': 'Opening Spotify…',
      'play.faceDown': 'Turn your phone face down to start playback.',
      'play.motionPermission': 'Your browser needs your permission to use the motion sensor.',
      'play.motionDenied': 'Motion sensor access was denied. Close this tab and open the page again to be asked again, or turn off “Turn your phone over” in the play settings.',
      'play.allowMotion': 'Allow motion sensor',
      'play.motionUnavailable': 'Motion sensor unavailable. Check the device settings and try again.',
      'play.invalidCard': 'This QR code does not contain a valid Chrono card ID.',
      'play.clipFinished': 'Time is up. Press play to hear the start again.',
      'play.renderFailed': 'Could not render this card preview.',
      'play.noSupabase': 'Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in js/supabase.js to load Chrono cards.',
      'play.cardNotFound': 'No Chrono card was found for this ID. Check the QR code and try again.',
      'play.cardAccess': 'Card access is misconfigured.',
      'play.cardLoadFailed': 'Could not load this card. Check your connection and try again.',
      'play.cardInvalid': 'This Chrono card has incomplete or invalid data.',
      'play.signInCancelled': 'Spotify sign-in was cancelled.',
      'play.signInUnverified': 'Spotify sign-in could not be verified.',
      'play.signInFailed': 'Spotify sign-in failed.',
      'play.signInNotStarted': 'Spotify sign-in could not be started.',
      'play.error.nodevice': 'Spotify is not open on any device. Open Spotify on your phone or computer, then press play.',
      'play.error.noowndevice': 'Spotify is not open on this device. Open it, then press play. You can choose another device or Automatic in the play settings.',
      'play.error.deviceunavailable': 'That Spotify device is unavailable. Open Spotify on it or choose another device in the play settings, then press play.',
      'play.error.notplaying': 'Spotify did not start playing. Open Spotify on your phone or computer, then press play. You can choose another device or Automatic in the play settings.',
      'play.error.premium': 'Spotify Premium is required for playback.',
      'play.error.unregistered': 'This Spotify account is not approved for Chrono. Ask the owner of this site to add your Spotify email address, or sign in with another account.',
      'play.error.rate': 'Spotify is busy. Try again shortly.',
      'play.error.auth': 'Please connect Spotify again.',
      'play.error.storage': 'Browser storage is required to connect Spotify.',
      'play.error.network': 'Could not reach Spotify. Check your connection and try again.',
      'play.error.fail': 'Spotify could not start playback. Refresh devices and try again.',
      'play.error.default': 'Playback failed. Check that Spotify is open.',
      'play.stat.releaseDate': 'Release date',
      'play.stat.songLength': 'Song length',
      'play.stat.shazam': 'Shazam searches',
      'play.stat.streams': 'Spotify streams',
      'play.stat.unitsSold': 'Units sold',
      'play.stat.peakChart': 'Peak chart position',
      'play.stat.wordCount': 'Song word count',
      'play.stat.earnings': 'Estimated earnings',

      'scanner.decoderError': 'QR scanner failed to load.',
      'scanner.cameraError': 'Camera access is unavailable.',

      'settings.playOn': 'Play on',
      'settings.device': 'Spotify playback device',
      'settings.thisDevice': 'This device',
      'settings.automatic': 'Automatic',
      'settings.phone': ' · phone',
      'settings.active': ' · active',
      'settings.refreshDevices': 'Refresh devices',
      'settings.noDevices': 'No Spotify devices found. Open Spotify on your phone or computer, then refresh devices.',
      'settings.flipToPlay': 'Turn your phone over before music starts playing',
      'settings.motionChecking': 'Checking for a motion sensor…',
      'settings.motionAvailable': 'When enabled, turn the screen face down to start playback.',
      'settings.motionMissing': 'Unavailable: this device has no accessible motion sensor.',
      'settings.motionDenied': 'Motion sensor permission was not granted.',
      'settings.motionRequestFailed': 'Motion sensor permission could not be requested.',
      'settings.playLength': 'Play length',
      'settings.wholeSong': 'Whole song',
      'settings.first10': 'First 10 seconds',
      'settings.first15': 'First 15 seconds',
      'settings.first20': 'First 20 seconds',
      'settings.first30': 'First 30 seconds',
      'settings.first45': 'First 45 seconds',
      'settings.first60': 'First 60 seconds',
      'settings.clipHelp': 'Stops the song after this time. Press play to hear the start again.',
      'settings.saved': 'Saved: Playback settings are updated.',
      'settings.language': 'Language',
      'settings.languageSaved': 'Saved: Language is updated.',

      'create.pageTitle': 'Create QR Codes · Chrono',
      'create.controls': 'Create controls',
      'create.download': 'Download',
      'create.playlistPlaceholder': 'Paste Spotify playlist link...',
      'create.playlistLink': 'Spotify playlist link',
      'create.loadPlaylist': 'Load playlist',
      'create.playlistHint': 'Only private playlists can be loaded. For a public playlist, open its ⋯ menu, choose Add to other playlist → New playlist, and paste the new playlist\'s link.',
      'create.songs': 'Playlist songs',
      'create.exportSettings': 'Export settings',
      'create.cardOptions': 'Card options',
      'create.bw': 'B/W',
      'create.bwLabel': 'Black and white printing',
      'create.duplex': '2-sided',
      'create.duplexLabel': 'Double-sided cards',
      'create.singleArtist': '1 artist',
      'create.singleArtistLabel': 'Show primary artist only',
      'create.spacing': 'Spacing',
      'create.spacingLabel': 'Add spacing between cards',
      'create.year': 'Year',
      'create.month': 'Month',
      'create.yearLabel': 'Show year only on cards',
      'create.monthLabel': 'Show month and year on cards',
      'create.showOnFronts': 'Show on card fronts',
      'create.option.releaseDate': 'Release year / date',
      'create.option.songLength': 'Song length',
      'create.option.shazam': 'Shazam searches*',
      'create.option.streams': 'Spotify streams*',
      'create.option.unitsSold': 'Units sold*',
      'create.option.peakChart': 'Peak chart position*',
      'create.option.wordCount': 'Song word count',
      'create.option.earnings': 'Estimated earnings*',
      'create.cardDataNote': '* Not pulled automatically; use AI export to research these. Missing values show as —.',
      'create.cardPreview': 'Card preview',
      'create.cardPreviewLabel': 'Interactive card preview. Drag horizontally to turn it over; release to return to the front.',
      'create.previewFront': p => `${p.playlist ? `${p.playlist}: ` : ''}Front of ${p.title} by ${p.artist}`,
      'create.previewBack': 'QR code for {title} by {artist}',
      'create.aiExport': 'AI export',
      'create.batchSize': 'Songs per batch',
      'create.oneBatch': 'One batch (all songs)',
      'create.batchHelp': 'Smaller batches help the AI research each song individually and reduce mistakes.',
      'create.promptBatch': 'Prompt batch',
      'create.copyPrompt': 'Copy batch research prompt',
      'create.aiPlaceholder': 'Paste the sourced JSON array for this batch...',
      'create.aiLabel': 'Pasted card data JSON batch',
      'create.mergeBatch': 'Merge batch data',
      'create.distributions': 'Distributions',
      'create.distributionFor': 'Show distribution for',
      'create.distributionType': 'Distribution datapoint',
      'create.distributionChart': 'Distribution of selected songs',
      'create.showFilters': 'Show filters',
      'create.hideFilters': 'Hide filters',
      'create.searchPlaceholder': 'Filter songs or artists...',
      'create.searchLabel': 'Filter songs or artists',
      'create.clearSearch': 'Clear search',
      'create.selectAll': 'Select all',
      'create.deselectAll': 'Deselect all',
      'create.selectAllLabel': 'Select all visible songs',
      'create.deselectAllLabel': 'Deselect all visible songs',
      'create.filterGroups': 'Filter songs by selected datapoints',

      'create.signInUnverified': 'Spotify sign-in was cancelled or could not be verified.',
      'create.signInFailed': 'Spotify sign-in failed.',
      'create.signInInvalid': 'Spotify sign-in returned an invalid response.',
      'create.noAccess': 'You do not have access to this playlist.',
      'create.requestFailed': '{message} ({status}).',
      'create.playlistFailed': 'Could not load playlist',
      'create.detailsFailed': 'Could not load playlist details',
      'create.noName': 'Spotify did not return a name for this playlist.',
      'create.invalidLink': 'Enter a valid Spotify playlist link.',
      'create.loading': 'Loading playlist…',
      'create.noTracks': 'No playable tracks found.',
      'create.checkingDates': 'Checking original release dates…',
      'create.restoreFailed': 'The saved playlist could not be restored. Load the playlist again.',
      'create.savedNotFound': 'This saved playlist could not be found in this browser.',
      'create.dateFormatChanged': 'Date format changed. Copy a new batch prompt before importing.',
      'create.selectDatapoint': 'Select at least one datapoint to show on card fronts.',
      'create.datapointsChanged': 'Selected datapoints changed. Copy a new batch prompt before importing.',
      'create.selectSong': 'Select at least one song to download.',
      'create.downloadSaveFailed': 'Some selected songs could not be saved for download.',
      'create.libraryInvalid': 'The saved playlist library has an invalid format.',
      'create.saveFailed': 'Could not save this playlist in this browser. Check available storage and try again.',
      'create.pdfUnsupported': 'PDF download is not supported by this browser version. Update Safari and try again.',
      'create.iconsExport': 'Material Symbols could not be loaded for card export.',
      'create.shareTitle': 'Chrono cards',

      'data.releaseYear': 'Release year',
      'data.releaseDate': 'Release date',
      'data.length': 'Length',
      'data.shazams': 'Shazams',
      'data.streams': 'Streams',
      'data.unitsSold': 'Units sold',
      'data.peak': 'Peak',
      'data.words': 'Words',
      'data.earnings': 'Est. USD',
      'data.wholeNumber': 'whole number',
      'data.position': 'Position',
      'data.usdAmount': 'USD amount',
      'data.datePlaceholder': 'YYYY or MM/YYYY',

      'list.allYears': 'All years',
      'list.all': 'All',
      'list.filterBy': p => `Filter by ${p.label.toLocaleLowerCase()}: ${p.value}, ${p.count} selected`,
      'list.distribution': p => `Distribution of selected songs by ${p.label.toLocaleLowerCase()}: ${p.values}`,
      'list.noDistribution': p => `No selected songs to show in the ${p.label.toLocaleLowerCase()} distribution.`,
      'list.songReleaseDate': 'Song {number} release date',
      'list.songLength': 'Song {number} song length',
      'list.songField': 'Song {number} {label}',
      'list.include': 'Include {title}',
      'list.songName': 'Song {number} name',
      'list.songArtist': 'Song {number} artist',
      'list.titleEmpty': 'Error: Song titles cannot be empty.',
      'list.invalidValue': 'Song {number} {label} must be {problem}.',
      'list.problemDuration': 'a duration in m:ss format',
      'list.problemNumber': 'a non-negative number',
      'list.problemWholeNumber': 'a non-negative whole number',

      'ai.batch': 'Batch {number} ({start}–{end})',
      'ai.copied': 'Batch {number} of {count} copied. Paste its JSON response below to merge the selected data.',
      'ai.clipboardFailed': 'Could not access the clipboard. Allow clipboard access and try again; the JSON response field is ready below.',
      'ai.parseFailed': 'Could not parse the response. Paste a JSON array from the AI prompt.',
      'ai.noRecords': 'No card data records found. Paste a JSON array from the AI prompt.',
      'ai.copyFirst': 'Copy a batch prompt before importing its response.',
      'ai.mismatch': 'Import stopped: each record must match a song in the copied batch by ID, name, and artist, and include its selected fields. Counts must be non-negative integers, chart positions positive integers, earnings non-negative numbers, and dates in the requested format (or null). No songs were changed.',
      'ai.imported': p => `Imported ${p.count} selected data value${plural(p.count, '', 's')} across ${p.songs} song${plural(p.songs, '', 's')}.`,
      'ai.batchChanged': 'Batch changed. Copy its prompt before importing data.',
      'ai.batchSizeChanged': 'Batch size changed. Copy a new batch prompt before importing.',

      'db.noSupabase': 'Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in js/supabase.js before importing playlists.',
      'db.invalidArtists': 'Card {id} has invalid artist data in Supabase.',
      'db.insertFailed': 'Could not save new cards to Supabase: {details}',
      'db.missingInserted': 'Supabase did not return every inserted card.',
      'db.ownershipFailed': 'Could not verify card ownership in Supabase: {details}',
      'db.titleEmpty': 'Song titles cannot be empty.',
      'db.updateFailed': 'Could not update this card in Supabase: {details}',
      'db.invalidOwnership': 'Supabase returned an invalid card ownership result.',
      'db.copyFailed': 'Could not save this copied card to Supabase: {details}',

      'mb.progress': 'Checking original release dates… {checked}/{total}',
      'mb.updatedUnavailable': p => `Updated ${p.updated} original release ${plural(p.updated, 'date', 'dates')} with MusicBrainz metadata; ${p.unavailable} lookup${plural(p.unavailable, '', 's')} unavailable.`,
      'mb.updated': p => `Updated ${p.updated} original release ${plural(p.updated, 'date', 'dates')} with MusicBrainz metadata.`,
      'mb.unavailable': p => `MusicBrainz was unavailable for ${p.unavailable} lookup${plural(p.unavailable, '', 's')}; Spotify album dates remain as fallback.`,
      'mb.noMatches': 'No exact MusicBrainz matches found; Spotify dates are used as fallback.',

      'preview.startFailed': 'The Spotify preview did not start. Tap play to try again.',
      'preview.play': 'Play preview of {title}',
      'preview.pause': 'Pause preview of {title}',
      'preview.playFailed': 'The Spotify preview could not be played.',
      'preview.initFailed': 'Spotify previews could not be initialized.',
      'preview.loadFailed': 'Spotify previews could not be loaded.',

      'lyrics.checking': 'Checking song word counts…',
      'lyrics.progress': 'Checking song word counts… {checked}/{total}',
      'lyrics.updatedUnavailable': p => `Updated ${p.updated} song word ${plural(p.updated, 'count', 'counts')} from lyrics; ${p.unavailable} lookup${plural(p.unavailable, '', 's')} unavailable.`,
      'lyrics.updated': p => `Updated ${p.updated} song word ${plural(p.updated, 'count', 'counts')} from lyrics.`,
      'lyrics.unavailable': p => `Lyrics lookup was unavailable for ${p.unavailable} song${plural(p.unavailable, '', 's')}.`,
      'lyrics.noMatches': 'No matching lyrics found for word counts.',
    },

    de: {
      'common.playSettings': 'Einstellungen',
      'common.backHome': 'Zurück zur Startseite',
      'common.backPlay': 'Zurück zum Spiel',
      'common.error': 'Fehler: {message}',
      'common.storageError': 'Fehler: Der Browserspeicher ist nicht verfügbar.',
      'common.unknown': 'Unbekannt',
      'common.materialSymbols': 'Material Symbols konnten für die Kartendarstellung nicht geladen werden.',

      'landing.actions': 'Aktionen',
      'landing.play': 'Spielen',
      'landing.createNew': 'Neu erstellen',
      'landing.imported': 'Importierte Playlists',
      'landing.empty': 'Noch keine importierten Playlists.',
      'landing.remove': 'Entfernen',
      'landing.removeNamed': '{name} entfernen',
      'landing.readError': 'Fehler: Die gespeicherten Playlists konnten in diesem Browser nicht gelesen werden.',

      'play.pageTitle': 'Spielen · Chrono',
      'play.scanner': 'QR-Scanner',
      'play.controls': 'Wiedergabesteuerung',
      'play.cardPreview': 'Vorschau der Songkarte',
      'play.cardBack': 'Rückseite der Chrono-Karte mit Wiedergabeanzeige',
      'play.indicator': 'Wiedergabeanzeige',
      'play.cardFront': 'Chrono-Songkarte',
      'play.cardFrontNamed': p => `${p.playlist ? `${p.playlist}: ` : ''}Vorderseite von ${p.title} von ${p.artists}` +
        (p.stats ? `. ${p.stats}` : ''),
      'play.cardControls': 'Karten- und Wiedergabesteuerung',
      'play.turnOver': 'Karte umdrehen',
      'play.turnBack': 'Karte zurückdrehen',
      'play.play': 'Abspielen',
      'play.pause': 'Pause',
      'play.playOrPause': 'Abspielen oder pausieren',
      'play.next': 'Nächste Karte',
      'play.openSpotify': 'Spotify öffnen',
      'play.switchAccount': 'Anderes Konto verwenden',
      'play.connecting': 'Verbindung mit Spotify…',
      'play.opening': 'Spotify wird geöffnet…',
      'play.faceDown': 'Leg dein Handy mit dem Bildschirm nach unten, um die Wiedergabe zu starten.',
      'play.motionPermission': 'Dein Browser braucht deine Erlaubnis für den Bewegungssensor.',
      'play.motionDenied': 'Der Zugriff auf den Bewegungssensor wurde abgelehnt. Schließe diesen Tab und öffne die Seite erneut, um wieder gefragt zu werden, oder schalte das Umdrehen in den Einstellungen aus.',
      'play.allowMotion': 'Bewegungssensor erlauben',
      'play.motionUnavailable': 'Bewegungssensor nicht verfügbar. Prüfe die Geräteeinstellungen und versuche es erneut.',
      'play.invalidCard': 'Dieser QR-Code enthält keine gültige Chrono-Karten-ID.',
      'play.clipFinished': 'Die Zeit ist um. Drück auf Abspielen, um den Anfang noch einmal zu hören.',
      'play.renderFailed': 'Die Kartenvorschau konnte nicht angezeigt werden.',
      'play.noSupabase': 'Trage SUPABASE_URL und SUPABASE_PUBLISHABLE_KEY in js/supabase.js ein, um Chrono-Karten zu laden.',
      'play.cardNotFound': 'Für diese ID wurde keine Chrono-Karte gefunden. Prüfe den QR-Code und versuche es erneut.',
      'play.cardAccess': 'Der Kartenzugriff ist falsch konfiguriert.',
      'play.cardLoadFailed': 'Diese Karte konnte nicht geladen werden. Prüfe deine Verbindung und versuche es erneut.',
      'play.cardInvalid': 'Diese Chrono-Karte hat unvollständige oder ungültige Daten.',
      'play.signInCancelled': 'Die Spotify-Anmeldung wurde abgebrochen.',
      'play.signInUnverified': 'Die Spotify-Anmeldung konnte nicht bestätigt werden.',
      'play.signInFailed': 'Die Spotify-Anmeldung ist fehlgeschlagen.',
      'play.signInNotStarted': 'Die Spotify-Anmeldung konnte nicht gestartet werden.',
      'play.error.nodevice': 'Spotify ist auf keinem Gerät geöffnet. Öffne Spotify auf deinem Handy oder Computer und drück dann auf Abspielen.',
      'play.error.noowndevice': 'Spotify ist auf diesem Gerät nicht geöffnet. Öffne es und drück dann auf Abspielen. Du kannst in den Einstellungen ein anderes Gerät oder Automatisch wählen.',
      'play.error.deviceunavailable': 'Dieses Spotify-Gerät ist nicht verfügbar. Öffne Spotify darauf oder wähle in den Einstellungen ein anderes Gerät und drück dann auf Abspielen.',
      'play.error.notplaying': 'Spotify hat die Wiedergabe nicht gestartet. Öffne Spotify auf deinem Handy oder Computer und drück dann auf Abspielen. Du kannst in den Einstellungen ein anderes Gerät oder Automatisch wählen.',
      'play.error.premium': 'Für die Wiedergabe ist Spotify Premium nötig.',
      'play.error.unregistered': 'Dieses Spotify-Konto ist für Chrono nicht freigeschaltet. Bitte den Betreiber dieser Seite, deine Spotify-E-Mail-Adresse hinzuzufügen, oder melde dich mit einem anderen Konto an.',
      'play.error.rate': 'Spotify ist ausgelastet. Versuche es gleich noch einmal.',
      'play.error.auth': 'Bitte verbinde Spotify erneut.',
      'play.error.storage': 'Zum Verbinden mit Spotify wird Browserspeicher benötigt.',
      'play.error.network': 'Spotify ist nicht erreichbar. Prüfe deine Verbindung und versuche es erneut.',
      'play.error.fail': 'Spotify konnte die Wiedergabe nicht starten. Aktualisiere die Geräte und versuche es erneut.',
      'play.error.default': 'Die Wiedergabe ist fehlgeschlagen. Prüfe, ob Spotify geöffnet ist.',
      'play.stat.releaseDate': 'Erscheinungsdatum',
      'play.stat.songLength': 'Songlänge',
      'play.stat.shazam': 'Shazam-Suchen',
      'play.stat.streams': 'Spotify-Streams',
      'play.stat.unitsSold': 'Verkaufte Einheiten',
      'play.stat.peakChart': 'Höchste Chartposition',
      'play.stat.wordCount': 'Wortanzahl im Song',
      'play.stat.earnings': 'Geschätzte Einnahmen',

      'scanner.decoderError': 'Der QR-Scanner konnte nicht geladen werden.',
      'scanner.cameraError': 'Kein Zugriff auf die Kamera.',

      'settings.playOn': 'Abspielen auf',
      'settings.device': 'Spotify-Wiedergabegerät',
      'settings.thisDevice': 'Dieses Gerät',
      'settings.automatic': 'Automatisch',
      'settings.phone': ' · Handy',
      'settings.active': ' · aktiv',
      'settings.refreshDevices': 'Geräte aktualisieren',
      'settings.noDevices': 'Keine Spotify-Geräte gefunden. Öffne Spotify auf deinem Handy oder Computer und aktualisiere dann die Geräte.',
      'settings.flipToPlay': 'Handy umdrehen, bevor die Musik startet',
      'settings.motionChecking': 'Suche nach einem Bewegungssensor…',
      'settings.motionAvailable': 'Wenn aktiviert, leg den Bildschirm nach unten, um die Wiedergabe zu starten.',
      'settings.motionMissing': 'Nicht verfügbar: Dieses Gerät hat keinen zugänglichen Bewegungssensor.',
      'settings.motionDenied': 'Der Zugriff auf den Bewegungssensor wurde nicht erlaubt.',
      'settings.motionRequestFailed': 'Der Zugriff auf den Bewegungssensor konnte nicht angefragt werden.',
      'settings.playLength': 'Abspiellänge',
      'settings.wholeSong': 'Ganzer Song',
      'settings.first10': 'Erste 10 Sekunden',
      'settings.first15': 'Erste 15 Sekunden',
      'settings.first20': 'Erste 20 Sekunden',
      'settings.first30': 'Erste 30 Sekunden',
      'settings.first45': 'Erste 45 Sekunden',
      'settings.first60': 'Erste 60 Sekunden',
      'settings.clipHelp': 'Stoppt den Song nach dieser Zeit. Drück auf Abspielen, um den Anfang noch einmal zu hören.',
      'settings.saved': 'Gespeichert: Die Wiedergabeeinstellungen sind aktualisiert.',
      'settings.language': 'Sprache',
      'settings.languageSaved': 'Gespeichert: Die Sprache ist aktualisiert.',

      'create.pageTitle': 'QR-Codes erstellen · Chrono',
      'create.controls': 'Steuerung zum Erstellen',
      'create.download': 'Herunterladen',
      'create.playlistPlaceholder': 'Spotify-Playlist-Link einfügen...',
      'create.playlistLink': 'Spotify-Playlist-Link',
      'create.loadPlaylist': 'Playlist laden',
      'create.playlistHint': 'Nur private Playlists können geladen werden. Für eine öffentliche Playlist öffne ihr ⋯-Menü, wähle Zu anderer Playlist hinzufügen → Neue Playlist und füge den Link der neuen Playlist ein.',
      'create.songs': 'Songs der Playlist',
      'create.exportSettings': 'Exporteinstellungen',
      'create.cardOptions': 'Kartenoptionen',
      'create.bw': 'S/W',
      'create.bwLabel': 'Schwarz-Weiß-Druck',
      'create.duplex': '2-seitig',
      'create.duplexLabel': 'Beidseitige Karten',
      'create.singleArtist': '1 Artist',
      'create.singleArtistLabel': 'Nur den Hauptartist zeigen',
      'create.spacing': 'Abstand',
      'create.spacingLabel': 'Abstand zwischen den Karten',
      'create.year': 'Jahr',
      'create.month': 'Monat',
      'create.yearLabel': 'Nur das Jahr auf den Karten zeigen',
      'create.monthLabel': 'Monat und Jahr auf den Karten zeigen',
      'create.showOnFronts': 'Auf den Kartenvorderseiten zeigen',
      // Soft hyphens (u00ad), a no-break space (u00a0) and a no-break hyphen (u2011) for the narrow two-column list.
      'create.option.releaseDate': 'Erscheinungs\u00adjahr /\u00a0\u2011datum',
      'create.option.songLength': 'Songlänge',
      'create.option.shazam': 'Shazam-Suchen*',
      'create.option.streams': 'Spotify-Streams*',
      'create.option.unitsSold': 'Verkaufte Einheiten*',
      'create.option.peakChart': 'Höchste Chart\u00adposition*',
      'create.option.wordCount': 'Wortanzahl im Song',
      'create.option.earnings': 'Geschätzte Einnahmen*',
      'create.cardDataNote': '* Wird nicht automatisch geladen; recherchiere diese Werte mit dem KI-Export. Fehlende Werte erscheinen als —.',
      'create.cardPreview': 'Kartenvorschau',
      'create.cardPreviewLabel': 'Interaktive Kartenvorschau. Waagerecht ziehen, um sie umzudrehen; loslassen, um zur Vorderseite zurückzukehren.',
      'create.previewFront': p => `${p.playlist ? `${p.playlist}: ` : ''}Vorderseite von ${p.title} von ${p.artist}`,
      'create.previewBack': 'QR-Code für {title} von {artist}',
      'create.aiExport': 'KI-Export',
      'create.batchSize': 'Songs pro Batch',
      'create.oneBatch': 'Ein Batch (alle Songs)',
      'create.batchHelp': 'Kleinere Batches helfen der KI, jeden Song einzeln zu recherchieren, und verringern Fehler.',
      'create.promptBatch': 'Prompt-Batch',
      'create.copyPrompt': 'Recherche-Prompt für den Batch kopieren',
      'create.aiPlaceholder': 'JSON-Array mit Quellen für diesen Batch einfügen...',
      'create.aiLabel': 'Eingefügte Kartendaten als JSON für diesen Batch',
      'create.mergeBatch': 'Batch-Daten übernehmen',
      'create.distributions': 'Verteilungen',
      'create.distributionFor': 'Verteilung zeigen für',
      'create.distributionType': 'Datenpunkt der Verteilung',
      'create.distributionChart': 'Verteilung der ausgewählten Songs',
      'create.showFilters': 'Filter zeigen',
      'create.hideFilters': 'Filter ausblenden',
      'create.searchPlaceholder': 'Suchen...',
      'create.searchLabel': 'Songs oder Artists filtern',
      'create.clearSearch': 'Suche löschen',
      'create.selectAll': 'Alle wählen',
      'create.deselectAll': 'Alle abwählen',
      'create.selectAllLabel': 'Alle sichtbaren Songs auswählen',
      'create.deselectAllLabel': 'Alle sichtbaren Songs abwählen',
      'create.filterGroups': 'Songs nach den ausgewählten Datenpunkten filtern',

      'create.signInUnverified': 'Die Spotify-Anmeldung wurde abgebrochen oder konnte nicht bestätigt werden.',
      'create.signInFailed': 'Die Spotify-Anmeldung ist fehlgeschlagen.',
      'create.signInInvalid': 'Die Spotify-Anmeldung hat eine ungültige Antwort geliefert.',
      'create.noAccess': 'Du hast keinen Zugriff auf diese Playlist.',
      'create.requestFailed': '{message} ({status}).',
      'create.playlistFailed': 'Die Playlist konnte nicht geladen werden',
      'create.detailsFailed': 'Die Playlist-Details konnten nicht geladen werden',
      'create.noName': 'Spotify hat keinen Namen für diese Playlist geliefert.',
      'create.invalidLink': 'Gib einen gültigen Spotify-Playlist-Link ein.',
      'create.loading': 'Playlist wird geladen…',
      'create.noTracks': 'Keine abspielbaren Songs gefunden.',
      'create.checkingDates': 'Originale Erscheinungsdaten werden geprüft…',
      'create.restoreFailed': 'Die gespeicherte Playlist konnte nicht wiederhergestellt werden. Lade die Playlist erneut.',
      'create.savedNotFound': 'Diese gespeicherte Playlist wurde in diesem Browser nicht gefunden.',
      'create.dateFormatChanged': 'Datumsformat geändert. Kopiere vor dem Import einen neuen Batch-Prompt.',
      'create.selectDatapoint': 'Wähle mindestens einen Datenpunkt für die Kartenvorderseiten.',
      'create.datapointsChanged': 'Ausgewählte Datenpunkte geändert. Kopiere vor dem Import einen neuen Batch-Prompt.',
      'create.selectSong': 'Wähle mindestens einen Song zum Herunterladen.',
      'create.downloadSaveFailed': 'Einige ausgewählte Songs konnten für den Download nicht gespeichert werden.',
      'create.libraryInvalid': 'Die gespeicherte Playlist-Bibliothek hat ein ungültiges Format.',
      'create.saveFailed': 'Diese Playlist konnte in diesem Browser nicht gespeichert werden. Prüfe den freien Speicher und versuche es erneut.',
      'create.pdfUnsupported': 'Diese Browserversion unterstützt den PDF-Download nicht. Aktualisiere Safari und versuche es erneut.',
      'create.iconsExport': 'Material Symbols konnten für den Kartenexport nicht geladen werden.',
      'create.shareTitle': 'Chrono-Karten',

      'data.releaseYear': 'Erscheinungsjahr',
      'data.releaseDate': 'Erscheinungsdatum',
      'data.length': 'Länge',
      'data.shazams': 'Shazams',
      'data.streams': 'Streams',
      'data.unitsSold': 'Verkäufe',
      'data.peak': 'Chartplatz',
      'data.words': 'Wörter',
      'data.earnings': 'Ca. USD',
      'data.wholeNumber': 'ganze Zahl',
      'data.position': 'Position',
      'data.usdAmount': 'Betrag in USD',
      'data.datePlaceholder': 'JJJJ oder MM/JJJJ',

      'list.allYears': 'Alle Jahre',
      'list.all': 'Alle',
      'list.filterBy': 'Nach {label} filtern: {value}, {count} ausgewählt',
      'list.distribution': 'Verteilung der ausgewählten Songs nach {label}: {values}',
      'list.noDistribution': 'Keine ausgewählten Songs für die Verteilung nach {label}.',
      'list.songReleaseDate': 'Song {number}, Erscheinungsdatum',
      'list.songLength': 'Song {number}, Songlänge',
      'list.songField': 'Song {number}, {label}',
      'list.include': '{title} einbeziehen',
      'list.songName': 'Song {number}, Name',
      'list.songArtist': 'Song {number}, Artist',
      'list.titleEmpty': 'Fehler: Songtitel dürfen nicht leer sein.',
      'list.invalidValue': 'Song {number}: {label} muss {problem} sein.',
      'list.problemDuration': 'eine Dauer im Format m:ss',
      'list.problemNumber': 'eine nicht negative Zahl',
      'list.problemWholeNumber': 'eine nicht negative ganze Zahl',

      'ai.batch': 'Batch {number} ({start}–{end})',
      'ai.copied': 'Batch {number} von {count} kopiert. Füge die JSON-Antwort unten ein, um die ausgewählten Daten zu übernehmen.',
      'ai.clipboardFailed': 'Kein Zugriff auf die Zwischenablage. Erlaube den Zugriff und versuche es erneut; das Feld für die JSON-Antwort steht unten bereit.',
      'ai.parseFailed': 'Die Antwort konnte nicht gelesen werden. Füge ein JSON-Array aus dem KI-Prompt ein.',
      'ai.noRecords': 'Keine Kartendaten gefunden. Füge ein JSON-Array aus dem KI-Prompt ein.',
      'ai.copyFirst': 'Kopiere einen Batch-Prompt, bevor du seine Antwort importierst.',
      'ai.mismatch': 'Import abgebrochen: Jeder Eintrag muss über ID, Name und Artist zu einem Song im kopierten Batch passen und seine ausgewählten Felder enthalten. Anzahlen müssen nicht negative ganze Zahlen sein, Chartpositionen positive ganze Zahlen, Einnahmen nicht negative Zahlen und Daten im angeforderten Format (oder null). Es wurden keine Songs geändert.',
      'ai.imported': p => `${p.count} ${plural(p.count, 'ausgewählter Datenwert', 'ausgewählte Datenwerte')} für ${p.songs} ${plural(p.songs, 'Song', 'Songs')} importiert.`,
      'ai.batchChanged': 'Batch geändert. Kopiere seinen Prompt, bevor du Daten importierst.',
      'ai.batchSizeChanged': 'Batch-Größe geändert. Kopiere vor dem Import einen neuen Batch-Prompt.',

      'db.noSupabase': 'Trage SUPABASE_URL und SUPABASE_PUBLISHABLE_KEY in js/supabase.js ein, bevor du Playlists importierst.',
      'db.invalidArtists': 'Karte {id} hat ungültige Artist-Daten in Supabase.',
      'db.insertFailed': 'Neue Karten konnten nicht in Supabase gespeichert werden: {details}',
      'db.missingInserted': 'Supabase hat nicht alle eingefügten Karten zurückgegeben.',
      'db.ownershipFailed': 'Der Kartenbesitz konnte in Supabase nicht geprüft werden: {details}',
      'db.titleEmpty': 'Songtitel dürfen nicht leer sein.',
      'db.updateFailed': 'Diese Karte konnte in Supabase nicht aktualisiert werden: {details}',
      'db.invalidOwnership': 'Supabase hat ein ungültiges Ergebnis zum Kartenbesitz geliefert.',
      'db.copyFailed': 'Diese kopierte Karte konnte nicht in Supabase gespeichert werden: {details}',

      'mb.progress': 'Originale Erscheinungsdaten werden geprüft… {checked}/{total}',
      'mb.updatedUnavailable': p => `${p.updated} ${plural(p.updated, 'originales Erscheinungsdatum', 'originale Erscheinungsdaten')} mit MusicBrainz-Daten aktualisiert; ${p.unavailable} ${plural(p.unavailable, 'Abfrage', 'Abfragen')} nicht verfügbar.`,
      'mb.updated': p => `${p.updated} ${plural(p.updated, 'originales Erscheinungsdatum', 'originale Erscheinungsdaten')} mit MusicBrainz-Daten aktualisiert.`,
      'mb.unavailable': p => `MusicBrainz war für ${p.unavailable} ${plural(p.unavailable, 'Abfrage', 'Abfragen')} nicht verfügbar; die Albumdaten von Spotify bleiben als Ersatz.`,
      'mb.noMatches': 'Keine exakten Treffer bei MusicBrainz; die Daten von Spotify werden als Ersatz verwendet.',

      'preview.startFailed': 'Die Spotify-Vorschau ist nicht gestartet. Tippe auf Abspielen, um es erneut zu versuchen.',
      'preview.play': 'Vorschau von {title} abspielen',
      'preview.pause': 'Vorschau von {title} pausieren',
      'preview.playFailed': 'Die Spotify-Vorschau konnte nicht abgespielt werden.',
      'preview.initFailed': 'Spotify-Vorschauen konnten nicht gestartet werden.',
      'preview.loadFailed': 'Spotify-Vorschauen konnten nicht geladen werden.',

      'lyrics.checking': 'Wortanzahlen der Songs werden geprüft…',
      'lyrics.progress': 'Wortanzahlen der Songs werden geprüft… {checked}/{total}',
      'lyrics.updatedUnavailable': p => `${p.updated} ${plural(p.updated, 'Wortanzahl', 'Wortanzahlen')} aus Songtexten aktualisiert; ${p.unavailable} ${plural(p.unavailable, 'Abfrage', 'Abfragen')} nicht verfügbar.`,
      'lyrics.updated': p => `${p.updated} ${plural(p.updated, 'Wortanzahl', 'Wortanzahlen')} aus Songtexten aktualisiert.`,
      'lyrics.unavailable': p => `Die Songtext-Abfrage war für ${p.unavailable} ${plural(p.unavailable, 'Song', 'Songs')} nicht verfügbar.`,
      'lyrics.noMatches': 'Keine passenden Songtexte für die Wortanzahl gefunden.',
    }
  };

  const isLanguage = value => LANGUAGES.includes(value);

  // Without a saved choice: German when the browser's preferred language is German, else English.
  function browserLanguage() {
    const preferred = String(navigator.languages?.[0] || navigator.language || '').toLowerCase();
    return preferred === 'de' || preferred.startsWith('de-') ? 'de' : DEFAULT_LANGUAGE;
  }

  function savedLanguage() {
    try {
      const saved = localStorage.getItem(LANGUAGE_KEY);
      return isLanguage(saved) ? saved : null;
    } catch {
      return null;
    }
  }

  let language = savedLanguage() || browserLanguage();

  function t(key, params = {}) {
    const value = STRINGS[language][key] ?? STRINGS[DEFAULT_LANGUAGE][key];
    if (value === undefined) {
      console.error(`Missing translation: ${key}`);
      return key;
    }
    if (typeof value === 'function') return value(params);
    return value.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
  }

  // Replaces the element's own text, keeping child elements such as icons and selects.
  function setText(element, text) {
    if (!element.children.length) {
      element.textContent = text;
      return;
    }
    const node = [...element.childNodes].find(child => child.nodeType === Node.TEXT_NODE && child.textContent.trim());
    if (node) node.textContent = node.textContent.replace(node.textContent.trim(), text);
  }

  function translateElement(element) {
    if (element.dataset.i18n) setText(element, t(element.dataset.i18n));
    ATTRIBUTES.forEach(attribute => {
      const key = element.getAttribute(`data-i18n-${attribute}`);
      if (key) element.setAttribute(attribute, t(key));
    });
  }

  // Translates marked elements in root, including the contents of templates.
  function apply(root = document) {
    if (root === document) document.documentElement.lang = language;
    const selector = ['[data-i18n]', ...ATTRIBUTES.map(attribute => `[data-i18n-${attribute}]`)].join(',');
    root.querySelectorAll(selector).forEach(translateElement);
    root.querySelectorAll('template').forEach(template => apply(template.content));
  }

  // Switches the language, saves it and tells the page. Returns false when it could not be saved.
  function setLanguage(value) {
    if (!isLanguage(value)) return false;
    language = value;
    let saved = true;
    try {
      localStorage.setItem(LANGUAGE_KEY, value);
    } catch {
      saved = false;
    }
    apply();
    window.dispatchEvent(new CustomEvent('chrono:languagechange', { detail: { language } }));
    return saved;
  }

  window.chronoI18n = { t, apply, setLanguage, language: () => language, languages: LANGUAGES };
  apply();
})();
