# Releasing a new version

A release puts a new version of the Umbrel app into the
[w1kyu/umbrel-app-store](https://github.com/w1kyu/umbrel-app-store) repo, where every Umbrel that
added the store finds it within about 5 minutes. Images are pinned by digest, so a release is
always: build the images, pin them, test the exact pinned stack, then sync the store.

> **What you'll need**
>
> - Push access to `w1kyu/easyarr` and `w1kyu/umbrel-app-store`, and `gh` logged in.
> - A clone of the store repo next to this one (`../umbrel-app-store`).
> - No Docker needed: images are built and the stack is tested in GitHub Actions.

## The workflows

| Workflow | Runs on | What it does |
| -------- | ------- | ------------ |
| `CI` (`ci.yml`) | every push | lint (incl. Markdown and docs links), typecheck, unit tests, build, Playwright e2e |
| `Image` (`image.yml`) | changes under `dashboard/`, bundled `docs/`, lockfile | builds `ghcr.io/w1kyu/easyarr` for amd64 + arm64, tags `sha-<short>` |
| `VPN image` (`vpn-image.yml`) | changes under `vpn/` | builds `ghcr.io/w1kyu/easyarr-vpn`, runs the image leak test |
| `Umbrel app` (`umbrel-app.yml`) | changes under `umbrel/`, `dev/`, `e2e/` | Umbrel's app linter; the full stack on amd64 + arm64 (leak test, wizard e2e, wiring against the real services, backup and restore); an update from the previous release (`dev/stack.sh upgradetest`) |
| `Release` (`release.yml`) | a pushed tag `vX.Y.Z` | checks the tag, the pins and the runs above, syncs the store, tags the tested images with the version, publishes the GitHub release |
| `Links` (`links.yml`) | docs changes, weekly | checks external links in the docs (doesn't block a release) |

## One-time setup

The `Release` workflow pushes to the store repo, which `GITHUB_TOKEN` can't do. Do this once:

1. On GitHub, open **Settings → Developer settings → Personal access tokens → Fine-grained
   tokens → Generate new token**.
2. Repository access: **Only select repositories → `w1kyu/umbrel-app-store`**. Permissions:
   **Contents: Read and write**. Expiration: up to a year (put a reminder in your calendar).
3. In `w1kyu/easyarr`, open **Settings → Secrets and variables → Actions → New repository
   secret**. Name: `STORE_PUSH_TOKEN`, value: the token.

Without the secret, the workflow stops before the store sync and tells you to run
`scripts/sync-store.sh` by hand. After that, re-run the job: it sees that the store already has the
version and skips the sync.

## Steps

1. **Push the code change** to `main` and wait until `CI` and `Image` are green for that commit:

   ```sh
   gh run list --commit <sha>
   gh run watch <run-id> --exit-status
   ```

   If `vpn/` changed, wait for `VPN image` too.

2. **Pin the new build** in `umbrel/w1kyu-easyarr/docker-compose.yml`. The script finds the
   digest (no Docker needed), checks that amd64 and arm64 exist and updates both `init` and
   `dashboard`:

   ```sh
   scripts/pin-image.sh easyarr <sha>        # dashboard + init
   scripts/pin-image.sh easyarr-vpn <sha>    # only if vpn/ changed
   ```

3. **Bump the version** in `umbrel/w1kyu-easyarr/umbrel-app.yml` (`version:` and `releaseNotes:`).
   Release notes are for users: one or two plain sentences per change, no internals.

4. **Commit and push** (`release: vX.Y.Z (pin sha-<short>: …)`), then wait for `Umbrel app` to be
   green: both architectures and the update from the previous release. A leak in the leak test
   blocks the release until it's fixed.

5. **Tag the release commit** and push the tag:

   ```sh
   git tag vX.Y.Z && git push origin vX.Y.Z
   ```

   The `Release` workflow checks that the tag matches `version:`, that every image has a digest,
   and that `CI` and `Umbrel app` passed. Then it syncs the store, adds the tag `X.Y.Z` to the
   tested images (no rebuild) and publishes the GitHub release with the release notes and the
   changelog. `0.0.x` releases are marked as pre-releases. If a check fails, fix it, then delete the
   tag (`git push --delete origin vX.Y.Z && git tag -d vX.Y.Z`) and push it again.

   Without the workflow: `scripts/sync-store.sh` (or `scripts/sync-store.sh path/to/umbrel-app-store`)
   copies `umbrel/w1kyu-easyarr/` into the store repo and pushes. Never edit the app folder in the
   store repo by hand.

6. **Test on a real Umbrel:** update from the previous version (settings must stay), and follow
   the [release checklist](release-checklist.md) and the owner checklist in `PROGRESS.md`. See
   [Test on a real Umbrel](development.md#4-test-on-a-real-umbrel).

## Dependency updates (Renovate)

`renovate.json` configures [Renovate](https://docs.renovatebot.com/) (install the free Renovate
GitHub app on `w1kyu/easyarr` once). Every Monday morning it opens PRs:

- one PR per app in the Umbrel compose (new tag + digest). The `Umbrel app` workflow tests it.
- npm minor and patch updates in one PR; TypeScript and GitHub Actions in their own PRs.

Only these merge themselves, after every check passes: digest-only bumps of the compose apps (same
tag, rebuilt image) and patch updates of dev tools. Gluetun never merges itself. Our own images
are pinned by the release steps above, not by Renovate. A merged update reaches users only with
the next release (D-084).

## Keep code and pins in separate commits

The `Umbrel app` workflow tests the images **pinned in the compose file**. If a code commit also
touches `umbrel/`, the stack test runs against the old image and fails for the wrong reason. Push
the code first, pin in a second commit.

## Versions

SemVer. `0.0.x` are test releases. `umbrel-app.yml` is the only place the version lives: the
dashboard shows Umbrel's `APP_VERSION` (D-065), and the update check compares it with the store's
`umbrel-app.yml`.
