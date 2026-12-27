# DECISIONS.md — EasyArr decision log

> Append-only. Newest at the bottom. Format:
> `### D-NNN — Title (YYYY-MM-DD)` · **Decision** · **Why** · **Alternatives considered**
> If a later decision replaces one, add a new entry and mark the old one "Superseded by D-NNN".

### D-001 — Public beginner product, not a personal setup (2026-10-30)
**Decision:** EasyArr is a public app in a community store (official Umbrel store later). Everything user-specific is detected or asked by the wizard.
**Why:** Owner's goal is that any beginner can set it up.

### D-002 — Service set for v1 (2026-10-30)
**Decision:** Gluetun, Prowlarr, Sonarr, Radarr, FlareSolverr, qBittorrent, SABnzbd, Lidarr, Bazarr, Jellyseerr, Jellyfin (bundled), Recyclarr, Unpackerr, Cleanuparr, plus EasyArr dashboard/wizard and wiring engine.
**Why:** Chosen by owner from a candidate list. Readarr excluded (retired upstream). Cleanuparr over Decluttarr because it has a web UI.
**Alternatives:** Transmission/Deluge, NZBGet, Overseerr, Plex, Autobrr, Tdarr, Mylar3 — not in v1.

### D-003 — VPN boundary (2026-10-30)
**Decision:** All downloading/searching services run inside Gluetun's network namespace with a kill switch. Dashboard/wizard, Jellyfin and Jellyseerr run outside.
**Why:** Wizard must be reachable before the VPN is configured; media streaming through a VPN breaks remote access and adds nothing.

### D-004 — All services always installed (2026-10-30)
**Decision:** Umbrel can't conditionally start containers per user, so every service is installed; the wizard decides what is wired and shown.
**Why:** Simplicity and reliability; idle *arr apps are cheap.

### D-005 — Single /data mount (2026-10-30)
**Decision:** `EasyArr/{downloads,media,backups}` on Umbrel storage, mounted as one `/data` in all file-handling containers.
**Why:** Hardlinks require a single mount point; also visible in Umbrel Files for beginners.

### D-006 — UI language (2026-10-30)
**Decision:** English only in v1, but fully i18n-ready from day one.

### D-007 — Dashboard tech stack (2026-10-30)
**Decision:** React + Vite + TypeScript frontend, Fastify + TypeScript backend, one container image; settings in JSON files, no database; pnpm workspaces.
**Why:** Most common stack, strong tooling, fits a small single-container app.

### D-008 — License (2026-10-30) — *Superseded by D-020*
**Decision:** GPL-3.0.
**Why:** Matches the *arr ecosystem; forks stay open.

### D-009 — Name (2026-10-30)
**Decision:** Working title **EasyArr** (replaced "EasyFlix": name clashes with an existing self-hosted streaming server and an unofficial Kodi add-on; "-flix" brand risk). Name defined in one place to allow renaming.
**Note:** Similar names exist ("Ezarr", "easiarr"); re-check before a major public launch.

### D-010 — Identity (2026-10-30)
**Decision:** GitHub `w1kyu`; store id `w1kyu`, store name "w1kyu Apps"; app id `w1kyu-easyarr`; images on `ghcr.io/w1kyu/`.

### D-011 — Look & feel (2026-10-30) — *"built from scratch" part superseded by D-020*
**Decision:** Look exactly like umbrelOS (dark, frosted glass, rounded, app-grid tiles), built from scratch.
**Why:** Feels native. umbrelOS is PolyForm Noncommercial → no code/asset copying; own logo/wallpaper so it's never mistaken for an official Umbrel component.

### D-012 — Service UIs behind the dashboard proxy (2026-10-30)
**Decision:** *arr/download-client UIs are reverse-proxied under `/apps/<service>/` behind the Umbrel login instead of published ports. Jellyfin + Jellyseerr get published ports.
**Why:** One login for beginners, fewer port conflicts, no exposed unauthenticated UIs.
**Fallback:** If a service can't run behind a sub-path, publish a port for it and log a new decision.

### D-013 — Live VPN reload without Docker socket (2026-10-30)
**Decision:** Custom image wrapping Gluetun; wrapper keeps the container (and network namespace) alive, restarts only the Gluetun process on config change, and enforces default-deny egress whenever Gluetun isn't running.
**Why:** Restarting the container detaches dependent containers; Docker socket is a security risk.

### D-014 — Wiring ledger semantics (2026-10-30)
**Decision:** Wiring is idempotent, records what it creates, never overwrites user changes, and does not auto-recreate resources the user deleted (only via explicit "Repair connections").

### D-015 — Backup & restore (2026-10-30)
**Decision:** Two layers — EasyArr state replay (always works) + native service backups (full fidelity). Manual backups optionally password-encrypted (AES-256-GCM/scrypt); automatic daily backups, keep 7, stored in `EasyArr/backups/`. Media and in-progress downloads never included.
**Why:** Owner wants to restore a full setup from an uploaded backup; state replay guarantees restore works even if a native backup format changes.

### D-016 — Support via AI help prompt (2026-10-30)
**Decision:** "Get help with AI" button generates a redacted, copy-paste prompt (context, system, state, problem, logs, docs links) combined with the diagnostics bundle; `llms.txt` published for AI assistants. Owner's idea.

### D-017 — Scope cuts for v1 (2026-10-30)
**Decision:** No notifications (v1.1), no remote access in wizard (docs: Tailscale), no external drives (v2), no mobile-app direct access (v2).

### D-018 — Agent continuity (2026-10-30)
**Decision:** CLAUDE.md + SPEC.md + PROGRESS.md + DECISIONS.md + prompts/ in the repo; every session reads first and updates PROGRESS last.
**Why:** Owner wants any new Claude agent to continue without re-explaining.

### D-019 — Two repositories (2026-10-30)
**Decision:** `w1kyu/easyarr` holds source, docs, CI and the app definition; `w1kyu/umbrel-app-store` is the community store, receiving the app folder on release.
**Why:** Keeps the store lean and makes a later official-store submission a matter of copying one folder.

### D-020 — MIT license + vendored umbrelOS code (2026-10-30)
**Decision:** EasyArr's own code is licensed **MIT**. UI code from umbrelOS may be copied into `vendor/umbrel/`, where it keeps its **PolyForm Noncommercial 1.0.0** license (verbatim LICENSE + PROVENANCE.md per file). EasyArr as a whole is therefore noncommercial-only. Umbrel logo/name/brand marks are never copied; wallpapers/images/fonts/icons only with clear origin and license. Rules in SPEC §14.1.
**Why:** Owner wants EasyArr to look exactly like umbrelOS; reusing its React + Tailwind UI code is the fastest way to a pixel-exact look. GPL-3.0 can't be combined with a noncommercial license; MIT can, and keeps EasyArr's own code freely reusable.
**Alternatives considered:** PolyForm Noncommercial for the whole project (simplest, but not OSI open source); asking Umbrel for a separate permission (still worth doing before an official store submission); keeping GPL and rebuilding the look from scratch (previous plan, D-008/D-011).
**Consequences:** No commercial use of EasyArr (sales, paid support, preinstalled hardware). Notices must ship in the Docker image and be linked from the About page. Re-confirm with Umbrel before submitting to the official store.

### D-021 — Workspace tooling baseline (2026-10-30)
**Decision:** Node 26 (current LTS, `.nvmrc` = `26`), pnpm 12, TypeScript **6.0.x** (pinned `~6.0`), ESLint 10 flat config with `typescript-eslint` strict + `eslint-config-prettier`, Prettier 3, Vitest 5 (root `vitest.config.ts` runs every `dashboard/*` package as a project). Packages export a custom `@easyarr/source` condition pointing at `src/index.ts`; typecheck uses it (no prior build needed), `tsconfig.build.json` disables it so builds consume `dist/`. Vitest aliases `@easyarr/shared` to its source.
**Why:** TypeScript 7 (native Go compiler) is out, but `typescript-eslint` 8.x only supports `<6.1`; staying on 6.0 keeps lint + typecheck on one compiler. The source condition avoids the classic "build shared before you can typecheck server" monorepo friction.
**Alternatives considered:** TS 7 without type-aware linting; TS project references (more config, slower feedback).
**Revisit:** when `typescript-eslint` supports TS 7.

### D-022 — Phase work runs from Hermes on the owner's Umbrel (2026-10-30)
**Decision:** Phases may be executed by the Hermes agent running on the owner's umbrelOS server (repo at `/opt/data/easyarr`) instead of Claude Code on a laptop. There, `gh` is not installed; GitHub actions (repo creation, CI status) use the REST API with the owner's token instead. The Docker daemon is not reachable from that sandbox, so Docker/buildx-dependent work (image builds, e2e) is verified in GitHub Actions, not locally.
**Why:** That's where the owner ran phase 00; installing a Docker socket into the agent sandbox would contradict the project's own security stance.
**Consequences:** Later phases that need local `docker compose` (01, 04, 05) must either run in CI or on a machine with Docker; note this in each phase's session log.

