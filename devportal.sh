#!/bin/bash
# Dev Portal interaction script (no-proxy Jellyfin variant)
#
# Generates the no-proxy plugin config on the fly (nothing is stored anywhere),
# serves the plugin files over HTTP and injects them into
# the Dev Portal on the phone, so the plugin can be tested on the device without
# publishing anything. The login page is served from this machine too — a public or
# other-origin page cannot reach a private Jellyfin from a browser.
#
# Usage:
#   ./devportal.sh <command> [args]
#   ./devportal.sh --portal IP:PORT <command> [args]
#
# Commands: deploy, inject, load-config, logs, http-logs, login, logout,
#           status, test <method>, watch, help

set -e

# ── Auto-detect local IP (prefer the Tailscale address — the phone is on the tailnet)
detect_local_ip() {
    ip -4 addr show | grep -oP 'inet \K[\d.]+' | grep -v '127.0.0.1' \
        | grep '^100\.' | head -1 \
        || ip -4 addr show | grep -oP 'inet \K[\d.]+' | grep -v '127.0.0.1' | head -1
}
LOCAL_IP=$(detect_local_ip)
PLUGIN_PORT=8080

# ── Find the plugin config JSON (this repo keeps it in noproxy/) ──────
# ── Discover Dev Portal ───────────────────────────────────────────────
detect_portal() {
    local portal_hint="$1"
    if [ -n "$portal_hint" ]; then
        if curl -sf "${portal_hint}/plugin/isLoggedIn" > /dev/null 2>&1; then
            echo "$portal_hint"
            return
        fi
    fi

    local cache_file="/tmp/devportal_addr"
    if [ -f "$cache_file" ]; then
        local cached
        cached=$(cat "$cache_file")
        if curl -sf "${cached}/plugin/isLoggedIn" > /dev/null 2>&1; then
            echo "$cached"
            return
        fi
    fi

    for subnet in $(echo "$LOCAL_IP" | cut -d. -f1-3) 100.73.240; do
        echo "Scanning $subnet.0/24 for Dev Portal..." >&2
        for host in $(seq 1 254); do
            curl -sf --connect-timeout 0.3 "http://$subnet.$host:11337/plugin/isLoggedIn" > /dev/null 2>&1 &&
            { echo "http://$subnet.$host:11337" | tee "$cache_file"; return; } &
        done
        wait
    done
    echo ""
}

# ── Parse args ────────────────────────────────────────────────────────
SERVER_URL=""
PORTAL=""
POSITIONAL=()

while [ $# -gt 0 ]; do
    case "$1" in
        --portal) PORTAL="$2"; shift 2 ;;
        --port)   PLUGIN_PORT="$2"; shift 2 ;;
        --server) SERVER_URL="$2"; shift 2 ;;
        --ip)     OVERRIDE_IP="$2"; shift 2 ;;
        -h|--help) cmd="help"; break ;;
        *) POSITIONAL+=("$1"); shift ;;
    esac
done

OVERRIDE_IP="${OVERRIDE_IP:-}"
if [ -n "$OVERRIDE_IP" ]; then
    LOCAL_IP="$OVERRIDE_IP"
fi

set -- "${POSITIONAL[@]}"
cmd="${1:-help}"
shift 2>/dev/null || true

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVE_DIR="/tmp/gjf-serve"

if [ -z "$PORTAL" ]; then
    PORTAL=$(detect_portal "$PORTAL")
fi

if [ -z "$SERVER_URL" ] && [ "$cmd" != "help" ]; then
    echo "ERROR: --server <jellyfin-url> is required (e.g. http://jellyfin.local:8096)" >&2
    exit 1
fi

# The dev server serves the plugin files (script/icon/login page) from symlinks
# into a temp dir - the repository folder stays clean.
ensure_serve_dir() {
    mkdir -p "$SERVE_DIR"
    for f in JellyfinScript.js JellyfinIcon.png login.html; do
        ln -sf "$SCRIPT_DIR/$f" "$SERVE_DIR/$f"
    done
    if ! curl -sf "http://127.0.0.1:$PLUGIN_PORT/JellyfinScript.js" > /dev/null 2>&1; then
        (cd "$SERVE_DIR" && nohup python3 -m http.server "$PLUGIN_PORT" --bind 0.0.0.0 > /tmp/gjf-serve.log 2>&1 &)
        sleep 1
    fi
}

