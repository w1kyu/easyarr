# PROGRESS.md — EasyArr status & handoff log

> Living document. Every Claude session reads this first and updates it last.
> Newest session log entries go on top.

## Current phase
**Phase 10 — 🟨 built, owner test pending (v0.0.19).** Every guide in SPEC §16 written (Getting
started, FAQ, Tailscale, family accounts, how it works, architecture, release), README, screenshots,
help search + navigation + section links, Markdown lint + link checks (D-077 – D-081).
Owner tests of phases 06–09 and v0.0.16 are still open too. 2026-11-16: log viewer fix (D-082).
2026-11-27: v0.0.20 released; **phase 11 started**: upgrade test, Renovate, release workflow, release
checklist, license audit, gallery (D-083 – D-085). v0.1.0 tag waits for the owner tests + fresh-install
checklist. 2026-12-07: v0.0.22 fixes the 10 bugs of the 2026-11-27 owner test (D-087 – D-093).
2026-12-08: "Ideas / later" → GitHub issues #1–#11 (milestones v1.1, v2); read-only checks of
v0.0.22 on the owner's Umbrel. 2026-12-08 (night): the agent ran every owner test on the real
Umbrel incl. the release checklist; 3 restore bugs fixed (D-095, D-096). 2026-12-08 (late): audit
fixes D-097 – D-101 + 2 small fixes (PR #17). 2026-12-09: **v0.0.23** released and running on the
owner's Umbrel; v0.0.8 owner test (phase 06) and D-097 passed there. Next: owner setup steps
(`STORE_PUSH_TOKEN`, Renovate, private vulnerability reporting), then tag v0.1.0 (`prompts/11-release.md`).
2026-12-10: **v0.0.24** (D-102 Jellyfin images after a restore, D-103 no script lines in custom
`.ovpn` files, owner decision on audit B8); private vulnerability reporting turned on. Owner chose a
test release first; v0.1.0 follows after the owner's setup steps (`STORE_PUSH_TOKEN`, Renovate).
2026-12-11: **Pre-v0.1.0 full codebase review & hardening (D-104):** fixed 6 security issues and 8
bug/reliability issues across `vpn/`, `dashboard/{shared,server,web}/`, and `release.yml` (442 unit
tests + 29 VPN shell tests green). Next: push code → wait for CI + Image + VPN image → pin both
images + set `0.1.0` (remove preview banner) → wait for `Umbrel app` → tag `v0.1.0`.
2026-12-12: **v0.1.0 released** (release commit d523f18, pins sha-00902fd, store synced by hand
58bf615, `Release` workflow green, not a pre-release). Owner still: `STORE_PUSH_TOKEN`, Renovate app,
update their Umbrel to 0.1.0 and run the release checklist on it.
2026-12-25: **v0.2.0 release** (pins sha-9e0c97a): all branches below that say "not pushed" are in it (D-131 – D-157).
Leak, wiring, backup and update tests passed on real services before the push. Owner still:
`STORE_PUSH_TOKEN`, Renovate app, update their Umbrel to 0.2.0 and run the release checklist on it.
2026-12-27: **Post-release checks** (D-160 – D-163). The next release needs matching dashboard and VPN images.

## Phase status
| Phase | Title | Status | Notes |
|---|---|---|---|
| 00 | Repos, structure, tooling | ✅ done | w1kyu/easyarr + w1kyu/umbrel-app-store, CI green |
| 01 | Umbrel app + compose stack | ✅ done | v0.0.1 installed + restarted on owner's Umbrel (x86); CI green amd64/arm64 |
| 02 | Dashboard skeleton + design system + CI | ✅ done (owner test pending) | v0.0.2; image ghcr.io/w1kyu/easyarr amd64/arm64; stack test green on d72a564 |
| 03 | Wizard basics (steps 1–4) | ✅ done (owner test pending) | v0.0.3; wizard e2e green locally, in CI and against the stack (amd64 + arm64) |
| 04 | VPN (wrapper, kill switch, wizard step) | ✅ done (owner: VPN works) | v0.0.4; VPN image ghcr.io/w1kyu/easyarr-vpn amd64/arm64; leak tests green in CI (image smoke test + stack) |
| 05 | Wiring engine + service proxy | ✅ done (owner test pending) | v0.0.5–v0.0.7; wiretest green against real services (amd64 + arm64) |
| 06 | Wizard steps 6–9 | ✅ done | v0.0.8 → v0.0.10 (LQ last resort, wiring on start, Cleanuparr cleans up); e2e torrents/usenet/both + stack wizard e2e through Finish; v0.0.8 owner test passed on the real Umbrel on v0.0.23 (2026-12-09) |
| 07 | Dashboard + settings | 🟨 built (owner test pending) | v0.0.12; /api/status, Simple/Advanced, warnings, Settings; e2e for mode toggle + settings change; stack test reads /api/status |
| 08 | Backup & restore | 🟨 built (owner test pending) | v0.0.17; backuptest green (amd64 + arm64) |
| 09 | Diagnostics + AI help | 🟨 built (owner test pending) | v0.0.18; redaction unit tests, e2e (prompt + zip after a full first run), stack test (zip with real service logs) |
| 10 | Documentation | 🟨 built (owner test pending) | v0.0.19; markdownlint + offline link/anchor check in lint, Links workflow; help e2e also on the stack |
| 11 | Release v0.1.0 | ✅ released 2026-12-12 | v0.1.0 tagged + store synced; announcement, `STORE_PUSH_TOKEN`, Renovate app left for the owner |

Legend: ⬜ todo · 🟨 in progress · ✅ done · ⛔ blocked

## Verified facts
Results of SPEC **[VERIFY]** items. Format: `- YYYY-MM-DD — <fact> — <source link>`.
- 2026-10-30 — Readarr retired upstream (June 2025) → not included. — https://github.com/Readarr/Readarr
- 2026-10-30 — umbrelOS is licensed PolyForm Noncommercial 1.0.0 (personal/nonprofit use, modification and redistribution allowed; no commercial use) → UI code may be vendored under SPEC §14.1; EasyArr's own code is MIT (D-020). — https://github.com/getumbrel/umbrel
- 2026-10-30 — Community store: `umbrel-app-store.yml` with `id` + `name`; app IDs must be prefixed with store id. — https://github.com/getumbrel/umbrel-community-app-store
- 2026-10-30 — Node 26 is the current LTS line (v26.13.0 "Lithium", 2026-10-28) → `.nvmrc` = 26. — https://nodejs.org/dist/index.json
- 2026-10-30 — typescript-eslint 8.72 supports TypeScript `>=4.8.4 <6.1.0` → TS pinned to ~6.0 (D-021). — https://www.npmjs.com/package/typescript-eslint
- 2026-10-30 — umbrelOS UI path to add a store: App Store → **⋯** button (top right) → **Community App Stores** (once a store is added: Community App Stores → **Manage**) → paste URL → **Add**. — https://github.com/getumbrel/umbrel/blob/11e7f5bdfcb5bb8b46f39edd6defb4c37641763a/packages/ui/src/features/app-store/components/store-header.tsx
- 2026-10-30 — Community store template's default branch is `master`; the generated `w1kyu/umbrel-app-store` keeps `master`. — https://github.com/getumbrel/umbrel-community-app-store
- 2026-10-30 — Umbrel `app_proxy` uses `APP_HOST`/`APP_PORT` to point at the app's web container (seen in umbrel-apps PR reviews; re-check current format). — https://github.com/getumbrel/umbrel-apps/pull/468
- 2026-10-30 — umbrelOS 2.0 (umbreld 2.0.0) injects `container_name: <app-id>_<service>_1` for every service → `APP_HOST: w1kyu-easyarr_dashboard_1`. `app_proxy` is in-process in umbreld 2.0 (no container); its env keys are `APP_HOST`, `APP_PORT`, `APP_PROTOCOL`, `PROXY_AUTH_ADD`, `PROXY_AUTH_WHITELIST`, `PROXY_AUTH_BLACKLIST`, `PROXY_TRUST_UPSTREAM`, `PROXY_TIMEOUT`. — https://github.com/getumbrel/umbrel/blob/11e7f5bdfcb5bb8b46f39edd6defb4c37641763a/packages/umbreld/source/modules/apps/legacy-compat/app-script
- 2026-10-30 — Compose env available: `APP_DATA_DIR` (= `${UMBREL_ROOT}/app-data/<id>`), `APP_DATA_ROOT`, `APP_ID`, `APP_VERSION`, `APP_PROXY_PORT`, `APP_DOMAIN`, `APP_SEED`, `APP_PASSWORD`, `DEVICE_HOSTNAME`, `DEVICE_DOMAIN_NAME`, `UMBREL_ROOT`, `NETWORK_IP` (10.21.0.0); the default network is the shared external `umbrel_main_network`. — same file + `docker-compose.common.yml`
- 2026-10-30 — Storage: umbreld rewrites `${UMBREL_ROOT}/data/storage/downloads` → `/home/Downloads` and `${UMBREL_ROOT}/data/storage` → `/home` (Files → Home); manifest `storage: dataRoot: data` makes `${APP_DATA_DIR}/data` movable. — https://github.com/getumbrel/umbrel/blob/11e7f5bdfcb5bb8b46f39edd6defb4c37641763a/packages/umbreld/source/modules/apps/app.ts
- 2026-10-30 — GPU: `permissions: [GPU]` makes umbreld add DRI/ROCm/NVIDIA devices + groups to **every** service when present, nothing when absent; manual `/dev/dri` mappings are removed. Official Jellyfin uses it. — app.ts (same commit) + https://github.com/getumbrel/umbrel-apps/blob/7eef63f742a66e78171a81ca3f54eb8a273b150e/jellyfin/umbrel-app.yml
- 2026-10-30 — `depends_on` with `service_completed_successfully`/`service_healthy`, `network_mode: "service:<x>"`, `cap_add: NET_ADMIN` + `/dev/net/tun` all appear in official apps (affine, plane, bisq2-node, nostr-vpn); `restart: on-failure` is the convention; PUID/PGID 1000. — https://github.com/getumbrel/umbrel-apps/tree/7eef63f742a66e78171a81ca3f54eb8a273b150e
- 2026-10-30 — Ports 39000/39096/39055 unused in the official store and Big Bear's community store (bigbeartechworld/big-bear-umbrel@88c0886); Umbrel's linter (host-port conflict check) passes. — https://github.com/getumbrel/umbrel-apps/blob/7eef63f742a66e78171a81ca3f54eb8a273b150e/.tools/lint-apps.mjs
- 2026-10-30 — Dev loop: community stores are git checkouts in `/home/umbrel/umbrel/app-stores/<user>-<repo>-github-<sha256(url)[:8]>` (ours: `w1kyu-umbrel-app-store-github-3363c2d3`), refreshed every 5 min; `sudo umbreld client apps.install.mutate --appId …` etc. — app-repository.ts/app-store.ts (same umbrel commit) + umbrel-apps `.agents/skills/umbrel-test-app/SKILL.md`
- 2026-10-30 — All SPEC §3 images publish linux/amd64 + linux/arm64 (registry manifest check + Umbrel linter `--check-images`). Cleanuparr: `ghcr.io/cleanuparr/cleanuparr`, port 11011 (`PORT`), supports `BASE_PATH`. Jellyseerr → Seerr (`ghcr.io/seerr-team/seerr`, used by the official Umbrel app). — https://github.com/Cleanuparr/Cleanuparr/blob/4e6b55dc1e18de7f33a575396c4b68ad6b9286ab/code/Dockerfile
- 2026-10-30 — Gluetun v3.41.3 with a dead WireGuard endpoint keeps running (restarts the tunnel internally) with the firewall up; inside the namespace IP, DNS and HTTP egress fail while inbound from the Docker network works. SABnzbd refuses unknown Host headers (needs `host_whitelist`, phase 05). — CI run 41067981634 (`dev/stack.sh leaktest`)
- 2026-10-30 — umbrelOS UI lives in `packages/ui` (Tailwind config, `index.css` material/glass tokens, shadcn-style `components/ui/*`); its LICENSE is PolyForm Noncommercial 1.0.0 with **no** "Required Notice:" line → our PROVENANCE.md + verbatim LICENSE.md satisfy §14.1. — https://github.com/getumbrel/umbrel/tree/11e7f5bdfcb5bb8b46f39edd6defb4c37641763a/packages/ui
- 2026-10-30 — qBittorrent 5 reads web-UI settings from `[WebUI]` (`Port`, `AuthSubnetWhitelist…`, `HostHeaderValidation`); it migrates `[Preferences] WebUI\\*` once (upgrade.cpp `migrateWebUISettings`, `[Meta] MigrationVersion` 11) and rewrites the file on start → init writes `[WebUI]` directly. — https://github.com/qbittorrent/qBittorrent/blob/release-5.3.0/src/app/upgrade.cpp
- 2026-10-30 — umbrelOS only copies an app's committed `data/` scaffolding on fresh install → new bind-mount sources need a `hooks/pre-start` for existing installs (D-034). — umbreld app.ts (same umbrel commit)
- 2026-10-31 — Jellyfin usernames must match `^(?!\s)[\w\ \-'._@+]+(?<!\s)$` (and not be `.`/`..`) → EasyArr allows the subset `^[A-Za-z0-9][A-Za-z0-9._-]{1,31}$` (D-036). — https://github.com/jellyfin/jellyfin/blob/a46fa4559daaea352257d0196b56e392c18dd09c/Jellyfin.Server.Implementations/Users/UserManager.cs
- 2026-10-31 — With `permissions: [GPU]`, umbreld maps `/dev/dri` (+ `/dev/kfd` for ROCm) and NVIDIA devices with `NVIDIA_VISIBLE_DEVICES=all` into every service, plus the device groups → the dashboard detects a GPU from `/dev/dri/renderD*`, `/dev/nvidia*` or that env var (D-037). — https://github.com/getumbrel/umbrel/blob/11e7f5bdfcb5bb8b46f39edd6defb4c37641763a/packages/umbreld/source/modules/hardware/gpu.ts
- 2026-10-30 — pnpm 12 fails `install` in CI on unapproved build scripts (`ERR_PNPM_IGNORED_BUILDS`) → `allowBuilds: { esbuild: true }` in `pnpm-workspace.yaml`. — CI run for 9552a61

- 2026-10-31 — Gluetun v3.41.3 control server (:8000): routes `/v1/vpn/status`, `/v1/publicip/ip`, `/v1/portforward`; auth via a TOML role file (`HTTP_CONTROL_SERVER_AUTH_CONFIG_FILEPATH`, `auth = "apikey"`, header `X-API-Key`); unlisted routes are denied (D-041). — https://github.com/qdm12/gluetun/tree/v3.41.3/internal/server
- 2026-10-31 — Gluetun port forwarding: automatic for Perfect Privacy, PIA, PrivateVPN, ProtonVPN; `PORT_FORWARD_ONLY` defaults on for PIA/ProtonVPN when `VPN_PORT_FORWARDING=on`; FREE_ONLY + PORT_FORWARD_ONLY rejected for ProtonVPN; Gluetun does not append `+pmp` to Proton OpenVPN users (EasyArr does). — https://github.com/qdm12/gluetun/blob/v3.41.3/internal/configuration/settings/serverselection.go, internal/provider/protonvpn/portforward.go
- 2026-10-31 — Gluetun WireGuard providers: AirVPN (preshared key required), custom, FastestVPN, IVPN, Mullvad, NordVPN, ProtonVPN, Surfshark, Windscribe; default addresses only for NordVPN (10.5.0.2/32) and ProtonVPN (10.2.0.2/32); no native PIA WireGuard. — https://github.com/qdm12/gluetun/blob/v3.41.3/internal/configuration/settings/wireguard.go
- 2026-10-31 — Custom OpenVPN in Gluetun: `remote` must be an IP (host names rejected, `errHostNotIP`), only the first remote is used → EasyArr resolves names on save. — https://github.com/qdm12/gluetun/blob/v3.41.3/internal/openvpn/extract/extract.go
- 2026-10-31 — Gluetun resets iptables policies to ACCEPT while (re)configuring → EasyArr's iptables guard rewrites `-P OUTPUT/FORWARD ACCEPT` to DROP (D-040). — https://github.com/qdm12/gluetun/blob/v3.41.3/internal/firewall/enable.go
- 2026-10-31 — Mullvad removed OpenVPN on 2026-01-15 (WireGuard only) and port forwarding in 2023. — https://mullvad.net/en/blog/removing-openvpn-15th-january-2026
- 2026-10-31 — Provider setup steps for the 9 VPN guides were checked against the providers' help centres (sources listed in each guide's research; see docs/vpn/*.md "Last checked").
- 2026-11-01 — Usenet provider presets (host, SSL port 563, connections of the smallest current plan) for Easynews, Eweka, Giganews, NewsDemon, Newsgroup Ninja, Newshosting, Pure Usenet, theCubeNet, Tweaknews, UsenetServer, ViperNews — each from the provider's own help pages (URLs in `dashboard/shared/src/usenet-presets.ts`), SSL ports tried live. Left out (no official SSL port / connection limit): Frugal Usenet, Usenet.Farm, Supernews (still alive). Note: port 443 is *not* SSL on Newsgroup Ninja, theCubeNet, NewsDemon, Frugal; Easynews SSL-443 only on secure.news.easynews.com. — provider KB pages (D-050)
- 2026-11-01 — Prowlarr 2.7.0 built-in Newznab presets (names + URLs) used as EasyArr's indexer list; Usenet indexers need `redirect: true` (IndexerController.Validate); `POST /api/v1/indexer/test` tests capabilities. — https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Core/Indexers/Definitions/Newznab/Newznab.cs#L88-L108
- 2026-11-01 — SABnzbd 5.1.3 `mode=config&name=test_server` returns `{value:{result,message}}` with plain reasons ("Server requires username and password.", "Timed out", "Unknown SSL protocol…"); parameters may be POSTed. — https://github.com/sabnzbd/sabnzbd/blob/a647f73426cb70ad60ae7964b96c2d5e939b4727/sabnzbd/api.py#L1365
- 2026-11-01 — Prowlarr UI labels for the indexers guide: "Add Indexer" / "Add New Indexer", filters Protocol / Privacy (Public, Private, Semi-Private) / Language; Cloudflare error text "Unable to access {host}, blocked by CloudFlare Protection." — Prowlarr@0dc20d8 `src/NzbDrone.Core/Localization/Core/en.json`, `Http/CloudFlare/CloudFlareProtectionException.cs`
- 2026-11-05 — Radarr 6.4.4 / Sonarr 4.0.20 rank releases by quality first, then custom-format score (`DownloadDecisionComparer`: CompareQuality → CompareCustomFormatScore → protocol → indexer priority → peers/age → size). — https://github.com/Radarr/Radarr/blob/a96bf7c3ecb23cb76993770727285dc17a613fbc/src/NzbDrone.Core/DecisionEngine/DownloadDecisionComparer.cs#L31-L43
- 2026-11-05 — TRaSH LQ formats (Radarr `90a6f9a2…`, `e204b80c…`; Sonarr `9c11cd3f…`, `e2315f99…`) score −10000 and reach EasyArr's profiles through the default "[Unwanted] Unwanted Formats" group; YTS is in LQ. Other negative guide scores: −51 (v0), −10000, −35000. — https://github.com/TRaSH-Guides/Guides/tree/d24f13ceea5e82ccc20d08b7814fca93840e4046/docs/json/radarr/cf-groups/unwanted-formats.json
- 2026-11-05 — Recyclarr 8.8.1: an explicit `custom_formats[].assign_scores_to[].score` beats the guide score; `qualities` replaces the guide's list (highest first, Recyclarr reverses for the API), unlisted qualities get disabled, emptied groups are dropped; `upgrade.until_quality` may name a group. Proven against the real images (CI job "Recyclarr profiles"). — https://github.com/recyclarr/recyclarr/blob/874cb274f8b419dff6fb211fc326e4f2dd63c4fb/docs/architecture/sync-plan-phase.md , `src/Recyclarr.Cli/Pipelines/QualityProfile/QualityItemOrganizer.cs`
- 2026-11-09 — Servarr backup API (Sonarr 4.0.20 / Radarr 6.4.4 / Lidarr 3.1.6 / Prowlarr 2.7.0): `POST /command {"name":"Backup"}` (manual), `GET /system/backup` (path `/backup/manual/<name>`, served by BackupFileMapper), `POST /system/backup/restore/upload` (multipart .zip, moves config.xml + DB, `RestartRequired`), `POST /system/restart` = new process inside the container (`AppLifetime.OnAppStopped` → `SpawnNewProcess`), `/system/status.startTime` tells old and new process apart. — https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/Sonarr.Api.V3/System/Backup/BackupController.cs (D-070)
- 2026-11-09 — Jellyfin 12.4 has the 10.11 backup API: `POST /Backup/Create` (Database/Metadata/Trickplay/Subtitles flags), `POST /Backup/Restore {ArchiveFileName}` (restores on an in-process restart), files in `DataPath/backups`, DataPath = `<datadir>/data` → `/config/data/data/backups` in the linuxserver image; no download/upload endpoint. — https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/Jellyfin.Api/Controllers/BackupController.cs (D-070)
- 2026-11-09 — SABnzbd 5.1.3: `mode=config&name=create_backup` writes a zip into the complete folder; restore only through the web form (`interface.py` `config_backup_file`) → not used, state replay instead. — https://github.com/sabnzbd/sabnzbd/blob/a647f73426cb70ad60ae7964b96c2d5e939b4727/sabnzbd/config.py#L1013
- 2026-11-15 — SABnzbd 5.1.3 keeps recent warnings/errors in memory: `GET /api?mode=warnings&output=json&apikey=…` (full key) → `{"warnings":[{type,text,time,origin}]}`; the log file itself has no parseable API. — https://github.com/sabnzbd/sabnzbd/blob/a647f73426cb70ad60ae7964b96c2d5e939b4727/SABnzbd.py#L137 , `sabnzbd/api.py` `_api_warnings`
- 2026-11-15 — Jellyfin: `GET /System/Logs` (newest first, `Name`/`DateModified`) and `GET /System/Logs/Log?name=` (text), both `RequiresElevation` (admin token). — https://github.com/jellyfin/jellyfin/blob/2953ed632c9277351483eff04f87a8276390691c/Jellyfin.Api/Controllers/SystemController.cs#L146-L212
- 2026-11-15 — Browsers only offer `navigator.clipboard` in secure contexts; Umbrel serves apps over plain HTTP on the LAN → the AI help dialog falls back to `execCommand('copy')` (D-075). — https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API
- 2026-11-15 — Jellyfin web 12.4 user admin: profile menu → **Dashboard** → **Users** → **Add User** (Name, Password, Library Access "Enable access to all libraries"); user page tabs Profile / Access / Parental Control ("Maximum allowed parental rating") / Password ("New password", "Save Password"); own password on the **Profile** page. — https://github.com/jellyfin/jellyfin-web/blob/0a580ce8df89282dfd120b6d5efb8e106da23bd5/src/apps/dashboard/routes/users/edit.tsx
- 2026-11-15 — Seerr v3.5.1 defaults: `defaultPermissions: REQUEST` (others' requests wait for approval; admins auto-approve), `newPlexLogin: true` (new Jellyfin users can sign in without an import); UI "Import Jellyfin Users", "Edit", Permissions "Request"/"Auto-Approve", "Save Changes". — https://github.com/seerr-team/seerr/blob/564bfb08b54caa374bddaf820abfd226e5e69151/server/lib/settings/index.ts#L415-L425
- 2026-11-15 — umbrelOS uninstall removes only `app-data/<id>` (and a moved data root); EasyArr's media/backups in Home stay. — https://github.com/getumbrel/umbrel/blob/c43beed964074d08865d648ca9ac3359826a14ff/packages/umbreld/source/modules/apps/app.ts#L2642
- 2026-12-23 — Prowlarr 2.7.0: `GET /indexerstatus` lists only indexers that are blocked right now (no `id`, `[]` on a fresh install), `DELETE /indexer/{id}` answers 200 `{}` also for an unknown id, `GET /indexer` masks keys and cookies but not addresses. Checked against a real container; details in `docs/dev/research/servarr.md` §6.4. — https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/Prowlarr.Api.V1/Indexers/IndexerStatusController.cs
- 2026-11-16 — Only Prowlarr has `GET /api/v1/indexerstatus`; Sonarr 4.0.20 / Radarr 6.4.4 / Lidarr 3.1.6 answer 404 and report back-offs only in `GET /health` (source `IndexerStatusCheck` / `IndexerLongTermStatusCheck`, message "Indexers unavailable due to failures: A, B" or "All indexers are unavailable due to failures"). — https://github.com/Sonarr/Sonarr/blob/v4.0.20.3012/src/NzbDrone.Core/HealthCheck/Checks/IndexerStatusCheck.cs , https://github.com/Prowlarr/Prowlarr/tree/v2.7.0.5723/src/Prowlarr.Api.V1/Indexers
- 2026-11-15 — Umbrel's Tailscale app runs with `network_mode: host` (tailscale0 on the host), so published ports (39096, 39055, Umbrel UI) answer on the Tailscale IP. — https://github.com/getumbrel/umbrel-apps/blob/f4c4f96a2498035f5778d29cba0a2a83be8c531b/tailscale/docker-compose.yml
- 2026-11-15 — Servarr `AnalyticsEnabled` defaults to true and isn't written to config.xml until changed (D-081). — https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/NzbDrone.Core/Configuration/ConfigFileProvider.cs#L227
- 2026-11-09 — The compose restart policy isn't involved in restores: Servarr restarts in a new process, Jellyfin in-process → `restart: on-failure` stays (SPEC §11 [VERIFY]). (D-071)
- 2026-12-23 — umbrelOS 2.0 sets `options timeout:2` for the host (`10-cloudflaredns.conf`) and Docker copies it into containers. Gluetun v3.41.3's startup check has a limit of 6 s and uses the options of `/etc/resolv.conf`; WireGuard repeats a handshake packet after 5 s; `HEALTH_VPN_DURATION_INITIAL` is obsolete (D-111). — https://github.com/getumbrel/umbrel/blob/d6fc036223c499763b2e0b3963be49bedf3e7466/packages/os/overlay/etc/NetworkManager/conf.d/10-cloudflaredns.conf + https://github.com/qdm12/gluetun/blob/v3.41.3/internal/healthcheck/checker.go
- 2026-12-22 — Seerr v3.5.1 requests carry no failure reason; `GET /api/v1/settings/logs` (admin key) does: "… marking status as FAILED" has `data.requestId`, the error line before it has `data.errorMessage` and `data.response` (Radarr's/Sonarr's reply with the .NET exception) (D-105). — https://github.com/seerr-team/seerr/blob/v3.5.1/server/subscriber/MediaRequestSubscriber.ts , `server/routes/settings/index.ts`, `server/api/servarr/radarr.ts`
- 2026-12-23 — Jellyfin 12.4 `POST /Users/Password?userId=` with an API key and only `NewPw` → 204; it ends all sessions of the user and keeps API keys. Seerr v3.5.1 stores no password; its sessions survive, and it has no API to end them (D-112). — pinned images in throwaway containers, `docs/dev/research/jellyfin-seerr.md` §6

- 2026-11-27 — umbrelOS app update = stop → copy only `docker-compose.yml`, `*.template`, `exports.sh`, `torrc`, `hooks` (then `umbrel-app.yml`) → pull → start; `data/` is never copied on update → D-083 upgrade test. — https://github.com/getumbrel/umbrel/blob/1cd9cd68ca46854fbeb5fbe02d89edba984c3fa4/packages/umbreld/source/modules/apps/legacy-compat/app-script#L866-L904
- 2026-11-27 — Gallery entries of community-store apps are used as given (only the official store prefixes `umbrel-apps-gallery`) → full https URLs in `gallery:`. — https://github.com/getumbrel/umbrel/blob/1cd9cd68ca46854fbeb5fbe02d89edba984c3fa4/packages/umbreld/source/modules/apps/app-repository.ts#L189-L192
- 2026-11-27 — Seerr music: `music` branch 1 ahead / 193 behind `develop`; v3.5.2 (2026-11-12) has no music/Lidarr notes → still waiting. — https://github.com/seerr-team/seerr/releases/tag/v3.5.2
- 2026-12-07 — Servarr restart after a restore is unsafe. Prowlarr 2.7.0 (and Radarr/Lidarr) restart inside the same process (`Bootstrap.RunHostUntilShutdown`) and call `SQLiteConnection.ClearAllPools()` only when the process ends; `DatabaseRestorationService` deletes the DB and moves the restored one in, so pooled connections keep writing to the deleted file. Sonarr 4.0.20 instead spawns a new process (`AppLifetime`) while s6 starts one too ("address already in use"). linuxserver's `svc-<app>` is a longrun without a `finish` script, so s6 starts the app again after `/system/shutdown` → EasyArr shuts down instead (D-093). — https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Host/Bootstrap.cs#L123-L143, https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/NzbDrone.Host/AppLifetime.cs#L72-L77, https://github.com/linuxserver/docker-prowlarr/tree/94f137feda36c01e4df6eec49e1ba350b2474d6a/root/etc/s6-overlay/s6-rc.d/svc-prowlarr
- 2026-12-23 — umbrelOS 2.1.1 `environment:` in `umbrel-app.yml`: `{name, services[], default?, options?[], note?}`. `default` is only a placeholder. A bad entry or one unknown service hides the whole entry without a message. Saved values go into an extra compose file for the listed services; an empty field removes the value (D-114). — https://github.com/getumbrel/umbrel/blob/c5b9bffdeccebb0bdce6d3bf13310aa55738e585/packages/umbreld/source/modules/apps/app.ts#L1871
- 2026-12-23 — qBittorrent 5.3.0 and SABnzbd 5.1.3 end their config file with a line end. SABnzbd copies `sabnzbd.ini` to `sabnzbd.ini.bak` before each save, and restores it by itself only when the last line cannot be parsed. — tested on the pinned images
- 2026-12-23 — Prowlarr 2.7.0 tests a new indexer proxy that has a tag even with `forceSave=true` (HTTP 400 without FlareSolverr). POST without a tag, then PUT with the tag and `forceSave=true`, works (201, 202). — tested on the pinned image
- 2026-12-24 — SABnzbd 5.1.3: `mode=version` answers with any API key; `mode=queue` with a wrong key gives HTTP 403 "API Key Incorrect". Sonarr 4 refuses the old key (401) at once after a reset, without a restart. — tested on the real images
- 2026-12-24 — An Umbrel sign-in for an app ends after 7 days. Then the gateway answers every request of an open page with a redirect to its sign-in on port 2000 (D-142). — umbrelOS `app-gateway.ts`, `handleRequest`
- 2026-12-24 — Recyclarr 8.8.1 adds the guide's default custom-format groups by itself; `custom_format_groups.skip` leaves one out. An unknown ID there is only a warning (exit 0). It finds its quality profiles by `trash_id`, so a new name renames the profile. — tested on the pinned image; https://github.com/TRaSH-Guides/Guides/blob/master/docs/json/sonarr/cf-groups/optional-language-profiles.json
- 2026-12-24 — Jellyfin 12.4: `/Backup/Restore` and `/System/Restart` restart in the same process, which keeps the library options in memory. `/System/Shutdown` ends the process; the linuxserver image starts a new one in about 1 s, and the container goes on running. — tested on the pinned image
- 2026-12-24 — umbrelOS 2.0 limits the log of every container to 10 files of 10 MB (`max-size`, `max-file` in Docker's `daemon.json`), so the compose file needs no `logging:`. umbrelOS 1.x had no such limit; EasyArr needs 2.0. — https://github.com/getumbrel/umbrel/blob/2.1.1/packages/os/overlay/etc/docker/daemon.json
- 2026-12-24 — Sonarr and Radarr set no upper limit for `pageSize` in `/wanted/missing`; Radarr's list also has films that are not out yet. — https://github.com/Sonarr/Sonarr/blob/v4.0.20.3012/src/Sonarr.Http/PagingResource.cs
- 2026-12-24 — Seerr's `/api/v1/status` waits for GitHub without a time limit, so a health check on it fails when GitHub does not answer (tested with v3.5.1). `/api/v1/settings/public` does not ask GitHub. — docs/dev/research/jellyfin-seerr.md §7
- 2026-12-24 — Seerr 3.5.1 sends the username and password of `POST /auth/jellyfin` to the server in its settings, whichever that is. `POST /auth/jellyfin/quickconnect/initiate` is anonymous; `GET /QuickConnect/Connect?secret=` in Jellyfin 12.4 answers 200 for its own codes, 404 for others and 401 when Quick Connect is off. — tested on the pinned images; Seerr `server/routes/auth.ts`

## Open [VERIFY] items
Copy from SPEC as they get resolved. Highest priority first:
- [x] Umbrel compose: `depends_on` conditions, restart policies allowed, `APP_SEED`, container naming for `APP_HOST`
- [x] umbrelOS user storage path + PUID/PGID
- [x] Jellyfin `/dev/dri` handling with/without GPU (→ `permissions: [GPU]`)
- [x] Gluetun control server endpoints + auth requirements; port-forwarding provider list
- [x] Gluetun DNS: can VPN-side apps resolve Docker container names (e.g. Jellyfin) once the tunnel is up? → No, by design (D-043); use localhost / the dashboard.
- [x] Sub-path support per service (Servarr, Bazarr, SABnzbd incl. `host_whitelist`, qBittorrent, Cleanuparr `BASE_PATH`) — `docs/dev/research/`, D-045, D-049
- [x] Jellyfin startup API + backup/restore API; Seerr setup API (D-070)
- [x] Servarr backup/restore API endpoints (D-070)
- [x] Port range 39000/39096/39055 free in official + popular community stores
- [x] Cleanuparr image name, port, config format (config is created via its UI/API; format TBD in phase 05)
- [x] umbrelOS UI code: where components/design tokens live upstream; exact LICENSE text incl. any "Required Notice"
- [x] Origin + license of umbrelOS wallpapers, fonts and icons before vendoring any of them (none vendored; own wallpaper, Inter from `inter-ui` (OFL), Lucide icons)

## Known issues
Open bugs and gaps that need code live in GitHub issues (milestones `v1.1` and `v2`, filed
2026-12-08). This list keeps only facts, owner checks and limits that aren't code work.
- NordVPN key on every server: not confirmed with a real account ([#9](https://github.com/w1kyu/easyarr/issues/9)).
- AirVPN only hands out reserved ports ≥ 2048; EasyArr accepts 1024–65535 (the guide says so).
- Releases without a must-have audio language are refused; "Needs your OK" offers them (D-068).
- "Needs your OK" works with a real Radarr and a test indexer (search, offer, grab, import; 2026-12-23).
  Still open: an owner test with real indexers (request something only available in another language).
- Usenet servers/indexers that v0.1.0 created stay in SABnzbd/Prowlarr when they are removed in the
  wizard. Delete them there by hand (D-106).
- After a language change, titles already in Jellyfin keep their old texts until a manual metadata
  refresh (D-107).
- umbrelOS doesn't tell apps its version, so diagnostics and the AI prompt say "not visible to apps".
- Seerr's "Open in Sonarr/Radarr" link uses one fixed address and fails via IP/Tailscale; not
  fixable in EasyArr, documented in troubleshooting.

## Ideas / later
Filed as GitHub issues on 2026-12-08. Add new ideas as issues, not here.
- v1.1: [#3](https://github.com/w1kyu/easyarr/issues/3) "Both": prefer Usenet? (delay profiles).
- v2: [#10](https://github.com/w1kyu/easyarr/issues/10) media on an external drive/NAS (`folderAccess`, D-115),
  [#11](https://github.com/w1kyu/easyarr/issues/11) music requests (waits for Seerr; **check at the
  start of each phase:** `gh api repos/seerr-team/seerr/compare/develop...music` + release notes).
- Done since: indexer health on the dashboard (D-062), change the password (#1, D-112; the username is
  still fixed), Settings → Search sites (#2, D-113). Owner check, not code: how the store name
  "w1kyu Apps" shows in the umbrelOS menu.

## Session log
### 2026-12-27 — Restore, VPN tests and Usenet settings (Codex)
- Fixed five problems found after v0.2.0. Tests could lift a VPN block using the old connection.
  A restore could use another tab's upload or leave the old VPN active when the backup had none.
  Files treated downloads like automatic backups, and the wiring could overwrite manual Usenet edits.
- Reproduced each in the dashboard tests. The restore API now checks the file id from the preview.
  A saved VPN asks the wrapper for a new connection even when the settings are the same.
- Next release: pin both images together. Owner check on the real Umbrel as part of the release checklist:
  after a blocked test, change VPN settings twice quickly. Only the last connection's test may resume downloads.

### 2026-12-26 — The last complete backup stays (Claude Code)
- Branch `fix/keep-last-complete-backup` (D-159). Changes the "Known, not fixed" note of 2026-12-24.
- Fixed: "keep the newest N" also counted incomplete backups, so N incomplete ones in a row deleted the last
  complete one. Now the newest complete automatic backup always stays, as an extra file if it is older than those N.
- Not checked: umbrelOS. No owner test needed. Next: it goes out with the next release.

### 2026-12-25 — Faster CI (Claude Code)
- Branch `faster-ci` (D-158): e2e projects at the same time, no cancelled runs on main, time limits, headless Chromium only.
- Nothing in the apps changed. No owner test.

### 2026-12-24 — The pages as an owner sees them (Claude Code on oni)
- Branch `page-look` (on top of `ea-rel-base`), not pushed (D-157). Every wizard step, Home, Settings, backups, help
  and dialog with the fake apps: 360, 390, 768 and 1440 px, 200 % text, two tabs, reloads, server stopped, signed out.
- Fixed: after a reload, or in a second tab, a run that went on was invisible. The steps now show again.
- Fixed: Settings on a tablet were squeezed, and switches lay on the next card. The side list now starts at 1024 px.
- Fixed: a Usenet test with a wrong address said "the message below says why", but there was no message.
- Fixed: Home said "Nothing downloading" while a download app did not answer. It now names the app.
- Fixed: the check mark of a quality card slipped below its name; the knob of a switch left its track with a large
  browser font; a saved API key was called a password.
- Known, not fixed: most text has its size in pixels, so the browser's font size setting enlarges little (zoom works).
- Owner test: open Settings → Libraries & quality on a tablet.

### 2026-12-24 — A VPN test that sees the home address stops downloads (Claude Code on oni)
- Branch `vpn-stop` (on top of `page-taken`), not pushed (D-156). The owner has not decided yet whether it goes in; it is
  easy to leave out.
- Changed: when a VPN test sees the home address, the VPN container lets no app traffic into the tunnel until a test
  passes. Home, the VPN page, the end of the setup and the guides say so and name the way out.
- Proof with real containers (own WireGuard server behind the home connection, self-made torrents): the leak test,
  force start by hand, restarts, new settings, unclear test, passed test, restore, update from 89848cd with and
  without a leak. A torrent paused by hand stayed paused.
- Not checked: umbrelOS itself and arm64 (the kernel module `xt_owner`; without it the VPN stays off), a VPN over
  OpenVPN, a real VPN provider.
- The app package still pins the old images. Both images need new pins with the next release (D-085).
- Owner test: after the update, press **Test again** on the VPN page. It must say "Your home IP is hidden", and a
  download must go on.

### 2026-12-24 — Request page that somebody else set up (Claude Code on oni)
- Branch `page-taken` (on top of `last-read`), not pushed (D-155). Real apps (Jellyseerr 3.5.1, Jellyfin 12.4), an
  install from v0.1.0 with music only, updated: the request page set up before by another account, with another
  Jellyfin, half set up, or by hand with the EasyArr account; then music → movies → music.
- Fixed: EasyArr signed in to a request page without a check whose Jellyfin it uses. It now checks first, also after a
  password change.
- Fixed: the failed step said that a restart helps. It now says who must do what, or how to start the page fresh.
- Nothing else was ever blocked: all other steps ended, and there is no loop (three tries, then the next start).
- Known, not fixed: when the other server takes the connection but never answers, the step says "busy, try again".
- Owner test: none needed.

### 2026-12-24 — The parts that nobody had read closely (Claude Code on oni)
- Branch `last-read` (on top of all finished branches), not pushed (D-154). Read: Home, requests, accounts in
  Jellyfin and Jellyseerr, the support file and AI prompt, error texts, the guides; all pages at 360 px and by keyboard.
- Fixed: with a music-only library the request page was never set up with the EasyArr account. The wiring now does it
  always; an existing install gets it at the first start after the update.
- Fixed: names of other Jellyfin accounts and of search sites were readable in the support file and AI prompt; both
  now also say that names of movies, shows and files stay in the logs. Home said nothing when the only download app
  did not answer. The guides and Home named the wrong password after a change. A long file name in a warning was
  cut off on a phone.
- Known, not fixed: a search site that was removed from Prowlarr can still be named in old log lines. The new sign-in
  hint of Jellyfin reaches new installs only. Home has no tile to add music (Lidarr is under Advanced).
- Not checked: umbrelOS itself, arm64, a real VPN, a music-only install whose request page was already set up by hand
  (the wiring should then show a failed step), a screen reader.
- There is no German UI; only `en.json` exists. EasyArr sends no notifications of its own.
- The app package still pins the old images. These repairs need new pins with the next release (D-085).
- Owner test: only if you ever chose music without movies and shows: after the update, open the request page and check
  that you can sign in with your EasyArr account.

### 2026-12-24 — The update of a used v0.1.0, with the real apps (Claude Code on oni)
- Branch `update-check` (on top of all finished branches), not pushed (D-153). Two used installs, one from v0.1.0
  and one from `main` (d9860b30), with films, series, downloads, a change by hand in each app and two backups.
- Fixed: after a rollback to v0.1.0 and a new update, a changed subtitle language never reached Bazarr; after a
  restore of a v0.1.0 backup on the updated install, Sonarr refused every dub again.
- Held: the update keeps all changes by hand, except scores in the "EasyArr (…)" profiles (D-048, D-145). The whole
  stack killed in the first setup after the update; the update on a full disk, once there is space and the app was
  stopped and started; the rollback starts and keeps the setup; a v0.1.0 backup on the same and on a new install.
- Known, not fixed: when the quality was changed in the new version, then a rollback to v0.1.0 and a new update
  follow, later changes of the quality do not reach Jellyseerr and Lidarr's default, and a second change of
  the language does not reach Jellyfin's libraries. v0.1.0 drops the note (D-137).
- Not from EasyArr: Sonarr, Radarr and Prowlarr that start on a full disk wait until somebody restarts EasyArr, and
  Jellyfin does not start with less than 2 GB of free space. Home shows both.
- Not checked: umbrelOS itself, arm64, a real VPN, real downloads. The app package still pins the old images.
- Owner test: none that must be done by hand.

### 2026-12-24 — Months on a small home server (Claude Code on oni)
- Branch `long-run` (on top of all finished branches), not pushed (D-148 – D-152). A script ran 90 days with a
  fake clock, and a second one had 5,000 films, 16,000 episodes, 1,000 downloads and 100 search sites.
- Fixed: missing items after the first page were never searched again; a release that the app accepts was never
  taken; no automatic backup when the device is off at that hour each day; a new backup deleted at once after a
  wrong clock; Home too slow for a phone with thousands of missing items; one vanished phone blocked the stop of
  EasyArr, and half-sent requests stayed open for ever; the VPN restart and the port check waited until the old
  time after a clock was set back; the health check of the request page asked GitHub and failed without it.
- Held, without a repair: memory (32 MB after 30 and after 90 days), open files and sockets, the state files, logs and
  the backup folder all stay the same; no check starts while the last one still runs; summer time, 29 February,
  New Year; 100 dead browsers (closed after about 72 s).
- Real stack, 5 minutes, no downloads: 4.3 % of one core for all apps together (Ryzen 5 5600), 2.8 GB of memory.
  One health check of Sonarr costs 27 ms. Damaged files in five apps: Bazarr, SABnzbd and Cleanuparr then start
  again and again, and SABnzbd writes 6 MB of log an hour. The limit of umbrelOS (100 MB per app) holds this.
- Known, not fixed: each power cut with a clock far in the past leaves one backup file that is never cleaned.
- Verified: unit tests (815), lint, typecheck, build and e2e from a fresh clone, the kill-switch test of the VPN
  image, and the stack tests in the order of the CI with images of this branch.
  Not checked: umbrelOS itself, an i3-8100, arm64, a real VPN, real downloads over weeks.
- The app package still pins the old images. These repairs need new pins with the next release (D-085).
- Owner test: none that must be done by hand.

### 2026-12-24 — The finished branches against the real apps (Claude Code on oni)
- Branch `real-check` (on top of the nine finished branches), not pushed (D-145, D-146, D-147). An own copy of the
  stack with local stand-ins for the indexer, the news server and the VPN server; no real downloads.
- Fixed: Sonarr refused every dub because the TRaSH guide made "Language: Not Original" a default (existing
  installs are repaired by the first start after the update); Jellyseerr showed the old name of a quality
  profile after a change of the quality; after a restore, Jellyfin went on with its old library options.
- **Security fault, fixed:** Home said "Protected" although the VPN test had seen the home address, and the
  wizard said "nothing leaks" when that VPN was skipped. Downloads then used the home address (D-147).
- Held, without a repair: update from v0.1.0 with hand changes in every app; changed languages, quality,
  library and method; the dashboard killed in the middle of the first and of a later setup; three apps
  restarted during a run; a removed API key; a restore on the same and on an empty install.
- Known, not fixed: a stopped app holds a run for up to 10 minutes (by design). Each change of the quality needs
  GitHub through the VPN; when GitHub is away, "Repair" does it later. One such repair failed directly after
  GitHub came back, and that did not happen again in 10 tries. The cause is not known.
- Verified: unit tests, lint, typecheck, build, e2e, `dev/recyclarr-test.sh`, and the stack tests in
  the order of the CI (`leaktest`, wizard e2e, `wiretest`, `backuptest`).
  Not checked: umbrelOS itself, arm64, a real VPN provider, real indexers and downloads.
- Owner test: with a real VPN, "Test again" on the VPN page must pass, and Home must say "Protected".

### 2026-12-24 — Findings of a second review (Claude Code on the MacBook)
- A restore went on with the next app when the disk was full or read-only in the middle. It now stops there
  and the step says why; the apps that did not come back are set up again (D-132).
- Two messages about a failed save also name a read-only disk.
- Also when a restore had problems, the end names the apps that are not in the backup (D-133).
- An answer that changes while EasyArr connects the apps is always used, also when that browser was closed
  (D-144).
- Smaller: a slow reader no longer puts an old `state.json` over a newer one (D-136); a step that is tried
  again keeps its notes; after a restore, Cleanuparr also searches for a library that only the backup had
  (D-140); an indexer whose change got no answer can still be removed (D-139).
- Verified: unit tests, lint, typecheck, build, e2e. Not checked: a restore on a real full disk, umbrelOS.

### 2026-12-24 — The weeks after the setup (Claude Code on oni)
- Branch `everyday` (on top of `web-leftovers`), not pushed (D-141, D-142, D-143).
- Fixed: a VPN file that is too big was ignored without a message; "Not now" on a stuck download was forgotten
  after a restart, and solved ones stayed on Home; after 7 days Umbrel signs the browser out, and an open page
  said "Check that EasyArr is running"; a failed refresh in the background replaced a half-filled form with an
  error; an app with a new API key showed as fine while nothing worked.
- Known, not fixed: the address of a custom VPN server given by name is looked up only once (`docs/vpn/custom.md`).
  An app that needs more than 4 s to answer shows as "Not answering". Seerr's refused key is not shown on Home.
- Not checked: umbrelOS itself, a real VPN server that goes away, EasyArr running for real weeks.
- Owner test: leave Home open for more than 7 days. It must say "Umbrel signed you out", and "Reload page" must
  lead to the Umbrel sign-in.

### 2026-12-24 — Failed requests in the dashboard (Claude Code on the MacBook)
- Branch `web-leftovers` (on top of `preset-reaches`), not pushed. D-133 corrected.
- Fixed: no message when Simple/Advanced could not be saved; two settings under Advanced showed their default
  when they did not load; the focus was lost with the last "Needs your attention" item; a backup or restore
  that lost the race against another job; every failed Jellyfin backup below 5 GiB was called low space.
- Same kind of fault, also fixed: the VPN step offered to skip a VPN that did not load; "Connecting…" went on
  when EasyArr stopped answering; "The list below says what went wrong" without a list; the guide search
  showed nothing when the guides did not load.
- Known, not fixed: a VPN file of 200 KB or more is ignored without a message.

### 2026-12-24 — A changed answer reaches every app (Claude Code on the MacBook)
- Branch `preset-reaches` (on top of `docs-true`), not pushed (D-137, D-138, D-139, D-140).
- Every answer changed after a finished setup and compared with a fresh setup, with the test fakes.
- Fixed: a new preset did not reach Jellyseerr and Lidarr's root folder; languages that came back did not
  reach Jellyfin, and removed subtitle languages stayed there; titles of an earlier preset kept the old
  languages; a new Usenet password, port, SSL, user, connections, or indexer name, path and key was never
  sent; Cleanuparr did not search for a library switched on later. Existing installs get the preset, the
  languages in old profiles and the Cleanuparr search at the next start.
- Texts: a failed VPN test does not block downloads, and the app says so now; "Needs your attention".
- Known, not fixed: a download method or library that is switched off stays connected in the apps (owner
  decides). A Usenet change typed before this update is not sent: delete the entry in the app, then "Repair
  connections". "Everything uses the new setting now" also shows when a field changed by hand was left alone.
  Titles already added keep the earlier preset.
- Two unit tests failed once each on a busy computer and pass alone: `router.test.tsx` (guide reload) and
  `usenet/service.test.ts` (ENOTEMPTY when the temp folder is removed). The e2e tests fail on a computer with
  an almost full disk ("Storage is almost full"); set `TMPDIR` to a disk with free space.
- Not checked: the real apps and the real Docker stack; umbrelOS.
- Owner test: change the preset in Settings, then look at Jellyseerr → Settings → Services: Sonarr and Radarr
  show the new EasyArr profile.

### 2026-12-24 — Slow and odd servers (Claude Code on oni)
- Branch `slow-start` (on top of `backup-missing`), not pushed (D-134, D-135, D-136).
- Fixed: too short waits for a slow first start; an app that restarts in the middle of a step; a setup that
  stayed open after a closed page or a restart; the second browser got an error and its answers were not used;
  a damaged or removed `state.json` broke every page until a restart; jumps of the server clock ended or
  stretched waits, kept an old status and blocked the VPN step; an uploaded backup that nobody restores is
  now removed after 24 hours; the VPN container had only about 50 seconds to become healthy.
- Known, not fixed: after a restart EasyArr tries the wiring 3 times, then only "Repair connections" helps.
  While the install time lies in the future (wrong clock), automatic backups are not cleaned up.
- Tested with the real Docker stack: the VPN container ready after 75 seconds, Lidarr after 5.5 minutes, and
  a dashboard restart in the middle of the setup. The wiring went on by itself, a second run and two runs at
  once changed nothing, and nothing was there twice.
- Not checked: umbrelOS, a real slow device, a finished setup on the real stack (Recyclarr could not download
  its guides there, as in CI; the end of the setup is tested with fakes).

### 2026-12-24 — The user guide matches the app again (Claude Code on oni)
- Branch `docs-true` (on top of `backup-missing`), not pushed. Texts only, no code.
- Every sentence of README, docs/ and the store listing checked against the code; the false ones corrected.
  New in troubleshooting: the home screen's VPN warnings, and "Getting ready" / "No sources right now".
- Found, not fixed: after a change of the quality preset, Jellyseerr's Sonarr/Radarr entries and Lidarr's
  root folder keep the old profile, so new requests still use it (`wiring/steps.ts`, only set in `create`).
  `settings.autoAccept.hint` says "Needs your OK" (the section is "Needs your attention").
  `vpn.problem.homeIpVisible.fix` and `settings.vpn.offNote` say downloads stay blocked until the VPN test
  passes; nothing blocks them.
- Outdated screenshots: home, settings-backups, setup-finish, setup-indexers (`pnpm docs:shots`).
- No owner test needed.

### 2026-12-24 — An incomplete backup says so (Claude Code on oni)
- Branch `backup-missing` (on top of `bad-disk`), not pushed (D-133).
- Fixed: a download and an automatic backup without an app's own backup looked complete; now Settings →
  Backups names the apps and what helps. A restore of a backup without an app reset the owner's settings in
  that app. The restore ended with "Your setup is back" although an app's history was missing. With automatic
  backups off, the page still promised a next one. The note for a failed app restore blamed the backup.
- Known, not fixed: "keep the newest N" also counts incomplete backups, so they can push out complete ones.
- Not checked: the real Jellyfin with little free space; umbrelOS.
- No owner test needed.

### 2026-12-24 — Full, read-only and damaged disk (Claude Code on oni)
- Branch `bad-disk`, not pushed. Tested the built server on real small ext4 disks (loop mounts), full and
  read-only, before and after the fixes (D-132).
- Fixed: no message for a read-only disk and only "almost full" for a full one; a failed automatic backup was
  visible nowhere; a good backup was called damaged; a save or restore could keep half of a change; temporary
  files with secrets stayed after a power cut; the wrong Cleanuparr hint ("restart EasyArr").
- Known, not fixed: init on a full disk stops the whole app if it must write (the reason is only in the Docker
  log). An uploaded backup that is never restored stays in the state folder until the next upload
  (fixed on `slow-start`).
  With less than 5 GiB free, Jellyfin 12.4 refuses its own backup (HTTP 500). The EasyArr backup is then made
  without it, and the owner sees that only when they restore.
- Not checked: a real broken disk, umbrelOS on a full disk, a real loss of power.
- No owner test needed.

### 2026-12-23 — Leftovers of the setup wizard and the pages (Claude Code on the MacBook)
- Branch `wizard-leftovers`, not pushed. Used the wizard and every page with the e2e fakes in Chromium:
  keyboard only, slow network, failed loads and saves, 360 px, text at 200 %, German browser, reload in a step.
- Fixed: a red field stays red after the correction; no advice when the connection drops before a restore
  starts; lost keyboard focus and lost early clicks (D-131); the same tab title everywhere; link names
  without their visible text; pages that scroll sideways with large text; Repair counted a repeated key
  write as a change; the text for an existing Jellyfin name; an old Usenet test result next to new values;
  "no search sites" when the question to Prowlarr failed.
- Known, not fixed: with doubled text a button label of two lines overlaps itself (fixed height in the Umbrel
  button). A click on the active half of Simple/Advanced switches to the other half (Umbrel's control).
- Not checked: Firefox, WebKit, a real phone, a real screen reader, the real services.
- No owner test needed.

### 2026-12-23 — Update from v0.1.0 (Claude Code on oni)
- v0.1.0 with its released images, set up to Finish twice (Usenet only; Usenet and torrents), with
  requests, changed settings, a family account and backups. Then new images and the new compose file on
  the same data, as umbrelOS does it. Test lab with a local VPN, news server and indexer.
- Kept: accounts, passwords, API keys, libraries, watched state, requests, own settings, search sites, VPN,
  backups, languages. The first start changes nothing, except: Bazarr's subtitle languages now follow a
  later language change in the wizard (D-107).
- No fault found: normal run, Repair, restart, new requests up to the import, restore of a v0.1.0 backup on
  the updated install and on a new install, 7 power cuts (`docker kill`) in the first start, back to v0.1.0
  and forward again.
- Fixed: Repair could give a search site the address of another site (D-129). A restore reset the owner's
  settings in qBittorrent and Cleanuparr (D-130).
- Known, not fixed: a restore on a new install resets changed scores in the "EasyArr (…)" quality profiles,
  because the first sync writes the guide's values (D-048). v0.1.0 does the same. Now in the backup guide.
- Not checked: the real umbrelOS updater, a real loss of power (disk cache), real VPN, indexers and news
  servers, arm64.
- No owner test needed.

### 2026-12-23 — The whole product against the real services (Claude Code on oni)
- `dev/stack.sh` with the real images and a local test lab (WireGuard server, news server, indexer, one
  public-domain film). No owner accounts, no real indexers.
- Fixed: SABnzbd's own `tv` and `movies` categories had no folder. A missing quality profile was
  "something unexpected". Repair gave the other apps an old API key after a reset (D-126). Jellyfin did
  not show the first film of an empty library (D-127). Seerr refused a session that was used too early (D-128).
- D-123 and D-124 hold against the real apps: both files destroyed, no backup, setup again → the changes
  made by hand stay, also after Repair, and the Cleanuparr key comes back.
- No fault found: setup with and without a VPN, second run (0 changes), Repair, restart, automatic backup,
  restore into a fresh stack, damaged files, password change, family account, diagnostics, time zone.
- Known, not fixed: installs from v0.1.0 keep the two SABnzbd categories without a folder. In an existing
  install, a library that is still empty needs one library scan after its first film.
- Not checked: a real VPN provider, real indexers and news servers, arm64, a wrong system clock.
- No owner test needed.

### 2026-12-23 — The web pages on a phone, by keyboard and with a screen reader (Claude Code on oni)
- Walked every setup step and page with the e2e fakes in Chromium, Firefox and WebKit (360 and 390 px,
  zoom 200 %). Fixed: a lost connection during a restore or repair, focus on the first wrong field, the
  step after "Do this later", cut names, silent progress and results, the jump after picking a VPN
  provider, invisible keyboard focus, grey and red text below WCAG AA.
- Open, small: a Usenet field stays red after it is corrected, until Next; `document.title` is the same
  on every page; at 180 CSS px (360 px at zoom 200 %) some settings pages scroll sideways.
- Owner decision: white text on the brand purple has 4.3:1 (WCAG AA wants 4.5:1).
- Not checked: a real screen reader, a real phone, a real Umbrel.

### 2026-12-23 — Damaged state files, leftovers (Claude Code on the MacBook)
- Settings from a newer EasyArr: every page says that the update is needed, and nothing is written (D-121).
- A missing or damaged `vpn.env` is written again at start (D-122). The kill switch is unchanged.
- The Cleanuparr key comes back after its password was lost (D-123).
- After a loss without a backup, the user's changes in the apps stay (D-124).
- The home screen names Usenet entries whose password is missing.
- The backup is found when Gluetun's key file is damaged too (D-125).
- Open: `*.broken` files with secrets are never removed (owner decision).

### 2026-12-23 — Damaged state files (Claude Code on the MacBook)
- A damaged or missing `state.json` or `secrets.json` no longer stops EasyArr. It comes back from the
  newest automatic backup, or the setup asks again. The damaged file is kept (D-120).
- Init makes both files readable for the dashboard again if their permissions are wrong.
- A full disk is named as the reason when saving fails. The old file stays whole (tried on a full volume).
- Known, not fixed: a file from a newer EasyArr still stops the start without a message in the browser.
  A damaged `vpn.env` needs a new save in Settings → VPN. Without a backup, Cleanuparr's password is lost
  and its setup step keeps failing.
- No owner test needed.

### 2026-12-23 — Leftovers 3: cut-off config files, backups, redaction, service errors (Claude Code on oni)
- A cut-off `qBittorrent.conf` or `sabnzbd.ini` is found and repaired; the damaged file is kept (D-118).
- Automatic and uploaded backup files are flushed to the disk, like `state.json`.
- The redactor masks secrets in the settings lists of Sonarr, Radarr, Lidarr and Prowlarr (D-119).
- A late Recyclarr result of an earlier sync no longer counts for a newer request.
- A connection that drops or times out in the middle of an answer gives "not answering" or "busy", not
  "unexpected".
- Usenet "Test" buttons: a slow or failing SABnzbd/Prowlarr shows a result, not an HTTP 500.
- A FlareSolverr proxy that an interrupted run left without its tag (so Prowlarr never used it) is
  finished by the next run.
- A Jellyfin restore that never starts counts as failed; EasyArr then sets Jellyfin up from its own state.
- Known, not fixed: an install where an earlier version already took over the proxy without its tag keeps
  it so. EasyArr cannot tell this from a tag that the user removed.
- No owner test needed.

### 2026-12-23 — Leftovers: redaction, keyboard focus, damaged config files (Claude Code on oni)
- Redaction: tracker keys in links (`auth=`, `api=`, `pid=`, `tp=`, 8 or more characters, not Synology's
  `api=SYNO.…`), quoted secrets in cut-off lines, and secrets in JSON inside a JSON string are masked now.
  A long run of `a.a.a.` or `a-a-a-` no longer blocks the redactor (100,000 characters: 14 s → 0.1 s).
- After a dialog closes, the keyboard focus goes back to the button that opened it (7 dialogs).
- Wizard step 7 no longer says "on the left": on a phone the guide is below.
- A config file that a power loss left empty or cut off no longer stops EasyArr from starting (D-117).
- Known, not fixed: a cut-off `qBittorrent.conf` or `sabnzbd.ini` is not found; backup files are written
  without a flush.
- No owner test needed.

### 2026-12-23 — Redaction: the formats that were still readable (Claude Code on the Mac)
- Logs, diagnostics and the AI prompt now also mask RSS keys (`r=`, `rsskey=`), `authkey=`, tracker keys
  next to `/announce`, session ids (`sid=`), "API Key: …" and ntfy topics (D-116). Line shapes come from the
  source of SABnzbd, qBittorrent, Servarr, Bazarr and Apprise.
- After a password change, the old password stays masked in older log lines until EasyArr restarts.
- A line of 60 KB without spaces blocked the redactor for 4 s (the e-mail pattern); now a few ms.
- No owner test needed.

### 2026-12-23 — v1.1: Settings → Search sites (#2) (Claude Code on the MacBook)
- New section (D-113): every site in Prowlarr with its state (working, paused, failing, off), add with
  wizard step 7's own guide, remove after a question. `GET /api/prowlarr/indexers` also returns the
  list; new `DELETE /api/prowlarr/indexers/:id`.
- **Fixed on the way:** Settings → Backups → Delete never worked in the browser. The JSON-only guard
  (D-038) answered 415 to a DELETE without a body.
- Driven in Chromium against a real Prowlarr 2.7.0 in a throwaway container: all states, keyboard only,
  320/390/1366 px, Prowlarr down, no sites, Usenet only, a site added in Prowlarr while the page is
  open. Error times were set by hand in that container's database. Sonarr/Radarr/Lidarr were not part
  of it: that Prowlarr removes the site there too comes from its source.
- Not tested on the owner's Umbrel or with a screen reader.
- Owner test:
  1. Settings → Search sites shows the same sites as Prowlarr.
  2. Press Open Prowlarr and add a site. It appears in EasyArr within about 10 seconds.
  3. Remove it in EasyArr. It is gone from Prowlarr and, within a minute, from Sonarr.
  4. Switch a site off in Prowlarr. EasyArr shows it as Off and leaves it alone.
  5. Settings → Backups: delete an old backup. It disappears from the list.

### 2026-12-23 — v1.1: time zone in Umbrel's app settings (#8) (Claude Code on the Mac)
- `TZ` in `umbrel-app.yml` for every service except `vpn` (D-114). A unit test compares the list with
  the compose file. Log times of Bazarr and Cleanuparr are right in any zone. FAQ entry added.
- All 14 services ran in throwaway containers with `Europe/Berlin`, `Berlin` (invalid) and an empty
  value: all healthy, the last two on UTC. #10 is recorded as v2 (D-115).
- Release: pin a dashboard build with this change before the next store sync.
- Not tested on a real Umbrel.
- Owner test (after the release):
  1. Right-click EasyArr → Settings → Advanced → Environment variables: `TZ` is listed.
  2. Enter `Europe/Berlin` and apply. EasyArr restarts and the VPN connects again.
  3. The log viewer shows Bazarr's newest lines with the right time.
  4. Empty the field and apply: everything still works.

### 2026-12-23 — v1.1: change the password in Settings → Account (#1) (Claude Code on oni)
- New form and `POST /api/account/password` (D-112): Jellyfin, EasyArr and the request page, with the
  result of each. A stop half way is finished by the same form or by the next wiring run.
- Run against the pinned Jellyfin 12.4 and Seerr v3.5.1 images in throwaway containers: normal change,
  wrong current password, Seerr down + retry, lost answer, Jellyfin down, bad API key.
- Not tested on the owner's Umbrel.
- Owner test:
  1. Settings → Account: type a wrong current password. It is refused and nothing changes.
  2. Change the password. All three lines say it worked; the TV and phone apps ask for it again.
  3. Sign in to the request page in a private window with the new password.
  4. Settings → Advanced → Repair connections: everything stays green.

### 2026-12-23 — VPN connects slowly (#12) and a review of PR #19 (Claude Code on oni)
- **#12 (D-111):** umbrelOS's `timeout:2` cut Gluetun's startup check to 4 s, less than WireGuard's
  5 s repeat. The wrapper now drops that option. Reproduced and checked with a local WireGuard server;
  not checked on a real Umbrel, and why the first packets got no answer there is still open.
- If it happens again, run this in the VPN container during the loop: `wg show` (handshake, transfer)
  and a capture of UDP port 51820 on `eth0`. They show if the first packet leaves, if an answer comes
  back, and if the repeat after 5 s is answered.
- **Redaction:** a quoted password with a space, comma, `&` or `;` was masked only up to that
  character, and names like `plexToken` or `authPass` not at all. Both are masked now.
- Local branch only: no CI run, no pushed image. The VPN image needs a new pin in `umbrel/`.
- Owner test: after the update, restart EasyArr. The VPN is connected within about a minute.

### 2026-12-22 — v1.1: logs for Bazarr, Jellyseerr and Cleanuparr (#6) (Claude Code on oni)
- Advanced → Logs and the diagnostics zip include the three apps (D-109). Redaction also covers
  notification addresses and targets, user names in sentences and host names without a port.
- Checked against the pinned images with made-up secrets; log APIs in `docs/dev/research/`.
- Local branch only. `dev/stack.sh` now expects the three logs and was not run; the first CI run is
  the real test.
- Owner test: open Advanced → Logs and look at the three new entries. Download the diagnostics and
  look for names or keys.

### 2026-12-22 — v1.1: Usenet cleanup (#5), language change (#7), smaller pages (#4) (Claude Code on oni)
- **#5 (D-106):** Usenet servers and indexers removed or replaced in the wizard are removed from
  SABnzbd/Prowlarr on the next run, if EasyArr created them and they are unchanged. Checked against
  SABnzbd 5.1.3 and Prowlarr 2.7.0 containers.
- **#7 (D-107):** a language change now also reaches Bazarr's profile and the metadata language of
  Jellyfin's libraries; values changed by hand stay. Checked against Bazarr 1.6.2 and Jellyfin 12.4.
- **#4 (D-108):** JS per first screen, raw: wizard 1067 → 808 kB, dashboard 858, settings 828,
  help 652. In throttled Chromium, settings and help show about 0.5 s sooner; wizard and dashboard
  are unchanged within noise.
- A separate review of #5 and #7 found 8 points. The code fixes have tests; the remaining limits are
  written down in D-106, D-107 and SPEC §10.2.
- Verified facts: Bazarr's `languages-profiles` replaces the whole list, and a deleted profile is
  cleared from its titles. Jellyfin's `POST /Library/VirtualFolders/LibraryOptions` replaces all
  options of the library.
- Local branch only: no CI run, no image, not tested on the owner's Umbrel.
- Owner test:
  1. Add a second Usenet server and indexer, then Finish. Remove both, then Finish. They are gone
     from SABnzbd, Prowlarr and Sonarr/Radarr/Lidarr.
  2. Repeat, but change the priority in the app first. They stay, with a note.
  3. Change the languages in Settings → Libraries & quality. Check Bazarr → Settings → Languages and
     each Jellyfin library's language and country.
  4. Change one library by hand, then change the languages again. This library stays.
  5. Keep an EasyArr tab open during the next app update, then open Settings or Help in it. You see
     the page or a reload message, never a blank page.

### 2026-12-22 — Error alerts for screen readers (#15) (Claude Code on oni)
- **Fixed (#15):** the vendored `ErrorAlert` has `role="alert"` (marked in PROVENANCE.md), so every
  caller is covered. Two places would have read an error twice and changed too: the VPN test result
  left its `aria-live` box, and in "Needs your attention" only the header is the alert now.
- Checked in Chromium's accessibility tree (alert after load, assertive, not nested). Not checked
  with a real screen reader.
- **Wrong WireGuard key (#14, D-110):** after 30 s the wizard hints that the key may be wrong and
  takes a new key at once. The error itself still comes at 90 s.

### 2026-12-22 — v1.1 fixes: backup after a restore (#16), request retry (#13) (Claude Code on oni)
- #16: a restore onto an install without its own backup schedule took `lastAuto` from the file, so a
  backup started minutes later. The restore now takes the file's schedule, counts the restore day as
  done, and the first automatic backup comes the next day.
- #13: a Seerr request that failed on a network error is sent again once by itself (D-105). Checked
  with the pinned Seerr/Radarr/Sonarr images in throwaway containers with broken DNS.
- Not released, not tested on the owner's Umbrel yet.

### 2026-12-12 — Review of the D-104 fixes (Claude Code on oni)
- Read all 41 changed files of `58826ae..00902fd`. One regression: the new `.ovpn` tokenizer split
  tokens only on space/tab, but OpenVPN splits on NUL and C `isspace()`. `up\v/bin/sh` or `\fup …`
  slipped past D-103 (the old regex used `\s`). The sol-loop review (GPT Luna + Claude Sonnet, 3
  rounds) found two more gaps: NUL after the name, and a closing quote that must end the token
  (`"up"/bin/sh`). All fixed in `vpn/ovpn.ts` with tests (PR fix/ovpn-isspace). Ships with the next release.
- Nits left as they are: `vpn-setup.tsx` doesn't encode the anchor (doc anchors are slugs);
  `encodeURIComponent` in `redact.ts` throws on a lone surrogate (not reachable from typed input).

- Continued the 2026-12-11 run: `d523f18` had `CI` + `Umbrel app` green. `STORE_PUSH_TOKEN` is not
  set, so `scripts/sync-store.sh` synced the store by hand (58bf615), then tag `v0.1.0` was pushed.
- `Release` run 49036231201 green; GitHub release https://github.com/w1kyu/easyarr/releases/tag/v0.1.0.
- **Owner:** update the Umbrel to 0.1.0 and run `docs/dev/release-checklist.md` on it; add
  `STORE_PUSH_TOKEN`; install the Renovate app; announce when happy.

### 2026-12-11 — Pre-v0.1.0 full codebase review & fixes (D-104) (Antigravity on oni)
Full audit of `vpn/`, `dashboard/{shared,server,web}/`, `umbrel/`, `scripts/`, `.github/`, and `docs/`. Fixed 14 verified findings with regression tests:
- **Security (D-104):**
  - `vpn/ovpn.ts`: OpenVPN-compatible first-token parser (closes quoted/escaped directive bypass of D-103 such as `"up"` / `'script-security'` / `\up`) and expanded blocklist (`tls-crypt-v2-verify`, `config`, `management*`, `log`, `log-append`, `status`, `writepid`).
  - `vpn/rootfs/easyarr/firewall.sh` + `lib.sh`: fail-closed double-buffered allowlist swap (`EASYARR_IN_A` / `EASYARR_IN_B`, closes rebuild open window from 2026-12-08 audit); `set -f` (`noglob`) in `export_vpn_env`.
  - `backup/format.ts`: 1 GiB `maxOutputLength` on `gunzipSync`, power-of-two `N`, 256 MiB combined scrypt cap, decoded `salt`/`iv` length validation (prevents gzip bomb / scrypt OOM / 500 crashes).
  - `backup/service.ts` + `state/index.ts`: `inspect()` loads temporary backup stores with `{ notify: false }` so inspecting another backup never clobbers the live process secret redactor.
  - `shared/redact.ts`, `support/{known,diagnostics}.ts`, `status/service.ts`, `vpn/service.ts`: redact URL-encoded secrets (`encodeURIComponent`), include ephemeral `registerSecrets()` values in diagnostics/log views (`knownWithExtras`), redact `error` before truncating in `aiPrompt`, and redact `diagnosis.line` in VPN status.
  - `proxy/routes.ts` + `status/routes.ts`: fix query slicing on percent-encoded bare-prefix redirects, add `Sec-Fetch-Site: cross-site` guard, sandbox `/api/media/:id/image` via `Content-Security-Policy: default-src 'none'; sandbox`.
- **Bugs & reliability:**
  - `web/src/lib/api.ts`: normalize streamed SSE `{"error":"..."}` events in `runWiring` (matching `runRestore`).
  - `backup/service.ts` + `fs-util.ts`: gate `saveUpload()` via `refuseWhileBusy()` (closes open 2026-12-08 audit item), atomic temp+rename upload write, and `.tmp` cleanup on write failures.
  - `vpn/rootfs/easyarr/{wrapper.sh,lib.sh}`: preserve `since` (`$STARTED_AT`) when resetting `CRASHES=0` after 300 s stability (closes open 2026-12-08 audit item); keep `0640`/`1000:1000` on rotated `gluetun.log.1`.
  - `wiring/{steps,routes}.ts`: only mark `cleanuparr.seeker` applied once Sonarr/Radarr instances exist (Music-only → Movies later); guard rollback in `repairSeerrJellyfin`; guard `res.writableEnded` on SSE error writes.
  - `init/{bazarr,servarr}-config.ts`, `web/src/features/{docs/docs.ts,vpn/vpn-setup.tsx}`, `server.ts`, `vpn/allowlist.ts`, `status/{stuck,recheck}.ts`, `.github/workflows/release.yml`: resilient YAML section handling & XML entity decoding, safe `decodeURIComponent` for doc anchors, working side-by-side VPN guide links, double-SIGTERM guard, bounded in-memory maps, single-line `releaseNotes:` parsing.
- **Verification:** `pnpm lint`, `pnpm typecheck`, 442 unit tests (49 files), `pnpm build`, `node scripts/gen-vpn-servers.mjs --check`, and 29 VPN wrapper shell tests all green. (Playwright Chromium not cached on `oni`; CI runs `test:e2e`.)
- **Deferred to v1.1 (structural):** `wiring/steps.ts` (~1200 LOC, split by domain); web bundle split (issue #4).
- **Next for v0.1.0:** push code → wait for `CI`, `Image`, and `VPN image` green → pin both `easyarr` and `easyarr-vpn` in `docker-compose.yml` + bump `umbrel-app.yml` to `0.1.0` (remove `⚠️ PREVIEW` banner) → push → wait for `Umbrel app` green (both arches + leak test + upgrade test) → owner `STORE_PUSH_TOKEN` / Renovate (or `scripts/sync-store.sh`) → tag `v0.1.0`.

### 2026-12-10 — v0.0.24: .ovpn script lines (D-103) + Jellyfin images (D-102) (Claude Code on oni)
- Owner decisions: strip script lines from custom `.ovpn` files (audit B8); release as v0.0.24
  first, v0.1.0 after the owner's setup steps; turn on private vulnerability reporting (done with
  `gh api`, now `enabled: true`).
- **D-103:** `vpn/ovpn.ts` removes `script-security`, `up`, `down`, `route-up`, `plugin` and the
  other program-running directives on save; init cleans a file saved before and writes `reload`.
  Checked: Gluetun v3.41.3 keeps these lines itself (`modifyConfig`). Hint text + `docs/vpn/custom.md`
  updated. Unit tests 435 green.
- Released **v0.0.24**: code 9a4c247 (CI + Image green), pin `sha-9a4c247` (index digest
  `sha256:a5eb654…`), release commit 9147200. CI + `Umbrel app` 48588707737 green (linter, stack +
  kill switch amd64 + arm64 with `LEAK TEST PASSED`, update from v0.0.23). Fresh clone + frozen
  install, lint, typecheck, tests, build green. Store synced by hand (umbrel-app-store 7bb680a);
  `Release` 48591947187 green, pre-release v0.0.24.
- Owner's Umbrel updated 0.0.23 → 0.0.24 through the Umbrel MCP: state ready, init + dashboard on
  `sha-9a4c247`; Cleanuparr sees Sonarr/Radarr/Lidarr healthy through the VPN namespace 5 min after
  start; Jellyfin answers on 39096.
- Not checked on the device: dashboard logs (the MCP log tail holds only the newest 500 lines of
  all containers) and an SSH check. oni's SSH key isn't authorized on the Umbrel yet (only the
  MacBook's was); owner: add `~/.ssh/id_ed25519.pub` from oni to `umbrel@umbrel.local`.
- Owner test: restore a backup onto a fresh install → posters come back by themselves (D-102).
  Custom OpenVPN only if you use it: a file with `up /etc/openvpn/update-resolv-conf` connects.
- Owner still to do before v0.1.0: `STORE_PUSH_TOKEN`, Renovate app; delete
  `easyarr-safety-20261208.tgz` when happy.

### 2026-12-09 (evening) — Blank Jellyfin posters after a restore (D-102) (Claude Code on the Mac)
- Owner report: Jellyfin shows blank posters for 40 of 42 movies. Cause: the 2026-12-08 restore
  brought back Jellyfin's database without images (D-070, `Metadata:false`); the database still
  listed the old files, so Jellyfin logged `Could not find file …/poster.jpg` and never fetched
  them again. Movies added after the restore were fine.
- Fixed on the owner's Umbrel by hand: "Search for missing metadata" on Movies, Shows and Music
  through the API (SSH, EasyArr's Jellyfin key). Afterwards 0 of 42 movies, 4 shows, 12 seasons,
  183 episodes without a working image.
- Code (D-102): after a Jellyfin restore EasyArr signs in again and starts that refresh on every
  library (best effort). The fake Jellyfin now drops sign-in tokens on a restore, like the real one.
  Unit tests 431 green, typecheck green. Ships with the next release (needs the image pin cycle).
- Owner test after the next release: restore a backup onto a fresh install; posters come back
  within a few minutes without doing anything in Jellyfin.
### 2026-12-09 — v0.0.23 released; v0.0.8 owner test + D-097 passed on the real Umbrel (Claude Code on the Mac)
- Released **v0.0.23** (D-094 – D-101 + the 2026-12-08 fixes): pin `sha-19a5983` (index digest
  `sha256:f160984…`), release commit 9770a9f. CI 48309516568 + `Umbrel app` 48309516415 green
  (linter, stack + kill switch amd64 + arm64, update from v0.0.22). Fresh clone + frozen install,
  lint, typecheck, 431 unit tests, build green. Store synced by hand (umbrel-app-store b2d0c76,
  `STORE_PUSH_TOKEN` still missing); `Release` 48312313996 green (skipped the sync, tagged images,
  pre-release v0.0.23).
- Owner's Umbrel updated 0.0.22 → 0.0.23 through the Umbrel MCP (`update_app`); state ready, both
  EasyArr images `sha-19a5983`. No sudo this time (the secret card was not available): tests ran as
  the `umbrel` user over SSH against the dashboard's Docker IP (the host reaches it from the Umbrel
  gateway 10.21.0.1, a trusted client), Playwright through an SSH tunnel, and the Umbrel MCP.
- **v0.0.8 owner test (phase 06), all on v0.0.23 — pass:**
  - Wiring on start (D-056): `startup wiring finished attempt=1 ok=true changes=2` 84 s after the
    update (the 2 changes: Bazarr's new D-100 keys).
  - Step 7 in the real wizard UI: a search site added in Prowlarr (The Pirate Bay, temporary) shows
    as "Prowlarr has 14 search sites" after 10 s without pressing anything; removed again (13
    again, nothing left in Sonarr/Radarr/Lidarr).
  - Steps 8 → 9: "Connect everything" with the real services and the real Proton VPN: all 15
    steps done, `lastRun` ok, 0 changes, tour + dashboard; wizard complete again.
  - Step 6 (Usenet) Test buttons against real servers (the owner has no Usenet account): Eweka
    with a wrong login → `auth` "502 Authentication Failed"; an unknown host → `unreachable`;
    NZBgeek with a wrong key → `auth` "Invalid API Key". Usenet and Both first runs: CI e2e
    `first-run-{torrents,usenet,both}` green on the release commit (42 passed).
  - LQ last resort (D-055): Radarr "EasyArr (Balanced)" has the "Bluray/WEB 1080p" group, LQ and
    LQ (Release Title) −10, minimum −20. The test request got only a YTS (LQ) release and grabbed it.
  - Cleanuparr (D-057): Queue Cleaner on (5 min, metadata/errored 3 strikes), stall rule
    "EasyArr – stalled downloads" (6 strikes, public), proactive search on for Sonarr + Radarr.
    It cleaned up for real on 2026-12-08 03:20 (The General, 3 metadata strikes → removed).
  - Legal request (Charade, 1963, public domain) through Jellyseerr: grabbed in 19 s, downloaded
    by qBittorrent on the VPN's forwarded port (56724, Proton, Germany) at ~8 MB/s, imported as
    `Charade (1963) Bluray-1080p.mp4` (hardlink, link count 2), in Jellyfin with a poster ~90 s
    later, stream HTTP 206.
- **D-097 on the real device:** from an untrusted address (the host's LAN IP as source) v0.0.22
  answered `/%61pi/status` with 200 + data; v0.0.23 answers 403 for `/api/…`, `/%61pi/…`,
  `//api/…`, `/./api/…`, `/x/../api/…`, `/api//…`, `/%61pi/backup/files/<real backup>`,
  `/%61pps/sonarr/`, `//apps/sonarr/`; `/api%2Fbackup%2Ffiles%2F…` → 404. `/%41PI/…`, `/API/…`,
  `/%2561pi/…`, `/api%2Fstatus`, `/apps%2Fsonarr/` return the public web app shell (same bytes as
  `/`), no data. The trusted gateway still gets 200.
- No test failed, so no fixes. The test movie Charade stays in the library (legal, 1.9 GB).
- Owner still to do: `STORE_PUSH_TOKEN`, Renovate app, private vulnerability reporting, the `.ovpn`
  decision (Known issues), delete `easyarr-safety-20261208.tgz` when happy; then tag v0.1.0.

### 2026-12-08 (late) — Audit fixes D-097 – D-101 (Claude Code on the Mac)
An audit of `main` (17fb844) found 8 bugs (B1–B8). Fixed on the local branch `fixes/2026-12-08`,
one commit each, every fix with a test that fails without it:
- **B1, critical (D-097):** the trusted-client guard tested the raw URL; `/%61pi/…` from any app on
  `umbrel_main_network` downloaded automatic backups and reached the service UIs. Now the guard
  decides on the matched route. Matrix test of encoded spellings, also over a real socket.
- **B2 (D-098):** one `ActivityGate` for wiring, backup and restore. During a restore, Repair and
  "Run the setup again" answer 409 `restore_running`, and the startup retry waits.
- **B3 (D-099):** a Seerr relink that stopped after the login (empty Jellyfin address) is finished
  by every wiring run, "Repair connections" too.
- **B4 (D-100):** Bazarr connects Sonarr/Radarr for a library switched on later and creates the
  subtitle profile when languages are added later.
- **B5 (D-101):** a failed or timed-out Recyclarr sync runs again on the next wiring run.
- **B6:** a bad `state.json`/`secrets.json` no longer crashes the process from the re-search and
  stuck-download timers (unhandled rejection); they log and try again.
- **B7:** a Usenet entry id `constructor` read `Object.prototype` (wizard 500, function sent as the
  password); lookups use `Object.hasOwn` now.
- **Not done:** B8 (custom `.ovpn` directives) needs an owner decision, see Known issues. Audit small
  items still open: VPN status `since` reset in `wrapper.sh`, the short open window while
  `firewall.sh` rebuilds the inbound allowlist, `saveUpload` not gated during a restore. The
  "auto backup skipped for the day after a 409" item is mostly covered by D-098 (`due()` waits).
- Next: owner review of the branch → push, CI, release v0.0.23.

### 2026-12-08 (night) — Owner tests run by the agent on the owner's Umbrel → 3 restore fixes (Claude Code on the Mac)
The owner asked for **all** open owner tests. The agent ran them on the real Umbrel (SSH + sudo
from a one-time secret file, Playwright through an SSH tunnel to the dashboard, Umbrel MCP),
including the full `docs/dev/release-checklist.md` with uninstall/reinstall. Results:
- **Pass (v0.0.22, finished install):** clean file names (Radarr + Sonarr), hardlink (link count 2),
  Bazarr English subtitle, Jellyfin poster + stream (HTTP 206); Settings → VPN test with IP + port;
  key masking in the VPN log (`[REDACTED:key]`); posters right after a restart; port forwarding
  back 16–40 s after each restart, qBittorrent follows the new port; restore of an encrypted
  backup onto the finished install (171 s, all Done, Seerr admin, Radarr search, no 401);
  encrypted download + wrong-password message; automatic backup at the set local time, local-time
  file name, rotation keeps 7; Jellyfin login hint + sign-in; "Sign in to both as …"; wrong VPN key
  → plain error, kill switch held (download stalled, resumed ~1 min after the right key); server
  country change (Germany → Netherlands → Germany) + home chip; Libraries & quality change runs
  the checklist; Simple/Advanced survives reload; every app tile opens; help search
  "port forwarding"; "What's this?" opens the help panel at the section; guide images load;
  "Get help with AI" text and diagnostics zip clean (only `w1kyu` hit = repo URL); AI dialog fits
  a phone and Copy works on plain HTTP; Radarr profiles have no LQ groups; single episodes grabbed
  without a season pack.
- **Pass (release checklist, fresh install 0.0.21 → update 0.0.22 → uninstall/reinstall 0.0.22):**
  system check; weak password refused; full wizard with the real Proton key (wiring 44 s, all
  Done); umbrelOS shows the update and it completes; account, VPN, secrets, Sonarr tag, deleted
  Radarr client, Jellyfin played mark all kept; "Run the setup again" = 0 changes (deleted client
  stays deleted), "Repair connections" brings it back; uninstall keeps Home (media, downloads,
  7 backups); reinstall opens at Welcome with "Restore from backup"; restore of the newest
  automatic backup brings back account, VPN (no retyping), Sonarr/Radarr/Lidarr/Prowlarr/Jellyfin
  with history; Jellyfin streams; a new Seerr request reaches Radarr and downloads.
- **Fixed (docs, c612d6f):** help search ranked the PIA guide above the general VPN guide; two
  wrong sentences in getting-started (what Settings can change, backup link).
- **Fixed (D-094, 4f86022):** automatic backups ran at the time in UTC until someone saved
  Settings → Backups; the home screen now saves the browser's time zone once.
- **Fixed (9aaa039):** uploading an **unencrypted** backup (e.g. a downloaded automatic one) showed
  a password prompt with a disabled button, so it could not be restored by upload (since phase 08;
  e2e only covered encrypted files). The upload now opens it right away.
- **Fixed (D-095, f8e4156):** restore onto a fresh install: "Connections between the apps" failed.
  The VPN step came after it, so the forced Prowlarr sync ran behind the closed kill switch;
  every indexer write timed out and Radarr kept the backup's Prowlarr key (401). Now VPN first.
- **Fixed (D-096, 5c995a5):** "Repair connections" (where the restore result points) now also
  forces Prowlarr's sync, so it heals that 401.
- **Filed:** [#12](https://github.com/w1kyu/easyarr/issues/12) VPN needed 8 min / 104 Gluetun
  restarts after the update (host internet fine; cause unknown),
  [#13](https://github.com/w1kyu/easyarr/issues/13) auto-retry Seerr requests after a short DNS
  error, [#14](https://github.com/w1kyu/easyarr/issues/14) wrong-key error takes ~90 s,
  [#15](https://github.com/w1kyu/easyarr/issues/15) error alerts lack `role="alert"`,
  [#16](https://github.com/w1kyu/easyarr/issues/16) restore onto a fresh install can start an
  automatic backup at once.
- **Owner's Umbrel now:** v0.0.22, reinstalled and restored from the 03:20 automatic backup
  (Radarr indexers fixed by hand with the D-096 sync). qBittorrent's torrent list (not in backups)
  was copied back from a safety archive: all 9 torrents back with progress. Backup schedule back
  to 04:00 Europe/Berlin. Safety archive `easyarr-safety-20261208.tgz` (881 MB) is in the umbrel
  user's home folder; delete it once happy. Seerr's request history is empty after the reinstall
  (documented: past requests aren't kept). Test request: "The General" (1926, public domain).
- Next: release v0.0.23 (D-094–D-096 + docs) after the owner approves; then owner setup steps
  (`STORE_PUSH_TOKEN`, Renovate, private vulnerability reporting) → tag v0.1.0. The older phase
  checklists below are covered by this run; their boxes stay as written history.

### 2026-12-08 — Phase 11: ideas → GitHub issues, read-only v0.0.22 checks (Claude Code on the Mac)
- Repo green at start (lint, typecheck, 357 unit tests, build). The scheduled `Links` run of
  2026-12-07 failed with `startup_failure` (0 s, unchanged workflow); a manual re-run passed
  (182 links, 0 errors) → one-off on GitHub's side, nothing changed.
- Phase 11 "Done when": "Ideas / later" + open code gaps from Known issues filed as GitHub issues
  #1–#11 with milestones `v1.1` and `v2`. Known issues cleaned: removed five entries that phases
  05–07 fixed (Settings → VPN, Settings/Repair, configs + sub-paths seeded, live tiles, account in
  Jellyfin/Seerr; checked in the code).
- Owner's Umbrel (read-only, SSH + MCP): v0.0.22 runs (updated ~2026-12-07 23:47).
  - Pass: Sonarr renames since the update (6 new episodes, e.g. `Loki - S01E02 - The Variant
    WEBDL-1080p.mkv`; before the update: release names). Radarr: no new movie yet.
  - Port forwarding got port 42529 16 s after the restart, so the reconnect path (D-088) wasn't needed.
  - Backups of the earlier install are still there; the first nightly backup after the update is
    due at ~04:00 on 2026-12-08.
- Still waiting on the owner: v0.0.22 test list below (2026-12-07), `STORE_PUSH_TOKEN` secret (not
  set), Renovate app (no PRs yet), private vulnerability reporting (off), name decision + Umbrel
  email, then the release checklist on a fresh install → tag v0.1.0.
- Seerr music: `music` branch 1 ahead / 201 behind `develop`; v3.5.2 still the latest release.

### 2026-12-07 — v0.0.22: the 10 bugs from the 2026-11-27 owner test (Claude Code on the Mac)
- Fixed all ten bugs from the owner test run (list in the 2026-11-27 afternoon entry):
  1. Restore onto a finished install: Seerr gets a working Jellyfin key and its admin is linked to
     the restored Jellyfin user again (D-090). Side effect: Seerr's scheduled jobs run twice until
     Seerr restarts (only once, after such a restore).
  2. After a restore, Prowlarr runs a forced `ApplicationIndexerSync`, so Sonarr/Radarr/Lidarr get
     Prowlarr's current key (D-091).
  3. A slow Jellyfin on Finish is "busy", not "still starting"; new libraries get 5 minutes.
  4. First automatic backup the day after install; rotation never deletes an earlier install's
     backups; a restore keeps the device's install date (D-089).
  5. Port forwarding without a port 3 min after connect → EasyArr reconnects (3× max, then 6 h
     pause) (D-088).
  6. Settings → VPN tests the VPN again on open and keeps the port-forwarding state; no wizard text.
  7. Jellyfin posters: a missing answer is asked again after 5 s instead of cached for 60 s.
  8. Gluetun's half-masked keys (`abc...xyz=`) are masked fully in logs and diagnostics.
  9. Sonarr/Radarr/Lidarr rename files, turned on once (D-087).
  10. Not fixable in EasyArr: Seerr stores one address per app and runs on its own port. Documented
      in troubleshooting ("Open in Sonarr" in Jellyseerr doesn't open).
- Stack test: `backuptest` now also restores onto a second, finished install (other username) and
  checks Seerr's library sync, Seerr's admin link, the forced Prowlarr sync and Prowlarr's app tests.
  The old test only restored onto an unfinished install, which is why CI missed bugs 1 and 2.
- Found by the first `Umbrel app` run of v0.0.22 (arm64): Bazarr fails to save settings when the
  container ID looks like a number (Dynaconf reads `123e45678901` as `inf`) → fixed hostname on the
  `vpn` service (D-092). The Prowlarr `/testall` check now prints the answer and retries (it ran
  right after the forced sync on the slow arm64 runner).
- Two more stack-test failures that came and went, found with new diagnostics (key fingerprints
  and Seerr's log on failure):
  - After a restore, Prowlarr kept the backup's keys for Sonarr/Radarr although EasyArr had fixed
    them. Servarr's restart runs inside the same process with pooled SQLite connections to the
    deleted database file, so writes got lost; Sonarr 4 starts a second process. The restore now
    shuts the app down and s6 starts it again (D-093).
  - Seerr sometimes refuses the first sessions after its very first sign-in → up to 4 more
    sign-ins (2/5/10/20 s).
- Released **v0.0.22** (pin `sha-405b0d9`, tag on fccf7c1). `Umbrel app` run 47835367879 green on
  amd64 + arm64 (leak, wiring, backup tests passed); store synced (umbrel-app-store ba123ec).
- Owner test (after the update to v0.0.22):
  - [x] Download a new movie or episode: the file in Files → EasyArr → media has a clean name
        (e.g. `Sintel (2010) WEBDL-1080p.mkv`), not the release name.
  - [x] Settings → VPN: the test runs when you open the page and shows today's IP and port.
  - [ ] Restart EasyArr: if port forwarding stays "waiting" for more than ~4 minutes, it reconnects
        by itself (VPN log: "reconnecting the VPN to ask again").
        (2026-12-08: never needed, PF came back in 16–40 s after every restart; stays open.)
  - [x] Restore a backup onto this finished install: afterwards sign in to Jellyseerr with your
        account; you are the admin (Settings visible), requests reach Sonarr/Radarr, and a search
        in Radarr finds releases (no 401 in Radarr → System → Status).
  - [x] The home screen shows Jellyfin posters shortly after a restart.
  - [x] VPN log viewer: no `abc...xyz=` key parts.
  - [x] Backups: the list still has the backups of the earlier install after the next nightly backup.

### 2026-12-06 — Fix: "Jellyfin says there's no account" (Claude Code on the Mac)
- Owner report. Checked on the owner's Umbrel (SSH, read-only): Jellyfin has one user, the wizard
  account; Jellyfin's log shows one denied login, for the username "EasyArr". A login with the
  wizard account + stored password returned 200 (test session logged out). Cause: our texts said
  "your EasyArr account", and Jellyfin hides its user list, so nothing showed the right name.
- Fix (D-086): `jellyfin.loginHint` sets Jellyfin's login-page text once; dashboard line "Sign in
  to both as <username>"; Finish tour names the username; troubleshooting + two-jellyfins docs.
  Unit tests (hint set, other branding kept, user text kept, not re-applied on repair); stack
  wiretest checks `/Branding/Configuration`.
- Released **v0.0.21** (pin `sha-a1f0600`): `Umbrel app` green on 4c8f945 (leak, wiring incl. the
  new Jellyfin check, backup, upgrade; amd64 + arm64); fresh clone + frozen install green; store
  synced by hand (`STORE_PUSH_TOKEN` still missing); first GitHub release via `release.yml` (tag on
  6b13e8e). Fixed `release.yml`: without the token, a re-run now skips the sync when the store
  already has the version (before, the documented fallback could never pass).
- Owner still to do: `STORE_PUSH_TOKEN` (docs/dev/release.md → One-time setup).
- Owner test (after the update):
  - [x] Open Jellyfin (port 39096): under the sign-in form it says to use the username and password
        from the EasyArr setup.
  - [x] EasyArr home screen: under Watch/Request it says "Sign in to both as <your name>".
  - [x] Sign in to Jellyfin with that name and your EasyArr password.

### 2026-11-27 (afternoon) — Owner tests run by the agent on the owner's Umbrel (Claude Code on the Mac)
- Updated EasyArr 0.0.19 → 0.0.20 through the Umbrel MCP (by IP: `umbrel.local` takes 10 s to
  resolve, so the MCP times out at session start). Tested through an SSH tunnel to the dashboard
  container, then uninstall → reinstall (MCP, App Store access granted by the owner) → full wizard →
  restore of an encrypted backup. Safety copy of the old app data: `~/easyarr-safety-20261127.tgz`.
- **Pass:** v0.0.20 log test (VPN lines, no 404 spam, opens at bottom); v0.0.12 dashboard (5/5);
  v0.0.16 UI (logo, VPN/Downloads chips, posters, "More options below"), must-have languages
  (checklist Done, "none you need" −10000, profile language Any; dubs scored, not refused), season
  packs +1000 / min upgrade 1001; v0.0.17 encrypted download, wrong-password message, restore of
  Jellyfin users + watched state + Sonarr/Radarr/Lidarr/Prowlarr + VPN + account (identical to a
  baseline); v0.0.18 AI help prompt + diagnostics zip (no keys, passwords, username, LAN/home IP),
  phone-size dialog, Copy on plain HTTP; v0.0.19 help search, "What's this?" section, screenshots;
  v0.0.8 wizard incl. "EasyArr notices a new search site", legal request (Sintel, CC-BY) →
  downloaded → imported → in Jellyfin within ~3 min.
- **Bugs found (all fixed in v0.0.22, see 2026-12-07):**
  1. Restore onto a running/finished install: Seerr keeps the old Jellyfin token → `jellyseerr.setup`
     401 `INVALID_AUTH_TOKEN`; Repair and restart don't fix it (fixed by hand: fresh Seerr config).
  2. After restore, Radarr/Sonarr indexers hold the backup's Prowlarr key, Prowlarr runs with the
     fresh install's key → every search 401, indexers disabled, `prowlarr.apps` reports 0 changes
     (fixed by hand: Prowlarr ApplicationIndexerSync forceSync). The restore keeps fresh API keys.
  3. Reinstall with existing media: `POST /Library/VirtualFolders?refreshLibrary=true` times out
     (Jellyfin scans 600+ GB) → Finish shows "Jellyfin isn't answering yet… may still be starting"
     (wrong text); Try again works.
  4. A fresh install makes an automatic backup at once (without Jellyfin: `/Backup/Create` → 500)
     and rotation deletes the oldest backup of the previous install.
  5. Port forwarding: Gluetun's first NAT-PMP call failed after a start; state stays "waiting"
     forever, no retry/hint. VPN reconnect fixes it.
  6. Settings → VPN shows a stale "last test" (old IP, "port forwarding is off") and wizard text
     ("You can skip this and add a VPN later in Settings"); lastTest stores PF as off.
  7. `recent` (Jellyfin posters) caches `null` 60 s after Jellyfin starts; tile says Running.
  8. Gluetun's masked key (`abc...xyz=`, 6 of 44 chars) shows in the VPN log viewer.
  9. Radarr/Sonarr rename is off, so files keep release names (`[ UIndex.org ]`); docs promise renaming.
  10. Seerr "Open in Sonarr" uses `http://umbrel.local:39000/...` (fails via IP/Tailscale) and only
      appears after Seerr's daily Sonarr scan.
- Not run: Usenet (no accounts); "show without season pack" (no legal show on the owner's sites);
  pasting the AI prompt into Claude by the owner; GitHub private vulnerability reporting (owner).
- Report: see the owner's chat (Postplan link).

### 2026-11-27 — v0.0.20 released; phase 11 started (Claude Code on the Mac)
- Released **v0.0.20** (pin `sha-86980e5`: VPN log viewer, indexer re-test via `/health`, D-082):
  `Umbrel app` green on 7abe8dd (leak, wiring, backup on amd64 + arm64); store synced from 7abe8dd.
  The manifest description no longer says help and diagnostics are "still being built".
- Phase 11 (no owner input needed):
  - Task 4: `dev/stack.sh upgradetest` + `upgrade` job in `Umbrel app` (D-083): previous release →
    wizard + wiring → user changes (Sonarr tag, deleted qBittorrent connection) → umbrelOS-style
    update → state, secrets, API key, Jellyfin login, tag kept; deleted stays deleted; 2nd run 0 changes.
  - Task 2: `renovate.json` (D-084). Task 3: `release.yml` on tags + `scripts/pin-image.sh` (D-085);
    `image.yml`/`vpn-image.yml` no longer build on tags. Docs: `docs/dev/release.md`.
  - Task 5: `docs/dev/release-checklist.md`. Task 1: gallery (6 screenshots, full URLs), Umbrel linter
    0 errors. Task 6b: license audit (34/34 unmodified vendored files byte-identical to upstream,
    LICENSE verbatim) + new `scripts/check-licenses.mjs` in `pnpm lint` (294 prod packages OK).
  - Task 6 name check, Umbrel email draft, announcement drafts: report https://vh1fy8evqwt2.postplan.dev
- Verified: lint, typecheck, 345 unit tests locally; pin script reproduces the current pins; license
  check fails on an unreviewed package. CI + `Umbrel app` green on b9f6da5: stack (amd64 + arm64) and
  `UPGRADE TEST PASSED (v0.0.19 → v0.0.20)` after one fix (fresh installs need welcome + system first).
  Fresh clone + frozen install + lint/typecheck/tests green on b9f6da5.
- **Owner to do:** (1) v0.0.20 test below + open owner tests; (2) secret `STORE_PUSH_TOKEN`
  (docs/dev/release.md → One-time setup); (3) install the Renovate GitHub app; (4) decide the name,
  send the Umbrel email (report §2, §4).
- Next: after the owner tests, run `docs/dev/release-checklist.md` on a fresh install → bump to
  0.1.0 (description without "PREVIEW") → tag `v0.1.0` → "Ideas / later" → GitHub issues → announce.

### 2026-11-16 — Fix: log viewer (VPN log empty, Servarr search-site check 404) (Claude Code on the Mac)
- Owner report: "the logs don't work". Checked the live install (v0.0.19) through SSH: every log
  source answered, but **VPN** (the viewer's default) was always empty and **EasyArr**'s own log
  was mostly `search site check failed … /apps/sonarr/api/v3/indexerstatus → HTTP 404`.
- Causes: (1) the viewer read the last 64 KB of `gluetun.log`, which held only the dashboard's
  status-check lines (1 other line), and those are filtered out; (2) Sonarr/Radarr/Lidarr have no
  `/indexerstatus` route (only Prowlarr), so the paused-search-site check (D-062) failed every
  5 min after Prowlarr's part. The fake world had invented that route.
- Fixed (D-082): viewer reads the whole current Gluetun log; healer uses `/health` in the apps;
  fake world mirrors the real apps; log box scrolls to the newest line. 3 new unit tests.
- Verified: lint, typecheck, 345 unit tests, Playwright 42 passed locally; fresh clone + frozen
  install green on 86980e5. CI/Image runs for 86980e5 were still running at session end.
- **Next (owner: "do that tomorrow"):** release v0.0.20 — check CI + Image green on 86980e5, pin
  `easyarr:sha-86980e5@<digest>` (init + dashboard), stack test, `scripts/sync-store.sh`.
- Owner test (next version) — update EasyArr, then Advanced → Logs:
  - [ ] VPN shows Gluetun's start lines (connecting, public IP), not "The log is empty"
  - [ ] EasyArr no longer shows "search site check failed … HTTP 404" every 5 minutes
  - [ ] The box opens at the newest line (bottom)

### 2026-11-15 (evening) — Phase 10: documentation → v0.0.19 (Claude Code on the Mac)
- Owner's Umbrel: updated to v0.0.18 through the MCP (Mac needed macOS Local Network permission for
  T3 Code; ProtonVPN was not the cause).
- Built: new guides `getting-started`, `faq`, `remote-access-tailscale`; rewritten
  `family-accounts` (Jellyfin users, parental control, Seerr permissions, labels checked against
  jellyfin-web v12.4 and Seerr v3.5.1 sources), `how-it-works` (SVG diagram, every app, files),
  `troubleshooting` additions; README (features, install in 3 steps, hardware, credits + licenses);
  `docs/dev/architecture.md`, `docs/dev/release.md`, `development.md` updated; NOTICE fixed.
  In-app help: `docs/nav.json` order (D-077), sticky guide list, previous/next, search, GitHub
  anchors + scrolling, images from `docs/images/`, inline code styling, "What's this?" deep links
  to sections (D-078); screenshots from `pnpm docs:shots` (D-080). Checks: markdownlint +
  `scripts/check-docs.mjs` in `pnpm lint`, Links workflow (lychee, weekly, not gating; D-079).
  Image workflow now rebuilds on `docs/vpn`, `docs/images`, `nav.json` (was only `docs/*.md`).
  init turns off Servarr usage statistics unless chosen (D-081). Fixed: missing `rounded-16`
  utility; Settings showed "done" before Finish was saved (CI flake, 4c2f60e).
- Verified: 342 unit tests; Playwright 42 passed locally (new Help test: search → section,
  bundled image loads, next link); fresh clone + frozen install green; CI + Image green on
  4c2f60e; Links workflow green; stack test green on 3ba1786 (pinned sha-4c2f60e), amd64 + arm64:
  leak test, wizard e2e incl. the Help test, wiretest, backuptest. Store synced v0.0.19.
- Owner test (v0.0.19) — update EasyArr in the Umbrel app store:
  - [ ] Read the README on GitHub as if you'd never heard of EasyArr
  - [ ] Follow `docs/getting-started.md` without your own knowledge (ideally a friend tries)
  - [ ] Help (top right): search "port forwarding" → opens the VPN page at that section
  - [ ] Settings → VPN: the "What's this?" next to Port forwarding opens the right section
  - [ ] Screenshots show in the guides (getting started, backups, Get help with AI)

### 2026-11-15 — Phase 09: diagnostics, redaction, "Get help with AI" → v0.0.18 (Claude Code on the Mac)
- Start: baseline had one red test (a backup test with a date that only worked before
  2026-11-10); fixed first (faf70f9). Owner chose to start phase 09 before testing phase 08.
- Built: shared redactor with `[REDACTED:type]` markers (stored values + patterns, LAN IPs
  optional, fail closed; D-074); logger redacts with the stores' live values and keeps a 1000-line
  buffer; log viewer + diagnostics read EasyArr's own log, SABnzbd warnings and Jellyfin's log;
  `GET /api/diagnostics` (zip: diagnostics.json, ai-prompt.txt, logs/*) and
  `GET /api/diagnostics/ai-prompt` (SPEC §13 template, context-picked logs and docs, llms.txt
  link, 12k cap; D-075); dialog with live preview, LAN toggle, Copy (HTTP fallback),
  copy-and-open ChatGPT/Claude/Gemini/Le Chat, Download diagnostics — next to every wizard error,
  failed Finish, failed VPN test, dashboard problems, and a new /help page (Help link in the
  header); `docs/getting-help.md`, `docs/troubleshooting.md`; issue templates (bug, feature,
  VPN guide outdated), `SECURITY.md`, `CONTRIBUTING.md`; `llms.txt` + generator checked by lint
  (D-076).
- Verified: 335 unit tests (redaction samples from Sonarr/Prowlarr/qBittorrent/SABnzbd/Gluetun/
  Jellyfin/Seerr logs; zip + prompt with every kind of planted secret; fail-closed path);
  Playwright 41 passed locally (new: after a full first run, prompt and zip contain none of the
  typed secrets, for torrents/usenet/both); fresh clone + frozen install green; CI + Image green on
  6824395; stack test on the pinned image: see below.
- Owner test (v0.0.18) — update EasyArr in the Umbrel app store:
  - [ ] Break something on purpose (Settings → VPN → change one letter of the key → Connect) →
        "Get help with AI" under the error → type what you wanted → Copy → paste into Claude →
        helpful answer?
  - [ ] Check the preview: no passwords, keys, your username or your home IP
  - [ ] Help (top right) → Download diagnostics → open the zip, look through `logs/` and
        `diagnostics.json` for anything private
  - [ ] On your phone: the dialog fits and Copy works (it falls back on plain HTTP)
  - [ ] GitHub → repo Settings → Code security → enable "Private vulnerability reporting"
        (SECURITY.md points there)

### 2026-11-09 (afternoon) — Phase 08: backup & restore + owner's list → v0.0.17 (Claude Code on the Mac)
- Built: `.easyarr` format (D-069), native backups for Sonarr/Radarr/Lidarr/Prowlarr + Jellyfin
  (D-070; Jellyfin's backups are in `/config/data/data/backups`, mounted into the dashboard),
  restore keeps this install's API keys (D-071), raw upload behind `x-easyarr-upload` (D-072);
  Settings → Backups, /restore (also from wizard step 1), automatic daily backups (browser's time
  zone, catch-up, keep N), `docs/backup-restore.md`.
- Owner's list (same day): (1) no season pack → episodes one by one 20 min later (D-073; Sonarr
  never falls back by itself, likely why no TV shows arrived); (2) "Needs your OK" → "Needs your
  attention" (amber frame, pulsing bell, count); (3) Advanced → included apps grouped by job with
  descriptions, VPN badge, "N of M running", unused folded away; (4) Seerr: second sign-in if the
  first session is refused (not hit in CI after the Jellyfin path fix). Seerr "Open in Sonarr":
  cause not found from code (link = `<externalUrl>/series/<slug>`, same as Radarr); asked the owner
  what happens.
- Verified: 311 unit tests; Playwright 38 passed locally; CI green on 4b2e9ec incl. stack test on
  amd64 + arm64: leak test, wiretest, `backuptest` (backup → wipe app-data → fresh → restore:
  natives incl. Jellyfin restored, hand-made Sonarr tag + Jellyfin user back, Sonarr/Prowlarr
  connection tests pass, same ledger/libraries/VPN). Store synced v0.0.17.
- Not proven on a real Umbrel: the episode fallback against real search sites; restore on the
  owner's install.
- Owner test (v0.0.17):
  - [ ] Settings → Backups → download an encrypted backup
  - [ ] Uninstall EasyArr, reinstall, "Restore from backup" → everything back (Jellyfin users,
        watched status, Sonarr/Radarr lists)
  - [ ] A wrong password shows a clear message
  - [ ] Request a show that has no season pack → episodes start downloading within ~30 min →
        they appear in Jellyfin
  - [ ] Seerr → a show → "Open in Sonarr": what happens?

### 2026-11-09 (night) — Owner's 11-item list: UI fixes, media languages, season packs, re-search (D-064 – D-067)
- Phase 1 (UI, 6dd788a): logo → home; status-strip VPN/Downloads icons and recently-added posters
  clickable, dead hover effects removed; 44 px Simple/Advanced segmented control; switching to
  Advanced fades in the new sections + a "More options below" button; reopened account/Usenet
  steps say the saved password is hidden for security (never sent back, D-064); shown version = Umbrel's
  `APP_VERSION` from umbrel-app.yml (D-065).
- Phase 2 (languages, 0240a42 + follow-up): two ranked lists, audio (incl. "Original") and
  subtitles, each language optionally "must have" (owner: audio = a file needs at least one
  must-have, else EasyArr asks; subtitles = Bazarr keeps looking + home-screen warning
  `subtitlesMissing`). Sonarr/Radarr get "EasyArr – Language: …" custom formats (best rank only,
  2000 per rank, "none you need" −10000 only with must-haves), Radarr profile language → Any (the
  TRaSH profiles say "Original", which refused every dub — so before this, dubbed releases never
  downloaded), Recyclarr keeps those scores, Bazarr profile from the subtitle list, Jellyfin
  preferred audio/subtitles (D-066). Docs: `docs/quality-presets.md`.
- Phase 3 (b4eecb4): season packs +1000 with Sonarr min upgrade 1001; `MissingRecheck` asks
  Radarr/Sonarr to search missing items again (default 6 h, Settings → Advanced; ≤ 3 per app per
  10 min, 20 s apart, oldest `lastSearchTime` first, skips queued/unreleased/recent) (D-067).
- **Released v0.0.16** (pin sha-dcc52b0, release commit fb2ad4c, store 3af86ba): CI + stack test
  green on both arches, leak test passed. The stack test can't run the language steps (no TRaSH
  download in CI), so `dev/recyclarr-test.sh` (CI job "Recyclarr profiles", 3870177) now runs the
  real `radarr/sonarr.languages` step against real Radarr 6.4.4 / Sonarr 4.0.20: scores, German/French
  parsing, Radarr "Any", idempotent, scores survive a sync, season packs 1000 / min upgrade 1001 — all
  pass. Owner test of v0.0.16 still to do (owner: "do the test later").
- Item 11 (fallbacks, D-068) built after the owner's OK (2026-11-10): StuckFinder + home-screen
  "Needs your OK" + Settings → Advanced "Accept alternatives automatically". Owner's follow-ups the
  same day: saved passwords stay hidden with a note (D-064 revised); audio and subtitle lists with
  must-haves (D-066 revised).
- Verified locally: lint, typecheck, 269 unit tests, build, Playwright 35 passed (new checks: toggle
  ≥ 40 px, hint scrolls, VPN/poster links, logo → home, hidden-password note, language ranking).
  **Not pushed (owner's instruction), so no CI / stack test / image yet.** Docker-only parts are
  unproven against the real apps: the custom-format/profile PUT bodies (Sonarr 4.0.20, Radarr 6.4.4),
  Recyclarr's `except_patterns` + `min_upgrade_format_score`, Jellyfin `POST /Users/Configuration`.
  Next: owner OK → push → Image → pin → `Umbrel app` stack test + `dev/recyclarr-test.sh` job; add a
  real-API check for the language formats to `dev/recyclarr-test.sh` (it already runs real
  Sonarr/Radarr) before releasing.

### 2026-11-09 (later) — LQ releases rejected by size (D-063)
- Owner: some movies still stuck; interactive search shows releases with score −10. Cause: the
  guide's minimum sizes (Bluray-1080p 50.8 MB/min) reject YTS-sized encodes D-055 meant to allow.
  Recyclarr now lowers WEB/Bluray minimums to 5/10/20 MB/min (720p/1080p/2160p).

### 2026-11-09 — Search sites back; automatic un-pausing (D-062)
- Owner's in-netns test: DNS works (Gluetun 127.0.0.1), nyaa.si 200, YTS API 200, 1337x 403
  (Cloudflare challenge → FlareSolverr, which answers "ready"). So the 2026-11-07 outage was
  temporary; what kept downloads stuck were the hours-long indexer back-offs.
- `status/indexer-health.ts`: every 5 min test paused Prowlarr indexers, then the apps' ones; new
  home-screen warning `indexersDown`. Fakes: FakeServarr `paused`/`unreachable` + `/indexerstatus`.

### 2026-11-08 (night) — Hotfix v0.0.13
- Owner saw "Request page … Didn't work: request/body/id is read-only" after updating. The D-058
  externalUrl fill-in PUT sent Seerr's readOnly `id` back (seerr-api.yml v3.5.1); only pre-v0.0.11
  installs take that path, so fresh-install stack tests missed it. Fix strips `id`; the fake Seerr
  rejects it now. Pinned sha-9943610, stack test green (both arches, leak test passed), store synced.
- Indexer-unreachable issue still open: owner asked to test it; MCP can't exec/read EasyArr logs and
  SSH needs a password, so the in-netns commands were handed to the owner again.

### 2026-11-08 (later) — Phase 07: dashboard + settings → v0.0.12 (Claude Code on the Mac)
- Server: `GET /api/status` (D-059): health + version per service, qBittorrent + SABnzbd queues,
  disk, Jellyfin recently added (posters via `/api/media/:id/image`), warnings (VPN not set up/down,
  disk < 10 %, used service down, wiring problems, second Jellyfin via DNS `jellyfin_server_1`,
  update via store manifest vs `APP_VERSION`). `PUT /api/ui` stores Simple/Advanced in state.json.
  `GET /api/logs/:source` (VPN, qBittorrent, Sonarr, Radarr, Lidarr, Prowlarr), secrets masked.
- Web: dashboard home (Simple default; Advanced adds app tiles with health/version, VPN details,
  log viewer), warnings banner with links to the fix; Settings reusing the wizard step forms, a
  saved change re-runs the wiring with the live checklist and marks setup finished again (D-061).
  Account is read-only for now (D-060). New doc `docs/two-jellyfins.md`.
- Compose (pin commit): dashboard gets `APP_VERSION`.
- Verified: 244 unit tests; e2e 35 passed (incl. mode toggle remembered across reloads and a
  settings change end to end, screenshots checked at 1280 px and 390 px); stack test green on
  e97d8a0 (amd64 + arm64) incl. `/api/status` sees real Sonarr + Jellyfin, leak test passed; CI
  green on cd891ba (an e2e race fixed). Fresh clone frozen install green. Store synced v0.0.12.
- Not done / limits: log viewer has no SABnzbd/Bazarr/Jellyfin logs; Seerr shows no version;
  posters only for items with a Primary image; route-level code splitting still open.
- Owner test (v0.0.12): see `prompts/07-dashboard.md → My checklist`:
  - [ ] Home shows real downloads, VPN status (country), free space
  - [ ] Switch Simple/Advanced; reload → it stays; open each app from its tile
  - [ ] Settings → VPN: change the server country → reconnects, the home screen's VPN chip updates
  - [ ] Break the VPN (wrong key) → "The VPN isn't connected" warning appears; fix it → gone
  - [ ] Settings → Libraries & quality: change something → checklist runs → "Done"

### 2026-11-08 — Owner diagnostics; Seerr links → v0.0.11 (Claude Code on the Mac)
- v0.0.10 confirmed on the owner's Umbrel: Queue Cleaner on, the stuck metadata torrent was
  removed (Radarr `downloadFailed` 20:10, ~15 min after the update).
- Root cause of "never reached qBittorrent": all torrent sites (1337x, Nyaa, YTS via
  movies-api.accel.li) fail from inside the VPN since ~15:00 ("Unable to connect … DNS/SSL"),
  Prowlarr backs off (→ 429 to the *arrs), Sonarr/Radarr disable Prowlarr for up to 6 h ("No
  available indexers"). Not on Gluetun's malicious blocklist. Waiting for the owner's in-netns
  DNS/curl test to tell DNS vs blocked VPN server vs Cloudflare. Planned: clear stale backoffs
  automatically + say "search sites unreachable" in the dashboard.
- Fixed: Seerr "Open in Radarr/Sonarr" pointed at `w1kyu-easyarr_vpn_1:7878` (no externalUrl).
  D-058: `http://${DEVICE_DOMAIN_NAME}:39000/apps/<name>`; set once for existing installs.
  Stack test checks it in the real Seerr (amd64 + arm64, green on db79974). Store synced v0.0.11.

### 2026-11-07 — Stuck downloads → v0.0.10 (Claude Code on the Mac)
- Owner report: 2nd request never reached qBittorrent; 3rd stuck on "downloading metadata" 20+ min.
- Cause found for the 3rd: Cleanuparr was wired (instances + qBit) but a fresh Cleanuparr has the
  Queue Cleaner off and no rules, so nothing ever cleaned up. D-057: Queue Cleaner on (5 min;
  metadata/errored 3 strikes; stall rule "EasyArr – stalled downloads" 6 strikes, public only),
  Seeker proactive search on for Sonarr/Radarr. Removal goes through the *arr with blocklist and
  Cleanuparr queues the replacement search itself.
- Verified: unit tests (fake mirrors Cleanuparr 2.10.12 fresh answers), stack wiretest checks the
  three settings in the real Cleanuparr (amd64 + arm64, CI green on ed45cc4), leak test passed,
  fresh clone frozen install green. Store synced (v0.0.10).
- Not diagnosed: the 2nd request. Umbrel MCP can't read EasyArr logs/data (not granted).
- Owner test: update to v0.0.10, wait ~5 min after start, the stuck torrent should disappear within
  ~15 min and a new one appear (or the item shows as searched again in Cleanuparr → Events).

### 2026-11-05 — Phase 06 owner test feedback → v0.0.9 (Claude Code on the Mac)
- Owner checked VPN routing with a throwaway curl container in each service's network namespace:
  every VPN-side service exits with the VPN IP; dashboard, Jellyfin and Seerr use the home IP, as
  intended. No leak.
- Owner feedback: (1) adding FlareSolverr felt like it needed the Indexers settings page; it should
  only need the `flaresolverr` tag in the add-site form (that's the design, so something went
  wrong on the install; cause not found yet, diagnostic script sent). (2) The movie request stayed
  "Missing (Monitored)": all 4 releases were LQ (−10000 < minimum 0).
- v0.0.9: LQ as a last resort (D-055), with Balanced movies' Bluray/WEB 1080p in one group so an LQ
  "Bluray" can't beat a good WEB-DL; the wiring re-runs silently on app start once the setup is
  finished (D-056), which brings the new profiles to existing installs.
- New CI job `dev/recyclarr-test.sh`: real Recyclarr 8.8.1 + Radarr 6.4.4 + Sonarr 4.0.20 from the
  compose pins, all presets, v0.0.8 → v0.0.9 conversion, second sync changes nothing, YTS = LQ.
- Tests: 229 unit tests.
- Owner test (v0.0.9) — update EasyArr in the Umbrel app store, then wait ~5 minutes:
  - [ ] Radarr → Settings → Profiles → "EasyArr (Balanced)": a "Bluray/WEB 1080p" group; Custom
        Formats "LQ" and "LQ (Release Title)" at −10, minimum score −20
  - [ ] Radarr → the stuck movie → Interactive Search: the LQ rows no longer have the red icon;
        press Search (automatic) → it downloads → appears in Jellyfin (port 39096)
  - [ ] FlareSolverr: send the diagnostic script's last three sections (Prowlarr indexers,
        proxies, tags)
- Released: store synced (umbrel-app-store@67f6d8f, v0.0.9 from easyarr@c48cd3a); CI + stack test green (amd64 + arm64).
- Next: owner test, FlareSolverr fix, then `prompts/07-dashboard.md`.

### 2026-11-01 (afternoon) — Phase 06: wizard steps 6–9, full first-run e2e (Hermes)
- Step 6 Usenet: provider vs indexer explainer; 1–5 providers (11 verified presets) and 1–10
  indexers (Prowlarr's preset list); Test buttons via SABnzbd `test_server` / Prowlarr
  `indexer/test` with plain reasons (incl. "your VPN isn't connected"); passwords/API keys in
  secrets.json v4 by entry id, never returned (D-050). `docs/usenet-101.md` finished.
- Step 7 Indexers: guide (`docs/indexers.md`) beside "Open Prowlarr" + live count; server checks
  Prowlarr really has one, or "Do this later" with an honest dialog (D-051).
- Step 8 What do you want?: libraries, language (Bazarr + Jellyfin metadata), quality preset with
  size hints; `docs/quality-presets.md` (D-052).
- Step 9 Finish: wiring with the live checklist, plain explanations per failure, Retry, AI-help
  placeholder, "Finish anyway", what-now tour; saving an earlier step re-opens Finish (D-053).
  `/dev/wiring` removed. Wiring now adds Usenet servers to SABnzbd and indexers to Prowlarr.
- Tests: 218 unit tests; Playwright 29 tests — wizard spec + full first run for torrents-only,
  Usenet-only, both, each against a fresh dashboard with the shared service fakes (D-054); on the
  stack the wizard e2e goes through Finish with the real services (only the offline TRaSH sync fails).
- Released **v0.0.8** (easyarr sha-7c63806).
- Owner test (v0.0.8) — ideally reinstall EasyArr (fresh app data) and go through it like a beginner:
  - [ ] Whole wizard; at step 9 every line ends in "Done" (with your real VPN)
  - [ ] Torrents: add a site in Prowlarr from step 7; EasyArr notices it by itself
  - [ ] Usenet (if you have accounts): pick your provider, Test → "It works"; same for the indexer
  - [ ] Request a legal test item (e.g. a public-domain film) on the request page (port 39055)
        → it downloads through the VPN → appears in Jellyfin (port 39096)
  - [ ] Note every confusing sentence and tell the agent
- Next: owner test, then `prompts/07-dashboard.md`.

### 2026-11-01 — Phase 05, part 2: every service wired, proven against the real containers (Hermes)
- Research for all services moved into the repo: `docs/dev/research/*.md` (commit-pinned citations).
- Clients: Servarr (Sonarr/Radarr/Lidarr/Prowlarr), qBittorrent, SABnzbd, Cleanuparr (+ Jellyfin,
  Seerr, Bazarr, Recyclarr from part 1). Steps (`wiring/steps.ts`): download folders → Lidarr
  quality profile → Sonarr/Radarr/Lidarr root folders + download clients + hardlinks + completed
  download handling → Prowlarr apps + FlareSolverr → Recyclarr profiles → Bazarr → Jellyfin (wizard
  with the owner's account, API key, libraries, GPU) → request page (admin via Jellyfin, libraries,
  Sonarr/Radarr) → Cleanuparr (setup, apps, qBittorrent). Each step waits only for the services the
  plan needs (D-047). `/api/wiring` registered; temporary page `/dev/wiring`.
- init now seeds Bazarr, Unpackerr, SABnzbd `url_base`, qBittorrent localhost access; compose: Recyclarr
  runner (sync only on request, D-048), Cleanuparr `BASE_PATH`, Recyclarr folder in the dashboard
  (D-049). Proxy drops X-Forwarded-For.
- Tests: 18 wiring unit tests against faked services; `dev/stack.sh wiretest` in CI against the real
  containers: everything connected, second run = 0 changes, deleted connection stays deleted, repair
  puts it back. Found + fixed by the real run: a fresh SABnzbd has no categories section.
  In CI only Recyclarr fails (no internet without a real VPN) — expected; on a real Umbrel it syncs.
- Released **v0.0.7** (easyarr sha-13a178b).
- Owner test (v0.0.7):
  - [ ] Update EasyArr to 0.0.7; open `http://umbrel.local:39000/dev/wiring` (or EasyArr → add
        `/dev/wiring` to the address) → "Connect everything" → every line ends in "Done"
  - [ ] Press it again → "Everything was already connected"
  - [ ] Open Sonarr/Radarr/Prowlarr/qBittorrent from that page — downloaders, folders and apps are linked
  - [ ] Log into Jellyfin (port 39096) with your EasyArr account; Movies/Shows/Music exist
  - [ ] The request page (port 39055) lets you sign in with the same account
- Next: `prompts/06-wizard-rest.md`.

### 2026-10-31 (evening) — Phase 05, part 1: proxy, allowlist, engine core (Hermes agent on the owner's Umbrel)
- Owner confirmed the VPN works. Its logs showed Gluetun failing to clean up its own firewall rules on
  every reconnect (`cannot remove outdated VPN connection rule … "!10.21.0.16"`): our guard rule's
  negated address broke Gluetun's rule parser. Guard moved to the mangle table; image smoke test now
  makes Gluetun reconnect between real servers and checks the clean-up (D-044). **v0.0.5** released.
- Service proxy `/apps/<service>/` (HTTP + WebSocket; prefix kept, stripped for qBittorrent), own
  cross-site check, Origin/Referer/X-Forwarded-For dropped, loopback + Umbrel gateway only, "not
  answering" page (D-045).
- Found while designing the proxy: with authentication off inside the apps, every other Umbrel app
  on the shared Docker network could control Sonarr/qBittorrent/FlareSolverr. Fixed: the VPN
  wrapper only accepts connections from the dashboard and the request page (list written by the
  dashboard, D-046). Stack test proves other apps are refused. **v0.0.6** released (CI green
  amd64 + arm64, store synced).
- Research for every service API, from upstream source at the pinned versions:
  `docs/dev/research/{servarr,downloaders,jellyfin-seerr,bazarr-recyclarr}.md`.
- Wiring engine core: ledger in state.json (schema v4), idempotent resources (create / adopt /
  respect deletions / repair), one-time settings, SSE routes; clients for Jellyfin, Seerr, Bazarr,
  Recyclarr, Servarr. Not wired into the app yet.
- Next (same phase): qBittorrent/SABnzbd/Cleanuparr clients, the steps, init seeding (Bazarr,
  Unpackerr, qBittorrent LocalHostAuth, SABnzbd url_base), compose (Recyclarr runner, Cleanuparr
  BASE_PATH), dev trigger button, CI integration test with real containers.

### 2026-10-31 — Phase 04: VPN wrapper, kill switch, provider catalog, wizard step 5 (Hermes agent on the owner's Umbrel)
- Start: owner allowed phase 04 "if everything checks out" — installed 0.0.3 checked via Umbrel MCP
  (status, logs, API health, services reachable) → OK.
- VPN image `ghcr.io/w1kyu/easyarr-vpn` (`vpn/`): Gluetun v3.41.3 + POSIX-shell wrapper under tini —
  default-deny kill switch before anything else and whenever Gluetun isn't running, waits for
  `vpn.env`, live reload without restarting the container, crash back-off, `status.json`, capped
  `gluetun.log`, allowlisted settings, iptables guard, health check = "kill switch in place" (D-040).
  CI: shellcheck + unit tests (dash, busybox) and a Docker smoke test on amd64 + arm64
  (unconfigured / invalid config / reload / crash → no egress; Docker network → service port works).
- Provider catalog (`@easyarr/shared/vpn-providers.ts`): every Gluetun provider, fields per protocol,
  port forwarding auto/static/none, free plan; server locations generated from Gluetun's
  `servers.json` and checked in CI (D-042).
- Server: `/api/vpn/config|status|test|reconnect`, Gluetun control-server client with API key (init
  writes Gluetun's auth file), plain-language diagnosis from Gluetun's log, home-IP check, port sync
  to qBittorrent, API restricted to loopback + Umbrel's gateway (D-041). State schema v3.
- Web: wizard step 5 — searchable grouped provider list with badges, WireGuard pre-selected, guide
  next to the form (collapsible on phones), Connect → live "Connecting…" → ✅/❌ result with fix
  hints, "Skip for now" with an honest confirmation. Help pages moved to `/help/*` (sub-folders).
- Docs: `docs/vpn/README.md` + guides for Proton VPN, Mullvad, NordVPN, Surfshark, PIA, AirVPN,
  other providers and custom files (steps checked against the providers' help centres today).
- Tests: 152 unit tests; e2e 10 tests incl. a fake VPN side (wrong password → plain reason → fix →
  connected, home IP hidden, port forwarding) — 3 consecutive local runs green. Stack test now also
  saves a dead-end VPN through the dashboard and checks no egress while Gluetun tries + during a
  reload, the vpn container stays healthy, other apps get 403, Gluetun's control server needs the key.
- Umbrel app v0.0.4: vpn = `easyarr-vpn:sha-bbccd9c@sha256:1df45625…`, services wait for
  `vpn` healthy, dashboard + init `sha-19fe549@sha256:c679f7b8…`, dashboard mounts the VPN folder
  and gets `NETWORK_IP`. Linter: 0 errors.
- Caught by the stack leak test: with no VPN, apps could still look up names through Docker's DNS
  (127.0.0.11 → host resolver, outside the VPN). Fixed: the kill switch blocks Docker's DNS (D-043);
  image smoke test and stack test check lookups fail.
- Final: CI, VPN image, Umbrel linter and the stack + kill-switch test green on amd64 + arm64 for
  19c8ad4; fresh clone green (152 unit tests); store synced (v0.0.4, store 5a36ec1).
- Decisions D-040…D-043.
- Owner checklist (phase 04 — update to / install 0.0.4):
  - [x] Wizard step 5: set up your VPN following only the in-app guide (owner, 2026-10-31)
  - [x] The test shows the VPN's IP + country and "Your home IP is hidden" (owner, 2026-10-31)
  - [ ] Change a setting (e.g. another country) and press Connect again → reconnects, no reinstall
  - [ ] Leak check (Umbrel → Settings → Advanced → Terminal):
        `sudo docker exec w1kyu-easyarr_qbittorrent_1 curl -s -m 10 https://ipinfo.io/ip`
        → with the VPN connected it prints the VPN's IP (not yours); after saving a wrong key or password
        in step 5 the same command prints nothing / times out
  - [ ] "Skip for now" text is clear; the app still works after skipping (Jellyfin opens)

### 2026-10-31 — Phase 03: wizard framework + steps 1–4 (Hermes agent on the owner's Umbrel)
- Start: repo + CI green on 2d27e6f. Phase 02 owner test not done yet; EasyArr isn't installed on
  the Umbrel right now (Umbrel MCP) — started phase 03 anyway as asked ("continue").
- Shared (`@easyarr/shared`): wizard step registry (order, `isVisible`, schemas, no-skip rule),
  account/download schemas with i18n-key messages, password strength estimator, system-check
  verdicts (`evaluateSystem`) — all unit-tested.
- Server: `GET /api/system-check` (arch, RAM, free space on read-only `/data`, GPU from umbreld's
  device mapping), `GET /api/wizard`, `GET/POST /api/wizard/:step` (validated, serialized writes,
  409 on skipping ahead). Account: username + scrypt hash in state.json, plaintext only in
  secrets.json (redacted from logs at once), never returned. State/secrets schema v2 + migrations.
  Non-JSON POSTs → 415 (CSRF guard, D-038).
- Web: `/setup/<step>` wizard (Stepper, title, "What's this?", Back/Next, focus handling), steps
  Welcome (flow, legal note, Start / Restore-coming-soon), System check (✅/⚠️/❌, re-check,
  "continue anyway" for ❌), Account (fields, strength meter, confirm, family-accounts note),
  Download method (cards with pros/cons + help links). `/` and `/setup` resume at the first open
  step. In-app help: `docs/*.md` bundled, dialog + `/help/<page>`.
- Docs drafts: `how-it-works`, `system-requirements`, `torrents-101`, `usenet-101`, `family-accounts`.
- Tests: 103 unit tests (incl. jsdom wizard flow, i18n key coverage, doc links) + Playwright e2e
  (`e2e/`, 8 tests: steps 1–4, refresh, help dialog, validation, password never returned) — green
  locally, in CI (`Wizard e2e`) and against the Docker stack on amd64 + arm64 (`umbrel-app.yml`).
- Checked in a browser at desktop + 390 px against the real hardware values of this Umbrel
  (amd64, 23.3 GB RAM, 5.6 TB free; no GPU visible from the Hermes sandbox — the real app should
  find the i3-8100's Intel graphics).
- Umbrel app v0.0.3: dashboard + init on `sha-6286334@sha256:666a4744…`, dashboard mounts
  `/data` read-only. Umbrel linter: 0 errors (2 expected warnings). Synced to the store.
- Caught by the stack e2e: the image shipped without help pages (`.dockerignore` excluded `docs/`).
  Fixed: Dockerfile copies `docs/`, the web build fails without help pages, the image smoke test
  checks for them.
- Decisions D-036…D-039.
- Owner checklist (phase 03 — install 0.0.3 fresh, this covers the phase 02 list too):
  - [ ] Install EasyArr 0.0.3 from the w1kyu Apps store (store refreshes every ~5 min)
  - [ ] Opening EasyArr starts the wizard; go through steps 1–4 — is the wording clear for a beginner?
  - [ ] System check shows correct values (amd64, ~23 GB RAM, free space of your 6 TB mirror,
        graphics **found** — the i3-8100 has Intel UHD 630)
  - [ ] Refresh the page in the middle (e.g. on step 3) — you stay on the same step
  - [ ] "What's this?" links open the help pages
  - [ ] Looks right on the phone; logo/look feedback (phase 02 list)
  - [ ] Jellyfin (port 39096) and Jellyseerr (39055) still open; app restarts fine

### 2026-10-30 — Phase 02: dashboard skeleton, design system, image (Hermes agent on the owner's Umbrel)
- Server (`dashboard/server`): Fastify + helmet (no HSTS/upgrade-insecure-requests, D-032), pino logger with
  secret redaction, versioned JSON state/secrets store (atomic, mode 600), `/api/health`, SPA + `/licenses`.
- `init` (same image, root): `/data` tree, API keys seeded or adopted, minimal Servarr/qBittorrent/SABnzbd
  configs; idempotent incl. after services rewrite their files (unit tests + `dev/stack.sh leaktest` in CI) (D-031).
- Web (`dashboard/web`): React 19/Vite/Tailwind 4/Radix/react-router/TanStack Query/i18next (D-033).
  Owner-approved umbrelOS UI files vendored to `src/vendor/umbrel/` with LICENSE + PROVENANCE; CI guard
  `scripts/check-vendor.mjs` in `pnpm lint`. Own logo (`assets/icon.svg`), own pre-blurred wallpaper,
  stepper/status pill/empty state, `/dev/ui` showcase (dev only). Checked in a browser at desktop + 390 px.
- Image: `dashboard/Dockerfile` (build on $BUILDPLATFORM, node:26.13.0-alpine runtime, `serve` as uid 1000,
  notices in `/licenses`); `.github/workflows/image.yml` → `ghcr.io/w1kyu/easyarr` (edge, sha-*, semver) with
  smoke test (D-034). Package public.
- Umbrel app v0.0.2: dashboard + init use `ghcr.io/w1kyu/easyarr:sha-c17ca1b@sha256:822b1628…`; manifest icon;
  `hooks/pre-start` creates `data/easyarr` on existing installs. Umbrel linter: 0 errors (2 expected warnings).
  CI green on d72a564 (lint/test/build + stack/kill-switch amd64 + arm64). Fresh clone passes all checks.
- Fixes along the way: SPA fallback swallowed missing assets; relative config paths; pnpm 12 ignored builds;
  qBittorrent 5 `[WebUI]` layout (init flip-flopped every start).
- Owner checklist (phase 02):
  - [ ] Update EasyArr to 0.0.2 in the Umbrel App Store (store refreshes every ~5 min)
  - [ ] Open EasyArr: logo, "Setup is coming soon" and the app tiles appear; looks at home in umbrelOS
  - [ ] Looks right on the phone
  - [ ] Jellyfin and Jellyseerr still open; app restarts fine
  - [ ] Feedback on look & logo
### 2026-10-30 — Phase 01 verified on the owner's Umbrel (umbrelOS 2.0, Dell Precision 3630, x86_64)
- Owner: store added, EasyArr v0.0.1 installed, placeholder, Jellyfin and Jellyseerr open, restart OK.
- Agent via Umbrel MCP: app `ready`, no operation failures; app data scaffolding populated
  (`data/<service>/` configs created by each service); storage data root movable (`canMoveExternally: true`);
  logs show the kill switch holding on the real device (Gluetun retries against 192.0.2.1; Prowlarr/Radarr
  DNS lookups fail with "Resource temporarily unavailable"); memory use ≈1.1 GB idle.
- Not checked by the agent: `Home/EasyArr` (not granted to MCP) — owner confirmed Files shows it.

### 2026-10-30 — Phase 01: Umbrel app + compose stack (Hermes agent on the owner's Umbrel)
- Research: read umbreld 2.0 source (getumbrel/umbrel@11e7f5b) + umbrel-apps@7eef63f incl. its packaging/testing
  agent guides and linter; resolved the phase's [VERIFY] items (see Verified facts).
- Built `umbrel/w1kyu-easyarr/` (manifest + compose): 15 services, all pinned `tag@digest` and multi-arch;
  VPN namespace via `network_mode: "service:vpn"`; temporary dead-end Gluetun config as kill switch (D-025);
  busybox `init` for the `/data` tree (D-024); placeholder dashboard behind `app_proxy`; Jellyfin 39096,
  Jellyseerr/Seerr 39055. Umbrel's linter: 0 errors, 2 expected warnings (`vpn` cap_add + device).
- `dev/docker-compose.dev.yml` (override) + `dev/stack.sh` (up/wait/leaktest/down) run the real Umbrel compose
  locally; new CI workflow runs the Umbrel linter and the stack + leak test on amd64 **and** arm64 → green
  (run 41067981634).
- `scripts/sync-store.sh` → synced v0.0.1 into w1kyu/umbrel-app-store (a220db3). `docs/dev/development.md` written.
- Decisions D-023…D-030 logged; SPEC §3, §5, §6, §7.4, §18, §19 updated.
- Not done: install on a real Umbrel. Hermes can't do that (read-only Umbrel MCP, no Docker), so the owner tests it (checklist above).
- Next: owner test → then `prompts/02-dashboard-skeleton.md`.

### 2026-10-30 — Phase 00: repos, structure, tooling (Hermes agent on the owner's Umbrel)
- Ran from `/opt/data/easyarr` on the Umbrel (D-022): `gh` not installed → GitHub REST API with the
  owner's token; pnpm 12.16.1 installed user-space; Docker daemon not reachable (fine for phase 00).
- Moved planning files into the repo root. Created pnpm workspace `dashboard/{shared,server,web}`
  (strict TS 6.0, ESLint 10 + typescript-eslint strict, Prettier, Vitest 5; tooling in D-021),
  `brand.ts`, placeholder READMEs for `vpn/`, `umbrel/w1kyu-easyarr/`, `dev/`, `docs/`,
  LICENSE (MIT), NOTICE.md, README, CI workflow.
- Created https://github.com/w1kyu/easyarr (CI run 41062912035 ✅) and
  https://github.com/w1kyu/umbrel-app-store (generated from Umbrel's template, example app removed).
- Verified locally from a fresh clone: `pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm build` ✅.
- Next: `prompts/01-umbrel-stack.md`. Note: phase 01 needs `docker compose` for local checks — the
  Umbrel sandbox has no Docker daemon, so use CI or a real Umbrel install for those (D-022).
- Owner test: add `https://github.com/w1kyu/umbrel-app-store` as a community store on your Umbrel
  (should show "w1kyu Apps" with 0 apps).

### 2026-10-30 — Planning addendum: license change (claude.ai chat)
- Owner chose to reuse umbrelOS UI code for an exact native look → license switched from GPL-3.0 to
  MIT for own code; umbrelOS code vendored under PolyForm Noncommercial 1.0.0 (D-020, SPEC §14.1).
- Updated SPEC, CLAUDE.md, DECISIONS.md and prompts 00, 02, 11 accordingly.

### 2026-10-30 — Planning (claude.ai chat)
- Planned EasyArr with the owner: services, VPN layout, wizard, dashboard, backup/restore,
  diagnostics + AI help, docs, design direction, agent continuity, 12 build phases.
- Produced SPEC.md, CLAUDE.md, PROGRESS.md, DECISIONS.md, prompts/.
- Next: owner puts this folder on their computer, opens Claude Code in it, and runs
  `prompts/00-setup.md` (Claude Code creates both GitHub repos via `gh`).