### D-023 — Storage path, data root and ownership (2026-10-30)
**Decision:** The shared media folder is mounted as `${UMBREL_ROOT}/data/storage/EasyArr:/data` in every file-handling container. Per-service config lives in `${APP_DATA_DIR}/data/<service>` → `/config` (committed `.gitkeep` scaffolding). The manifest declares `storage: dataRoot: data`. PUID/PGID `1000`, `UMASK=002`.
**Why:** umbrelOS 2.0 rewrites `${UMBREL_ROOT}/data/storage/...` to `${UMBREL_ROOT}/home/...` (shown as Files → Home → EasyArr), and older versions expect the legacy path. Official apps use the same convention (e.g. paperless). `dataRoot: data` lets users move app data to another drive on 2.0, and Umbrel's packaging guide asks new apps to include it. Umbrel installs package files as `1000:1000`.
**Alternatives considered:** `${UMBREL_ROOT}/home/EasyArr` directly (2.0-only); using the shared `Downloads` folder (mixes EasyArr data with the user's other downloads and breaks the "one EasyArr folder" promise in SPEC §6).

### D-024 — Phase 01 init container (2026-10-30)
**Decision:** Until phase 02, `init` is a pinned `busybox` one-shot that creates the `/data` tree and runs `chown 1000:1000` + `chmod 2775` on each folder of the tree. It never recurses, so it doesn't touch user files. Every service waits for it with `depends_on: condition: service_completed_successfully`. Phase 02 replaces it with the dashboard image's `init` command. The API-key strategy (seed vs read, SPEC §7.4) is decided there, where it's implemented.
**Why:** It needs no custom image yet and is idempotent. The compose condition is supported on umbrelOS: official apps such as affine and plane use it.

### D-025 — Temporary kill switch: Gluetun with an unusable WireGuard config (2026-10-30)
**Decision:** Until the VPN wrapper exists (phase 04), the `vpn` service runs plain Gluetun with `VPN_SERVICE_PROVIDER=custom` and WireGuard pointed at `192.0.2.1:51820`. That is TEST-NET-1 (RFC 5737), which is never routed. The keys are Gluetun's public documentation examples, not secrets. Gluetun brings up its firewall and keeps retrying, so the namespace has no route out. `FIREWALL_OUTBOUND_SUBNETS=${NETWORK_IP}/16` allows traffic to other containers on Umbrel's network.
**Why:** With no config at all, Gluetun exits. The container then restart-loops and dependent containers lose their namespace. A valid-but-dead config keeps the namespace alive with the kill switch active. CI proves it: `dev/stack.sh leaktest` checks IP, DNS and HTTP from inside the namespace on amd64 and arm64.
**Consequences:** The `vpn` container reports *unhealthy* until a real VPN is configured, so dependents use `condition: service_started`. Known gaps, closed by the wrapper (phase 04): (1) a sub-second window at container start before Gluetun installs its rules, (2) a Gluetun crash drops the rules and dependents lose networking until restarted.

### D-026 — Addressing VPN-side services: container names, not `vpn` (2026-10-30)
**Decision:** Code and config outside the VPN namespace reach VPN-side services as `w1kyu-easyarr_vpn_1:<port>`. Inside the namespace, services use `localhost:<port>`. Other services are reached as `w1kyu-easyarr_<service>_1`. SPEC §3/§5.2 updated.
**Why:** Every Umbrel app shares `umbrel_main_network`, so a short service alias like `vpn` could clash with another app's service. umbreld always sets `container_name: <app-id>_<service>_1`, and the official guide tells apps to use those names.

### D-027 — GPU via Umbrel's `GPU` permission (2026-10-30)
**Decision:** The manifest requests `permissions: [GPU]`, and the compose file maps no `/dev/dri` itself. Supersedes the options listed in SPEC §18.
**Why:** On umbrelOS 2.0, umbreld adds the host's GPU devices and groups to the app's services when a GPU exists and does nothing when there is none. It also strips manual `/dev/dri` mappings. The official Jellyfin app works the same way. Side effect: every EasyArr service gets the device mapping, not only Jellyfin. That's harmless, but it can't be scoped.

### D-028 — Image sources (2026-10-30)
**Decision:** Images come from these sources:
- linuxserver images from Docker Hub (`linuxserver/<app>:<version>`), like the official Umbrel apps.
- Gluetun from `qmcgaw/gluetun`.
- FlareSolverr, Recyclarr, Unpackerr and Cleanuparr from their official GHCR images.
- Jellyseerr is now **Seerr** (`ghcr.io/seerr-team/seerr`); the official Umbrel Jellyseerr app moved to it too. The service keeps the name `jellyseerr` for now (UI wording is decided in phase 06/07).

Every image is pinned as `tag@sha256:<multi-arch index digest>`. All images were checked for both `linux/amd64` and `linux/arm64`.
**Why:** These are maintained upstream sources, and Umbrel's linter accepts them (`--check-images` passes). Pinning by digest is required by CLAUDE.md and the Umbrel guidelines.

### D-029 — Host ports, restart policy, healthchecks (2026-10-30)
**Decision:**
- Ports: manifest port `39000`, Jellyfin `39096:8096`, Jellyseerr `39055:5055`. All three are unused in the official store and in Big Bear's community store. Jellyfin's `7359/udp` LAN discovery is **not** published, because it would collide with the official Jellyfin app.
- Restart policy: every long-running service uses `restart: on-failure`, the Umbrel convention.
- Healthchecks: added wherever the image has a usable HTTP endpoint and tool (curl/wget).

### D-030 — Dev stack + CI run the real Umbrel compose (2026-10-30)
**Decision:** `dev/docker-compose.dev.yml` is an *override* on top of the Umbrel compose, not a copy. It adds the `umbrel_main_network` network, the Umbrel container names, a disabled `app_proxy` and the dashboard published on 39000. `dev/stack.sh` sets Umbrel-like env vars and runs `up | wait | leaktest | down`. CI (`umbrel-app.yml`) runs Umbrel's official linter plus the stack + leak test on amd64 **and** arm64 runners.
**Why:** One source of truth for the stack. It also gives a real Docker test of the kill switch even though the agent sandbox has no Docker (D-022). This still doesn't replace testing on a real Umbrel.

### D-031 — init seeds configs; API keys: seed + adopt (2026-10-30)
**Decision:** `init` (dashboard image, `node dist/index.js init`, run as root) creates the `/data` tree and writes EasyArr's `state.json` and `secrets.json` (both chmod 600). It also prepares the service configs:
- **Servarr** (`config.xml`):
  - **ApiKey:** if the config already has a valid key, EasyArr adopts it; otherwise it uses the key in `secrets.json` or generates one.
  - **Owned keys, always re-applied:** `Port`, `UrlBase=/apps/<id>`, `BindAddress=*`.
  - **Only on first creation:** `AuthenticationMethod=External` (Umbrel login protects the proxy) and `UpdateMechanism=Docker`.
- **qBittorrent:** written in the qBittorrent 5 layout (`[WebUI]` section). qBittorrent moves legacy `[Preferences] WebUI\*` keys only once (gated by `[Meta] MigrationVersion`), so init removes legacy duplicates of the keys it owns. EasyArr owns `Port=8090`, the auth-subnet whitelist (`${NETWORK_IP}/16`) and `HostHeaderValidation=false`. Defaults it sets once: the save path under `/data/downloads/torrents` and temp path off.
- **SABnzbd:** EasyArr owns `api_key`/`nzb_key` (adopted if present), `port=8080`, and adds `w1kyu-easyarr_vpn_1` to `host_whitelist`. Defaults it sets once: the download folders.

All other values are left alone. A second run changes nothing (unit-tested, and `dev/stack.sh leaktest` checks it in CI). Bazarr, Recyclarr, Unpackerr and Cleanuparr configs, plus sub-path specifics (SABnzbd `url_base`, qBittorrent reverse-proxy settings), move to phase 05, where the proxy is built and can be tested.
**Why:** Seeding means EasyArr knows every key before services start (SPEC §7.4), and adopting existing keys keeps installs from earlier versions and user changes intact. Folders only get mode/owner fixes and init never recurses, so it never touches media files.
**Alternatives considered:** reading keys back after first start, as Umbrel's media-app-configurator does. That means slower first runs and more moving parts.

### D-032 — No HSTS, no upgrade-insecure-requests (2026-10-30)
**Decision:** Helmet's security headers are on, with a strict CSP (`default-src 'self'`; inline styles allowed for Radix/motion), but **HSTS and `upgrade-insecure-requests` are disabled**.
**Why:** umbrelOS serves every app over HTTP *and* HTTPS on `umbrel.local`. HSTS would force HTTPS for every app on that host, and the CSP upgrade would break plain-HTTP access.

### D-033 — Web stack details + how vendored code is wired in (2026-10-30)
**Decision:**
- **Stack:** React 19, Vite 8, Tailwind 4 (`@tailwindcss/vite`, the vendored `tailwind.config.ts` loaded via `@config`), react-router 8, TanStack Query 5, i18next/react-i18next, Radix, sonner, lucide.
- **Import aliases:** `@/…` resolves to `src/vendor/umbrel/` so vendored files keep their upstream imports unchanged. Our own code uses `~/…`.
- **Lint/format:** the vendor folder is excluded from ESLint and Prettier and is guarded instead by `scripts/check-vendor.mjs`, which is part of `pnpm lint`.
- **TypeScript:** the web `tsconfig` stays `strict` but turns off `noUnusedLocals`/`noUnusedParameters`, because upstream code trips them. ESLint still catches unused code in our own files.
- **App name in HTML:** `index.html` gets the app name injected from `brand.ts` by a tiny Vite plugin.
**Why:** It's the least invasive way to reuse upstream code verbatim while keeping our own code strict.

### D-034 — Dashboard image + publishing (2026-10-30)
**Decision:**
- **Build:** `dashboard/Dockerfile` builds the JS once on `$BUILDPLATFORM`, then `pnpm deploy --prod`s the server. The runtime is `node:26.13.0-alpine` (pinned), with `serve` running as `node` (uid 1000).
- **Notices:** license notices go in `/licenses`.
- **init as root:** the compose file runs `init` with `user: "0:0"` so it can fix ownership.
- **CI tags:** `.github/workflows/image.yml` pushes `ghcr.io/w1kyu/easyarr` for amd64 + arm64 as `edge` and `sha-<short>` on main, and as semver on `v*` tags. It also runs a smoke test: health, SPA, licenses, and `init` run twice.
- **Pinning:** the Umbrel compose pins `sha-<short>@<index digest>`.
- **Visibility:** the GHCR package is public (anonymous pulls verified).
- **Existing installs:** a `hooks/pre-start` creates the new `data/easyarr` mount source, since umbrelOS only copies `data/` scaffolding on fresh installs.
**Why:** Fast multi-arch builds without running pnpm under QEMU. It follows the Umbrel image-pinning rules and is a safe update path from 0.0.1.

### D-035 — Own visual identity (2026-10-30)
**Decision:**
- **Logo:** a violet→blue rounded square with a play triangle and a down chevron (`assets/icon.svg`), approved by the owner. The store manifest's `icon` points to its raw GitHub URL.
- **Wallpaper:** a tiny pre-blurred WebP generated by `scripts/make-wallpaper.py`, so no full-screen CSS blur is needed.
- **Service tiles:** our own Lucide-icon tiles instead of upstream logos (trademarks).
**Why:** SPEC §14 requires our own identity. The pre-blurred image is cheap on low-power devices; a headless test showed full-screen CSS blur stalling rendering.

### D-036 — Account step: username rules, password hashing and strength (2026-10-31)
**Decision:**
- **Username:** 2–32 characters, letters/digits/`.`/`_`/`-`, starting with a letter or digit. That's a strict subset of what Jellyfin accepts (`^(?!\s)[\w\ \-'._@+]+(?<!\s)$`), so it also works in every other service and in URLs.
- **Password:** 8–128 characters, and a strength score of at least "okay" (2 of 4). The score comes from our own small estimator in `@easyarr/shared` (common-password list, username check, repeats/sequences, length × character variety). The web meter and the server use the same function.
- **Storage:** `state.json` keeps the username plus an **scrypt** hash (Node's built-in crypto, N=16384, r=8, p=1, random salt). The plaintext is only in `secrets.json` (needed for Jellyfin in phase 05), registered for log redaction as soon as it's saved. The API never returns either — only `hasPassword`. Leaving the fields empty later keeps the saved password.
- **Schema:** `state.json` and `secrets.json` go to schema v2 (`account`, nullable) with migrations.
**Why:** zxcvbn-style libraries are 400 KB+ and still need tuning for beginners; a few clear rules plus a meter are enough to stop "password123". scrypt needs no native module on arm64/amd64.

### D-037 — System check details (2026-10-31)
**Decision:**
- **RAM thresholds with slack:** ❌ below 3.5 GiB, ⚠️ below 7 GiB, ✅ otherwise. The OS reports less than the size on the box (an "8 GB" Pi shows ~7.6–7.8 GiB), so the SPEC's 4/8 GB limits are compared against what such boards actually report.
- **Disk:** free space of the `/data` mount, which the dashboard now gets **read-only** (`${UMBREL_ROOT}/data/storage/EasyArr:/data:ro`). Shown in GB/TB (decimal, like drive labels). Unreadable → ⚠️, not ❌.
- **GPU:** detected from what umbreld maps in for `permissions: [GPU]` (D-027): `/dev/dri/renderD*` → Intel/AMD, `/dev/nvidia*` or `NVIDIA_VISIBLE_DEVICES` → NVIDIA. None → ⚠️ with "Jellyfin works, transcoding is slow".
- **❌ never blocks:** the user can continue after ticking "I understand…" (SPEC §8). The server enforces the tick.
- Facts are collected on the server; verdicts are computed by `evaluateSystem` in `@easyarr/shared` (unit-tested).

### D-038 — State-changing API calls must be JSON (2026-10-31)
**Decision:** Every non-GET `/api/*` request must have `Content-Type: application/json`, otherwise the server answers 415.
**Why:** The dashboard sits behind the user's Umbrel login cookie. Browsers can send cross-site `text/plain`/form posts without a CORS preflight; JSON needs a preflight we never answer. This blocks CSRF without tokens. (Fastify would otherwise parse `text/plain` bodies.)

### D-039 — Wizard framework (2026-10-31)
**Decision:**
- **One registry, two halves.** `@easyarr/shared/wizard.ts` holds order, `isVisible(answers)`, stored-answer schemas and the "no skipping ahead" rule; the server enforces it (409 on skipping). `web/features/wizard/steps.tsx` maps each id to title/intro/help page/form.
- **URL per step** (`/setup/<step>`). A refresh stays on the step; `/` and `/setup` redirect to the first unfinished step. Answers are saved per step on **Next** (`POST /api/wizard/:step`).
- **Steps are plain forms** (`formId`, `view`, `onSaved`) without wizard chrome, so Settings can reuse them (SPEC §12). The wizard's Next button submits them via `form=`.
- **Validation messages are i18n keys** in the shared zod schemas; the web shows them via `t()`, a test checks every key exists.
- **Help viewer:** `docs/*.md` are bundled with `import.meta.glob` (one small chunk per page) and rendered with `react-markdown` + `remark-gfm` (MIT, no raw HTML). "What's this?" opens a dialog; `/help/<page>` shows the page.
- **After step 4** (until phase 04): the home screen says the first part is done and offers "Review your answers".
- **E2E:** Playwright (`e2e/`) walks steps 1–4 as one user, including refresh, help dialog and validation. It runs against a local dashboard with temporary state (CI job `Wizard e2e`) and against the full Docker stack in `umbrel-app.yml`.

### D-040 — VPN container: wrapper around Gluetun, kill switch owned by EasyArr (2026-10-31)
**Decision:** The `vpn` service runs `ghcr.io/w1kyu/easyarr-vpn` = Gluetun v3.41.3 + a POSIX-shell wrapper (PID 1 under tini).
- The wrapper applies a **default-deny** firewall (only loopback and the Docker network subnet are allowed, plus a guard rule that drops anything leaving the Docker interface without its own source address) *before* anything else, and again whenever Gluetun isn't running (waiting for settings, reload, crash, shutdown). Inbound from the Docker network to service ports always works, so the dashboard can reach Sonarr & co. even without a VPN.
- It never exits on VPN changes: the dashboard writes `vpn.env`; the wrapper restarts only the Gluetun process. Crash loops back off; the counter resets after 5 stable minutes.
- `vpn.env` keys are **allowlisted** (provider, protocol, credentials, server filters, port forwarding). Firewall, DNS, control-server and other Gluetun settings can't be changed from the dashboard side, so a bug or attacker there can't switch the kill switch off.
- An **iptables guard** shadows every iptables binary Gluetun may call and turns `-P OUTPUT/FORWARD ACCEPT` into DROP (Gluetun resets policies to ACCEPT while reconfiguring).
- The container health check means "kill switch in place", not "VPN connected" — a container without a VPN account is healthy and safe.
**Why:** Plain Gluetun exits or opens up while reconfiguring and needs a container restart (which restarts every service in the namespace) for new settings. SPEC §5.3 requires zero leaks in every state. Tested: `vpn/test/smoke.sh` in CI (amd64 + arm64): unconfigured, invalid config, reload and crash → no egress; Docker network → service port works.

### D-041 — VPN files, control-server auth, API access (2026-10-31)
**Decision:**
- `${APP_DATA_DIR}/data/vpn` is `/gluetun` in the vpn container and `/vpn` in the dashboard. `easyarr/` (0700, uid 1000) holds `vpn.env` + `custom/` (0600, written by the dashboard), `status.json` + `gluetun.log` (written by the wrapper). Secrets also live in `secrets.json`; `state.json` keeps only non-secret settings and the last test result.
- Gluetun's control server (:8000) is locked with an **API key** (`auth/config.toml`, written by init; the wrapper writes a random lock-out key if the file is missing). The dashboard sends it as `X-API-Key`.
- The dashboard's `/api/*` (except `/api/health`) only answers **loopback and Umbrel's app gateway** (`NETWORK_IP + 1`), by socket address (X-Forwarded-For is ignored). Every Umbrel app shares one Docker network; without this any other app could read or change EasyArr's VPN settings.
- Wizard step 5 is "configured" only after a passed connection test of the *current* settings; "skip" keeps the kill switch closed.
- The "home IP hidden" check asks a public what-is-my-IP service from the dashboard (outside the VPN) and compares it with Gluetun's public IP. If that service is unreachable the test passes but says it couldn't double-check.
**Why:** SPEC §5.4/§9; least privilege between containers.

### D-042 — VPN provider catalog and server list (2026-10-31)
**Decision:** `@easyarr/shared/vpn-providers.ts` lists every Gluetun provider with per-protocol fields, port-forwarding support (`auto` / `static` / `none`) and a tutorial. Groups: *Best for torrents* (port forwarding: Proton VPN, PIA, AirVPN, PrivateVPN, Perfect Privacy), *Also works*, *Custom* (WireGuard `.conf` / OpenVPN `.ovpn`). Tests compare it with Gluetun's own provider/WireGuard/port-forwarding lists. Server locations come from Gluetun v3.41.3's `servers.json` (`scripts/gen-vpn-servers.mjs`, checked in CI with `--check`), so the country picker only offers locations Gluetun can actually select (incl. "port forwarding only" and "free only" filters). IPv6 WireGuard addresses are dropped (Docker on Umbrel has no IPv6). Port forwarding: the dashboard keeps qBittorrent's listening port equal to the forwarded port (every 30 s and right after a passed test).
**Why:** One source of truth for the form, the validation and Gluetun's settings; a beginner can't pick a combination Gluetun would reject.

### D-043 — No name lookups through Docker's DNS from the VPN namespace (2026-10-31)
**Decision:** The kill switch drops all traffic to Docker's embedded DNS (`127.0.0.11`) from the VPN namespace, permanently (also while Gluetun runs). VPN-side apps resolve names only through Gluetun's DNS (127.0.0.1), which works only through the tunnel. Consequence: VPN-side apps can't resolve other containers by name; they talk to each other via `localhost`, and anything that must reach Jellyfin/Jellyseerr from inside the VPN namespace goes through the dashboard or a fixed address (phase 05).
**Why:** The stack leak test found that, with no VPN connected, apps could still *look up* names: `127.0.0.11` is loopback (allowed) and Docker answers by asking the host's resolver outside the VPN, so the internet provider would see which trackers/indexers are being looked up. Plain Gluetun hid this by pointing `resolv.conf` at itself; the wrapper restores Docker's file while Gluetun is stopped.

### D-044 — Kill-switch guard rule moves to the mangle table (2026-10-31)
**Decision:** The guard rule from D-040 (packets leaving the Docker interface must carry its own address) lives in `mangle POSTROUTING` instead of `filter OUTPUT`. The filter table only holds rules Gluetun's own parser understands (no negated addresses, no custom chains). The health check looks for the guard there; the image smoke test checks that the filter rules are parseable and lets Gluetun reconnect between several real servers (made-up key) without a single "cannot remove outdated" error, at most one VPN-server rule left and no egress.
**Why:** The owner's first real VPN connection (Proton, WireGuard) logged `cannot remove outdated VPN connection rule … ParseAddr("!10.21.0.16")` on every reconnect. Gluetun deletes its own rules by parsing `iptables -L`; our negated-source rule broke that parser, so every reconnect left the previous server's allow rule behind. Not a leak (those rules only allow the VPN protocol to VPN servers), but the rule list grew forever and Gluetun's firewall state drifted from what it believes. Gluetun never reads or changes the mangle table, and POSTROUTING sees the final output interface and source address, so the guard keeps the same effect.

### D-045 — Service proxy: one prefix per service, CSRF checked by the proxy (2026-10-31)
**Decision:** The dashboard proxies `/apps/<service>/` (HTTP + WebSocket) with `@fastify/http-proxy`. Services with a URL-base setting (Sonarr, Radarr, Lidarr, Prowlarr, SABnzbd, Bazarr, Cleanuparr) get the path unchanged; qBittorrent has none and gets it without the prefix (its web UI only uses relative links). `/apps/*` answers only loopback and Umbrel's gateway, like `/api/*` (D-041). The proxy itself refuses cross-site requests: any non-GET request or WebSocket handshake whose `Origin` (or, without Origin, `Referer`) isn't the page's own host gets 403; afterwards Origin/Referer are dropped, because the services would compare them with their own address (qBittorrent's CSRF check would refuse every POST). The dashboard's security headers (CSP) don't apply to proxied responses; the services send their own. A service that doesn't answer → a friendly "isn't answering, try again" page (`/unavailable/<service>`) for page loads, 502 for API calls.
**Why:** SPEC §5.5: one login (Umbrel's) for beginners. Inside the apps, authentication is off (External / subnet whitelist), so the proxy must be the gate: only the Umbrel gateway reaches it, and another website can't make the logged-in browser change things through it. Umbrel's app gateway keeps the browser's Host header (`changeOrigin: false` in umbreld's app-gateway), so comparing Origin with Host works.

### D-046 — Only the dashboard and the request page may connect to the VPN-side services (2026-10-31)
**Decision:** The VPN wrapper accepts *new* connections from the Docker network only from the addresses listed in `easyarr/allowed-clients`. The dashboard writes that file every 30 s: its own address plus the request page's (Jellyseerr talks to Sonarr/Radarr; its last known address is kept while it's down). The rule lives in the mangle table (chain `EASYARR_IN`, jumped to from `PREROUTING` for the Docker subnet), next to the D-044 guard. A missing or empty list allows the whole network, so a fresh start works before the dashboard has written it; the dashboard never writes an empty list. Replies to connections the services open themselves aren't affected, and VPN traffic never comes from the Docker subnet. Only well-formed IPv4 addresses are accepted, at most 16.
**Why:** Every Umbrel app shares one Docker network (`umbrel_main_network`). With authentication off inside the apps (D-045), any other installed app could otherwise control Sonarr, qBittorrent & co., read their API keys, or use FlareSolverr as an open browser. SPEC §5.5 assumed "only reachable via the dashboard"; this makes it true. Container addresses change when containers are re-created, hence the timer. Spoofing another container's address doesn't help an attacker: TCP replies go to the real owner of the address.

### D-047 — The wiring ledger: EasyArr remembers what it made, and respects what you delete (2026-11-01)
**Decision:** Every thing the wiring engine creates or adopts (download client, root folder, Prowlarr app, Jellyfin library, …) is recorded in `state.json` (`wiring.ledger`: key, service, id, name, adopted). A normal run creates only what isn't recorded yet; something recorded but gone was deleted by the user and stays deleted (a note says so). "Repair connections" re-creates it. Before creating, a step looks for an equivalent the user already has (same host/port, same folder, same name) and adopts it instead of adding a duplicate. One-time settings (hardlinks on, completed download handling, Bazarr's language profile, Jellyfin hardware acceleration, …) are applied once and remembered in `wiring.applied`; after that they're the user's. Steps run in a fixed order and each waits for the services it needs, which depend on the plan (a torrent-only setup never waits for SABnzbd).
**Why:** SPEC §10.2: wiring runs again on every start and after every settings change, so it must be idempotent and must never fight the user. Comparing every field to a desired state would undo the user's own changes; remembering ids is enough to tell "missing because new" from "missing because deleted".

### D-048 — Recyclarr syncs only when EasyArr asks (2026-11-01)
**Decision:** The Recyclarr container keeps its official image but runs a small loop instead of its cron: it syncs when the dashboard drops `.easyarr/sync-request` into its config folder and writes `last-sync.json` (exit code, time) and `last-sync.log`. The dashboard (which mounts that folder) writes `recyclarr.yml` from the quality choice with self-contained profiles named "EasyArr (…)" and asks for a sync only when that file changed or the profiles are missing in Sonarr/Radarr. No sync at start, no daily timer.
**Why:** Every sync resets the profiles it manages to the TRaSH guide, so a timer would quietly undo a user's tweaks; users who want their own profile clone the EasyArr one (the config file says so). Recyclarr 8 removed include templates, so the config must be complete. Embedding Recyclarr in the dashboard image would need a .NET runtime and git (research: bazarr-recyclarr.md §8).

### D-049 — Service setup the apps can't do through their API is seeded by init (2026-11-01)
**Decision:** init also writes: Bazarr's `config.yaml` (URL base `/apps/bazarr`, its API key, Sonarr/Radarr addresses and keys; connections off until the wiring engine has made the language profile), Unpackerr's `unpackerr.conf` (Sonarr/Radarr/Lidarr on localhost with their URL bases, web UI off), SABnzbd's `url_base = /apps/sabnzbd`, and qBittorrent's `LocalHostAuth=false` + `ReverseProxySupportEnabled=false`. Cleanuparr gets `BASE_PATH=/apps/cleanuparr`. Only values EasyArr owns are compared and put back; Bazarr's file is compared by parsed value, because Bazarr rewrites it with every default on start.
**Why:** Bazarr and SABnzbd read their URL base once at start (changing it through the API restarts SABnzbd); Unpackerr has no API. Sonarr & co. reach qBittorrent on localhost (shared VPN namespace) without a password; the inbound allowlist (D-046) keeps others out. With reverse-proxy support on, qBittorrent would check the browser's forwarded address instead of the dashboard's and lose the whitelist; for the same reason the proxy drops X-Forwarded-For (SABnzbd refuses non-private forwarded addresses, e.g. via Tailscale).

### D-050 — Usenet accounts: entered in the wizard, secrets by entry id, tests optional (2026-11-01)
**Decision:** Step 6 takes 1–5 providers and 1–10 indexers. Server/indexer settings are wizard answers in state.json; each password/API key lives in `secrets.json → usenet.{servers,indexers}[<entry id>]` (schema v4) and is never sent back — the view only lists which ids have one, an empty field keeps it, removed entries lose theirs. Provider presets fill host/port/connections (values checked on the providers' own pages, `usenet-presets.ts`); indexer presets are Prowlarr's own built-in Newznab list (Prowlarr 2.7.0 `Newznab.cs`), so EasyArr recommends nothing. "Test" asks SABnzbd (`mode=config&name=test_server`, POSTed so the password is never in a URL) and Prowlarr (`POST /indexer/test`) — through the VPN, like real downloads — and maps their messages to plain reasons (a failure while the VPN is down is reported as "no VPN"). Passing a test is not required to continue. Wiring then adds each server to SABnzbd (named after its host, adopting a server for the same host) and each indexer to Prowlarr ("EasyArr – <name>", the preset's own Prowlarr template when there is one, else Generic Newznab; Prowlarr's save-time test reports a wrong key in the checklist).
**Why:** Beginners make typos; testing where they type is the cheapest place to catch them, but someone who skipped the VPN (step 5) can't test anything yet and must still be able to finish. Ids instead of host names keep a secret attached when the user edits the address.

### D-051 — Torrent indexers: added by the user in Prowlarr, checked by EasyArr (2026-11-01)
**Decision:** Step 7 shows the guide (`docs/indexers.md`) next to a button that opens `/apps/prowlarr/` in a new tab and a live count of Prowlarr's indexers (polled every 10 s). "Next" saves `mode: added`, which the server only accepts when Prowlarr really has ≥1 indexer; with none, the button becomes "Do this later" with an honest confirmation (`mode: later`, the Finish tour reminds them).
**Why:** SPEC §8: EasyArr never suggests trackers, so the user must pick them in Prowlarr; a server-side check means "I added one" can't be a lie by accident. Adding sites needs the VPN, so "later" must exist.

### D-052 — Step 8: language means subtitles and Jellyfin metadata; presets map to TRaSH profiles (2026-11-01) — language part superseded by D-066
**Decision:** Libraries (≥1 of movies/TV/music), one language from a list of ISO 639-1 codes that Bazarr and Jellyfin both take unchanged (names from `Intl.DisplayNames`, no translations to maintain), and a quality preset (Best / Balanced (default) / Save space, mapped as in D-048 and EasyArr's Lidarr profile). The language sets Bazarr's first language profile and the Jellyfin libraries' metadata language/country; downloads stay in their original language (no dubbed-release preferences). Without step 8 answers (older installs, the stack test) the plan keeps phase 05's defaults: all libraries, English, Balanced.
**Why:** "Preferred language" for a beginner means "what I read"; choosing dubbed releases would need per-language TRaSH profiles and custom formats, which is v2 material.

### D-053 — Finish: the wizard is complete only after a wiring run; changes re-open it (2026-11-01)
**Decision:** Step 9 runs the wiring with the live checklist (SSE). It completes with `result: ok` (needs a successful last run) or, after an explicit "Finish anyway", `result: problems` (needs any run); the home screen then offers "Try connecting again". Saving any earlier step removes `finish` from the completed steps, so a changed answer is applied by running Finish again. Failed steps get a plain explanation per error code/step (VPN for the TRaSH sync and indexers, "still starting" for unreachable services) with the raw message under "Technical details". "Get help with AI" is a disabled placeholder until phase 09. The temporary `/dev/wiring` page is removed (Settings → Repair in phase 07).
**Why:** The wizard answers are only promises until the wiring applied them; letting a user finish with known problems (e.g. no VPN yet) is more honest than trapping them in the wizard.

### D-054 — Browser tests run against the same fakes as the wiring unit tests (2026-11-01)
**Decision:** The in-memory service fakes moved to `server/src/wiring/testing/fake-world.ts` (erasable TypeScript only, excluded from the build). `e2e/fake-services.mjs` loads it with Node's built-in type stripping and serves each service on a local port (`EASYARR_SERVICE_URLS`), seeds the API keys init would write and plays the Recyclarr runner. Playwright starts one fresh dashboard per flow (wizard details, torrents only, Usenet only, both). Against the real stack only the wizard spec runs; its Finish step wires the real services there.
**Why:** One set of fakes to keep honest (they are tuned to real fresh-install answers, phase 05), and the full first run can be tested without Docker or a VPN account in every CI run.


### D-055 — Low-quality (LQ) releases are a last resort, not blocked; 1080p Bluray + WEB rank equally in Balanced (2026-11-05)
**Decision:** EasyArr's Recyclarr config overrides the TRaSH guide in two places. (1) The custom formats "LQ" and "LQ (Release Title)" score −10 each instead of −10000, and every EasyArr profile's minimum custom-format score is −20 instead of 0. (2) Balanced movies (TRaSH "HD Bluray + WEB") put Bluray-1080p, WEBDL-1080p and WEBRip-1080p into one group "Bluray/WEB 1080p" (cutoff), with Bluray-720p below it. Every other unwanted format (BR-DISK, 3D, x265 HD, …) stays at −10000.
**Why:** The owner's first real request stayed "Missing": all four releases came from LQ groups (YTS & co.), which the guide blocks, and that is often all public torrent sites have. An LQ release now gets taken only when nothing normal exists at that quality, and Radarr/Sonarr upgrade it later (upgrades on, minimum upgrade +1, cutoff score 10000). Radarr and Sonarr compare quality before score (`DownloadDecisionComparer`), so with the guide's Bluray-1080p ranked above WEB 1080p, an LQ "Bluray" (typical for YTS) would beat a good WEB-DL and never be replaced. In one group the score decides, and the guide's tier scores already rank good Bluray groups (1700–1800) above WEB ones (1600–1700). No other guide score lies between −20 and 0 (the closest are −51 and −10000). The other presets already have one group per resolution. The rule for users: LQ only when there's nothing better at the same resolution. Proven against the real images by `dev/recyclarr-test.sh` (CI job "Recyclarr profiles"), including a v0.0.8 profile being converted.

### D-056 — The wiring runs again silently on every app start once the setup is finished (2026-11-05)
**Decision:** After the dashboard starts listening, it schedules a wiring run in mode `startup` (30 s, then retries after 2 and 10 minutes while a run fails), only if the wizard's Finish step is complete. If a run is already going, it waits for the next slot.
**Why:** SPEC §10 asks for it, and an update's wiring changes (e.g. D-055's new Recyclarr config) otherwise never reach existing installs. The engine already never re-creates what the user deleted outside "repair" (D-047), so this is safe to repeat. Each step waits up to 3 minutes for its service.

### D-057 — Cleanuparr's Queue Cleaner and proactive search are switched on by the wiring (2026-11-07)
**Decision:** `cleanuparr.setup` also (1) enables the Queue Cleaner (every 5 min; 3 strikes for "downloading metadata" ≈ 15 min, 3 for errored public torrents), (2) adds one stall rule "EasyArr – stalled downloads" (public torrents, 0–100 %, 6 strikes ≈ 30 min without progress, progress resets the count), and (3) turns on the Seeker's proactive search for every Sonarr/Radarr instance (every 5 min, monitored items, cycle ≥ 1 day). Queue Cleaner and Seeker are `once` settings: a user who switches them off keeps them off; the stall rule is a ledger resource (D-047).
**Why:** The owner's third request hung on "downloading metadata" for 20+ min and a second never reached qBittorrent. Cleanuparr was wired but did nothing, because a fresh Cleanuparr ships with the Queue Cleaner off and no rules. On removal Cleanuparr deletes through Sonarr/Radarr with `blocklist=true&skipRedownload=true` and queues its own replacement search (Seeker `SearchEnabled`, on by default), so a dead torrent gets replaced by another release without the user. Sonarr/Radarr search a missing item only once, when it's added, and later only via RSS, so a request with no release at that moment stays "Missing". Proactive search tries again. Private torrents are left alone (tracker ratio rules). Source: Cleanuparr v2.10.12 `QueueCleanerConfigController`, `QueueRulesController`, `SeekerConfigController`, `QBitServiceQC.CheckIfStuck`, `ArrClient.GetQueueDeleteUrlQuery`, `QueueItemRemover` (https://github.com/Cleanuparr/Cleanuparr/tree/b7d5918fbb4813427ce8c07f23830a12a1561c77/code/backend).

### D-058 — Seerr's "Open in Sonarr/Radarr" links go through the dashboard proxy (2026-11-08)
**Decision:** The wiring sets Seerr's `externalUrl` for Sonarr/Radarr to `<publicUrl>/apps/<name>`, where `publicUrl` = `http://${DEVICE_DOMAIN_NAME}:39000` (Umbrel's device domain, default `umbrel.local`; `EASYARR_PUBLIC_URL` overrides). Existing installs get it once on the next wiring run (startup, D-056); an external URL the user set is kept.
**Why:** Without `externalUrl` Seerr links to `hostname:port`, i.e. the container name `w1kyu-easyarr_vpn_1:7878`, which no browser resolves (owner report). Seerr is published on its own port (39055), so the link has to be absolute; the device domain is what Umbrel itself uses for app links. Limitation: from outside the LAN (e.g. Tailscale with another host name) the link still says `umbrel.local`. Seerr's GET returns entries unmasked and PUT replaces them (`server/routes/settings/radarr.ts`, seerr@564bfb0), so GET → set `externalUrl` → PUT is safe.

### D-059 — Dashboard status: one polled endpoint, short cache, no new dependencies (2026-11-08)
**Decision:** `GET /api/status` returns everything the home screen shows. The web polls it every 5 s while the tab is visible. Service probes are cached for 4 s and shared by concurrent requests. Each probe asks the service's own status endpoint with a 4 s timeout (Servarr `system/status`, qBittorrent `app/version`, SABnzbd `mode=version`, Bazarr `system/status`, Jellyfin `/System/Info/Public`, Cleanuparr `/api/status`, FlareSolverr `/`). Seerr shows no version: its `/api/v1/status` calls GitHub on every request. Recently added comes from Jellyfin `/Items` (cached 60 s) and posters go through `/api/media/:id/image`, so the CSP stays `img-src 'self'`. Warnings: VPN not set up (unless skipped) or down; less than 10 % disk free; a used service down (VPN-side services are left out while the VPN is down, so the VPN warning stands alone); the last wiring run failed; the official Jellyfin app is installed (DNS lookup of `jellyfin_server_1`, the container name in umbrel-apps/jellyfin); an update is available. The update check compares Umbrel's `APP_VERSION` with the version in the store's `umbrel-app.yml` (cached 6 h); the repo has no GitHub releases and the image only knows its commit. The log viewer shows the VPN log (minus the dashboard's own status calls) and the logs Sonarr/Radarr/Lidarr/Prowlarr/qBittorrent show in their UIs, with every known secret masked on the server.
**Why:** One request per poll keeps the page simple and cheap on a small server; nothing here needs Docker access (no socket, SPEC §17).

### D-060 — Settings → Account is read-only for now (2026-11-08) — *password part superseded by D-112*
**Decision:** Settings shows the username and explains how to change the password in Jellyfin. Changing the account from EasyArr comes later.
**Why:** Jellyfin and Seerr only take the account on the first run (`jellyfinKey` → `completeStartup`). Saving a new password in EasyArr would leave Jellyfin on the old one, and a later run that needs to log in would fail with "Jellyfin was already set up with a different account". Changing it properly needs Jellyfin's password API and Seerr's session handling. That is noted under Ideas / later.

### D-061 — A changed setting is applied at once with a full wiring run (2026-11-08)
**Decision:** Settings sections reuse the wizard step forms. "Save" stores the step (which re-opens Finish, D-053), then runs the whole wiring with the live checklist and saves Finish again (`ok`, or `problems`, which keeps the dashboard's repair warning). If the change needs another step first (e.g. Usenet after switching to "Both"), the wizard continues at that step. Advanced offers "Run the setup again" and "Repair connections".
**Why:** The engine is idempotent and never overwrites user changes (D-047), so a full run is safe and needs no per-setting mapping of which steps to repeat. A run on an installed system takes seconds.

### D-062 — Paused search sites are re-tested every 5 minutes (2026-11-09)
**Decision:** The dashboard runs an `IndexerHealer` (1 min after start, then every 5 min, only while the VPN is connected or deliberately skipped). It lists Prowlarr's enabled indexers and `GET /indexerstatus`, and tests (`POST /indexer/test` with the stored resource) each one whose `disabledTill` is in the future. Then it does the same in the Sonarr/Radarr/Lidarr the setup uses, unless every Prowlarr site is still paused (their indexers point at Prowlarr). When every enabled Prowlarr site is still paused, the home screen shows `indexersDown` ("Search sites can't be reached", button to the VPN settings), except while the VPN or Prowlarr is down.
**Why:** On 2026-11-07 the owner's sites were unreachable for a while; Prowlarr and the apps then backed off for hours (Servarr `EscalationBackOff` goes up to 24 h, and Prowlarr answers the apps with 429 meanwhile), so nothing downloaded long after the sites were back (confirmed reachable on 2026-11-09 from inside the VPN). A successful test clears the pause at once (`IndexerFactory.Test` → `RecordSuccess`, [Prowlarr v2.7.0](https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Core/Indexers/IndexerFactory.cs#L255-L273), same in [Sonarr](https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/NzbDrone.Core/Indexers/IndexerFactory.cs#L109-L127)); a failed one raises the level by at most one (`ProviderStatusServiceBase.RecordFailure`), so recovery takes at most ~5 minutes whatever the level. One test is one search per paused site per 5 min, far below any site's limits.

### D-063 — Lower minimum sizes so last-resort LQ releases aren't rejected as "too small" (2026-11-09)
**Decision:** EasyArr's Recyclarr config overrides the guide's minimum size (MB per minute) for WEBDL, WEBRip and Bluray: 5 at 720p, 10 at 1080p, 20 at 2160p, in Radarr and Sonarr, for every preset. Maximum and preferred sizes stay as the guide (or the preset's `preferred_ratio`) sets them; other qualities (HDTV, Remux) keep the guide's minimums.
**Why:** After D-055 the owner's requests still stayed "Missing" when every release came from YTS & co.: interactive search showed them with score −10 (accepted), but the guide's minimum sizes rejected them (Bluray-1080p 50.8 MB/min ≈ 6 GB for two hours; a YTS 1080p is ~2 GB ≈ 16 MB/min, a 720p ≈ 8 MB/min). The LQ score still ranks such releases last and upgrades replace them; samples and fakes below the floor stay rejected. Recyclarr 8.8.1 supports per-quality overrides (`QualitySizeItemConfigYaml`, `QualitySizePlanComponent.MergeQuality`, https://github.com/recyclarr/recyclarr/tree/874cb274f8b419dff6fb211fc326e4f2dd63c4fb/src). Checked against real Radarr/Sonarr by `dev/recyclarr-test.sh`.

### D-064 — Saved passwords stay hidden; the form says so (2026-11-09)
**Decision:** D-036 stands: the API never sends a saved password or API key back. A reopened account or Usenet step shows "Saved — hidden for security" in the empty field and explains that the password isn't shown for security reasons and that leaving it empty keeps it.
**Why:** The owner read the empty field on "Review your answers" as a lost password. A first fix loaded the password back into the field (masked). The owner preferred a clear note over sending the password to the browser.

### D-065 — The shown version comes from umbrel-app.yml via Umbrel's APP_VERSION (2026-11-09)
**Decision:** `config.version` (footer, `/api/health`, About) is `APP_VERSION || EASYARR_VERSION || 0.0.0-dev`. Umbrel sets `APP_VERSION` from the installed `umbrel-app.yml`, the file the release flow bumps.
**Why:** The footer showed the image's build version (`0.0.0-sha.<commit>`). Reading the manifest when the image is built can't work: the image is built first and pinned afterwards in the release commit that bumps the version, so a build-time number would always be one release behind. Local dev without Umbrel shows `0.0.0-dev`.

### D-066 — Media languages: ranked audio + subtitle lists with must-haves, applied through EasyArr's own custom formats (2026-11-09)
**Decision:** Step 8 asks for two ranked lists of up to four languages each. **Audio** (16 codes + "Original", at least one; default Original, English) and **subtitles** (16 codes, may be empty; default English). Each entry has `required` ("must have"). `library.language` is still written, as the first subtitle language, else the first real audio language, else English (Jellyfin titles; older versions read it). Answers saved with only `language: X` read as audio [Original, X] and subtitles [X], nothing required. That is a read-time upgrade in the shared schema, with no state schema bump. The wiring:
- **Sonarr/Radarr** (`<app>.languages`, after `recyclarr.sync`): custom formats "EasyArr – Language: <name>" for each audio language. Each matches its language AND none ranked above it (required negated conditions), so a release scores for its best language only: 2000 × (n − rank). With must-haves, "EasyArr – Language: none you need" (all must-haves negated and required) scores −10000, below the profile minimum (−20), so a file with none of them is refused. Without must-haves it isn't created (0 if left over). Formats of dropped languages score 0. Radarr's profile language is set to "Any" after every sync, because the TRaSH profiles say "Original", which refuses every dub (`UpdatedQualityProfile.cs` copies it from the guide; no config override). The formats are kept matching the wizard like the Recyclarr profile and come back if deleted.
- **Recyclarr:** `reset_unmatched_scores.except_patterns: ['^EasyArr – Language: ']`.
- **Bazarr:** a new install's profile gets the subtitle languages in order, or no profile when the list is empty. An existing profile is never replaced (D-052).
- **Subtitle must-haves:** a home-screen warning `subtitlesMissing` from Bazarr's `/api/{movies,episodes}/wanted` (`missing_subtitles[].code2`), cached 10 min, with a link to Bazarr. Nothing blocks a download: Sonarr/Radarr can't see a release's subtitles beforehand.
- **Jellyfin:** once per pair of lists, the owner's `AudioLanguagePreference` (first audio; "Original" → `OriginalLanguage`), `PlayDefaultAudioTrack=false`, and with subtitles also `SubtitleLanguagePreference` (first subtitle) and `SubtitleMode=Smart`.
- **Seerr:** nothing. It only knows language profiles for Sonarr v3; v4 requests use the quality profile.
**Why:** The owner wants several audio and subtitle languages and to choose which are mandatory. A mandatory audio language means "at least one of them". A mandatory subtitle means "keep searching and warn" (owner's answers, 2026-11-09). Sonarr 4/Radarr 6 rank quality before custom-format score (verified fact 2026-11-05), so a language can't beat a higher quality; it decides within a quality, and upgrades move to a better-ranked language later. Refusing only files without a must-have keeps the rule that language is never switched without the user agreeing.
Sources: Sonarr v4.0.20.3012 / Radarr v6.4.4.10685 `CustomFormats/Specifications/LanguageSpecification.cs`, `CustomFormats/SpecificationMatchesGroup.cs`, `Languages/Language.cs`, `Download/Aggregation/Aggregators/AggregateLanguages.cs` (untagged = original language), Radarr `DecisionEngine/Specifications/LanguageSpecification.cs`; Recyclarr 8.8.1 `schemas/config/quality-profiles.json`, `UpdatedQualityProfile.cs#L124-L135`; Bazarr v1.6.2 `bazarr/api/movies/wanted.py`, `api/episodes/wanted.py`; Jellyfin @83d0d0e `UserConfiguration.cs`, `UserController.cs` (`POST /Users/Configuration`), `MediaSourceManager.cs` (`OriginalLanguage`, `NormalizeLanguage`).

### D-067 — Season packs get a score bonus; missing items are searched again on a schedule (2026-11-09)
**Decision:**
- **Season packs (item 9):** the Sonarr Recyclarr profile scores TRaSH's "Season Pack" format (`3bc5f395…`, ReleaseTypeSpecification = SeasonPack) at +1000 instead of the guide's +10, and sets `min_upgrade_format_score: 1001`. Nothing new is needed for the search itself: Seerr starts a SeriesSearch on every TV request (`searchNow` unless "prevent search"), which runs one SeasonSearch per season (`SeriesSearchService`, `ReleaseSearchService.SeasonSearch`).
- **Re-search (item 10):** `status/recheck.ts` checks every 10 min, if `state.searches.recheckHours` (default 6; 0/3/6/12/24 in Settings → Advanced) isn't 0, the VPN can reach out, and not every search site is paused. For Radarr and Sonarr it reads `/wanted/missing` (monitored, sorted by `lastSearchTime`, oldest first) and `/queue`. It skips what's downloading, movies that aren't available yet, and anything searched within the interval. It starts at most 3 commands per app per check, 20 s apart: `MoviesSearch`, `EpisodeSearch`, or `SeasonSearch` when several episodes of a season are missing. `searches` is an optional state key: no schema bump, older versions ignore it.
**Why:** Sonarr ranks quality → score → protocol → episode count, so a pack only won ties. +1000 beats most release-group tier gaps but stays under one language step (2000, D-066). The upgrade floor keeps a pack from re-downloading episodes already on disk; quality upgrades and language upgrades (≥ 2000) still happen. For re-search, Sonarr/Radarr search once when an item is added and then only follow RSS. Cleanuparr's Seeker (D-057) re-searches too, but its shortest cycle is a whole day (`minCycleTimeDays` is an integer ≥ 1). Using the apps' own commands and `lastSearchTime` means searches by Cleanuparr or the user also count, so the two don't double up. Sources: Sonarr v4.0.20.3012 `DecisionEngine/DownloadDecisionComparer.cs`, `IndexerSearch/*Command.cs`, `Sonarr.Api.V3/Wanted/MissingController.cs`; Radarr v6.4.4.10685 `Radarr.Api.V3/Wanted/MissingController.cs` (`movies.lastSearchTime`), `MovieResource.IsAvailable`; Seerr @564bfb0 `server/api/servarr/sonarr.ts`, `server/subscriber/MediaRequestSubscriber.ts`; TRaSH-Guides@d24f13c `docs/json/sonarr/cf/season-pack.json`.

### D-068 — "Needs your OK": why a request hasn't arrived, with a one-click way out (2026-11-10)
**Decision:** `status/stuck.ts` (StuckFinder) runs every 10 min, but not while the VPN is down or every search site is paused (same gate as D-067).
- **Missing items:** a missing monitored movie/episode that was searched at least once and has been missing ≥ 12 h (Radarr `added`, Sonarr `airDateUtc`), and isn't queued, gets one interactive search per app per check (`GET /api/v3/release?movieId|episodeId|seriesId+seasonNumber`; several missing episodes of one season → season search). The verdict is kept 6 h. Rejection texts are classified (`reasonsOf`): "not wanted in profile" → quality, except CAM/TELESYNC/TELECINE/WORKPRINT/DVDSCR/REGIONAL; "below … profile minimum" with the "none you need" format (D-066) → language; seeders; blocklisted; anything else → other. If a release would be grabbed or is only delayed, nothing is shown. Otherwise the best release rejected only for language and/or quality is offered (fewest compromises, then the app's own order; no dead torrents). Then blocklisted-only, then noSeeders, else nothingFound.
- **Downloads:** queue records in `importBlocked`/`failedPending` or with status `warning`/`error` → downloadProblem with the app's first status message.
- **Requests:** Seerr `GET /api/v1/request?filter=failed` → requestFailed.
- **Buttons:** `POST /api/stuck/:id {action}`. *accept* searches again (results are cached only 30 min), grabs the same guid+indexer (`POST /api/v3/release`, which grabs even rejected releases), or answers `changed` and shows the new verdict. *retry* runs MoviesSearch/SeasonSearch/EpisodeSearch or Seerr `POST /request/:id/retry`. *replace* deletes the queue item with `blocklist=true&skipRedownload=false`. *dismiss* hides it for 7 days (in memory).
- **Settings → Advanced** "Accept alternatives automatically" (`state.searches.autoAccept`, off) grabs language/quality offers right away and shows an "autoAccepted" note.
- The list lives in memory, so after a restart it fills again within a few checks.
- Setup-wide causes (VPN down, search sites down, disk low, app down) stay in the existing warnings banner.
**Why:** The owner's item 11: detect why a request doesn't arrive, say it in plain words, and offer the alternative without ever switching language or quality silently. Interactive search is the apps' own reasoning, so EasyArr doesn't re-implement their decision engine. One search per app per check keeps search sites from blocking the user. Sources: Sonarr v4.0.20.3012 / Radarr v6.4.4.10685 `*.Api.V3/Indexers/ReleaseController.cs` (30-min cache, `DownloadReport` without a rejection check), `ReleaseResource.cs`, `DecisionEngine/Specifications/*` (rejection texts), `Queue/QueueController.cs` (`RemoveAction` parameters), `TrackedDownloads/TrackedDownload.cs` (states); Seerr @564bfb0 `server/routes/request.ts` (`filter=failed`, `/:requestId/retry`).

### D-069 — Backup file format and automatic backups (2026-11-09)
**Decision:** A `.easyarr` file is `gzip(tar[manifest.json, payload.tar | payload.enc])` (`dashboard/server/src/backup/format.ts`, own minimal ustar code, no dependency).
- `manifest.json` (readable without the password, no secrets): `format`, `formatVersion` (1), `createdAt`, EasyArr version, `kind` (manual/automatic), `parts` ("easyarr" + services whose own backup is inside), `skipped` (services whose backup failed, with the reason), `encrypted` + scrypt/AES-GCM parameters, and the payload's size + SHA-256.
- `payload.tar` = `contents.json` (name, size, SHA-256 per file) + `easyarr/state.json`, `easyarr/secrets.json`, `native/<service>.zip`.
- With a password: `payload.enc` = AES-256-GCM(gzip(payload.tar)), key = scrypt(password NFC, 16-byte salt, N=2^17, r=8, p=1), 12-byte IV, fixed AAD. Reading caps N at 2^20. The payload checksum is checked *before* decrypting, so a damaged file says "damaged" and only an intact file with a failing GCM tag says "wrong password".
- Versioning: a newer `formatVersion` is refused (`newer_format`); older ones go through `FORMAT_MIGRATIONS` (none yet; the mechanism is unit-tested with an injected v1→v2 migration). Newer state/secrets schema versions inside are refused the same way; older ones migrate through the normal `JsonStore` migrations. Rule for later formats: `payload` and `encryption` keep their shape.
- Everything is held in memory (uploads up to 2 GiB); fine for config databases, revisit if real backups get near that.
- Manual backups are built on demand and streamed to the browser, never stored. Downloads need a password of ≥ 8 characters if one is given; the UI turns encryption on by default.
- Automatic backups: `state.backups` {enabled, hour, minute, keep, timeZone, lastAuto} (optional field, no schema bump). The browser's IANA time zone is saved with the settings (the containers run in UTC). A 60-s timer runs one backup per local day at or after the chosen time, so a run missed while EasyArr was stopped happens later that day. Files go to `EasyArr/backups` (`/backups` in the dashboard, Umbrel Files), unencrypted (SPEC §11), mode 600, written to a temp name and renamed. Pruning only touches names EasyArr writes (`easyarr-backup-YYYY-MM-DD-HHMM.easyarr`); other files there are left alone. Before the setup is finished, backups contain EasyArr's state only.
**Why:** SPEC §11 / D-015. A readable manifest lets the restore screen describe the file and ask for its password; per-file checksums plus a payload checksum turn "it doesn't work" into a precise message. scrypt with 128 MiB is slow to brute-force but fine on a Raspberry Pi.

### D-070 — Which services bring their own backup (2026-11-09)
**Decision:** Native backups for **Sonarr, Radarr, Lidarr, Prowlarr** (API) and **Jellyfin** (API + shared folder); everything else comes back through state replay (the wiring).
- Servarr (Sonarr 4.0.20, Radarr 6.4.4, Lidarr 3.1.6, Prowlarr 2.7.0): `POST /api/vX/command {"name":"Backup"}` (type Manual) → poll `GET /command/{id}` until `completed` → `GET /system/backup` → download `<UrlBase>/backup/manual/<name>` (BackupFileMapper; UI policy, local addresses allowed) → `DELETE /system/backup/{id}`. Restore: `POST /system/backup/restore/upload` (multipart, `.zip`) moves `config.xml` + the DB into place, answers `RestartRequired`; then `POST /system/restart`, wait until `/system/status.startTime` changes and the app is ready.
- Jellyfin 12.4 (10.11's backup API): `POST /Backup/Create {Database:true, Metadata:false, Trickplay:false, Subtitles:false}` writes to `/config/data/data/backups` (Jellyfin's DataPath is `<datadir>/data`, `BaseApplicationPaths.cs`); `POST /Backup/Restore {ArchiveFileName}` restores on an in-process restart. The API can't download or upload archives, so that folder (`${APP_DATA_DIR}/data/jellyfin/data/data/backups`) is also mounted into the dashboard at `/jellyfin-backups`; init creates it (and its parents) owned by 1000 before Jellyfin starts. On a fresh Jellyfin the restore first finishes Jellyfin's first-run setup with the backup's account to get a token.
- Not native: **SABnzbd** (config backup exists, but restore only through its web form, `interface.py`), **qBittorrent** (no API; torrents in progress are excluded anyway), **Bazarr**, **Jellyseerr**, **Cleanuparr**, **Recyclarr**, **Unpackerr**. They're set up again by the wiring. Lost on restore and documented: Jellyseerr's past requests, Bazarr's history, hand-made changes inside these apps.
- A native backup that fails at backup time is listed in `skipped`; one that fails at restore time falls back to state replay for that service (its ledger entries are dropped so the wiring sets it up again).
**Why:** SPEC §11 asks for native backups where available. Servarr's and Jellyfin's are the ones with history worth keeping (series/movies, watch history, users). Sources: Sonarr@cab419a `src/Sonarr.Api.V3/System/Backup/BackupController.cs`, `src/NzbDrone.Core/Backup/{BackupService,BackupCommand}.cs`, `src/Sonarr.Http/Frontend/Mappers/BackupFileMapper.cs`, `src/NzbDrone.Host/AppLifetime.cs`; same files in Radarr@a96bf7c, Lidarr@da7b4df, Prowlarr@0dc20d8; Jellyfin@83d0d0e `Jellyfin.Api/Controllers/BackupController.cs`, `Jellyfin.Server.Implementations/FullSystemBackup/BackupService.cs`, `Jellyfin.Server/Program.cs`; linuxserver/docker-jellyfin@5eb249f `svc-jellyfin/run` (`JELLYFIN_DATA_DIR=/config/data`); SABnzbd@a647f73 `sabnzbd/{api,config,interface}.py`.

### D-071 — A restore keeps this install's API keys (2026-11-09)
**Decision:** The restored `secrets.json` keeps the *current* install's `apiKeys`; everything else (account, VPN, Usenet secrets) comes from the backup.
- Each Servarr zip's `config.xml` gets this install's `<ApiKey>` before upload (fflate), so Bazarr, Unpackerr, Recyclarr, Cleanuparr and the dashboard keep working without restarts (their configs are written by init/wiring with the current keys).
- Connections inside the restored apps still hold the old install's keys: every `Sabnzbd` download client on localhost (SABnzbd is set up fresh) and every Prowlarr application on localhost get this install's keys back (`PUT …?forceSave=true`; Prowlarr then re-tests and syncs its indexers with its own key).
- `state.json` comes from the backup, except: ledger entries and one-time `applied` keys are kept only for services whose native restore worked (the ids match their restored databases); the others are wired as new. The automatic-backup schedule stays this device's.
- Then the VPN settings are written again and the tunnel restarted (`reconnect`: the wrapper only restarts on a changed `vpn.env`, so the same VPN would otherwise never reconnect), the VPN is tested, and a normal wiring run checks/creates everything. Jellyfin's EasyArr key is re-learned by the wiring (login with the restored account → newest "EasyArr" key).
- Restarts use the services' own APIs: Servarr's restart starts a new process inside the container and Jellyfin restarts in-process, so no compose restart policy is involved. This answers SPEC §11's `restart: unless-stopped` [VERIFY]: not needed, `restart: on-failure` stays.
**Why:** Restoring the old keys would need a restart of every app whose config file carries them (Unpackerr only reads its config at start, no API restart). Keeping the current keys touches only the restored apps, which restart anyway.

### D-072 — Backup uploads are raw bodies behind a custom header (2026-11-09)
**Decision:** `POST /api/backup/upload` takes `application/octet-stream` (not JSON) and is let past the JSON-only rule (D-038) only with the header `x-easyarr-upload: 1`.
**Why:** A custom header triggers a CORS preflight just like a JSON content type, so other websites still can't send it behind the user's Umbrel login. Base64 in JSON would cost a third more memory and size; multipart would need another dependency.

### D-073 — No season pack: episodes one by one (2026-11-09)
**Decision:** `status/recheck.ts` adds a fallback for Sonarr: an aired, monitored episode that is still missing ≥ 20 min after its last search (`lastSearchTime`) and isn't downloading gets an `EpisodeSearch` (all such episodes of a season in one command), first in the queue of the 10-min check. EasyArr remembers (in memory) when it did that per episode; it does it again only after a newer search by someone else and once the re-search interval (default 6 h) has passed, so each cycle is "season pack first, then single episodes". With re-search switched off, the fallback still runs once per episode.
**Why:** Owner: TV shows never arrived. Sonarr's season search (what a Seerr request and EasyArr's re-search start when several episodes of a season are missing) asks the search sites only for the whole season (`SeasonSearchCriteria`, Sonarr@cab419a `IndexerSearch/ReleaseSearchService.cs` `SeasonSearch`); it never falls back to per-episode queries. Sites that list single episodes but no pack therefore never matched, and D-067's re-search repeated the same season search. The season-pack score (+1000, D-067) stays: it only ranks a pack higher, single episodes were never refused (minimum score −20).

### D-074 — Redaction: typed markers, stored values + patterns, fail closed (2026-11-15)
**Decision:** One redactor in `@easyarr/shared` (`redact.ts`) for logs, the log viewer, the diagnostics zip, the AI help prompt and the text the user types into it. It writes `[REDACTED:<type>]` (password, apikey, token, key, username, email, ip, private-ip, host, secret).
- Layer 1, stored values (`server/src/support/known.ts`): every API key, password, VPN key/login, Usenet password/indexer key, the account and Usenet usernames, and the hosts of the user's Usenet servers, indexers and VPN servers (from a WireGuard/OpenVPN file too). The list is rebuilt whenever `state.json`/`secrets.json` is loaded or saved (`JsonStore` `onChange`), so values saved in the wizard are masked right away, not only after a restart.
- Layer 2, patterns: `name=value`/`"name":"value"` for sensitive names, `Authorization:` headers, credentials in URLs, WireGuard keys, PEM and OpenVPN inline blocks, qBittorrent API keys, JWTs, hex strings of 32+ digits (not after `sha256:`), e-mail addresses, public IPv4/IPv6, and the host of any URL or `host:port` that isn't on a short list of public metadata/update hosts (TMDB, TVDB, Servarr, GitHub, …) or a container/`.local` name.
- LAN addresses (10.x, 172.16–31.x, 192.168.x, 100.64/10, fc00::/7, fe80::/10) stay visible unless the user ticks "Also hide addresses in my home network" (`?privateIps=1`).
- Fail closed: the zip and the prompt are checked once more against the stored secrets; if one survives, the API answers `500 redaction_failed` and the UI says so instead of showing anything.
**Why:** Typed markers keep the meaning for whoever reads it (an AI can still tell "the API key was wrong" from "the host was wrong"). Masking hosts by default protects private trackers and providers; the allowlist keeps the names that help (and identify nobody). LAN IPs are often the clue (wrong subnet, second Jellyfin) and don't identify anyone on the internet. A leak must never be the price of a bug in a regex.

### D-075 — AI help: the server writes the prompt, the browser adds the user's words (2026-11-15)
**Decision:** `GET /api/diagnostics/ai-prompt?context=<area|wizard:step>&error=…` returns the SPEC §13 template with `____` where "What I was trying to do" goes; the dialog fills it in live with `fillAiPrompt` (shared, redacted, max 1000 characters). The server keeps 1000 characters free and drops the oldest log lines first, so the copied text always stays under 12 000. Log lines come from the sources that fit the context (VPN step → VPN + EasyArr; Usenet → SABnzbd + Prowlarr; Finish/dashboard → all), warnings/errors first, ~60 lines, sorted by time. Copy uses `navigator.clipboard` only in secure contexts and falls back to select + `execCommand('copy')`, because Umbrel serves apps over plain HTTP on the LAN. The chat buttons copy and then open the chat's start page; the prompt is never put into a URL.
**Why:** The preview must be exactly what gets copied, including what the user types, without a request per keystroke. A URL would be too long for 12k characters and would land in browser history and the chat provider's logs before the user decided to send it.

### D-076 — llms.txt now, minimal, checked by lint (2026-11-15)
**Decision:** `scripts/llms-txt.mjs` concatenates the user docs (relative links made absolute, a short system description for AI assistants on top) into a committed `llms.txt`; `pnpm lint` runs it with `--check`. The prompt links to `https://raw.githubusercontent.com/w1kyu/easyarr/main/llms.txt` (`LLMS_TXT_URL` in brand.ts).
**Why:** The AI prompt (phase 09) links to it, so it has to exist now; phase 10 (docs) polishes the content. Committing the file keeps the URL stable without a release workflow.

### D-077 — One reading order for every place the guides appear: docs/nav.json (2026-11-15)
**Decision:** `docs/nav.json` lists the user guides in sections (`start`, `downloading`, `vpn`, `everyday`, `help`; titles are i18n keys `docs.section.<id>`). The in-app navigation, the Help page and `llms.txt` all follow it. `scripts/check-docs.mjs` (in `pnpm lint`) fails when a guide is missing from the list or listed twice; the viewer still shows an unlisted guide, after the listed ones.
**Why:** Three hand-kept orders would drift apart. A beginner should meet "Getting started" first everywhere, and an AI reading `llms.txt` gets the same big-picture-first order.

### D-078 — In-app help: GitHub anchors, bundled images, search without a library (2026-11-15)
**Decision:** Headings get GitHub's ids (`rehype-slug`, `github-slugger`), so `page.md#section` links and "What's this?" deep links (`slug="vpn/README#port-forwarding-in-plain-words"`) work the same on GitHub and in the app; the viewer scrolls to the section. Images are only shown from `docs/images/` (bundled by Vite; the CSP stays `img-src 'self'`). Search loads all guides once (~110 KB of text) and matches every query word within one section (title > heading > text, at most 3 hits per guide) instead of shipping a search index library. Desktop gets a sticky guide list, every page gets previous/next links.
**Why:** Same links everywhere means one set of docs and no special syntax. A full-text library would add more code than the guides weigh, for ~35 pages a plain scan is instant.

### D-079 — Doc checks: markdownlint + offline link check gate; external links don't (2026-11-15)
**Decision:** `pnpm lint` runs `markdownlint-cli2` (published docs; research notes excluded; no line-length rule; raw HTML forbidden because the viewer doesn't render it) and `scripts/check-docs.mjs` (every relative link, `#anchor` and image, plus nav.json). External links are checked by a separate `Links` workflow (lychee) on docs changes and weekly; it doesn't block a release.
**Why:** Broken internal links are our bugs and must never ship. External sites (VPN providers, indexers) change, rate-limit or block bots at random; letting them fail the main CI would block unrelated releases.

### D-080 — Guide screenshots are generated from the fake-services run (2026-11-15)
**Decision:** `pnpm docs:shots` (Playwright project `docs-shots`, only with `DOCS_SHOTS=1`) walks a torrents first run against the e2e fakes and a fake VPN and saves 1280×800 JPEGs (quality 78, ~60–90 KB each) into `docs/images/`. Only screenshots a guide uses are taken.
**Why:** Docker isn't available on the dev Mac, and the fakes give stable, private data (no real accounts, keys or addresses). Re-running one command after a UI change keeps the guides honest; JPEG keeps the image (and the dashboard image that bundles them) small.

### D-081 — Servarr usage statistics off unless the user chose (2026-11-15)
**Decision:** `init` writes `<AnalyticsEnabled>False</AnalyticsEnabled>` into Sonarr/Radarr/Lidarr/Prowlarr's `config.xml` when the key is missing. A value the user set in the app (Settings → General → Analytics) is kept. Bazarr's analytics were already off (`init/bazarr-config.ts`).
**Why:** Servarr apps send anonymous usage data by default (`ConfigFileProvider.AnalyticsEnabled`, default `true`, not persisted: [Sonarr](https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/NzbDrone.Core/Configuration/ConfigFileProvider.cs#L227), [Prowlarr](https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Core/Configuration/ConfigFileProvider.cs#L244)). The FAQ promises that nothing is collected about the user; a missing key means nobody chose, so existing installs get it too, and `init` stays idempotent.

### D-082 — Sonarr/Radarr/Lidarr back-offs come from /health; the VPN log viewer reads the whole log (2026-11-16)
**Decision:** (1) Amends D-062: the `IndexerHealer` reads `GET /indexerstatus` only in Prowlarr. In Sonarr/Radarr/Lidarr it reads `GET /health`; an item with source `IndexerStatusCheck` or `IndexerLongTermStatusCheck` means indexers are paused. It tests the enabled indexers whose names appear in the message, or all enabled indexers when no name matches ("All indexers are unavailable…", or a translated message). (2) The log viewer reads all of the current `gluetun.log` (the wrapper caps it at 5 MB) before it removes the dashboard's own status-check lines and keeps the newest 200.
**Why:** (1) Only Prowlarr has an `IndexerStatusController`; Sonarr 4.0.20, Radarr 6.4.4 and Lidarr 3.1.6 answer `/indexerstatus` with 404 ([Sonarr health check](https://github.com/Sonarr/Sonarr/blob/v4.0.20.3012/src/NzbDrone.Core/HealthCheck/Checks/IndexerStatusCheck.cs), `HealthResource.Source = model.Source.Name`). The 404 made every check fail after Prowlarr's part: the apps' paused indexers were never re-tested, the home-screen warning lost its data, and EasyArr's own log filled with "search site check failed" (73 of 200 lines on the owner's install). The fake service world had invented the route; it now answers 404 and serves `/health` like the real apps. An extra test of a working indexer costs one search and clears nothing that should stay. (2) Once connected, Gluetun logs every status check (several every 30 s); on the owner's install the last 64 KB held 1 other line, so the VPN log always showed "The log is empty".

### D-083 — Upgrade safety is a stack test: previous release → user changes → umbrelOS-style update (2026-11-27)
**Decision:** `dev/stack.sh upgradetest [ref]` installs the package of the previous release (the parent of the commit that set the current `version:`, with the dev override of that time), finishes the wizard through the API, runs the wiring, adds a Sonarr tag and deletes Sonarr's qBittorrent connection, then updates the way umbrelOS does: stop, copy `docker-compose.yml`/hooks/manifest (never `data/`), run `hooks/pre-start`, start. It checks: `init` changes nothing, `state.json` is on the current schema, wizard answers and every stored secret (sha256 fingerprint, never printed) are unchanged, Sonarr kept its API key, the Jellyfin login with the wizard password works, the tag is still there, the normal wiring run has no failures and leaves the deleted connection deleted (note `deleted_by_user`), and a second run changes nothing. It runs as the `upgrade` job of `Umbrel app` (amd64 only).
**Why:** Phase 11 task 4 and SPEC §10.2. Unit tests cover state migrations, but only real containers show whether a new image overwrites files the services rewrote or loses a key. Update steps verified in umbreld `app.ts` `update()` and `legacy-compat/app-script` `pre-patch-update` ([getumbrel/umbrel@1cd9cd6](https://github.com/getumbrel/umbrel/blob/1cd9cd68ca46854fbeb5fbe02d89edba984c3fa4/packages/umbreld/source/modules/apps/legacy-compat/app-script#L866-L904)). arm64 adds 20 minutes without testing a different update path.

### D-084 — Renovate: one PR per stack app; only digest bumps and dev-tool patches merge themselves (2026-11-27)
**Decision:** `renovate.json` (weekly, Monday before 6 am Berlin): one PR per app in the Umbrel compose with tag + digest; npm minor/patch grouped; TypeScript (+ typescript-eslint) and GitHub Actions in their own groups; Actions pinned to digests; monthly lock-file maintenance. `ghcr.io/w1kyu/*` is ignored (pinned by the release steps); Node majors are off (they move with `.nvmrc`, D-021). Automerge only for compose digest-only bumps (same tag, rebuilt image) and devDependency patches, and only after all checks pass; never for Gluetun.
**Why:** SPEC §20 asks for Renovate digest PRs. A new app version can break the wiring (APIs, defaults), so a person merges it after the `Umbrel app` stack test on the PR. A digest-only bump is the same app version (base image or security rebuild), and the stack test still runs first. Merging to `main` doesn't ship anything: users get it with the next release, so automerge can't reach an Umbrel untested. The Renovate GitHub app must be installed once by the owner.

### D-085 — A release tag ships the tested pins; the Release workflow builds nothing (2026-11-27)
**Decision:** Releases stay "build on main → pin `sha-<short>@digest` (`scripts/pin-image.sh`) → stack test → tag". Pushing `vX.Y.Z` runs `release.yml`: the tag must equal `version:`, every compose image must carry a digest, `CI` must be green for the tagged commit and `Umbrel app` for the newest commit that touched `umbrel/`, `dev/`, `e2e/`. It then syncs the store (`scripts/sync-store.sh`, secret `STORE_PUSH_TOKEN`: a fine-grained PAT with Contents write on `w1kyu/umbrel-app-store` only), adds the version tag to the pinned images with `buildx imagetools create` (no rebuild), and creates the GitHub release (manifest release notes + generated changelog; `0.0.x` = pre-release). `image.yml`/`vpn-image.yml` no longer build on tags.
**Why:** Prompt 11 sketched "tag → build images → update digests". A rebuild on the tag makes a new digest that no stack test has seen, and writing the pins back would need the workflow to push to `main`. Pinning before the tag means users get exactly the bytes CI tested. `GITHUB_TOKEN` can't push to another repo, so the store sync needs the owner's token; without it the workflow stops with instructions to run the script by hand.

### D-086 — Jellyfin's sign-in page and the dashboard name the login (2026-12-06)
**Decision:** The `jellyfin.setup` step sets Jellyfin's branding `LoginDisclaimer` once (`jellyfin.loginHint`): "Sign in with the username and password you chose in the EasyArr setup. You can find your username in EasyArr → Settings → Account." It reads `/System/Configuration/branding`, keeps every other field, and leaves a text that is already there. The dashboard shows "Sign in to both as <username>…" under the Watch/Request tiles, and the Finish tour names the username. The EasyArr user stays hidden on Jellyfin's sign-in page (Jellyfin's default).
**Why:** Owner on 2026-12-06: "Jellyfin says there's no account". Jellyfin's log showed one denied login for the username "EasyArr"; the only user is the wizard's account, and its login worked. Texts like "sign in with your EasyArr account" read as "the account called EasyArr", and Jellyfin's page shows no user list (`IsHidden`), so nothing pointed to the right name. The login page is public (and may be reached through Tailscale or a tunnel), so the hint names no username, and the user tiles stay hidden; the username is shown only inside EasyArr, behind the Umbrel login. jellyfin-web 12.4 renders the disclaimer as Markdown under the form ([login/index.js](https://github.com/jellyfin/jellyfin-web/blob/0a580ce8df89282dfd120b6d5efb8e106da23bd5/src/apps/legacy/controllers/session/login/index.js#L302-L306)); the server stores it via `POST /System/Configuration/branding` ([BrandingOptions](https://github.com/jellyfin/jellyfin/blob/83d0d0e7f76e23e2e085c8ff67d28b772d35967d/MediaBrowser.Model/Branding/BrandingOptions.cs)). Existing installs get it on the next start (startup wiring).

### D-087 — Sonarr, Radarr and Lidarr rename files: on once, then the user's (2026-12-07)
**Decision:** The `<app>.downloadClients` step turns on `renameEpisodes` / `renameMovies` / `renameTracks` once (`ctx.once('<app>.rename')`: GET `/config/naming` → set the flag → PUT the whole object back, so the apps' default formats stay). After that the setting belongs to the user, like hardlinks. Existing installs get it on the next start (startup wiring); the release notes say how to turn it off again.
**Why:** Owner test 2026-11-27: files kept release names (`[ UIndex.org ] …`), while `docs/getting-started.md` promises that EasyArr "renames the file". Renaming is off by default in all three apps ([Sonarr NamingConfig](https://github.com/Sonarr/Sonarr/blob/cab419ade8ac7fcab5bf80394ee492abd35d5f5a/src/NzbDrone.Core/Organizer/NamingConfig.cs#L7-L19), [Radarr](https://github.com/Radarr/Radarr/blob/a96bf7c3ecb23cb76993770727285dc17a613fbc/src/NzbDrone.Core/Organizer/NamingConfig.cs#L7-L13), [Lidarr](https://github.com/Lidarr/Lidarr/blob/da7b4dfb1a9e7e1d6625c2dbc3fff96971ab26bd/src/NzbDrone.Core/Organizer/NamingConfig.cs#L7-L14)), so on an existing install "off" almost always means nobody chose; a beginner benefits from clean names in Jellyfin and in the folders. The default formats (`{Movie Title} ({Release Year}) {Quality Full}`, …) are the apps' own and match what Jellyfin expects. Files already imported keep their names; the apps' "Rename files" action fixes them on request.

### D-088 — EasyArr reconnects the VPN when port forwarding never gets a port (2026-12-07)
**Decision:** `vpn/pf-retry.ts` checks every 30 s. When the VPN is connected, automatic port forwarding is on, and there is still no port 3 minutes after Gluetun started, it asks the wrapper to restart Gluetun (`VpnFiles.requestReload`, the same path as "Reconnect"). At most 3 reconnects in a row; then it logs a hint (plan/location may not support port forwarding) and waits 6 hours before it tries again. A port resets the count. Static (AirVPN) and "off" are left alone.
**Why:** Owner test 2026-11-27: after a start, Gluetun's first NAT-PMP request failed and port forwarding stayed "waiting" until the owner reconnected by hand. Gluetun v3.41.3 returns the error of that first start to the VPN loop, which only logs it ([tunnelup.go](https://github.com/qdm12/gluetun/blob/v3.41.3/internal/vpn/tunnelup.go#L89-L92)); its own 5-second retry covers only restarts after a crash ([portforward/loop.go](https://github.com/qdm12/gluetun/blob/v3.41.3/internal/portforward/loop.go#L130-L140)). The control server has no route to restart port forwarding alone, and a Gluetun restart is the fix the owner already used; downloads pause for a few seconds and the kill switch stays closed during it. The cap stops endless reconnects for a plan or server that can't forward ports.

### D-089 — Automatic backups start the day after the install and rotate only this install's files (2026-12-07)
**Decision:** (1) No automatic backup on the local day of the install (`state.createdAt`) while this install has made none yet; the first one comes at the chosen time on a later day. (2) Rotation ("keep the newest N") counts and deletes only automatic backups whose file time is at or after `state.createdAt`. Older ones stay until the user deletes them. (3) A restore keeps the current device's `createdAt` (like the backup schedule), so a restored state can't make the earlier install's files look like its own.
**Why:** Owner test 2026-11-27 on a reinstall: the catch-up rule ("at or after the time, once a day") made a backup a minute after Finish, Jellyfin answered `/Backup/Create` with 500 while it was still setting up, and the rotation deleted the oldest backup of the previous install. The `backups` folder lives in Home and survives an uninstall, so those files can be the only copy of the old setup; a fresh install has nothing worth keeping before its first day. The file time is the creation time EasyArr already uses for "newest"; no new state field is needed.

### D-090 — The wiring repairs Seerr's link to Jellyfin after a restore (2026-12-07)
**Decision:** `jellyseerr.setup` first runs `repairSeerrJellyfin` when Seerr is linked to EasyArr's Jellyfin. (1) Seerr's admin (user 1) points to a Jellyfin user ID that no longer exists, and the EasyArr account exists in Jellyfin: EasyArr sets Seerr's `mediaServerType` to "not configured", signs in with the account (`serverType: 2`, no hostname), which makes Seerr link its admin to that Jellyfin user again and create a new Jellyfin API key, then sets the media server type back and writes the old address back (`POST /settings/jellyfin`). If the sign-in fails, it sets the type back and the step fails. (2) Otherwise, when Jellyfin refuses Seerr's API key, EasyArr creates (or reuses) a Jellyfin key named "Seerr" and gives it to Seerr. Both change nothing on a working install.
**Why:** Owner test 2026-11-27, bug 1: a restore onto a finished install brings back Jellyfin's users and API keys from the backup (new user GUIDs, the old install's keys), but Seerr is not in the backup. Seerr's key then fails (`INVALID_AUTH_TOKEN`, library sync 401) and its admin points to a GUID that is gone, so the owner's next login made a new non-admin Seerr user. Repair and restart didn't help; the owner had to delete Seerr's config. Seerr v3.5.1: the admin is relinked only in the "not configured" sign-in branch, which also creates the key and sets `jellyfin.ip` to the hostname or `''` ([auth.ts](https://github.com/seerr-team/seerr/blob/564bfb08b54caa374bddaf820abfd226e5e69151/server/routes/auth.ts#L337-L432)); `POST /settings/jellyfin` merges the body, tests `/System/Info` with it, and saves ([settings/index.ts](https://github.com/seerr-team/seerr/blob/564bfb08b54caa374bddaf820abfd226e5e69151/server/routes/settings/index.ts#L308-L330)); `mediaServerType` is part of `POST /settings/main`. Known side effect: that sign-in branch calls `startJobs()` again, which adds Seerr's scheduled jobs a second time without stopping the first ([schedule.ts](https://github.com/seerr-team/seerr/blob/564bfb08b54caa374bddaf820abfd226e5e69151/server/job/schedule.ts#L33)) until Seerr restarts. The jobs are syncs and scans, so this costs some CPU, nothing more, and only once after such a restore. CI proof: `dev/stack.sh backuptest` now restores onto a finished second install (other username) and checks Seerr's library sync and the admin link.

### D-091 — After a restore, Prowlarr rewrites the search sites in Sonarr, Radarr and Lidarr (2026-12-07)
**Decision:** When a native restore brought back Sonarr, Radarr, Lidarr or Prowlarr, the "connections" step ends with `POST /api/v1/command {"name":"ApplicationIndexerSync","forceSync":true}` in Prowlarr and waits until the command completes (fails on failed/aborted/cancelled/orphaned).
**Why:** Owner test 2026-11-27, bug 2: the restore keeps the fresh install's API keys (`fixConnectionKeys`), but the search sites inside Sonarr/Radarr come from the backup and carry the backup's Prowlarr key. Every search got 401, the apps disabled the indexers, and `prowlarr.apps` reported 0 changes. Prowlarr v2.7.0 only pushes an indexer when its own copy differs or `forceSync` is set ([ApplicationService.cs](https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Core/Applications/ApplicationService.cs#L119-L125), [ApplicationIndexerSyncCommand.cs](https://github.com/Prowlarr/Prowlarr/blob/0dc20d8495bad9951c3fafe53f32b6e1c70fcf3b/src/NzbDrone.Core/Applications/ApplicationIndexerSyncCommand.cs#L7)); its copy is unchanged, so only a forced sync writes the current key back. This is the fix the owner used by hand. CI has no search sites, so the stack test checks that the forced sync ran and completed, and that Prowlarr's app connections test green.

### D-092 — The VPN container has a fixed hostname (2026-12-07)
**Decision:** The `vpn` service in the Umbrel compose sets `hostname: vpn`. The apps that share its network (`network_mode: service:vpn`) get the same hostname. Container names and DNS names don't change.
**Why:** The `Umbrel app` arm64 run on 97fb2ce failed in `bazarr.setup`: `general.hostname must is_type_of <class 'str'> but it is inf`. Bazarr 1.6.2 sets `general.hostname` to `platform.node()` and checks that it is a string ([config.py](https://github.com/morpheus65535/bazarr/blob/8c68f16a1e12f8e7985baeb73fb4199b5149108a/bazarr/app/config.py#L89)). Without a hostname, that is the random 12-character container ID. Dynaconf (bundled with Bazarr) reads a default like `123e45678901` as a float (`inf`) and `123456789012` as an int (reproduced with Bazarr's own `libs/`), so saving settings fails for about 1 in 100 container starts, on real Umbrels too. With a fixed hostname, the default is always a string. An existing config whose stored hostname fails the check is reset to the default by Bazarr's start-up loop ([config.py](https://github.com/morpheus65535/bazarr/blob/8c68f16a1e12f8e7985baeb73fb4199b5149108a/bazarr/app/config.py#L539-L556)), so existing installs recover after the update.

### D-093 — A Servarr restore ends with a shutdown, not a restart (2026-12-07)
**Decision:** `ServarrNative.restore` calls `POST /system/shutdown` after the restore upload, not
`/system/restart`. s6 in the linuxserver image starts the app again; EasyArr waits for the new
`startTime` as before.
**Why:** The `Umbrel app` arm64 run on 5af0b45 failed "Prowlarr's apps pass their test" after a
restore onto a set-up install. Key fingerprints showed that Prowlarr's database still held the
backup's keys for Sonarr and Radarr, but this install's key for Lidarr: `fixConnectionKeys` had
written all three. Prowlarr (and Radarr/Lidarr) restart inside the same process and keep pooled
SQLite connections to the database file that the restore deletes, so some writes after the restart
go to the deleted file. Sonarr 4 spawns a second process while s6 also starts one (the "address
already in use" seen in the logs). A shutdown ends the process (pools cleared), and s6 starts one
clean process. Sources: Verified facts 2026-12-07.
**Trade-off:** EasyArr relies on s6 to start the app again. The linuxserver `svc-<app>` services
have no `finish` script, and the stack test proves the restart on both arches. If an app does not
come back, the restore step fails with a timeout instead of losing data silently.

### D-094 — The dashboard saves the browser's time zone for automatic backups (2026-12-08)
**Decision:** When the home screen opens and the backup settings still use the UTC default, the
web app saves the same settings with the browser's IANA time zone. It does nothing if a time zone
other than UTC is saved, or if the browser itself is on UTC.
**Why:** The containers run in UTC, and the server only learns the user's time zone when someone
saves Settings → Backups (D-069). The owner's Umbrel never had them saved,
so the "04:00 your time" backup ran at 04:00 UTC (05:00 in Berlin), and file names used UTC.
The home screen is the one page every user opens after the setup.
**Trade-off:** A user whose browser is on UTC never gets a fix, which is correct for them. Two
browsers in different time zones: the first non-UTC one wins until someone saves the settings.

### D-095 — A restore connects the VPN before it fixes the connections (2026-12-08)
**Decision:** The restore steps run in this order: EasyArr state → native backups → VPN test → connections (with the forced Prowlarr sync, D-091) → wiring check. Before, the connections came before the VPN.
**Why:** Owner test 2026-12-08: restore onto a fresh install (uninstall → reinstall → restore). The VPN was not up yet, so the kill switch blocked the internet. The forced sync makes Sonarr/Radarr/Lidarr test every indexer online. Each test hung ~100 s ("Http request timed out" in Prowlarr), and the step hit its 5-minute limit. On a finished install the VPN was already up, so the earlier owner test passed. The VPN step only reads the restored state and secrets; it never used the connections step's work.
**Trade-off:** When the VPN test fails, the connections step can still time out, as before. The result then shows both problems, and "Repair connections" fixes the second one after the VPN works.

### D-096 — "Repair connections" also forces Prowlarr's indexer sync (2026-12-08)
**Decision:** In repair mode, the `prowlarr.apps` step ends with the forced `ApplicationIndexerSync` from D-091 and counts one change.
**Why:** Owner test 2026-12-08: a restore whose forced sync ran while the VPN was down "completed" in Prowlarr, but every write into Radarr had timed out. Radarr kept the backup's Prowlarr key, and every search got 401. The restore result tells the user to open Settings → Advanced, but "Repair connections" did not force the sync, so it could not fix this. Now it does.
**Trade-off:** A repair rewrites every Prowlarr-managed search site in Sonarr/Radarr/Lidarr, including edits the user made there by hand. Prowlarr's normal sync overwrites those edits too, and a repair is an explicit user action.

### D-097 — The trusted-client guard decides on the matched route, not the raw URL (2026-12-08)
**Decision:** The `onRequest` guard in `app.ts` (loopback + Umbrel gateway only, D-041/D-045, and the JSON-only check, D-038) picks the area from `request.routeOptions.url`, the pattern of the route the router matched (`/api/wizard`, `/apps/sonarr/*`). The raw path only adds to it: unknown `/api/…` and `/apps/…` paths stay a 403 for other containers. The upload exception compares the route too. `trusted-clients.test.ts` sends a matrix of spellings (percent-encoded letters, double encoding, upper case, `%2f`, dot segments, double and trailing slashes, query and fragment tricks) from an untrusted address, through `inject` and over a real socket, and checks that none reaches a handler or the proxy.
**Why:** Audit 2026-12-08, B1: the guard tested `request.url.startsWith('/api/')`, but find-my-way decodes the path before it matches routes. `GET /%61pi/backup/files/<name>` from any app on `umbrel_main_network` returned an automatic backup (unencrypted: account password, VPN key, API keys), and `/%61pps/<service>/` reached the service UIs, which trust the dashboard. Deciding on the matched route closes every spelling at once, because it is the same decision the router makes. Rejecting "ambiguous" encodings instead would need a list that must match the router's decoder exactly.
**Trade-off:** None for users: the web app, `/api/health` and the static files stay open as before. A request to an encoded API path from a trusted client still works (the router decodes it), which is harmless.

### D-098 — One gate for wiring, backup and restore (2026-12-08)
**Decision:** `ActivityGate` (`state/activity.ts`) lets exactly one of wiring, backup and restore run. The wiring engine owns it (`engine.gate`), and `BackupService` and the startup retry use the engine's gate, so production has one gate by construction. While another activity runs: `POST /api/wiring/run|repair` answers 409 with `<activity>_running` (`restore_running`, shown as "A restore is running. It checks the connections itself when it ends."), checked before the route reads `state.json`; the startup retry waits for its next try; a backup or restore answers 409 as before; the automatic backup is not "due". The restore's own wiring check (step 5) runs inside the restore's hold on the gate (`engine.run(…, ticket)`).
**Why:** Audit 2026-12-08, B2: the restore refused to start while the wiring ran, but nothing stopped the wiring during a restore (171 s in the owner test). A startup retry (+2/+10 min), "Repair connections" or a Settings save in another tab then ran with a pre-restore ledger against apps that were shut down or mid-restore (D-093): `finish()` overwrote the `lastRun: null` the restore set on purpose, ledger upserts re-added services the restore had pruned, and the restore's step 5 failed with "wiring is already running". Two flags (`engine.running`, `BackupService.busy`) each checked only one direction; one gate closes both. `BackupService.isBusy` (never read) and `WiringBusyError` are gone.
**Trade-off:** A startup retry that meets a restore uses up one of its three tries. The restore runs the wiring itself at the end, so nothing is lost.

### D-099 — An empty Seerr Jellyfin address is a broken relink; the wiring finishes it (2026-12-08)
**Decision:** `repairSeerrJellyfin` (D-090) first checks Seerr's Jellyfin settings. If the address is empty while Seerr uses Jellyfin as its media server, EasyArr writes its own Jellyfin back (`w1kyu-easyarr_jellyfin_1`, the stored port/SSL/URL base, Seerr's key if Jellyfin accepts it, else Jellyfin's "Seerr" key) and goes on with the normal checks. Every wiring run does this, "Repair connections" too.
**Why:** Audit 2026-12-08, B3: the relink login clears Seerr's Jellyfin address. If the write-back after it failed (a slow Jellyfin right after a restore, 15 s timeout), or the login finished in Seerr but timed out for EasyArr, Seerr stayed on Jellyfin with `ip: ''`. Every later run took the empty address for "the user pointed Seerr elsewhere" and stopped, so the library sync failed for good and "Repair connections" could not fix it. Seerr can't sync with an empty address, so nobody leaves it like that on purpose.
**Trade-off:** A Seerr the user moved to Plex also has an empty Jellyfin address; the check on the media server type keeps it alone.


### D-100 — Bazarr's once keys name the library and the subtitle languages (2026-12-08)
**Decision:** The `bazarr.setup` step applies three kinds of once keys: `bazarr.languageProfile:<codes>` (create the profile if Bazarr has none; no key at all when no subtitle language is chosen), `bazarr.defaultProfile` (series + movie default profile, only when a profile exists), and `bazarr.connect.sonarr` / `bazarr.connect.radarr` (switch the connection on, only for a library that is on). Installs wired before this change carry the old `bazarr.connect` key; for them, the defaults are set again only when EasyArr creates the profile now. The fake Bazarr starts with `use_sonarr`/`use_radarr` off, as init seeds them.
**Why:** Audit 2026-12-08, B4: one `bazarr.connect` key wrote `use_sonarr=<tv on>` once. A movies-only setup that turned TV on later in Settings never connected Sonarr, so shows never got subtitles. The same for no subtitle languages at setup and some added later: no profile was ever created. Jellyfin's once key already includes the language list (D-066).
**Trade-off:** On an old install, a library that was on at setup gets `use_<app>=true` written once more after the update; this only matters if the user switched that connection off in Bazarr. Turning a library off does not switch Bazarr's connection off, as before. A changed language list still does not change a profile that exists (never replace the user's).

### D-101 — A Recyclarr config stays "to sync" until a sync of it succeeds (2026-12-08)
**Decision:** `RecyclarrFiles.writeConfig` writes `.easyarr/sync-pending` (before the new `recyclarr.yml`) whenever the config changes, and returns true while that marker exists. `sync()` deletes the marker only when the runner reports exit 0. So the `recyclarr.sync` step syncs again on every wiring run until one sync of the current config succeeds.
**Why:** Audit 2026-12-08, B5: the config was saved before the sync. When the sync failed or timed out, the next run saw an unchanged file and existing profiles (the name did not change) and skipped the sync. An update's new Recyclarr config (SPEC §10) then never reached Sonarr/Radarr until the user changed the quality. D-048's rule "sync only when the file changed" now means "changed since the last successful sync".
**Trade-off:** A sync that keeps failing (TRaSH Guides unreachable) is tried on every wiring run, and each try can take minutes. That is the same cost a first setup has, and the step's error shows why it failed.

### D-102 — After a Jellyfin restore, fetch the missing images (2026-12-09)
**Decision:** After Jellyfin's own restore, EasyArr signs in again and starts Jellyfin's "Search for missing metadata" on every library (`POST /Items/{libraryId}/Refresh?Recursive=true&MetadataRefreshMode=FullRefresh&ImageRefreshMode=FullRefresh&ReplaceAllMetadata=false&ReplaceAllImages=false`). It runs in Jellyfin's background. A failure there doesn't fail the restore step. The backup stays database only (D-070).
**Why:** Owner's Umbrel 2026-12-09: after the 2026-12-08 restore onto a fresh install, 40 of 42 movies (and every show, season and episode) showed a blank poster. The restored database still listed the old image files under `/config/data/metadata/library/…`, which the backup leaves out, so Jellyfin answered `Could not find file …/poster.jpg` and normal scans never fetched them again (items added after the restore were fine). One refresh of each library by hand brought back every image (42 movies, 4 shows, 12 seasons, 183 episodes). The sign-in is needed again because the restore replaces the database that held the token from before.
**Trade-off:** Including `Metadata:true` in the backup would avoid the downloads, but the archive (held in memory, D-069) grows with every poster, backdrop and person image; the images can always be fetched again.

### D-103 — Remove script lines from custom .ovpn files (2026-12-10)
**Decision:** Before EasyArr writes a custom OpenVPN file for Gluetun, it removes every line whose directive runs a program, loads a plugin or chooses the binary OpenVPN calls: `script-security`, `up`, `down`, `route-up`, `route-pre-down`, `ipchange`, `tls-verify`, `auth-user-pass-verify`, `client-connect`, `client-disconnect`, `learn-address`, `plugin`, `iproute` (`vpn/ovpn.ts`, any case, with or without a leading `--`). The dashboard logs the removed directive names, never their arguments. `init` cleans a file saved before this change and writes the wrapper's `reload` file, because the vpn container doesn't wait for init. The field hint and `docs/vpn/custom.md` say so.
**Why:** Audit 2026-12-08, B8 (owner decision 2026-12-10: strip). With `script-security 2`, these lines run as root in the VPN container and could change the firewall past the kill-switch guard (D-040). Gluetun v3.41.3 keeps them: `modifyConfig` only replaces its own keys ([openvpnconf.go](https://github.com/qdm12/gluetun/blob/3d1e20c5551e9cae1f9d938dc7b7214a6987f27e/internal/provider/custom/openvpnconf.go)). Gluetun sets DNS itself, so provider files with `up /etc/openvpn/update-resolv-conf` keep working without the line (before, such files failed because the script doesn't exist in the container).
**Trade-off:** A provider file that truly needs a script can't be used. None of the providers in the catalog needs one. Refusing the file instead would make beginners edit files by hand.

### D-104 — Pre-v0.1.0 security hardening: atomic allowlist swap, .ovpn tokenizer, backup bounds (2026-12-11)
**Decision:**
1. **Atomic VPN inbound allowlist (`vpn/rootfs/easyarr/firewall.sh`):** Rebuild the Docker-network allowlist using two alternating chains (`EASYARR_IN_A` / `EASYARR_IN_B`). The new chain is populated with its `RETURN` rules and trailing `DROP` and inserted into `PREROUTING` before the jump to the old chain is removed and flushed. `export_vpn_env` runs with `set -f` (`noglob`).
2. **OpenVPN first-token parser & expanded blocklist (`vpn/ovpn.ts`):** Parse directive names with OpenVPN's quoting and backslash-escape rules so quoted/escaped spellings (`"up"`, `'script-security'`, `\up`) cannot bypass D-103. Also strip `tls-crypt-v2-verify`, `config`, `management*`, `log`, `log-append`, `status`, and `writepid`.
3. **Backup inflation & KDF bounds (`backup/format.ts`):** Cap outer and inner `gunzipSync` output at 1 GiB (`MAX_DECOMPRESSED_BYTES`), require power-of-two `N`, cap `128 * N * r <= 256 MiB`, and validate decoded `salt` (`>= 16` bytes) and `iv` (`=== 12` bytes), returning `BackupFormatError('corrupted')` instead of throwing 500.
4. **Media proxy sandboxing (`status/routes.ts`):** Serve `/api/media/:id/image` with `Content-Security-Policy: default-src 'none'; sandbox` so proxied images (including SVGs) cannot execute scripts on EasyArr's origin.
**Why:** Full pre-v0.1.0 codebase review (2026-12-11). Flushing `EASYARR_IN` in place opened a brief fail-open window on every client-list change; regex-only `.ovpn` parsing missed OpenVPN-valid quoted directives; unbounded `gunzipSync` and loose `encryptionSchema` allowed DoS/500 via crafted backups; direct navigation to a proxied SVG image lacked a sandbox CSP.
**Trade-off:** Touching `vpn/` requires building and pinning both `easyarr` and `easyarr-vpn` before tagging v0.1.0. Backups larger than 1 GiB uncompressed are refused (well above typical database-only EasyArr backups).

### D-105 — A request that failed on a network error is sent again once by itself (2026-12-22)
**Decision:** When Seerr lists failed requests, `StuckFinder` reads Seerr's own log (`GET /api/v1/settings/logs?filter=warn`) for the reason. The newest "marking status as FAILED" line names the request; the app's error line for the same title just before it carries the error text and Sonarr's/Radarr's reply. Only a connection, DNS or timeout error counts (Node codes such as `EAI_AGAIN`/`ECONNREFUSED`, or `System.Net.Sockets.SocketException` / "Http request timed out" in the app's reply). If the failure is at least 3 min old, the VPN is up and no wiring, backup or restore runs, EasyArr runs the same action as the "Send it again" button. `state.requestRetries` keeps `<id>@<createdAt>` before the request is sent, so each request gets one automatic retry, also across a restart. Any other or unknown reason stays with the user. So does a request the user hid with "Not now". A restore keeps this device's list, because Seerr isn't in the backup.
**Why:** Issue #13: Radarr could not resolve `api.radarr.video` for a moment after a restore. The request itself has no reason (seerr v3.5.1 `MediaRequestSubscriber.ts`), but the log does. Checked with the pinned Seerr, Radarr and Sonarr images in throwaway containers: broken DNS, Radarr down, unknown host, wrong key (401) and missing root folder (400) all give clearly different lines; a title the metadata server doesn't know is an empty list ("Movie not found"), not an error.
**Trade-off:** The check runs every 10 min, so the retry comes 3–13 min after the failure. Seerr starts a new log file each day (or at 20 MB): a failure just before that has no reason in the new file and keeps only the button. `ENOTFOUND` (host name unknown) counts as a network error because Docker answers like that while a container restarts; a wrong host name typed by the user costs one useless retry.

### D-106 — Usenet entries taken out of the wizard are removed, only when provably ours (2026-12-22)
**Decision:** The ledger stores what each entry points at (`target`) and a hash of its settings right after creation (`fingerprint`). The hash covers a fixed list of settings, so an app update that adds one does not look like a change by the user. A removed or replaced entry is deleted from SABnzbd/Prowlarr only if EasyArr created it and the hash still matches. Otherwise it stays, the user gets a note, and EasyArr stops tracking it. If the name of a kept indexer is taken, the new one is called "… (2)". A restore keeps this device's own SABnzbd entries. Both fields are optional, so there is no state migration.
**Why:** Issue #5: servers and indexers removed in the wizard stayed active in SABnzbd and Prowlarr. SPEC §10.2 forbids touching what the user changed.
**Trade-off:** Entries from v0.1.0 have no hash and are never deleted; we do not add one later because we cannot know if the user changed them. A changed password or API key is masked by the apps, so the hash does not see it. An entry whose creation timed out, or whose hash could not be read, stays too. An indexer whose address was changed in the wizard before this update keeps its old address: remove it in the wizard, press Finish, and add it again.

### D-107 — Bazarr and the Jellyfin libraries follow a language change (2026-12-22)
**Decision:** The ledger stores the value EasyArr wrote last (`written`). `StepContext.follow()` updates a value only while the app still has it, and notes the new value before writing. The first write is noted before it starts as well, because a create that times out can still land. Bazarr: the whole profile is one value, with the same id; "No subtitles" instead of deletion. Jellyfin: language and country are one value per library. A restore keeps this device's own Bazarr entry.
**Why:** Issue #7: the wizard set both only once, so a later language change did not reach them.
**Alternatives:** Always overwrite (breaks SPEC §10.2); refresh all Jellyfin metadata automatically (slow, and replaces the user's texts).
**Trade-off:** On older installs ownership is inferred from the applied language keys. If that is unclear (keys from before D-100, or several Jellyfin languages), the value stays. On v0.1.0, a Bazarr profile that the user made with exactly EasyArr's name and settings cannot be told apart; the next language change updates it. Titles already in Jellyfin keep their texts until a manual metadata refresh.

### D-108 — Pages load on demand; a missing chunk offers a reload (2026-12-22)
**Decision:** The wizard, dashboard, settings, restore and help pages, and the account, VPN and Usenet steps, are lazy chunks inside `LazyBoundary`. If a chunk fails to load (an old tab after an update), the user gets a reload button. `@easyarr/shared` is `sideEffects: false`, and `vpn-config.ts` is separate from the provider catalog, so the dashboard does not load zod. Files under `assets/` are cached as `immutable`; `index.html` is always revalidated.
**Why:** Issue #4: every page loaded one 1.07 MB bundle.
**Alternatives:** Reload automatically — rejected, because a form can hold unsaved input.
**Trade-off:** The reload message helps only from the update after this one, because the old version has no boundary.

### D-109 — Bazarr, Jellyseerr and Cleanuparr logs come over their own APIs (2026-12-22)
**Decision:** The dashboard asks the apps for their logs with the stored key. Cleanuparr only offers a SignalR hub; EasyArr reads it with long polling over plain `fetch`, without a client library. Debug lines and stack traces are dropped, and Seerr's `data` is limited to four harmless fields. The redactor masks every URL scheme that is not a plain network or file address, and it masks from "for user" to the end of the line.
**Why:** Issue #6. The dashboard does not mount the config folders of these apps. An allowlist of fields is safer than patterns. Apprise URLs carry secrets in any scheme, and user names can contain spaces.
**Trade-off:** The new rules apply to all log sources, so a line with "for user …" or "by user …" loses the rest of its text. Patterns cannot catch every host or name in free text.

### D-110 — A slow WireGuard connection gets a hint after 30 s, the error stays at 90 s (2026-12-22)
**Decision:** While the tunnel is still connecting 30 s after Gluetun started, the VPN form says that a wrong key looks the same, and "Connect" works again so the user can send a new key. EasyArr goes on trying. The error still comes after 90 s (`connectTimeoutSec`). OpenVPN gets no hint, because Gluetun's log names a wrong login there.
**Why:** Issue #14: a wrong key took 93 s to show. It can't be told from a slow connection: WireGuard never answers either way, and Gluetun v3.41.3 logs the same healthcheck line for a server that never answers (CI run 41284677594) as #12 did for a valid key. The handshake time would not help: in #12 there was none for 8 min.
**Alternatives:** Show the error after 30 s — rejected, because it would be false for a slow but valid connection.
**Trade-off:** A user with a valid key and a slow server sees the hint too.

### D-111 — Gluetun gets the original resolver settings without timeout and attempts (2026-12-23)
**Decision:** The VPN wrapper keeps the container's original `/etc/resolv.conf` for Gluetun, but drops `timeout:` and `attempts:` from its `options` line.
**Why:** Issue #12: the VPN needed 8 minutes and 104 restarts to connect. umbrelOS 2.0 sets `timeout:2` for the host, and Docker copies it into every container. Gluetun's startup check does a DNS lookup with a limit of 6 s; with `timeout:2` it gives up after 4 s and moves to the next server. WireGuard repeats an unanswered handshake packet only after 5 s, so each server got one packet. Reproduced with a local WireGuard server that ignores the first packet of every connection: 107 restarts in 8 min and no connection with `timeout:2`; connected after 6 s and no restart without it.
**Alternatives:** `HEALTH_VPN_DURATION_INITIAL` (the idea in the issue) — Gluetun v3.41.3 ignores it. Our own health check — more code around the kill switch.
**Trade-off:** Why the first packet got no answer during the incident is not known. If a server never answers at all, Gluetun still tries the next one, now every 6 s instead of every 4 s.

### D-112 — Settings → Account changes the password; Jellyfin decides, and the change can stop anywhere (2026-12-23)
**Decision:** Only Jellyfin holds the account. Seerr asks Jellyfin at each sign-in, EasyArr keeps the password for the wiring, and the other apps have none (Umbrel login). So the change is: sign in to Jellyfin with the current password → write both passwords to `secrets.json` (`account.pending`) → `POST /Users/Password` with the API key → save in EasyArr → test sign-in on the request page. Each part reports done, failed or unknown. If Jellyfin gives no clear answer, `pending` stays. The same form sent again, or the next wiring run that needs the account, asks Jellyfin which password counts and finishes. Five wrong current passwords pause the form for 15 minutes. The username stays read-only.
**Why:** Issue #1. Jellyfin is the only place that knows the truth, also after a change by hand there. With both passwords on disk before the call, no crash can leave EasyArr with neither. Checked against the pinned Jellyfin 12.4 and Seerr v3.5.1 images: the change ends all Jellyfin sessions and keeps the API keys.
**Alternatives:** Compare the current password with EasyArr's copy (wrong after a change by hand). Save in EasyArr first and roll back on an error (a timeout is not an error: the change may have worked).
**Trade-off:** Sessions on the request page stay signed in (up to 30 days): Seerr has no API to end them. The count of wrong passwords is in memory and starts again after a restart of EasyArr. A restore of an older backup brings back the password of that time.

### D-113 — Settings → Search sites: a list from Prowlarr, add with step 7, remove only (2026-12-23)
**Decision:** The section shows every indexer in Prowlarr for every download method. The state is Prowlarr's own: off (switched off there), paused (blocked after an error), failing (blocked, and the first error is more than 6 hours old), else working. Adding reuses wizard step 7, which has no input fields: the user adds the site in Prowlarr (D-051). Usenet only: a link to Settings → Usenet instead. Removing asks first and calls Prowlarr's delete; a site that is already gone counts as removed. Sites from the Usenet form are removed in Settings → Usenet; the server refuses them here (409). The API returns a fixed list of values and never Prowlarr's own answer, which holds addresses. A `DELETE` without a content type passes the JSON-only guard (D-038).
**Why:** Issue #2. Prowlarr stays the only place that holds the sites, so nothing can get out of step and nothing the user made there is changed. A site from the Usenet form would come back with the next "Repair connections". No form can send a DELETE, and a script on another site needs a CORS preflight for it.
**Alternatives:** Our own form for each site (hundreds of site types, a second form to maintain). Switch sites on/off here (not asked for; Prowlarr has it). Remove Usenet sites here and change the Usenet answers too (two places that write the same answers).
**Trade-off:** "Working" means that Prowlarr has no block on the site, not that it was tested just now. There is no undo: a removed site has to be added again.

### D-114 — The time zone is a setting in Umbrel, for every service except `vpn` (2026-12-23)
**Decision:** `umbrel-app.yml` offers `TZ` as free text under `environment:`. It goes to all services that have `TZ` in the compose file, also to the dashboard, but never to `vpn`. The compose file keeps `Etc/UTC` as the default. The dashboard reads Bazarr's log times as local time and turns Cleanuparr's times into UTC. A unit test compares the service list with the compose file.
**Why:** Issue #8. Umbrel hides the whole setting without a message if one service name is wrong, and its linter does not check this. Bazarr writes log times without an offset, so the dashboard must know Bazarr's zone. Cleanuparr sends its offset, and the AI prompt sorts log lines as text. Nothing else in the dashboard depends on `TZ`: automatic backups keep their own zone (D-094).
**Invalid values:** Checked with the pinned versions of all 14 services: with `TZ=Berlin` or an empty `TZ`, every container starts, stays healthy and uses UTC. So there is no extra protection.
**Alternatives:** A list to choose from (`options`) — rejected, because about 400 names would have to be kept up to date. No `TZ` for the dashboard — rejected, because it would then have to guess Bazarr's zone.
**Trade-off:** Umbrel does not report a typo; the apps just stay on UTC. The VPN log stays in UTC inside the container; the log viewer shows the browser's time for all sources. With short names such as `CET`, Node uses UTC and Bazarr does not, so Bazarr's lines in the log viewer are off by the offset. The setting needs umbrelOS 2.0; older versions ignore it.

### D-115 — Media on an external drive waits for v2 (2026-12-23)
**Decision:** Issue #10 (`folderAccess`) is not part of v1.1. A first version would support only ext4 drives on USB.
**Why:** All 11 `/data` mounts must share one slot, or hardlinks between downloads and media break. Ownership and hardlinks on exFAT, NTFS and SMB are not proven. If the drive is missing at start, the whole app stays down. Users would have to move their existing media by hand.

### D-116 — Short names in log lines need a long value before they are masked (2026-12-23)
**Decision:** The redactor also masks Newznab's `r=`, `sid=`, `rsskey=`, `authkey=`, "API Key: …" with a space, tracker keys next to `/announce`, and ntfy topics. `r=` and `sid=` count only with 10 or more characters. "API Key: …" counts only with a digit in 8 or more characters, or with 24 or more characters. A path segment next to `/announce` counts from 16 letters and digits on, as in Prowlarr's own log filter.
**Why:** The names are too short or too common alone. OpenVPN logs a harmless `sid=` with 8 hex digits, and Bazarr writes "Failed to decrypt API key: InvalidToken".
**Trade-off:** A shorter key in one of these formats stays readable, unless EasyArr stores it itself. An unclosed quote still masks up to the next quote in the line: the redactor cannot know which quote ends the password.

### D-117 — A damaged config file is set aside and written again (2026-12-23)
**Decision:** At every start, init checks the config files of Sonarr, Radarr, Lidarr, Prowlarr, Bazarr, qBittorrent and SABnzbd. A file that is empty, has NUL bytes or (Servarr, Bazarr) cannot be parsed is renamed to `<name>.broken`. Init then writes a new one, as on a first install, with the API key from `secrets.json`.
**Why:** The apps do not flush these files, so a power loss can leave them empty, full of zeros or cut off. Init failed on such a file, and then no part of EasyArr started. The only way out was a terminal. Sonarr refuses such a file too and asks the user to delete it.
**Trade-off:** Settings that live only in that file go back to the defaults. Libraries, indexers and history are in the databases and stay. For a cut-off `qBittorrent.conf` or `sabnzbd.ini`, see D-118. EasyArr's own `state.json` and `secrets.json` are written with a flush; if one is damaged, EasyArr still stops instead of starting over.

### D-118 — A cut-off `qBittorrent.conf` or `sabnzbd.ini` is repaired from what is left (2026-12-23)
**Decision:** Init also treats these two files as damaged when the last line has no line end. The damaged file is kept as `<name>.broken`. SABnzbd's own copy `sabnzbd.ini.bak` is used if it is whole. If not, init keeps the complete lines and adds the missing default folders.
**Why:** Both apps always end the file with a line end (checked on the pinned images), so a missing one means a cut. SABnzbd restores its copy only when the last line cannot be parsed. Starting over would lose the user's news servers or qBittorrent settings without need.
**Trade-off:** A cut exactly at a line end is not found. Settings after the cut go back to the defaults if there is no copy. A file that the user edited by hand without a line end at the end is handled as damaged too: it goes back to SABnzbd's copy, or loses its last line. The edited file is still there as `.broken`.

### D-119 — In Servarr's settings lists the field name decides before the `privacy` tag (2026-12-23)
**Decision:** In `{"name": …, "value": …}` the redactor first looks at the name, as for a normal key. Only if the name says nothing, Servarr's own `privacy` tag (`apiKey`, `password`, `userName`) decides. Help texts (`info_…`) and names with spaces stay readable.
**Why:** Prowlarr's tracker definitions tag many real passwords and keys as `privacy: "normal"`, so the tag alone is not enough.
**Trade-off:** A secret with a harmless name and the tag `normal` stays readable, unless EasyArr stores it itself.

### D-120 — A damaged `state.json` or `secrets.json` comes back from the newest automatic backup (2026-12-23)
**Decision:** Replaces the last sentence of D-117. If one of the two files is damaged (empty, cut off, NUL bytes, wrong shape) or missing in an existing install, init keeps the damaged file as `<name>.broken` and takes that file from the newest automatic backup it can read. The backup must hold the Gluetun key from `vpn/auth/config.toml`, so a backup of an earlier install is never used. Without a backup the file starts empty: the keys of Gluetun and of the apps come from their own config files, and the setup asks for what is missing. The home screen names the date of the backup for a week; the setup says why it asks again. A file from a newer EasyArr or a disk error still stops init, and the file stays as it is.
**Why:** Init failed on such a file, and then no part of EasyArr started. The only way out was a terminal. The daily backup is there already, so no second copy of the secrets is needed.
**Trade-off:** Changes since the last backup are missing. There is no backup before the first one is made (the day after the install) or when they are off. Without a backup the wiring ledger is empty, so the next run sets one-time app settings again, also ones that the user changed. `secrets.json.broken` can hold readable secrets; it stays in the same folder with the same permissions (0600).

### D-121 — Settings from a newer EasyArr: the dashboard starts and asks for the update (2026-12-23)
**Decision:** Replaces the last sentence of D-120 for files from a newer EasyArr. Init logs the error, changes no file and ends normally. The dashboard starts without its background jobs and refuses every API route except `/api/health` (409 `newer_version`), so nothing can overwrite the two files. Every page except Help says which version runs and that the update is needed. A disk error still stops init.
**Why:** The dashboard starts only after init succeeds. When init failed, the browser had nothing to show, and the reason was only in the Docker log.
**Trade-off:** The other apps now start too, in the versions of the older EasyArr. The failed init stopped them before, but only by accident: a downgrade without a new schema version always started them.

### D-122 — A missing or damaged `vpn.env` is written again at start (2026-12-23)
**Decision:** When the dashboard starts, it checks `vpn.env`. If the file is missing, empty, cut off or has NUL bytes, and `state.json` has VPN settings, the dashboard saves those settings again (`VpnService.save()`). If that is not possible, the VPN status is an error (`invalidSettings`) and no longer "connecting" for ever; saving the VPN form writes the file too.
**Why:** The wrapper keeps all traffic blocked without the file (D-040), but it can't make the file. The dashboard has everything it needs.

### D-123 — EasyArr gets a lost Cleanuparr key back without a login (2026-12-23)
**Decision:** If Cleanuparr is set up but EasyArr has no working key, `cleanuparr.setup` first asks for the key without credentials (`GET /api/account/api-key`). Only if Cleanuparr refuses that, it logs in with the saved password.
**Why:** Only EasyArr knows the random Cleanuparr password. When it was lost with `secrets.json`, the step made a new one, which Cleanuparr never accepted, and failed in every run. Cleanuparr already trusts the dashboard's private address (`disableAuthForLocalAddresses`, set by EasyArr), also for this route (`TrustedNetworkAuthenticationHandler.cs`, `AccountController.cs`, v2.10.12).
**Trade-off:** It doesn't help a user who turned that trust off in Cleanuparr and also lost the password.

### D-124 — After a loss without a backup, one-time app settings stay as they are (2026-12-23)
**Decision:** Replaces the trade-off of D-120 about one-time settings. When init has to start `state.json` empty in an existing install, it sets `wiring.historyLost`. A wiring step then notes its one-time settings as done, without setting them, if EasyArr's own resource (category, root folder, library, …) is in the app already. An app without that resource was not set up before and gets the settings as usual. Two things are still set: Jellyfin's audio and subtitle languages, because the person has just answered that question again, and the switches for Sonarr and Radarr in Bazarr, because a newly chosen library needs them.
**Why:** The empty list of applied settings looked like a new install, so the next run reset qBittorrent's limits, renaming, hardlinks, hardware acceleration, the queue cleaner and more over the person's changes.
**Trade-off:** If the very first setup was cut off between the resource and its settings, and the file was lost too, the settings are never set. That is rare, and the person can set them in the app.

### D-125 — An intact `secrets.json` says whose backup it is (2026-12-23)
**Decision:** To find this install's automatic backups (D-120), init takes the Gluetun key from `secrets.json` if that file is fine, and only else from `vpn/auth/config.toml`.
**Why:** A power cut can damage more than one file. When `state.json` and Gluetun's file were both bad, or the VPN container had already locked its file with a random key, init took the install for a new one and used no backup, with no message.

### D-126 — "Repair connections" writes the current API keys into the other apps (2026-12-23)
**Decision:** Repair now writes the keys of Sonarr, Radarr, Lidarr and SABnzbd again wherever another app stores them: Prowlarr's applications, the SABnzbd download clients, Seerr's servers and Cleanuparr's instances. Only the key changes, and only in entries that point to EasyArr's own apps. A normal run does not do this.
**Why:** Real stack test: after "Reset API key" in Sonarr and a restart, init took over the new key, but Prowlarr, Seerr and Cleanuparr kept the old one. Every connection was shown as fine, also after a repair. Most apps hide the key they have, so EasyArr cannot compare it.
**Trade-off:** The owner must restart EasyArr first (init reads the new key at the start) and then press Repair.

### D-127 — Empty media folders get a small hidden file (2026-12-23)
**Decision:** At every start, init writes `.easyarr` (one line of text) into `media/movies`, `media/tv` and `media/music` when the folder is empty.
**Why:** Real stack test: Jellyfin 12.4 skips an empty library folder ("inaccessible or empty") and then does not watch it, although real-time monitoring is on. On a fresh install every folder is empty, so the first film showed up only with the next scheduled scan, up to 12 hours later.
**Alternatives:** A Jellyfin connection in Sonarr, Radarr and Lidarr (three more connections and one more key to keep right). A scan started by the dashboard (it would need to know about every import).
**Trade-off:** The file is visible when hidden files are shown. An install that already has an empty folder needs one more library scan.

### D-128 — A Seerr session counts only after the whole sign-in answer was read (2026-12-23)
**Decision:** `loginWithJellyfin` reads the answer to its end before it returns the session cookie.
**Why:** Real stack test: Seerr (express-session) sends the headers and most of the body first, then saves the session, then sends the last byte. EasyArr took the cookie from the headers and sent the next request at once. Seerr v3.5.1 refused 20 of 25 such sessions with 403, and 0 of 25 when the answer was read first. On a first setup the sign-in is tried again (up to 37 s), so it only took longer. When only the stored Seerr key was lost, there is no second try and the step failed.
**Trade-off:** The second tries of the first setup stay for now. They can go when CI logs no longer show "Seerr refused the session".

### D-129 — After a forced Prowlarr sync, one normal sync (2026-12-23)
**Decision:** "Repair connections" and a restore start Prowlarr's forced indexer sync and then a normal one.
**Why:** Real stack test: since D-126, Repair saves Prowlarr's applications. Each save starts a sync in the background, and the forced sync ran at the same time. Prowlarr 2.7.0 fills cached fields that both syncs share, so one search site's address landed in another site's entry: 6 of 12 repairs left a wrong entry in Sonarr, and that site was not searched until Prowlarr's next sync, up to 6 hours later. With the second sync: 0 of 24.
**Alternatives:** Wait for the background sync (Prowlarr does not show it). Save the applications only when the key is wrong (the key is hidden, and the fault would stay for the owners who need the repair).

### D-130 — A restore keeps this device's notes about the apps that are not in a backup (2026-12-23)
**Decision:** What EasyArr noted about qBittorrent, SABnzbd, Bazarr, Seerr and Cleanuparr (made resources, settings already applied, "history lost") stays as it is on this device. Before, only the resources of Bazarr and SABnzbd stayed. This changes one part of D-070: "the others are wired as new" is now true only on a device where they are new.
**Why:** Real stack test: a restore on the same device reset the owner's ratio limit in qBittorrent (5 → 2) and switched Cleanuparr's queue cleaner on again. These apps are never replaced by a restore, but the wiring took them for new.
**Trade-off:** A category or connection that the user deleted there stays deleted after a restore. "Repair connections" puts it back.

### D-131 — A busy button keeps the focus, and an early click counts (2026-12-23)
**Decision:** A button that waits for its own action uses `BusyButton` (`aria-disabled`, clicks ignored), not `disabled`. When a button goes away after its action, the code moves the focus to a place next to it. The main button of the wizard is busy until the form of the step is there, and its click waits for the state of the step.
**Why:** A browser takes the focus away from a disabled or removed button, so keyboard and screen-reader users started again at the top of the page. On a slow connection the main button could be clicked before the code of the step was loaded, and the click was lost.
**Alternatives:** Change the vendored Umbrel button (one more changed vendor file, and `disabled` is right for buttons that cannot be used at all).

### D-132 — A full or read-only disk: say it, and never leave half a change (2026-12-24)
**Decision:** The status check of the dashboard asks the system if EasyArr's folders can be written to and how much space is free (it writes nothing). If the disk is read-only, or less than 10 MB is free, the home screen says so. Every failed save has its own code (`disk_full`, `disk_read_only`). Files that belong together (state and secrets, the VPN files, the first step of a restore) are all written as temporary files first and only then renamed. At its start, init removes the temporary files that a power cut left, only by EasyArr's own name pattern and only in the folders EasyArr writes to. A restore that could not save stops and says why.
**Why:** Test on a real 40 MB disk (ext4), full and read-only: the home screen showed at most "almost full", a read-only disk gave "something went wrong", a good backup was called damaged, a failed automatic backup was visible nowhere, and a save could keep the new password with the old settings.
**Cleanuparr:** EasyArr no longer makes up a password for a Cleanuparr that is already set up. A restore of a backup from the same install brings lost keys back. Where both exist, the current key stays, but Cleanuparr's password comes from the backup, because v0.1.0 made up a wrong one after a loss. So the new hint (restore, else reinstall) is true; "restart EasyArr" was not.
**Alternatives:** Write a test file in every status check (more writes, and it can itself fill the last space).
**Trade-off:** A power cut exactly between two renames can still leave one new and one old file. The media folder is mounted read-only in the dashboard, so a read-only disk that holds only media is not seen, except through the backup folder.

### D-133 — An incomplete backup says so when it is made (2026-12-24)
**Decision:** The manifest already lists the apps whose own backup is missing (`skipped`). A manual download now sends that list in a response header, and Settings → Backups reads it from the newest automatic file itself. Nothing is stored twice. If Jellyfin answers its backup with "HTTP 500" and less than 5 GiB is free, the reason is the code `low_disk`. A restore keeps this device's notes (D-130) about every app that is not in the backup, not only about the apps that never are.
**Why:** The owner saw that Jellyfin was missing only at a restore, when it was too late. A restore of such a backup on the same device also made the wiring take Jellyfin for new and write its defaults over the owner's settings.
**Alternatives:** Refuse an incomplete backup (then a nearly full disk means no backup at all). Save the list in `state.json` (it can differ from the file).
**Trade-off:** Jellyfin gives no reason ("HTTP 500"), so with `low_disk` the page names low space as the likely reason and a busy Jellyfin as the other one. Any other failure (wrong key, not running) is never called low space. The limit is Jellyfin's own (`BackupService.cs`, 12.4) and can change there.

### D-134 — A slow first start: wait 10 minutes, then try a step again (2026-12-24)
**Decision:** A run waits for its apps until 10 minutes after the start of the run, and at least 3 minutes for each app. If an app stops answering in the middle of a step, EasyArr waits for it again and runs that step once more. An HTML page instead of JSON, 502 and 503 count as "still starting". A wrong key fails at once. Time limits use a clock that does not jump when the server time is corrected. The VPN container gets 5 minutes until it must be healthy (was about 50 seconds).
**Why:** An old CPU with a USB disk needs 5 to 10 minutes for the first start. The limit was 3 minutes for each app, a wrong server clock ended or stretched it, and an app that restarted made its step fail. Test with Docker: when the VPN container becomes healthy after 75 seconds, the old value stopped the start of all apps ("dependency failed to start").
**Alternatives:** 10 minutes for each app (several dead apps would add up to an hour). No limit (a dead app would never be named).
**Trade-off:** An app that is really dead is named after up to 10 minutes, not 3. A step can run twice; this is safe, because every step looks first at what is there.

### D-135 — The server finishes the setup, not the browser (2026-12-24)
**Decision:** When a run of the Finish step works, the server marks the setup as finished. If EasyArr restarts in the middle of that run, it goes on at the next start. If two browsers press "Connect everything", the second one waits and then runs again with the newest answers. If an answer changed during a run, that run does not finish the setup.
**Why:** Only the browser marked the setup as finished. With a closed page or a restart, the apps were connected, but the setup stayed open. The second browser got "already running", and its answers were not used.
**Alternatives:** Lock the setup for one browser (a closed tab would then block the other person).
**Trade-off:** For two people with different answers, the last saved answer wins. (A second browser that closes its page while it waits: see D-144.)

### D-136 — A settings file that breaks while EasyArr runs is put back (2026-12-24)
**Decision:** The dashboard keeps the last good text of `state.json` and `secrets.json` in memory. If a file is damaged or missing, EasyArr writes it back and keeps the damaged one as `<file>.broken-while-running`. A file from a newer version is never replaced. At a start only the disk counts (D-120).
**Why:** With a damaged file every page failed until a restart, and with a removed file the finished setup opened again as new.
**Alternatives:** Do the full recovery from a backup while EasyArr runs (older data than the memory has).
**Trade-off:** A correct edit by hand still counts, but to delete a file by hand, stop EasyArr first.

### D-137 — A new preset also reaches Jellyseerr and Lidarr's folder (2026-12-24)
**Decision:** The Sonarr and Radarr entries in Jellyseerr and Lidarr's root folder change to the profile of the new preset, if they still have the profile that EasyArr set there last. A profile that somebody chose by hand stays. EasyArr notes what it wrote in the ledger (`written`, D-107). Entries from v0.1.0 have no such note: there, the profile with the lowest id among the EasyArr profiles counts as EasyArr's own, because it is the one from the first setup.
**Why:** Both were set only when the entry was made. After a change of the preset, new requests kept the old quality, and "Repair connections" did not help.
**Alternatives:** Always set the profile (overwrites a choice by hand). Leave v0.1.0 entries alone (the people with the fault would keep it).
**Trade-off:** On v0.1.0, somebody who changed the preset but kept the first profile in Jellyseerr on purpose is moved once. Titles already added keep their profile.

### D-138 — Languages that come back or go away (2026-12-24)
**Decision:** Jellyfin's playback languages are set whenever the choice differs from the one applied last, not only the first time a choice is seen. A choice that comes back only replaces what EasyArr set last. If all subtitle languages are removed, Jellyfin's subtitle setting goes back to its default, if it still is EasyArr's. The language scores go into every EasyArr profile, not only the one of the current preset.
**Why:** English → German → English left Jellyfin on German. Without subtitle languages, Jellyfin still showed subtitles. Titles added under an earlier preset kept the old languages.
**Alternatives:** Set Jellyfin on every run (overwrites the user's own choice).
**Trade-off:** `applied` is now ordered by the last use of a key. If an older version removed all subtitle languages, the old subtitle setting stays until the next change of the languages.

### D-139 — A changed Usenet server or indexer is sent to the app (2026-12-24)
**Decision:** Port, SSL, user name, password and connections of a server, and name, API path and API key of an indexer, are sent to SABnzbd and Prowlarr when the answer changes. A field that was changed in the app stays. Apps hide passwords, so a new password or key always replaces the one in the app. The ledger keeps no secret, only a keyed hash (HMAC). Prowlarr tests the new values, so a wrong key fails with a reason.
**Why:** These values were sent only when the entry was made. A new password never arrived, but the page said that everything uses it.
**Alternatives:** Remove the entry and make it again (loses SABnzbd's counters and Prowlarr's history). A plain hash (a weak password could be guessed from it).
**Trade-off:** For entries from an older version EasyArr only notes today's answers. A change that was typed before the update is not sent, because nobody can tell it from a change in the app.

### D-140 — Cleanuparr also searches for a library that is switched on later (2026-12-24)
**Decision:** If Movies or Shows is switched on after the setup, EasyArr switches on Cleanuparr's search for that app once, while the search as a whole is on. Older installs get it too: the order in `applied` shows if the app came later.
**Why:** Cleanuparr adds a new app with its search off, so missing movies were never searched again.
**Alternatives:** Switch it on in every run (overwrites the user).
**Trade-off:** On an older install, somebody who switched it off by hand for a library that came later gets it on once more.

### D-141 — "Not now" is kept across a restart (2026-12-24)
**Decision:** The items hidden with "Not now" are in `state.stuckDismissed` (id → until when, 7 days as before). Changes D-068, which kept them in memory. If the file can't be written, the item is still hidden until the next restart. A restore keeps this device's list.
**Why:** Every update, power cut or restart brought back everything the user had hidden.
**Alternatives:** Hide for good (the user would never hear of it again).

### D-142 — A page says when Umbrel signed the browser out (2026-12-24)
**Decision:** Every request uses `redirect: 'manual'`. If the answer is a redirect, the page frame says "Umbrel signed you out" with a "Reload page" button. The message goes when a request gets through again. EasyArr never reloads by itself.
**Why:** An Umbrel sign-in for an app ends after 7 days. Then Umbrel's gateway redirects every request, also those of an open page, to its sign-in on port 2000 (umbrelOS `app-gateway.ts`, `handleRequest`). The browser reports that as a network error, so Home said "Check that EasyArr is running" and "Try again" could never work. EasyArr's own API has no redirects, so a redirect is a sure sign.
**Alternatives:** Reload by itself (unsaved input is lost); mention the sign-in in every "can't be reached" text (a guess, and wrong most of the time).

### D-143 — Home says when an app has a new API key (2026-12-24)
**Decision:** If a used app refuses EasyArr's API key (401; SABnzbd: 403 "API Key …"), Home shows "New API key in: …" with the two steps of D-126: restart EasyArr, then Repair connections. The app itself still counts as running. SABnzbd is now asked with `mode=queue`, because `mode=version` answers with any key.
**Why:** Real images (Sonarr 4.0, SABnzbd 5.1.3): after a key reset the app refuses the old key at once, but Home showed every app as fine while nothing worked. The steps were only in the guide.
**Alternatives:** Read the new key without a restart (the dashboard can't read the apps' config files; only init can).
**Trade-off:** Seerr isn't checked: its status answer needs no key, and Repair already gets its new key without a restart.

### D-144 — Every saved answer is used before the setup ends (2026-12-24)
**Decision:** Changes D-135. A browser that waits for another run also gets its run after its page is closed. That run is skipped if a good run already used the saved answers. EasyArr notes the answers of the last good run (`wiring.answers`). The Finish step does not accept "ok" while the saved answers differ from them: the page then says so and offers "Connect everything" again. An install from an older version has no such note, and its last good run counts as before.
**Why:** The page says "You can close this page". But the answer of a closed second browser was saved and never used, and the first browser could finish the setup with it unused.
**Alternatives:** Start a run after every saved answer during a run (runs with half of the answers).
**Trade-off:** The note has no passwords or keys. One that changes during a run is used at the next run, without a message. When several closed browsers wait, one run counts for all of them. No new run starts once EasyArr stops.

### D-145 — The TRaSH group "[Optional] Language Profiles" is left out (2026-12-24)
**Decision:** The Recyclarr config skips this custom-format group for Sonarr and Radarr (`custom_format_groups.skip`).
**Why:** The guide made the group a default for Sonarr's WEB profiles (TRaSH-Guides `docs/json/sonarr/cf-groups/optional-language-profiles.json`, `default: true`). Recyclarr 8 then adds "Language: Not Original" with −10000, so Sonarr refused every dub, also when the user put that language first. Found with the real apps: a German-only release of an English show scored −4000 (minimum −20); after the repair 6000, the same as in Radarr. EasyArr ranks the languages itself (D-066). Radarr's group is not a default today, but the guide can change that at any time. Recyclarr sets the score of the left-over format to 0 (`reset_unmatched_scores`), so existing installs are repaired by the first start after the update. An ID that the guide no longer has is only a warning.

### D-146 — After a restore, Jellyfin gets a new process (2026-12-24)
**Decision:** When Jellyfin's own backup is restored, EasyArr calls `POST /System/Shutdown` once. The supervisor in the image starts Jellyfin again after about a second. If this fails, the restore still counts as done.
**Why:** Jellyfin restores in the same process and goes on with the library options it has in memory. Found with the real app (12.4): the files on disk had the restored language, but Jellyfin used the old one until the container restarted, and the next saved option would have written the old values over the restored ones. EasyArr's note said the restored value was already set, so Repair did nothing. `/System/Restart` also stays in the same process.

### D-147 — Home says when the VPN shows the home address (2026-12-24)
> Changed by D-156: downloads are now stopped, and Home says "Downloads stopped".

**Decision:** When the last VPN test saw the home address, Home shows a warning and "Not protected" instead of "Protected · Germany". The skip question of the VPN step and the end of the setup then say that downloads are not blocked. The warning goes away with a test that passes, with new VPN settings, or while the VPN is down (that has its own warning).
**Why:** Found with a real WireGuard server behind the home connection (the same as a home router's own VPN). The wizard refused this VPN, but "Skip for now" leaves it connected, and qBittorrent reaches the internet through it. Home still said "Protected", and the wizard said "nothing leaks". The kill switch itself is not changed: it lets traffic out only through the VPN, and it cannot know whose address that VPN has. The warning also stays when the address has changed since the test, because many home addresses change every day. It also stays when a new test cannot find out the home address, and when EasyArr writes the same VPN settings again.

### D-148 — The search for missing items reads the whole list (2026-12-24)
**Decision:** The re-search and "Needs your OK" read the list of missing items page by page (1000 per page), not only the first 50 or 100. The limits per check stay: 3 searches (after seasons that were not found, at most 50 single episodes together) and 1 question per app in 10 minutes.
**Why:** The list starts with the items that were not searched for the longest time. Films that are not out yet, waiting downloads and hidden items are never searched, so they collect at the front. With 50 of them the re-search stopped for all other items, for ever and without a message.
**Alternatives:** Only a bigger page (the same fault later).
**Trade-off:** More work for Sonarr and Radarr every 10 minutes. Measured with the real apps: 5,000 missing films 12.8 MB in 3.4 s, 16,000 missing episodes with their series 47 MB in 1.2 s. A normal library has one page.

### D-149 — EasyArr starts the search when it sees a release that the app accepts (2026-12-24)
**Decision:** If the question for "Needs your OK" finds a release that Sonarr or Radarr would take, EasyArr has the app search for the item, also when the re-search is set to "Never".
**Why:** The question only shows the list, and the app does not download from it. But the question counts as a search, so the regular re-search came later and later. An item with a good release stayed missing.
**Alternatives:** Take the release from the list ourselves (goes around the app's own rules).
**Trade-off:** With "Never", a missing item can still be searched after such a question.

### D-150 — After two days without an automatic backup, any hour is good (2026-12-24)
**Decision:** An automatic backup is made at or after the chosen time, as before. When the last one is more than two days old, it is made at any hour. The backup just made is never cleaned away in the same step.
**Why:** A device that is off each night, with the time set to 23:00, never made a backup, and nothing said so. And when a wrong clock had dated older files in the future, each new backup counted as the oldest and was deleted at once.
**Alternatives:** Catch up at each start (a backup in the middle of the evening for everybody who restarts).

### D-151 — Home shows short lists (2026-12-24)
**Decision:** Home gets at most 50 downloads (running and failed ones first) and 20 items of "Needs your OK" (those that the user can do something about first). A line below says how many more there are. The numbers in the titles count all.
**Why:** With 5,000 missing items each answer had 1 MB, every 5 seconds, and a phone needed 12 s for the page. With both lists full it is now 17 KB and 1.8 s.
**Alternatives:** Pages or a virtual list (more code; the full lists are in Sonarr, Radarr and the download apps).
**Trade-off:** The other items are not visible on Home until the first ones are done or hidden.

### D-152 — EasyArr stops after 3 seconds, and a request may take an hour (2026-12-24)
**Decision:** At a stop, EasyArr waits 3 seconds for open connections and then ends. A setup, backup or restore that is running gets the 10 seconds that Docker allows. A request that has not arrived complete after one hour is closed.
**Why:** A phone that loses its network in the middle of a request, or with an app page open, never ends its connection. EasyArr waited for it for ever, and Docker killed it after 10 seconds. The half requests also collected without a limit.
**Trade-off:** An upload of a backup must be done in one hour (the largest one, 2 GB, needs 0.6 MB/s).

### D-153 — After a restore from another version, the quality profiles are synced (2026-12-24)
**Decision:** If another version of EasyArr made the backup, and Sonarr or Radarr is in it, the restore marks a Recyclarr sync as due (the mark of D-101). The wiring at the end of the restore then does it.
**Why:** The backup brings back the profiles of the old version, but `recyclarr.yml` on the disk is already the new one, so no sync started. Found with the real apps: after a v0.1.0 backup was restored on the updated install, "Language: Not Original" was at −10000 again and Sonarr refused every dub (D-145).
**Trade-off:** Changed scores in the "EasyArr (…)" profiles go back to the guide, as after an update (D-048). A backup of the same version keeps them. The mark is for both apps: when only one of them is in the backup, the scores of the other one go back to the guide too.

### D-154 — The request page is set up for a music-only library too (2026-12-24)
**Decision:** EasyArr signs in to Jellyseerr and finishes its setup in every install. Without movies and shows, Home, the Finish step and its tour do not offer the request page; the tour names Lidarr instead.
**Why:** The app runs in every install, so it needs the EasyArr account in every install. Checked with the real apps (Jellyseerr 3.5.1, Jellyfin 12.4).
**Alternatives:** Not start the app without movies and shows (an Umbrel app cannot leave one container out).

### D-155 — EasyArr checks whose Jellyfin the request page uses before it signs in (2026-12-24)
**Decision:** Jellyseerr passes a sign-in on to the media server it is linked to. Before EasyArr signs in to a Jellyseerr that is set up already, its own records must show that this Jellyseerr uses EasyArr's Jellyfin: the settings of Jellyseerr name it (read with the stored API key), or EasyArr did the first sign-in of this install (it keeps `vapidPublic`, which Jellyseerr makes once per install). Without a working key it also asks Jellyseerr for a Quick Connect code and asks its own Jellyfin whether it knows that code. If a check does not pass, EasyArr does not sign in. The step says what is wrong and what to do; there is one text each for another media server, for another administrator, and for Quick Connect switched off. After a password change, the test sign-in is left out when the check does not pass.
**Why:** D-154 also reaches installs where somebody set Jellyseerr up by hand. The EasyArr account belongs to EasyArr's own Jellyfin only. The public settings of Jellyseerr do not name its server. The checks need no password. Quick Connect alone is not enough: a server can pass the codes on to EasyArr's Jellyfin.
**Alternatives:** Compare the address in Jellyseerr's settings (needs the administrator there). Try a made-up user first (Jellyfin 12.4 keeps no trace of it that EasyArr can find). Reset Jellyseerr (deletes requests; the owner of the install decides).
**Trade-off:** Quick Connect must be on in Jellyfin for this one sign-in (it is on by default). A Jellyseerr that somebody linked by hand to EasyArr's own Jellyfin is refused too, because EasyArr cannot know it. The same happens if the power goes in the seconds of the very first sign-in.

### D-157 — A browser that comes during a run sees the steps of that run (2026-12-24)
**Decision:** The engine keeps the events of the newest run in memory. A browser that waits for that run gets them, except the end; then its own run follows, as before (D-144). The Finish step asks once whether a run goes on, and joins it without a press.
**Why:** The page says "You can close this page". After a reload it showed the start button again, and a second tab showed nothing for minutes.
**Alternatives:** A separate stream only for watching (a second way to follow a run, with its own end and errors).
**Trade-off:** The browser that joins starts one more run at the end. It changes nothing when everything is connected.

### D-156 — A VPN test that sees the home address stops downloads (2026-12-24)
**Decision:** Changes D-147. When a VPN test sees the home address, the dashboard creates the file `vpn/easyarr/blocked`. While the file exists, the VPN container drops everything that the apps send into the tunnel. Only Gluetun itself (root) gets through, so the VPN can still be tested. Only a test that sees another address than the home address removes the file. Restarts, updates, new VPN settings and restores keep it. A test without an answer changes nothing in either direction; if downloads are stopped, it says so and does not count as passed. On the first start after the update, `init` creates the file only if the last test saw the home address. If the container cannot set the rules, Gluetun stays off.
**Why:** With such a VPN, "Skip for now" left qBittorrent downloading under the home address (D-147). The file is outside every app, so no app and no click in qBittorrent can start the traffic again. EasyArr does not touch the torrents: one that was paused by hand stays paused. Gluetun looks up its address only when it connects, and home addresses change. So while downloads are stopped, a test of a connection older than 10 minutes connects again first; otherwise a test could pass with an old address.
**Alternatives:** Pause everything in qBittorrent and SABnzbd through their APIs (a click or a new torrent from Sonarr starts it again, and the person's own pauses get mixed up). Keep Gluetun off (then no test can ever pass).
**Trade-off:** Searches stop too, because all apps behind the VPN share its network, as when the VPN is down. The rule tells the apps from Gluetun by the user: every app behind the VPN must run as a user other than root (checked for all 11). It needs the kernel module `xt_owner`. Names that the apps look up still go to Gluetun's DNS, through the VPN. qBittorrent can still count data for some seconds that it had already received.

### D-158 — CI never cancels a run on main, and the browser tests run at the same time (2026-12-25)
**Decision:** `ci.yml` and `umbrel-app.yml` cancel an old run only on a pull request. Each commit on main keeps its own run. The four e2e projects run at the same time, because each has its own dashboard. Every job in these two workflows has a time limit.
**Why:** The release workflow needs a green run for the exact commit. A quick second push to main cancelled that run.
**Alternatives:** Start the cancelled run again by hand before a release.
**Trade-off:** Several quick pushes to main use more runners at once. They are free for a public repository.

### D-159 — The newest complete automatic backup always stays (2026-12-26)
**Decision:** Changes the rotation of D-089. The newest N automatic backups of this install stay as before. If none of them is complete, the newest complete one stays too, as an extra file, so there are at most N + 1, not counting files that cannot be read. It goes as soon as a newer complete one exists and it is no longer among the newest N. Complete means that `skipped` in the file's manifest is empty, as in D-133. Every backup since format 1 has this field, so older files need no special rule. A file without a readable manifest counts as not complete. If reading a file fails (disk error), the rotation leaves it alone. Deleting by hand is not limited.
**Why:** The owner wants the last complete backup to stay. An app that fails every night (for example Jellyfin with too little free space) pushed it out after N days, and then no backup had that app's history.
**Alternatives:** Count the complete one as one of the N (then it pushes out a newer backup, which holds newer answers and the other apps' history). Do not count incomplete ones at all (then they pile up without a limit).
**Trade-off:** One more file on the disk while the newest backups are incomplete.

### D-160 — A VPN test belongs to one connection request (2026-12-27)
**Decision:** Each save or reconnect writes a new id in `reload`. The wrapper echoes the id in its status after it stops the previous Gluetun process. The dashboard waits for a match and discards a test if the id changes before the result is saved. A save already requests a reload, even with identical settings, so a restore needs only one request.
**Why:** Two saves can share a second. A test could accept the old connection's address and lift the block of D-156 before the new settings took effect.
**Trade-off:** Ship the dashboard and VPN wrapper together. An old wrapper cannot acknowledge a new request.

### D-161 — Restore only the file the user checked (2026-12-27)
**Decision:** The summary includes the SHA-256 of the whole backup. A restore must supply it. EasyArr checks it against the same bytes it opens, before the first change. If the backup has no VPN, the restore removes the previous tunnel settings under the settings lock. The block of D-156 stays.
**Why:** A second tab could replace the one upload between preview and confirmation. A restore without a VPN left the old tunnel running while the dashboard said that no VPN was set up.
**Trade-off:** A restore page left open during an update must be reloaded.

### D-162 — Downloads stay out of automatic backup rotation and recovery (2026-12-27)
**Decision:** Read the manifest's kind before counting or deleting files and before startup recovery. Publish each automatic backup with a hard link to its finished temporary file. If the name is taken, add a suffix.
**Why:** A download copied into Files has the same name as an automatic backup. It could displace the last complete automatic backup, be deleted or overwritten, or supply settings at startup.
**Trade-off:** Rotation reads the first 16 KiB of each candidate, even after finding a complete backup.

### D-163 — Keep individual Usenet fields that the user edited (2026-12-27)
**Decision:** When a visible field in SABnzbd or Prowlarr differs from what EasyArr wrote, leave that field out of future write records. Keep following the other fields as in D-139.
**Why:** If the wizard happened to match a manual edit, EasyArr recorded the edit as its own and overwrote it at the next change.
**Trade-off:** Manage that field in the app from then on. Passwords and keys are still hidden by the apps, so changes to those answers still apply.
