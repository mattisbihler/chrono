// Stands in for Spotify's Web Playback SDK (https://sdk.scdn.co/spotify-player.js) with the mocks. The fake
// player is part of dev/mocks.js, next to the fake Web API that it shares its state with.
window.Spotify = { Player: window.chronoMocks.Player };
window.onSpotifyWebPlaybackSDKReady?.();
