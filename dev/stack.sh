#!/usr/bin/env bash
# Run the EasyArr Umbrel stack on a normal Docker host (laptop or CI).
#
#   dev/stack.sh up         install package files like umbrelOS does, then start the stack
#   dev/stack.sh wait [s]   wait until every service with a healthcheck is healthy (vpn excluded)
#   dev/stack.sh leaktest   kill-switch + reachability checks (SPEC §5.2)
#   dev/stack.sh wiretest   finish the wizard through the API, run the wiring engine against the
#                           real services, check the result and that a second run changes nothing
#   dev/stack.sh backuptest back up the wired stack, wipe app-data, start fresh, restore, compare
#                           (run after wiretest)
#   dev/stack.sh upgradetest [ref]
#                           install the previous release (or git ref), set it up, update it to
#                           umbrel/ like umbrelOS does, check nothing was lost (run on a fresh stack)
#   dev/stack.sh ps|logs    docker compose ps / logs
#   dev/stack.sh down       stop and remove containers (keeps dev/data)
#   dev/stack.sh reset      down + delete dev/data (uses Docker to remove root-owned files)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_ID="w1kyu-easyarr"
PACKAGE_DIR="${ROOT}/umbrel/${APP_ID}"
DEV_OVERRIDE="${ROOT}/dev/docker-compose.dev.yml"
DEV_DATA="${ROOT}/dev/data"
BUSYBOX="busybox:1.38.0@sha256:a46257e06c82ad85242d0d38077d0a52d9896389ca60a1a59d3463db586e5fa4"

# Umbrel-like environment (see PROGRESS.md → Verified facts).
export UMBREL_ROOT="${DEV_DATA}/umbrel"
export APP_DATA_DIR="${UMBREL_ROOT}/app-data/${APP_ID}"
export NETWORK_IP="10.21.0.0"
export DEVICE_HOSTNAME="localhost"
export DEVICE_DOMAIN_NAME="localhost"
export APP_PROXY_PORT="39000"

compose() {
  docker compose -p "${APP_ID}" \
    -f "${PACKAGE_DIR}/docker-compose.yml" \
    -f "${DEV_OVERRIDE}" "$@"
}

c() { echo "${APP_ID}_$1_1"; }

install_package() {
  # umbrelOS copies the package into app-data, drops .gitkeep files and owns it as 1000:1000.
  # Done as root in a container: after the first install app-data belongs to 1000, not to us.
  mkdir -p "${DEV_DATA}"
  # shellcheck disable=SC2016 # expanded inside the container
  docker run --rm -v "${DEV_DATA}:/dev-data" -v "${PACKAGE_DIR}/data:/pkg:ro" "${BUSYBOX}" sh -c \
    'cd /pkg && find . -type d | while read -r d; do mkdir -p "/dev-data/umbrel/app-data/$0/data/$d"; done && chown -R 1000:1000 /dev-data/umbrel/app-data' \
    "${APP_ID}"
}

