#!/usr/bin/env bash
# Pin one of our images in the Umbrel compose to the digest of a build (no Docker needed).
#
#   scripts/pin-image.sh [easyarr|easyarr-vpn] [commit]
#
# Defaults: easyarr, HEAD. Checks that the build exists for linux/amd64 and linux/arm64, then
# rewrites every `ghcr.io/w1kyu/<image>:…` line (easyarr: init + dashboard) to
# `ghcr.io/w1kyu/<image>:sha-<short>@sha256:<digest>`. The Image (or VPN image) run for that
# commit must be green first: see docs/dev/release.md.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE="${ROOT}/umbrel/w1kyu-easyarr/docker-compose.yml"
IMAGE="${1:-easyarr}"
SHORT="$(git -C "${ROOT}" rev-parse --short=7 "${2:-HEAD}")"
REPO="w1kyu/${IMAGE}"
TAG="sha-${SHORT}"
ACCEPT='application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json'

case "${IMAGE}" in
  easyarr | easyarr-vpn) ;;
  *)
    echo "Unknown image: ${IMAGE} (easyarr or easyarr-vpn)" >&2
    exit 2
    ;;
esac

TOKEN="$(curl -fsS "https://ghcr.io/token?scope=repository:${REPO}:pull" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')"
headers="$(curl -sS -I -H "Authorization: Bearer ${TOKEN}" -H "Accept: ${ACCEPT}" \
  "https://ghcr.io/v2/${REPO}/manifests/${TAG}")"
if ! grep -q '^HTTP/[0-9.]* 200' <<<"${headers}"; then
  echo "ghcr.io/${REPO}:${TAG} not found. Is the image run for ${SHORT} green?" >&2
  head -1 <<<"${headers}" >&2
  exit 1
fi
DIGEST="$(sed -n 's/^docker-content-digest: *//Ip' <<<"${headers}" | tr -d '\r')"

index="$(curl -fsS -H "Authorization: Bearer ${TOKEN}" -H "Accept: ${ACCEPT}" \
  "https://ghcr.io/v2/${REPO}/manifests/${TAG}")"
python3 - "${index}" <<'PY'
import json, sys
platforms = {f'{m["platform"]["os"]}/{m["platform"]["architecture"]}' for m in json.loads(sys.argv[1]).get("manifests", [])}
missing = {"linux/amd64", "linux/arm64"} - platforms
if missing:
    sys.exit(f"Build is missing {', '.join(sorted(missing))}")
PY

PIN="ghcr.io/${REPO}:${TAG}@${DIGEST}"
count="$(grep -cE "image: ghcr\.io/${REPO}:" "${COMPOSE}" || true)"
if [[ "${count}" -eq 0 ]]; then
  echo "No ghcr.io/${REPO} image in ${COMPOSE}" >&2
  exit 1
fi
python3 - "${COMPOSE}" "${REPO}" "${PIN}" <<'PY'
import re, sys
path, repo, pin = sys.argv[1:]
text = open(path).read()
new = re.sub(rf"(image: )ghcr\.io/{re.escape(repo)}:\S+", lambda m: m.group(1) + pin, text)
open(path, "w").write(new)
PY
echo "Pinned ${count}× ${PIN}"
