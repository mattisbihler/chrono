(function () {
  const messages = {
    de: {
      language: 'Sprache',
      language_label: 'Sprache auswählen',
      home_title: 'Hitster',
      home_intro: 'QR-Codes erstellen oder einen Song mit dem Scanner abspielen.',
      open_scanner: 'Song-Scanner öffnen',
      open_qr: 'QR-Karten erstellen',
      scanner_title: 'Song-Scanner',
      scanner_login_intro: 'Einmalig mit Spotify verbinden. Danach QR-Code scannen und der Song startet.',
      spotify_connect: 'Mit Spotify verbinden',
      redirect_title: 'Spotify-Weiterleitungsadresse',
      redirect_help: 'Diese Adresse muss in den Spotify-App-Einstellungen unter „Redirect URIs“ eingetragen sein:',
      ready: 'Bereit',
      scan: 'QR-Code scannen',
      scan_help: 'Halte die Kamera auf den QR-Code',
      cancel: 'Abbrechen',
      pause: 'Pause',
      resume: 'Weiter',
      next_scan: 'Nächsten scannen',
      camera_error: 'Kamera-Zugriff nicht erlaubt. Bitte in den Browser-Einstellungen freigeben.',
      login_config_error: 'Bitte zuerst die Client-ID im Quellcode eintragen.',
      login_again: 'Bitte neu anmelden.',
      no_device: 'Kein Spotify-Gerät gefunden. Spotify öffnen, einen Song kurz abspielen, dann zurückkommen und nochmal scannen.',
      premium_error: 'Wiedergabe nicht möglich: Dafür braucht der Account Spotify Premium.',
      rate_error: 'Spotify bremst gerade. Kurz warten und nochmal versuchen.',
      playback_error: 'Das hat nicht geklappt. Läuft die Spotify-App und ist sie geöffnet?',
      login_error: 'Anmeldung fehlgeschlagen. Bitte nochmal versuchen.',
      login_cancelled: 'Anmeldung abgebrochen oder dieser Account ist nicht freigeschaltet.',
      login_invalid_state: 'Anmeldung konnte nicht sicher bestätigt werden. Bitte erneut verbinden.',
      qr_title: 'Playlist-QR-Karten',
      client_id: 'Spotify Client-ID',
      playlist_url: 'Link zur Playlist',
      playlist_placeholder: 'https://open.spotify.com/playlist/…',
      create_cards: 'Karten erstellen',
      print: 'Drucken',
      setup: 'Einmalige Einrichtung',
      setup_help: 'Auf developer.spotify.com/dashboard eine App anlegen, „Web API“ auswählen und diese Redirect-URI unter „Redirect URIs“ eintragen. Verwende für beide Seiten dieselbe App und trage auch die Scanner-Adresse ein:',
      client_id_missing: 'Bitte die Client-ID eingeben (siehe Einrichtung).',
      playlist_invalid: 'Bitte einen gültigen Spotify-Playlist-Link eingeben.',
      loading_songs: 'Lade Lieder …',
      no_playlist_access: 'Kein Zugriff. Spotify liefert nur Playlists, auf die dein Konto Zugriff hat. Außerdem muss dein Konto für die App freigeschaltet sein.',
      playlist_load_error: 'Playlist konnte nicht geladen werden (Fehler {status}).',
      login_aborted: 'Anmeldung abgebrochen oder ungültige Sicherheitsprüfung.',
      login_failed: 'Anmeldung fehlgeschlagen: {reason}',
      file_protocol: 'Bitte nicht per Doppelklick öffnen, sondern über http://127.0.0.1:8000/ (lokaler Webserver).',
      tracks_result: '{count} Lieder{skipped}. Texte und Jahre kannst du vor dem Drucken anklicken und ändern.',
      tracks_skipped: ', {count} übersprungen (lokale Dateien, Podcasts o. Ä.)'
    },
    en: {
      language: 'Language',
      language_label: 'Choose language',
      home_title: 'Hitster',
      home_intro: 'Create QR codes or play a song with the scanner.',
      open_scanner: 'Open song scanner',
      open_qr: 'Create QR cards',
      scanner_title: 'Song scanner',
      scanner_login_intro: 'Connect to Spotify once. Then scan a QR code to start its song.',
      spotify_connect: 'Connect to Spotify',
      redirect_title: 'Spotify redirect URI',
      redirect_help: 'Add this address to the Spotify app settings under “Redirect URIs”:',
      ready: 'Ready',
      scan: 'Scan QR code',
      scan_help: 'Point the camera at the QR code',
      cancel: 'Cancel',
      pause: 'Pause',
      resume: 'Resume',
      next_scan: 'Scan another',
      camera_error: 'Camera access was denied. Allow it in your browser settings.',
      login_config_error: 'Add the Spotify client ID to the source code first.',
      login_again: 'Please connect again.',
      no_device: 'No Spotify device found. Open Spotify, briefly play a song, then return and scan again.',
      premium_error: 'Playback unavailable: this Spotify account needs Premium.',
      rate_error: 'Spotify is temporarily limiting requests. Wait a moment and try again.',
      playback_error: 'Something went wrong. Is the Spotify app open?',
      login_error: 'Sign-in failed. Please try again.',
      login_cancelled: 'Sign-in was cancelled or this account is not allow-listed.',
      login_invalid_state: 'Sign-in could not be securely verified. Please connect again.',
      qr_title: 'Playlist QR cards',
      client_id: 'Spotify client ID',
      playlist_url: 'Playlist link',
      playlist_placeholder: 'https://open.spotify.com/playlist/…',
      create_cards: 'Create cards',
      print: 'Print',
      setup: 'One-time setup',
      setup_help: 'Create an app at developer.spotify.com/dashboard, select “Web API”, and add this redirect URI under “Redirect URIs”. Use the same app for both pages and add the scanner address too:',
      client_id_missing: 'Enter the client ID (see setup).',
      playlist_invalid: 'Enter a valid Spotify playlist link.',
      loading_songs: 'Loading songs…',
      no_playlist_access: 'Access denied. Spotify only provides playlists your account can access. Your account must also be allow-listed for the app.',
      playlist_load_error: 'Could not load playlist (error {status}).',
      login_aborted: 'Sign-in was cancelled or the security check failed.',
      login_failed: 'Sign-in failed: {reason}',
      file_protocol: 'Do not open this file directly. Use http://127.0.0.1:8000/ (a local web server).',
      tracks_result: '{count} songs{skipped}. Click titles and years to edit them before printing.',
      tracks_skipped: ', {count} skipped (local files, podcasts, etc.)'
    }
  };

  function readLanguage() {
    try {
      const saved = localStorage.getItem('hitster-language');
      if (saved === 'de' || saved === 'en') return saved;
    } catch (e) {}
    return 'de';
  }

  let language = readLanguage();
  window.t = (key, values = {}) => {
    let text = (messages[language] && messages[language][key]) || messages.de[key] || key;
    return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
  };
  window.applyLanguage = () => {
    document.documentElement.lang = language;
    document.querySelectorAll('[data-i18n]').forEach(node => {
      node.textContent = window.t(node.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(node => {
      node.placeholder = window.t(node.dataset.i18nPlaceholder);
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach(node => {
      node.setAttribute('aria-label', window.t(node.dataset.i18nAriaLabel));
    });
    document.querySelectorAll('[data-language]').forEach(select => { select.value = language; });
  };
  window.setLanguage = value => {
    if (value !== 'de' && value !== 'en') return;
    language = value;
    try { localStorage.setItem('hitster-language', value); } catch (e) {}
    window.applyLanguage();
  };
  document.addEventListener('change', event => {
    if (event.target.matches('[data-language]')) window.setLanguage(event.target.value);
  });
  window.applyLanguage();
})();