# The config is generated on the fly from the server url - nothing is stored.
build_deploy_config() {
    python3 - "$SERVER_URL" "$LOCAL_IP" "$PLUGIN_PORT" <<'PYEOF'
import json, sys, time, urllib.parse
server, ip, port = sys.argv[1], sys.argv[2], sys.argv[3]
server = server.rstrip("/")
if "://" not in server:
    server = "http://" + server
uri = urllib.parse.urlsplit(server)
host = uri.hostname
base = f"http://{ip}:{port}/"
bust = str(int(time.time()))
config = {
    "name": "Jellyfin (%s)" % host,
    "description": "Your own Jellyfin server: browse, search and play your library. Authenticates through a one-time web login, talks to your server directly - no proxy.",
    "author": "b-risk",
    "authorUrl": "https://github.com/b-risk",
    "sourceUrl": base + "JellyfinConfig.json?v=" + bust,
    "scriptUrl": base + "JellyfinScript.js?v=" + bust,
    "iconUrl": base + "JellyfinIcon.png?v=" + bust,
    "version": 11,
    "id": "1d00dfbf-aa8d-4e3a-8d52-d63e5999fe09-" + host,
    "packages": ["Http"],
    "allowEval": False,
    "allowUrls": [host],
    "constants": {"uri": server, "client": "Grayjay Jellyfin plugin", "version": "11", "device_name": "Grayjay Jellyfin plugin"},
    "authentication": {
        "loginUrl": server + "/web/",
        "completionUrl": server + "/Sessions/Capabilities/Full",
        "headersToFind": ["Authorization"],
        "cookiesToFind": [],
        "userAgent": "Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36",
    },
}
print(json.dumps(config))
PYEOF
}

# ── Commands ──────────────────────────────────────────────────────────

# Build the config the device should load: all urls point at this machine and are
# cache-busted, so the device always fetches the current files. The config itself is
# generated from the --server url - nothing personal is read from disk or stored.
config_out() {
    ensure_serve_dir
    # Debug helper: print the config that would be injected
    build_deploy_config
}

load_config() {
    ensure_serve_dir
    local json
    json=$(build_deploy_config)
    if [ -z "$json" ]; then
        echo "ERROR: Cannot build the deploy config — is the HTTP server running?" >&2
        exit 1
    fi
    echo "=== Loading plugin config ==="
    curl -s -X POST "$PORTAL/plugin/updateTestPlugin" \
      -H "Content-Type: application/json" \
      -d "$json"
    echo ""
}

inject() {
    ensure_serve_dir
    local json
    json=$(build_deploy_config)
    if [ -z "$json" ]; then
        echo "ERROR: Cannot build the deploy config — is the HTTP server running?" >&2
        exit 1
    fi
    echo "=== Injecting plugin onto device ==="
    local dev_id
    dev_id=$(curl -s -X POST "$PORTAL/plugin/loadDevPlugin" \
      -H "Content-Type: application/json" \
      -d "$json")
    echo "Dev session ID: $dev_id"
}

deploy() {
    ensure_serve_dir
    local json
    json=$(build_deploy_config)
    if [ -z "$json" ]; then
        echo "ERROR: Cannot build the deploy config — is the HTTP server running?" >&2
        exit 1
    fi

    echo "=== Loading plugin config ==="
    local packages
    packages=$(curl -s -X POST "$PORTAL/plugin/updateTestPlugin" \
      -H "Content-Type: application/json" \
      -d "$json")
    echo "$packages"

    sleep 1

    echo "=== Injecting plugin onto device ==="
    local dev_id
    dev_id=$(curl -s -X POST "$PORTAL/plugin/loadDevPlugin" \
      -H "Content-Type: application/json" \
      -d "$json")
    echo "Dev session ID: $dev_id"

    echo ""
    echo "=== Watching logs (10 seconds) ==="
    timeout 10 watch 2>/dev/null || true
    echo "=== Done ==="
}

logs() {
    local index="${1:-0}"
    echo "=== Device logs (index=$index) ==="
    curl -s "$PORTAL/plugin/getDevLogs?index=$index"
    echo ""
}

http_logs() {
    echo "=== HTTP exchanges ==="
    curl -s "$PORTAL/plugin/getDevHttpExchanges"
    echo ""
}

