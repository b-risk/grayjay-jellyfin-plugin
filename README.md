### Grayjay Jellyfin Plugin
This is a fork of awlexus's Jellyfin plugin adding significant changes including platform parity and removing the dependency on a proxy, the generator also now runs through GitHub pages.

### Installation / Setup
The plugin config is per-server (it carries your server's address), so it is generated on demand
with the online generator: [config-generator.html](https://awlexus.github.io/grayjay-jellyfin-plugin/config-generator.html)

1. Copy [`login.html`](login.html) into your server's web UI directory (Debian/Fedora packages:
   `/usr/share/jellyfin/web/`, Docker: mount it as `/jellyfin/jellyfin-web/login.html`) and verify
   `http://<your-server>:8096/web/login.html` answers `200`.
2. Open the generator, enter your Jellyfin server url → it generates your complete
   plugin config (the script itself is served straight from this repository).
3. Host the generated config anywhere your devices can reach — a **secret GitHub gist** needs no
   server of your own (create it, add `JellyfinConfig.json`, copy the file's raw url).
4. Paste that url into the generator's second step → scan the QR / open the link in Grayjay,
   then press **login** on the source once.

No credentials enter the generator at any point: you sign in inside Grayjay, and Grayjay captures
the token from your server's own login page. The same page also lives in the repository
([`config-generator.html`](config-generator.html)) and can be opened directly from disk without a
network.

### Features
- [x] Authorization (one-time web login, token captured by Grayjay — no proxy)
- [x] Homepage results (Next Up)
- [x] Video playback & metadata (direct play with range support, transcoding quality ladder)
- [x] Audio playback (presented as audio-only sources with album cover art, like the SoundCloud plugin)
- [x] Subtitle playback
- [x] Video searches (mixed results: videos, series, artists, playlists and seasons)
- [x] Channel (series) support, newest season first with newest episodes at the top
- [x] Channel searches & search within a channel
- [x] Song artists as channels (complete chronological discography, SoundCloud-style)
- [x] Actors, studios and genres as channels
- [x] Albums and seasons as playlists, and the user's own Jellyfin playlists
- [x] Chapters from Jellyfin chapter markers
- [x] Similar-content recommendations on video pages
- [x] Consistent channel artwork everywhere

### Contributions
Contributions are welcome, feel free to submit pull requests if you think you can improve something or fix a bug.

## AI Disclosure
This project uses LLM assisted tooling for coding work.