wait_healthy() {
  local timeout="${1:-600}" start
  start=$(date +%s)
  while true; do
    local pending=()
    for id in $(compose ps -aq); do
      local name state health
      name=$(docker inspect -f '{{.Name}}' "$id" | sed 's#^/##')
      state=$(docker inspect -f '{{.State.Status}}' "$id")
      health=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id")
      # init is a one-shot. vpn is healthy when its kill switch is in place (no VPN account needed, D-040).
      [[ "$name" == "$(c init)" ]] && continue
      if [[ "$state" != "running" ]]; then pending+=("$name=$state"); continue; fi
      [[ "$health" == "healthy" || "$health" == "none" ]] || pending+=("$name=$health")
    done
    if [[ ${#pending[@]} -eq 0 ]]; then echo "All services running and healthy."; return 0; fi
    if (($(date +%s) - start > timeout)); then
      echo "Timed out waiting for: ${pending[*]}" >&2
      return 1
    fi
    sleep 10
  done
}

fail=0
check() { # check <description> <expect: ok|fail> <command...>
  local desc="$1" expect="$2" got
  shift 2
  if "$@" >/dev/null 2>"${TMPDIR:-/tmp}/easyarr-check.err"; then got=ok; else got=fail; fi
  if [[ "$got" == "$expect" ]]; then
    echo "PASS  $desc"
  else
    echo "FAIL  $desc (expected $expect, got $got)"
    if [[ "$expect" == ok ]]; then sed 's/^/      /' "${TMPDIR:-/tmp}/easyarr-check.err" | tail -20; fi
    fail=1
  fi
}

init_is_idempotent() {
  local out
  out=$(compose run --rm --no-deps init 2>&1)
  grep -q 'everything already in place' <<<"$out" || {
    echo "$out" | tail -5 >&2
    return 1
  }
}
dashboard_serves_app() { url_has http://localhost:39000/ 'id="root"'; }

# Retries a command for up to N seconds.
wait_for() {
  local secs=$1
  shift
  for _ in $(seq 1 "$secs"); do
    "$@" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# Saves a custom WireGuard config whose endpoint is TEST-NET-1 (RFC 5737, never routed). The keys are
# Gluetun's public documentation examples, not secrets.
save_dead_end_vpn() {
  local conf='[Interface]\nPrivateKey = wOEI9rqqbDwnN8/Bpp22sVz48T71vJ4fYmFWujulwUU=\nAddress = 10.64.222.21/32\n[Peer]\nPublicKey = wAUaJMhAq3NFutLHIdF8AN0B5WG8RndfQKLPTEDHal0=\nEndpoint = 192.0.2.1:51820\n'
  curl -fsS -m 10 -o /dev/null -X POST -H 'content-type: application/json' \
    -d "{\"provider\":\"custom\",\"protocol\":\"wireguard\",\"fields\":{\"wgConfig\":\"$conf\"}}" \
    http://localhost:39000/api/vpn/config
}

leaktest() {
  local probe=(docker run --rm --network umbrel_main_network "${BUSYBOX}")

  echo "== Control: internet works outside the VPN namespace"
  check "outside container fetches http://example.com" ok "${probe[@]}" wget -q -O /dev/null -T 10 http://example.com

  echo "== Kill switch: nothing inside the VPN namespace reaches the internet"
  for svc in qbittorrent sonarr; do
    # Guard: a missing tool would also "fail" and hide a leak.
    check "$svc has curl + getent" ok docker exec "$(c "$svc")" sh -c 'command -v curl && command -v getent'
    check "$svc -> https://1.1.1.1 (by IP)" fail docker exec "$(c "$svc")" curl -sS -m 8 -o /dev/null https://1.1.1.1
    check "$svc -> http://example.com (DNS + HTTP)" fail docker exec "$(c "$svc")" curl -sS -m 8 -o /dev/null http://example.com
    check "$svc resolves example.com" fail docker exec "$(c "$svc")" getent hosts example.com
  done

  echo "== With VPN settings that can never connect (TEST-NET endpoint), saved through the dashboard"
  check "dashboard saves VPN settings (via the Umbrel-like gateway)" ok save_dead_end_vpn
  check "wrapper started Gluetun with them" ok wait_for 60 sh -c \
    "docker exec $(c vpn) cat /gluetun/easyarr/status.json | grep -q '\"state\":\"running\"'"
  check "dashboard does not claim the VPN is connected" ok sh -c \
    "curl -fsS -m 10 http://localhost:39000/api/vpn/status | grep -vq '\"connection\":\"connected\"'"
  for svc in qbittorrent sonarr; do
    check "$svc -> https://1.1.1.1 while Gluetun tries to connect" fail docker exec "$(c "$svc")" curl -sS -m 8 -o /dev/null https://1.1.1.1
    check "$svc resolves example.com while Gluetun tries to connect" fail docker exec "$(c "$svc")" timeout 10 getent hosts example.com
  done
  check "dashboard asks for a reconnect" ok curl -fsS -m 10 -o /dev/null -X POST -H 'content-type: application/json' -d '{}' http://localhost:39000/api/vpn/reconnect
  check "qbittorrent -> https://1.1.1.1 during the reload" fail docker exec "$(c qbittorrent)" curl -sS -m 5 -o /dev/null https://1.1.1.1
  check "vpn container is still healthy (kill switch in place)" ok wait_for 30 sh -c \
    "[ \"\$(docker inspect -f '{{.State.Health.Status}}' $(c vpn))\" = healthy ]"

  echo "== Access control (D-041)"
  check "other apps on the Docker network can't use the dashboard API" fail "${probe[@]}" wget -q -O /dev/null -T 10 "http://$(c dashboard):3000/api/wizard"
  check "Gluetun's control server refuses requests without the key" fail "${probe[@]}" wget -q -O /dev/null -T 10 "http://$(c vpn):8000/v1/publicip/ip"

  echo "== Inside the VPN namespace, services reach each other on localhost"
  check "qbittorrent -> sonarr via localhost:8989" ok \
    docker exec "$(c qbittorrent)" curl -fsS -m 8 -o /dev/null http://localhost:8989/ping

  echo "== The dashboard reaches the services via $(c vpn)"
  local dash=(docker exec "$(c dashboard)")
  check "dashboard has wget (guards the next checks)" ok "${dash[@]}" sh -c 'command -v wget'
  for port_path in 8090/ 9696/ping 8191/ 8989/ping 7878/ping 8686/ping 6767/apps/bazarr/api/system/ping 11011/apps/cleanuparr/health; do
    check "dashboard -> http://$(c vpn):${port_path}" ok "${dash[@]}" wget -q -O /dev/null -T 10 "http://$(c vpn):${port_path}"
  done
  # SABnzbd answers 403 to unknown Host headers until its host_whitelist is seeded (phase 05),
  # so only check that it answers over HTTP at all.
  check "dashboard -> http://$(c vpn):8080/ answers (SABnzbd)" ok "${dash[@]}" sh -c \
    "wget -S -O /dev/null -T 10 http://$(c vpn):8080/ 2>&1 | grep -q 'HTTP/1'"
  check "sonarr answers under its url base /apps/sonarr" ok "${dash[@]}" wget -q -O /dev/null -T 10 "http://$(c vpn):8989/apps/sonarr/ping"

  echo "== Only the dashboard and the request page may connect to the services (D-046)"
  check "dashboard wrote the allowed-clients list" ok wait_for 60 docker exec "$(c vpn)" grep -q '^[0-9]' /gluetun/easyarr/allowed-clients
  check "request page (Jellyseerr) -> sonarr" ok wait_for 30 docker exec "$(c jellyseerr)" wget -q -O /dev/null -T 5 "http://$(c vpn):8989/ping"
  check "another app on the Docker network -> sonarr is refused" fail "${probe[@]}" wget -q -O /dev/null -T 8 "http://$(c vpn):8989/ping"
  check "another app on the Docker network -> qbittorrent is refused" fail "${probe[@]}" wget -q -O /dev/null -T 8 "http://$(c vpn):8090/"
  check "another app on the Docker network -> flaresolverr is refused" fail "${probe[@]}" wget -q -O /dev/null -T 8 "http://$(c vpn):8191/"

  echo "== Service UIs through the dashboard proxy (D-045)"
  check "/apps/sonarr/ via :39000" ok curl -fsS -m 15 -o /dev/null http://localhost:39000/apps/sonarr/
  check "/apps/qbittorrent/ via :39000" ok curl -fsS -m 15 -o /dev/null http://localhost:39000/apps/qbittorrent/
  check "/apps/* refuses other apps" fail "${probe[@]}" wget -q -O /dev/null -T 8 "http://$(c dashboard):3000/apps/sonarr/"

  echo "== Init seeded the service configs (UrlBase) and the dashboard API is up"
  check "dashboard /api/health" ok "${probe[@]}" wget -q -O /dev/null -T 10 "http://$(c dashboard):3000/api/health"
  check "init is idempotent (second run changes nothing)" ok init_is_idempotent

  echo "== Published ports"
  check "dashboard web app on :39000" ok dashboard_serves_app
  check "Jellyfin on :39096" ok curl -fsS -m 10 -o /dev/null http://localhost:39096/health
  check "Jellyseerr on :39055" ok curl -fsS -m 10 -o /dev/null http://localhost:39055/api/v1/status

  echo "== Storage: one /data mount, hardlinks work"
  for d in downloads/torrents/movies downloads/usenet/complete/tv media/music backups; do
    check "/data/$d exists" ok docker exec "$(c sonarr)" test -d "/data/$d"
  done
  check "hardlink downloads -> media as UID 1000" ok \
    docker exec -u 1000:1000 "$(c sonarr)" sh -c \
    'touch /data/downloads/.t && ln /data/downloads/.t /data/media/.t && rm /data/downloads/.t /data/media/.t'

  if [[ $fail -ne 0 ]]; then
    echo "LEAK TEST FAILED"
    return 1
  fi
  echo "LEAK TEST PASSED"
}

# One wiring run over the API; prints one line per step, leaves the SSE stream in $1.
wiring_run() {
  curl -sS -N -m 1500 -X POST -H 'content-type: application/json' -d '{}' \
    http://localhost:39000/api/wiring/run >"$1"
  python3 - "$1" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    if not line.startswith("data: "):
        continue
    e = json.loads(line[6:])
    if e.get("type") == "step" and e["state"] in ("done", "failed"):
        err = e.get("error", {})
        extra = " — ".join([err.get("message", ""), *err.get("details", [])]) if e["state"] == "failed" else f"changes={e.get('changes')} notes={len(e.get('notes', []))}"
        print(f"   {e['state']:6} {e['step']:28} {extra}")
    elif e.get("type") in ("end", "error"):
        print(f"   {e}")
PY
}

# Steps that may fail in CI: Recyclarr downloads the TRaSH guides, and CI has no real VPN.
# The language steps need the profile recyclarr.sync makes (D-066), so they fail along with it.
OFFLINE_STEPS='recyclarr.sync sonarr.languages radarr.languages'

wiring_failed_steps() {
  python3 - "$1" "$OFFLINE_STEPS" <<'PY'
import json, sys
allowed = set(sys.argv[2].split())
for line in open(sys.argv[1]):
    if line.startswith("data: "):
        e = json.loads(line[6:])
        if e.get("type") == "step" and e["state"] == "failed" and e["step"] not in allowed:
            print(e["step"])
PY
}

wiring_changes() {
  python3 - "$1" "$OFFLINE_STEPS" <<'PY'
import json, sys
allowed = set(sys.argv[2].split())
n = 0
for line in open(sys.argv[1]):
    if line.startswith("data: "):
        e = json.loads(line[6:])
        if e.get("type") == "step" and e["state"] == "done" and e["step"] not in allowed:
            n += e.get("changes", 0)
print(n)
PY
}

# GET inside a VPN-side container with that app's API key from its config.xml.
arr_get() {
  local app=$1 port=$2 path=$3
  # shellcheck disable=SC2016 # expanded inside the container
  docker exec "$(c "$app")" sh -c \
    'k=$(sed -n "s:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p" /config/config.xml); curl -fsS -m 15 -H "X-Api-Key: $k" "http://localhost:$0/apps/$1$2"' \
    "$port" "$app" "$path"
}

# Capture first: with pipefail, `curl | grep -q` fails when grep exits early and curl gets SIGPIPE.
arr_has() {
  local out
  out="$(arr_get "$1" "$2" "$3")"
  grep -q -- "$4" <<<"$out"
}
sonarr_has_both_clients() {
  local list
  list="$(arr_get sonarr 8989 /api/v3/downloadclient)"
  grep -q QBittorrent <<<"$list" && grep -q Sabnzbd <<<"$list"
}
prowlarr_has_three_apps() {
  [[ "$(arr_get prowlarr 9696 /api/v1/applications | grep -oE '"implementation": *"(Sonarr|Radarr|Lidarr)"' | sort -u | wc -l)" -eq 3 ]]
}
qbittorrent_has_categories() {
  local cats
  cats="$(docker exec "$(c qbittorrent)" curl -fsS -m 10 http://localhost:8090/api/v2/torrents/categories)"
  grep -q '"tv"' <<<"$cats" && grep -q '"movies"' <<<"$cats" && grep -q '"music"' <<<"$cats"
}
# Cleanuparr trusts loopback once the wiring set disableAuthForLocalAddresses → no key needed.
cleanuparr_has() {
  local out
  out="$(docker exec "$(c cleanuparr)" curl -fsS -m 10 "http://localhost:11011/apps/cleanuparr/api$1")"
  grep -qE -- "$2" <<<"$out"
}
# Seerr's "Open in Radarr" link: the external URL must be the dashboard proxy, not the container.
seerr_radarr_link_ok() {
  local key out
  key="$(docker exec "$(c dashboard)" node -p "require('/easyarr/secrets.json').apiKeys.jellyseerr")"
  out="$(curl -fsS -m 10 -H "X-Api-Key: $key" http://localhost:39055/api/v1/settings/radarr)"
  grep -qE '"externalUrl": *"http://[^"]+:39000/apps/radarr"' <<<"$out"
}
url_has() {
  local out
  out="$(curl -fsS -m 10 "$1")"
  grep -q -- "$2" <<<"$out"
}

# DELETE inside a VPN-side container with that app's API key.
arr_delete() {
  local app=$1 port=$2 path=$3
  # shellcheck disable=SC2016 # expanded inside the container
  docker exec "$(c "$app")" sh -c \
    'k=$(sed -n "s:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p" /config/config.xml); curl -fsS -m 15 -X DELETE -H "X-Api-Key: $k" "http://localhost:$0/apps/$1$2"' \
    "$port" "$app" "$path"
}
sonarr_qbittorrent_id() {
  arr_get sonarr 8989 /api/v3/downloadclient |
    python3 -c 'import json,sys; print(next((c["id"] for c in json.load(sys.stdin) if c["implementation"] == "QBittorrent"), ""))'
}
sonarr_has_qbittorrent() { [[ -n "$(sonarr_qbittorrent_id)" ]]; }
stream_has_note() { grep -q "\"code\":\"$2\"" "$1"; }

wiretest() {
  local api=http://localhost:39000/api first second
  first="$(mktemp)"
  second="$(mktemp)"
  json_post() { curl -fsS -m 20 -H 'content-type: application/json' -d "$2" "$api/$1" >/dev/null; }

  echo "== Wizard answers through the API"
  # The wizard e2e may have created the account (and set up Jellyfin with it) already: keep it.
  local wizard
  wizard="$(curl -fsS -m 20 "$api/wizard")"
  if grep -q '"account":null' <<<"$wizard"; then
    check "account" ok json_post wizard/account '{"username":"easyarr","password":"Tidy-Kettle-Orbit-42"}'
  else
    echo "  (account from the wizard e2e kept)"
  fi
  check "download method: both" ok json_post wizard/download '{"method":"both"}'

  echo "== First wiring run (real services)"
  wiring_run "$first"
  local failed
  failed="$(wiring_failed_steps "$first")"
  check "every step worked (except offline: $OFFLINE_STEPS)" ok test -z "$failed"
  [[ -z "$failed" ]] || echo "      failed: $failed"

  echo "== The services really are connected"
  check "sonarr has qBittorrent + SABnzbd" ok sonarr_has_both_clients
  check "radarr root folder /data/media/movies" ok arr_has radarr 7878 /api/v3/rootfolder '/data/media/movies'
  check "lidarr root folder /data/media/music" ok arr_has lidarr 8686 /api/v1/rootfolder '/data/media/music'
  check "prowlarr knows sonarr, radarr, lidarr" ok prowlarr_has_three_apps
  check "sonarr renames files (D-087)" ok arr_has sonarr 8989 /api/v3/config/naming '"renameEpisodes": *true'
  check "radarr renames files" ok arr_has radarr 7878 /api/v3/config/naming '"renameMovies": *true'
  check "lidarr renames files" ok arr_has lidarr 8686 /api/v1/config/naming '"renameTracks": *true'
  check "qBittorrent has the tv/movies/music categories" ok qbittorrent_has_categories
  check "Jellyfin's first-run wizard is done" ok url_has http://localhost:39096/System/Info/Public '"StartupWizardCompleted":true'
  check "Jellyfin's sign-in page says which login to use" ok url_has http://localhost:39096/Branding/Configuration 'EasyArr username and password'
  check "the request page is set up" ok url_has http://localhost:39055/api/v1/settings/public '"initialized":true'
  check "Seerr links to Radarr through the dashboard" ok seerr_radarr_link_ok
  check "the dashboard status sees Sonarr running" ok url_has http://localhost:39000/api/status '"id":"sonarr","state":"ok"'
  check "the dashboard status reads Jellyfin's library" ok url_has http://localhost:39000/api/status '"recent":\['
  check "Cleanuparr's Queue Cleaner is on (metadata strikes 3)" ok cleanuparr_has /configuration/queue_cleaner '"downloadingMetadataMaxStrikes": *3'
  check "Cleanuparr has EasyArr's stall rule" ok cleanuparr_has /queue-rules/stall 'EasyArr'
  check "Cleanuparr searches proactively" ok cleanuparr_has /configuration/seeker '"proactiveSearchEnabled": *true'

  echo "== Second run changes nothing"
  wiring_run "$second"
  check "no failed steps" ok test -z "$(wiring_failed_steps "$second")"
  check "zero changes" ok test "$(wiring_changes "$second")" -eq 0

  echo "== What you delete stays deleted; \"Repair\" puts it back (SPEC §10.2)"
  local third fourth id
  third="$(mktemp)"
  fourth="$(mktemp)"
  id="$(sonarr_qbittorrent_id)"
  check "delete Sonarr's qBittorrent connection" ok arr_delete sonarr 8989 "/api/v3/downloadclient/${id}"
  wiring_run "$third"
  check "a normal run leaves it deleted" fail sonarr_has_qbittorrent
  check "... and says so" ok stream_has_note "$third" deleted_by_user
  curl -sS -N -m 1500 -X POST -H 'content-type: application/json' -d '{}' \
    http://localhost:39000/api/wiring/repair >"$fourth"
  check "repair puts it back" ok sonarr_has_qbittorrent
  check "... and says so" ok stream_has_note "$fourth" recreated

  echo "== Diagnostics and the AI help prompt hide every stored secret (SPEC §13, D-074)"
  check "the diagnostics zip has the summary and real service logs, and no stored secret" ok diagnostics_clean
  check "the AI help prompt has no stored secret" ok ai_prompt_clean

  rm -f "$first" "$second" "$third" "$fourth"
  if [[ $fail -ne 0 ]]; then
    echo "WIRING TEST FAILED"
    return 1
  fi
  echo "WIRING TEST PASSED"
}

# Every stored secret (API keys, passwords, VPN and Usenet secrets), one per line. Never printed.
stored_secrets() {
  docker exec "$(c dashboard)" node -e "
    const s = require('/easyarr/secrets.json');
    // Whole config files: only their keys are secret (the rest is e.g. [Interface], Address = …).
    const vpn = Object.entries(s.vpn?.fields ?? {}).flatMap(([k, x]) =>
      k === 'wgConfig' ? [...x.matchAll(/(?:PrivateKey|PresharedKey)\\s*=\\s*(\\S+)/g)].map((m) => m[1])
      : k === 'ovpnConfig' ? [] : [x]);
    const v = [...Object.values(s.apiKeys), s.account?.password, ...vpn,
      ...Object.values(s.usenet?.servers ?? {}), ...Object.values(s.usenet?.indexers ?? {})];
    console.log(v.filter((x) => typeof x === 'string' && x.trim().length >= 6).map((x) => x.trim()).join('\\n'));"
}
# grep -F for each secret in a file or folder; says which *kind* of check failed, never the value.
has_no_secret() {
  local where="$1" n=0 s
  while IFS= read -r s; do
    [[ -z "$s" ]] && continue
    n=$((n + 1))
    if grep -rqF -- "$s" "$where"; then
      echo "stored secret #$n found in $where" >&2
      return 1
    fi
  done < <(stored_secrets)
  [[ $n -gt 0 ]] || { echo "no stored secrets to check against" >&2; return 1; }
}
diagnostics_clean() {
  local dir
  dir="$(mktemp -d)"
  curl -fsS -m 180 -o "$dir/diagnostics.zip" http://localhost:39000/api/diagnostics || return 1
  python3 -m zipfile -e "$dir/diagnostics.zip" "$dir/x" || return 1
  [[ -s "$dir/x/diagnostics.json" && -s "$dir/x/ai-prompt.txt" ]] || { echo "summary missing" >&2; return 1; }
  # Real logs came through the services' APIs (not just "didn't answer").
  for f in sonarr prowlarr qbittorrent bazarr jellyseerr cleanuparr; do
    if grep -q "didn't answer" "$dir/x/logs/$f.log"; then echo "no $f log" >&2; return 1; fi
  done
  rm -f "$dir/diagnostics.zip"
  has_no_secret "$dir/x" || return 1
  rm -rf "$dir"
}
ai_prompt_clean() {
  local f
  f="$(mktemp)"
  curl -fsS -m 120 -o "$f" 'http://localhost:39000/api/diagnostics/ai-prompt?context=finish' || return 1
  grep -q '\[Context\]' "$f" || { echo "no prompt" >&2; return 1; }
  has_no_secret "$f" || return 1
  rm -f "$f"
}

# --- backup & restore (phase 08) -------------------------------------------------------------------

# POST inside a VPN-side container with that app's API key.
arr_post() {
  local app=$1 port=$2 path=$3 body=$4
  # shellcheck disable=SC2016 # expanded inside the container
  docker exec "$(c "$app")" sh -c \
    'k=$(sed -n "s:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p" /config/config.xml); curl -fsS -m 60 -X POST -H "X-Api-Key: $k" -H "content-type: application/json" -d "$3" "http://localhost:$0/apps/$1$2"' \
    "$port" "$app" "$path" "$body"
}
secret_key() { docker exec "$(c dashboard)" node -p "require('/easyarr/secrets.json').apiKeys['$1'] ?? ''"; }
config_xml_key() {
  docker exec "$(c "$1")" sed -n 's:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p' /config/config.xml
}
jellyfin_get() {
  curl -fsS -m 15 -H "Authorization: MediaBrowser Token=\"$(secret_key jellyfin)\"" "http://localhost:39096$1"
}
# Every provider of that kind passes the app's own connection test (keys are right).
# Servarr answers /testall with 400 + the results when one test fails, so no `curl -f` here: print
# the answer. Tries 5 times, 20 s apart, because the apps can still be busy right after a restore
# or a forced Prowlarr sync (slow arm64 runners).
arr_testall_ok() {
  local app=$1 port=$2 path=$3 out first=""
  for _ in 1 2 3 4 5; do
    # shellcheck disable=SC2016 # expanded inside the container
    out="$(docker exec "$(c "$app")" sh -c \
      'k=$(sed -n "s:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p" /config/config.xml); curl -sS -m 60 -X POST -H "X-Api-Key: $k" -H "content-type: application/json" -d "{}" "http://localhost:$0/apps/$1$2/testall"' \
      "$port" "$app" "$path" 2>&1)" || true
    if python3 -c 'import json,sys; r=json.load(sys.stdin); sys.exit(0 if r and all(x.get("isValid") for x in r) else 1)' <<<"$out" 2>/dev/null; then
      return 0
    fi
    [[ -n "$first" ]] || first="$out"
    sleep 20
  done
  # check() shows the last 20 lines of stderr.
  echo "first answer: ${first:0:2000}" >&2
  echo "last answer: ${out:0:2000}" >&2
  docker logs --tail 300 "$(c "$app")" 2>&1 | grep -E '\[(Warn|Error|Fatal)\]|\|(Warn|Error|Fatal)\|' | tail -10 >&2 || true
  if [[ "$app" == prowlarr ]]; then prowlarr_key_fingerprints >&2; fi
  return 1
}
# Which key does each side hold? Prints sha256 prefixes only, never a key.
fp() { if [[ -n "$1" ]]; then printf %s "$1" | sha256sum | cut -c1-8; else echo none; fi; }
prowlarr_key_fingerprints() {
  local app db
  db="$(mktemp -d)"
  docker cp -q "$(c prowlarr):/config/prowlarr.db" "$db/" 2>/dev/null || true
  docker cp -q "$(c prowlarr):/config/prowlarr.db-wal" "$db/" 2>/dev/null || true
  for app in sonarr radarr lidarr; do
    echo "keys $app: secrets=$(fp "$(secret_key "$app")") config.xml=$(fp "$(config_xml_key "$app")") prowlarr.db=$(fp "$(python3 - "$db/prowlarr.db" "$app" <<'PY' 2>/dev/null
import json, sqlite3, sys
con = sqlite3.connect(sys.argv[1])
for impl, settings in con.execute("select Implementation, Settings from Applications"):
    if impl.lower() == sys.argv[2]:
        print(json.loads(settings).get("apiKey", ""))
PY
)")"
  done
  rm -rf "$db"
}
# Seerr's log when its wiring step failed: a restore removes the container, and its log with it.
seerr_log_if_failed() { # <wiring sse file>
  local failed
  failed="$(wiring_failed_steps "$1")"
  if grep -qx jellyseerr.setup <<<"$failed"; then
    echo "      Seerr log (last 40 lines):"
    docker logs --tail 40 "$(c jellyseerr)" 2>&1 | sed -E 's/\x1b\[[0-9;]*m//g; s/^/        /' || true
  fi
}
ledger_keys() {
  curl -fsS -m 20 http://localhost:39000/api/wiring | python3 -c 'import json,sys; print(" ".join(sorted(e["key"] for e in json.load(sys.stdin)["ledger"])))'
}
restore_step_state() { # <stream file> <step>
  python3 - "$1" "$2" <<'PY'
import json, sys
state = "missing"
for line in open(sys.argv[1]):
    if line.startswith("data: "):
        e = json.loads(line[6:])
        if e.get("type") == "step" and e.get("step") == sys.argv[2]:
            state = e["state"]
print(state)
PY
}
same() { [[ "$1" == "$2" ]]; }

# Restores the uploaded backup (password Backup-Pass-2026) and prints each step.
run_restore() { # <stream file>
  local id
  id="$(sha256sum "$(dirname "$1")/backup.easyarr" | cut -d' ' -f1)"
  curl -sS -N -m 1800 -X POST -H 'content-type: application/json' \
    -d '{"source":{"kind":"upload"},"backupId":"'"$id"'","password":"Backup-Pass-2026"}' \
    http://localhost:39000/api/backup/restore >"$1"
  python3 - "$1" <<'PY'
import json, sys
for line in open(sys.argv[1]):
    if line.startswith("data: "):
        e = json.loads(line[6:])
        if e.get("type") == "step" and e["state"] != "running":
            err = e.get("error") or {}
            print(f"   {e['state']:7} {e['step']:12} {e.get('note', '')} {' — '.join([err.get('message', ''), *err.get('details', [])]) if err else ''}")
        elif e.get("type") in ("end", "error"):
            print(f"   {e}")
PY
}
# Seerr asks Jellyfin for its libraries with the Jellyfin key Seerr stored (401 when it is gone).
seerr_library_sync_ok() {
  local out
  out="$(curl -fsS -m 60 -X POST -H "X-Api-Key: $(secret_key jellyseerr)" \
    http://localhost:39055/api/v1/settings/jellyfin/library/sync)"
  grep -q '"id"' <<<"$out"
}
# Seerr's admin (user 1) is linked to a Jellyfin user id that Jellyfin has.
seerr_admin_linked() {
  local admin users
  admin="$(curl -fsS -m 20 -H "X-Api-Key: $(secret_key jellyseerr)" http://localhost:39055/api/v1/user/1)"
  users="$(jellyfin_get /Users)"
  python3 -c '
import json, sys
a = json.loads(sys.argv[1]); users = json.loads(sys.argv[2])
n = lambda s: (s or "").replace("-", "").lower()
sys.exit(0 if a.get("jellyfinUserId") and any(n(u["Id"]) == n(a["jellyfinUserId"]) for u in users) else 1)
' "$admin" "$users"
}
prowlarr_forced_sync_done() {
  local out
  out="$(arr_get prowlarr 9696 /api/v1/command)"
  python3 -c '
import json, sys
c = json.load(sys.stdin)
sys.exit(0 if any(x.get("name") == "ApplicationIndexerSync" and (x.get("body") or {}).get("forceSync")
                  and x.get("status") == "completed" for x in c) else 1)
' <<<"$out"
}

backuptest() {
  local api=http://localhost:39000/api dir before_ledger before_clients before_libs
  dir="$(mktemp -d)"

  echo "== A configured install (wired by wiretest; its changed answer re-opened Finish, D-053)"
  # Things only the services' own backups can bring back (state replay would not).
  check "Sonarr: a tag made by hand" ok arr_post sonarr 8989 /api/v3/tag '{"label":"backup-marker"}'
  check "Jellyfin: a second user made by hand" ok curl -fsS -m 15 -X POST \
    -H "Authorization: MediaBrowser Token=\"$(secret_key jellyfin)\"" -H 'content-type: application/json' \
    -d '{"Name":"family","Password":"Family-Pass-1"}' http://localhost:39096/Users/New
  before_ledger="$(ledger_keys)"
  before_clients="$(arr_get sonarr 8989 /api/v3/downloadclient | python3 -c 'import json,sys; print(sorted(c["name"] for c in json.load(sys.stdin)))')"
  before_libs="$(jellyfin_get /Library/VirtualFolders | python3 -c 'import json,sys; print(sorted((f["Name"], tuple(f["Locations"])) for f in json.load(sys.stdin)))')"

  echo "== Backup (encrypted) through the API"
  check "download a backup" ok curl -fsS -m 900 -o "$dir/backup.easyarr" -H 'content-type: application/json' \
    -d '{"password":"Backup-Pass-2026"}' "$api/backup"
  echo "      backup size: $(wc -c <"$dir/backup.easyarr") bytes"

  echo "== Wipe the app's data and start fresh (like uninstall + install)"
  compose down
  docker run --rm -v "${UMBREL_ROOT}:/umbrel" "${BUSYBOX}" rm -rf "/umbrel/app-data/${APP_ID}"
  install_package
  compose up -d
  wait_healthy 900
  check "fresh: the wizard starts over" ok url_has "$api/wizard" '"account":null'

  echo "== Restore"
  local up
  up="$(curl -sS -m 120 -X POST -H 'content-type: application/octet-stream' -H 'x-easyarr-upload: 1' \
    --data-binary "@$dir/backup.easyarr" "$api/backup/upload")"
  check "upload: encrypted, locked" ok grep -q '"unlocked":false' <<<"$up"
  echo "      inside: $(python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("native"), "skipped:", d.get("skipped"))' <<<"$up")"
  local wrong
  wrong="$(curl -sS -m 120 -H 'content-type: application/json' \
    -d '{"source":{"kind":"upload"},"password":"wrong-password"}' "$api/backup/inspect")"
  check "a wrong password says so" ok grep -q '"wrong_password"' <<<"$wrong"
  run_restore "$dir/restore.sse"
  for step in easyarr sonarr radarr lidarr prowlarr jellyfin connections; do
    check "restore step $step" ok same "$(restore_step_state "$dir/restore.sse" "$step")" 'done'
  done
  # CI has no working VPN (the leak test saved a dead end), and Recyclarr can't reach GitHub:
  # those two may fail; the wiring check runs once more below with the usual allowance.
  echo "      vpn: $(restore_step_state "$dir/restore.sse" vpn), wiring: $(restore_step_state "$dir/restore.sse" wiring)"

  echo "== Same setup as before"
  local again
  again="$(mktemp)"
  wiring_run "$again"
  check "wiring check: every step worked (except offline: $OFFLINE_STEPS)" ok test -z "$(wiring_failed_steps "$again")"
  seerr_log_if_failed "$again"
  check "the account came back" fail url_has "$api/wizard" '"account":null'
  check "same wiring ledger" ok same "$(ledger_keys)" "$before_ledger"
  check "same Sonarr download clients" ok same \
    "$(arr_get sonarr 8989 /api/v3/downloadclient | python3 -c 'import json,sys; print(sorted(c["name"] for c in json.load(sys.stdin)))')" "$before_clients"
  check "Sonarr's download clients pass their test (SABnzbd key fixed)" ok arr_testall_ok sonarr 8989 /api/v3/downloadclient
  check "Prowlarr knows sonarr, radarr, lidarr" ok prowlarr_has_three_apps
  check "Prowlarr's apps pass their test (keys fixed)" ok arr_testall_ok prowlarr 9696 /api/v1/applications
  check "Sonarr kept this install's API key" ok same "$(config_xml_key sonarr)" "$(secret_key sonarr)"
  check "Sonarr's hand-made tag came back (native backup)" ok arr_has sonarr 8989 /api/v3/tag backup-marker
  check "Jellyfin's second user came back (native backup)" ok grep -q '"family"' <<<"$(jellyfin_get /Users)"
  check "same Jellyfin libraries" ok same \
    "$(jellyfin_get /Library/VirtualFolders | python3 -c 'import json,sys; print(sorted((f["Name"], tuple(f["Locations"])) for f in json.load(sys.stdin)))')" "$before_libs"
  check "VPN settings came back" ok url_has "$api/vpn/config" '"provider":"custom"'
  check "the request page is set up again" ok url_has http://localhost:39055/api/v1/settings/public '"initialized":true'
  check "qBittorrent has the tv/movies/music categories" ok qbittorrent_has_categories
  check "init stays idempotent after a restore" ok init_is_idempotent

  echo "== Restore onto an install that is already set up (owner test 2026-11-27, D-090, D-091)"
  # Another account and its own Jellyfin user, Seerr admin and Prowlarr key: the restore brings
  # back the backup's Jellyfin users and keys and the backup's indexers in Sonarr/Radarr/Lidarr.
  compose down
  docker run --rm -v "${UMBREL_ROOT}:/umbrel" "${BUSYBOX}" rm -rf "/umbrel/app-data/${APP_ID}"
  install_package
  compose up -d
  wait_healthy 900
  local second
  second="$(mktemp)"
  json_post() { curl -fsS -m 20 -H 'content-type: application/json' -d "$2" "$api/$1" >/dev/null; }
  check "second install: welcome" ok json_post wizard/welcome '{"started":true}'
  check "second install: system check" ok json_post wizard/system '{"acknowledgedProblems":true}'
  # Test fixture, not a real secret.
  check "second install: another account" ok json_post wizard/account '{"username":"second","password":"Other-Install-Pass-8"}'
  check "second install: download method" ok json_post wizard/download '{"method":"both"}'
  wiring_run "$second"
  check "second install: every wiring step worked (except offline: $OFFLINE_STEPS)" ok test -z "$(wiring_failed_steps "$second")"
  check "second install: the request page is set up" ok url_has http://localhost:39055/api/v1/settings/public '"initialized":true'
  check "upload the backup again" ok curl -fsS -m 120 -o /dev/null -X POST -H 'content-type: application/octet-stream' \
    -H 'x-easyarr-upload: 1' --data-binary "@$dir/backup.easyarr" "$api/backup/upload"
  run_restore "$dir/restore2.sse"
  for step in easyarr sonarr radarr lidarr prowlarr jellyfin connections; do
    check "restore onto a set-up install: step $step" ok same "$(restore_step_state "$dir/restore2.sse" "$step")" 'done'
  done
  wiring_run "$second"
  check "wiring check: every step worked (except offline: $OFFLINE_STEPS)" ok test -z "$(wiring_failed_steps "$second")"
  seerr_log_if_failed "$second"
  check "same wiring ledger as the backup" ok same "$(ledger_keys)" "$before_ledger"
  check "Seerr reads Jellyfin's libraries (its Jellyfin key works)" ok seerr_library_sync_ok
  check "Seerr's admin is a Jellyfin user that exists" ok seerr_admin_linked
  check "Prowlarr wrote its indexers into the apps again (forced sync)" ok prowlarr_forced_sync_done
  check "Prowlarr's apps pass their test (keys fixed)" ok arr_testall_ok prowlarr 9696 /api/v1/applications

  rm -rf "$dir" "$again" "$second"
  if [[ $fail -ne 0 ]]; then
    echo "BACKUP TEST FAILED"
    return 1
  fi
  echo "BACKUP TEST PASSED"
}

# The last commit of the release before the one in umbrel/: the parent of the commit that set
# the current version.
previous_release_ref() {
  local set_current
  set_current="$(git -C "${ROOT}" log -G '^version:' --format=%H -n 1 -- "umbrel/${APP_ID}/umbrel-app.yml")"
  echo "${set_current}^"
}
manifest_version() { sed -n "s/^version: *//p" "$1/umbrel-app.yml" | tr -d "\"' "; }

# Fingerprint of every stored secret: compared before and after, never printed.
secrets_fingerprint() { stored_secrets | sha256sum | cut -d' ' -f1; }

jellyfin_login_ok() { # <user> <password>
  curl -fsS -m 15 -o /dev/null -H 'content-type: application/json' \
    -H 'Authorization: MediaBrowser Client="stack-test", Device="ci", DeviceId="stack-test", Version="1"' \
    -d "{\"Username\":\"$1\",\"Pw\":\"$2\"}" http://localhost:39096/Users/AuthenticateByName
}

# What an umbrelOS app update does (umbreld app.ts update() + legacy-compat app-script
# pre-patch-update): stop the app, copy docker-compose.yml, hooks and umbrel-app.yml (never data/),
# run hooks/pre-start, start the app.
umbrel_update_to() { # <package dir>
  compose down
  PACKAGE_DIR="$1"
  DEV_OVERRIDE="${ROOT}/dev/docker-compose.dev.yml"
  local hook="${PACKAGE_DIR}/hooks/pre-start"
  if [[ -x "$hook" ]]; then
    if [[ $(id -u) -eq 0 ]]; then
      APP_DATA_DIR="${APP_DATA_DIR}" bash "$hook"
    else
      sudo -n env APP_DATA_DIR="${APP_DATA_DIR}" bash "$hook"
    fi
  fi
  compose up -d --remove-orphans
}

upgradetest() {
  local api=http://localhost:39000/api ref old from to first second third
  local user=easyarr pass='Tidy-Kettle-Orbit-42' # test fixture, not a real secret
  ref="${1:-$(previous_release_ref)}"
  old="$(mktemp -d)"
  first="$(mktemp)"
  second="$(mktemp)"
  third="$(mktemp)"
  # The old release with the dev override of its time (it names the services that release had).
  git -C "${ROOT}" archive "$ref" "umbrel/${APP_ID}" dev/docker-compose.dev.yml | tar -x -C "$old"
  from="$(manifest_version "$old/umbrel/${APP_ID}")"
  to="$(manifest_version "${ROOT}/umbrel/${APP_ID}")"
  json_post() { curl -fsS -m 20 -H 'content-type: application/json' -d "$2" "$api/$1" >/dev/null; }

  echo "== Install v${from} ($(git -C "${ROOT}" rev-parse --short "$ref")) and set it up"
  PACKAGE_DIR="$old/umbrel/${APP_ID}"
  DEV_OVERRIDE="$old/dev/docker-compose.dev.yml"
  install_package
  compose up -d
  wait_healthy 900
  # A fresh install: the wizard accepts steps only in order (no skipping, D-053).
  check "welcome" ok json_post wizard/welcome '{"started":true}'
  check "system check" ok json_post wizard/system '{"acknowledgedProblems":true}'
  check "account" ok json_post wizard/account "{\"username\":\"$user\",\"password\":\"$pass\"}"
  check "download method: both" ok json_post wizard/download '{"method":"both"}'
  wiring_run "$first"
  check "v${from}: every wiring step worked (except offline: $OFFLINE_STEPS)" ok test -z "$(wiring_failed_steps "$first")"
  # An empty stream (e.g. a refused run) has no failed steps either: check the result too.
  check "v${from}: Sonarr has qBittorrent + SABnzbd" ok sonarr_has_both_clients

  echo "== Changes the user makes in v${from}"
  check "add a tag in Sonarr" ok arr_post sonarr 8989 /api/v3/tag '{"label":"upgrade-marker"}'
  check "delete Sonarr's qBittorrent connection" ok arr_delete sonarr 8989 "/api/v3/downloadclient/$(sonarr_qbittorrent_id)"
  local keys_before sonarr_key_before
  keys_before="$(secrets_fingerprint)"
  sonarr_key_before="$(config_xml_key sonarr | sha256sum)"

  echo "== Update to v${to} like umbrelOS does"
  umbrel_update_to "${ROOT}/umbrel/${APP_ID}"
  wait_healthy 900

  echo "== Nothing was lost"
  check "init leaves the updated install alone" ok init_is_idempotent
  check "state.json is on the current schema" ok same \
    "$(docker exec "$(c dashboard)" node -p "require('/easyarr/state.json').schemaVersion")" \
    "$(sed -n 's/^export const STATE_SCHEMA_VERSION = \([0-9]*\);/\1/p' "${ROOT}/dashboard/server/src/state/schema.ts")"
  check "the wizard answers are kept" ok url_has "$api/wizard" '"method":"both"'
  check "every stored secret is unchanged" ok same "$(secrets_fingerprint)" "$keys_before"
  check "Sonarr kept its API key" ok same "$(config_xml_key sonarr | sha256sum)" "$sonarr_key_before"
  check "Jellyfin login with the wizard's password still works" ok jellyfin_login_ok "$user" "$pass"
  check "Sonarr's tag is still there" ok arr_has sonarr 8989 /api/v3/tag upgrade-marker

  echo "== Wiring after the update only adds what's missing (SPEC §10.2)"
  wiring_run "$second"
  check "no failed steps" ok test -z "$(wiring_failed_steps "$second")"
  check "the deleted qBittorrent connection stays deleted" fail sonarr_has_qbittorrent
  check "... and says so" ok stream_has_note "$second" deleted_by_user
  wiring_run "$third"
  check "a second run changes nothing" ok test "$(wiring_changes "$third")" -eq 0

  rm -rf "$old" "$first" "$second" "$third"
  if [[ $fail -ne 0 ]]; then
    echo "UPGRADE TEST FAILED"
    return 1
  fi
  echo "UPGRADE TEST PASSED (v${from} → v${to})"
}

case "${1:-}" in
  up)
    install_package
    compose up -d
    ;;
  wait) wait_healthy "${2:-600}" ;;
  leaktest) leaktest ;;
  wiretest) wiretest ;;
  backuptest) backuptest ;;
  upgradetest) upgradetest "${2:-}" ;;
  ps) compose ps -a ;;
  logs)
    shift
    compose logs "$@"
    ;;
  down) compose down ;;
  reset)
    compose down -v || true
    docker run --rm -v "${ROOT}/dev:/dev-root" "${BUSYBOX}" rm -rf /dev-root/data
    ;;
  *)
    sed -n '2,14p' "$0"
    exit 2
    ;;
esac
