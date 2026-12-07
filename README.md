### Grayjay Jellyfin Plugin
This is a fork of awlexus's Jellyfin plugin adding significant changes including platform parity and removing the dependency on a proxy, the generator also now runs through GitHub pages.

### Installation / Setup
The plugin config is per-server (it carries your server's address), so it's generated on demand:
open the [generator](https://b-risk.github.io/grayjay-jellyfin-plugin/config-generator.html), enter
your Jellyfin server url, and save the generated `JellyfinConfig.json` anywhere your device can
reach it (a secret gist works).

1. Copy `login.html` into your server's web UI directory (`/usr/share/jellyfin/web/`) and verify
   `http://<your-server>:8096/web/login.html` answers `200`.
2. Install the config url in Grayjay (scan the generator's QR or add the link), then press
   **login** on the source once — you sign in inside Grayjay; the token never leaves the app.

The plugin script is served straight from this repository, so updates arrive whenever
`JellyfinConfig.json`'s `version` is bumped alongside a script change.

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