login() {
    echo "=== Triggering login ==="
    curl -s "$PORTAL/plugin/loginTestPlugin"
    echo ""
}

logout() {
    echo "=== Triggering logout ==="
    curl -s "$PORTAL/plugin/logoutTestPlugin"
    echo ""
}

status() {
    echo "=== Login status ==="
    curl -s "$PORTAL/plugin/isLoggedIn"
    echo ""
}

test_method() {
    local method="${1:-getHome}"
    shift 2>/dev/null || true
    local args_json="[]"
    if [ $# -gt 0 ]; then
        args_json=$(printf '%s\n' "$@" | python3 -c "
import sys, json
args = [x.strip() for x in sys.stdin.readlines() if x.strip()]
parsed = []
for a in args:
    try:
        parsed.append(json.loads(a))
    except:
        parsed.append(a)
print(json.dumps(parsed))
")
    fi
    echo "=== Testing: $method ==="
    local result
    result=$(curl -s -X POST "$PORTAL/plugin/remoteTest?method=$method" \
      -H "Content-Type: application/json" \
      -d "$args_json")
    echo "$result" | python3 -m json.tool 2>/dev/null || echo "$result"
}

warnings() {
    ensure_serve_dir
    local json
    json=$(build_deploy_config)
    if [ -z "$json" ]; then
        echo "ERROR: Cannot build the deploy config" >&2
        exit 1
    fi
    echo "=== Plugin warnings ==="
    curl -s -X POST "$PORTAL/plugin/getWarnings" \
      -H "Content-Type: application/json" \
      -d "$json"
    echo ""
}

watch() {
    local last_index=0
    echo "=== Watching device logs (Ctrl+C to stop) ==="
    while true; do
        local logs
        logs=$(curl -s "$PORTAL/plugin/getDevLogs?index=$last_index" 2>/dev/null)
        if [ -n "$logs" ] && [ "$logs" != "[]" ] && [ "$logs" != "null" ]; then
            echo "$logs" | python3 -c "
import sys, json
try:
    logs = json.load(sys.stdin)
    for log in logs:
        idx = log.get('id', 0)
        print(f\"[{log.get('type', '?')}] {log.get('log', '')}\")
    if logs:
        with open('/tmp/devportal_last_index', 'w') as f:
            f.write(str(logs[-1].get('id', 0)))
except: pass
"
            if [ -f /tmp/devportal_last_index ]; then
                last_index=$(cat /tmp/devportal_last_index)
            fi
        fi
        sleep 1
    done
}

help() {
    echo "Dev Portal Control Script (no-proxy Jellyfin)"
    echo ""
    echo "Auto-detects:"
    echo "  Local IP     → ${LOCAL_IP:-not found}"
    echo "  Server url   → ${SERVER_URL:-not set (pass --server)}"
    echo "  Dev Portal   → ${PORTAL:-not found}"
    echo ""
    echo "Options:"
    echo "  --portal IP:PORT     Dev Portal address (auto-scans if omitted)"
    echo "  --port NUM           Plugin HTTP server port (default: 8080)"
    echo "  --server URL         Your Jellyfin server url (required for deploy/inject/test)"
    echo "  --ip IP              Override the advertised local IP"
    echo ""
    echo "Commands:"
    echo "  deploy               Load config + inject plugin + watch logs"
    echo "  inject               Inject plugin onto device"
    echo "  load-config          Register plugin config on Dev Portal"
    echo "  logs [index]         Get device logs"
    echo "  http-logs            Get HTTP exchange logs"
    echo "  login                Trigger login on device"
    echo "  logout               Trigger logout on device"
    echo "  status               Check login status"
    echo "  test <method> [args] Run remote test (e.g. getHome, search \"kitboga\")"
    echo "  warnings             Get plugin security warnings"
    echo "  watch                Continuously watch device logs"
}

# ── Dispatch ──────────────────────────────────────────────────────────
case "$cmd" in
    config)             config_out "$@" ;;
    load-config)        load_config "$@" ;;
    inject)             inject "$@" ;;
    deploy)             deploy "$@" ;;
    logs)               logs "$@" ;;
    http-logs)          http_logs "$@" ;;
    login)              login "$@" ;;
    logout)             logout "$@" ;;
    status)             status "$@" ;;
    test)               test_method "$@" ;;
    warnings)           warnings "$@" ;;
    watch)              watch "$@" ;;
    help|*)             help ;;
esac
