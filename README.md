> [!NOTE]
> This plugin connects **directly to your own Jellyfin server** — no authentication proxy and
> nothing self-hosted. Logging in happens on **Jellyfin's own web login page** inside Grayjay;
> Grayjay captures the token the moment Jellyfin confirms the session. The only per-server step
> is copying one generated file into Jellyfin's web UI directory (see [Setup](#installation--setup)).

### Grayjay Jellyfin Plugin
This is a fork of awlexus's Jellyfin plugin adding significant changes including platform parity and removing the dependency on a proxy, the generator also now runs through GitHub pages.

### Installation / Setup
The plugin config is per-server (it carries your server's address), so it's generated on demand:
open the [generator](https://b-risk.github.io/grayjay-jellyfin-plugin/), enter your Jellyfin
server url, and it produces your config and the install QR immediately. The config is served by
your own Jellyfin server — the generator points the QR at it.

1. Copy the generated `JellyfinConfig.json` into your server's web UI directory
   (`/usr/share/jellyfin/web/`) and verify `http://<your-server>:8096/web/JellyfinConfig.json`
   answers `200`.
2. Scan the QR with the Grayjay app (or add
   `grayjay://plugin/http://<your-server>:8096/web/JellyfinConfig.json`), then press **login** on
   the source once and sign in on **Jellyfin's own login page** in the window Grayjay opens.
   Grayjay captures the token the moment Jellyfin confirms the session.

The script is served straight from this repository, so updates arrive whenever the config's
`version` is bumped alongside a script change (re-generate and replace the config file).

### Features
- [x] Authorization (one-time login on Jellyfin's own web UI, token captured by Grayjay — no proxy)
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

### Signing
```bash
# Generate keypair
ssh-keygen -t rsa -b 2048 -m PEM -f ./Signatures/private-key.pem

# Encode it in Base64 and set the environment variable
export SIGNING_PRIVATE_KEY="$(base64 -w 0 ./Signatures/private-key.pem)"

# Sign the script and update the constants in the generator page:
sh ./sign-script.sh
```

### Contributions
Contributions are welcome, feel free to submit pull requests if you think you can improve something or fix a bug.

## AI Disclosure
This project uses LLM assisted tooling for coding work.
