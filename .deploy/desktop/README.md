# Bosi Desktop releases

`.github/workflows/desktop-release.yml` builds Bosi in `xpert-ai/xpert` only.
Changesets versions the private `@xpert-ai/desktop` app; it is never published to npm.

## Targets and downloads

| Platform | Architecture          | GitHub runner      | Installers       |
| -------- | --------------------- | ------------------ | ---------------- |
| macOS    | Apple Silicon / arm64 | `macos-26`         | DMG, ZIP         |
| macOS    | Intel / x64           | `macos-15-intel`   | DMG, ZIP         |
| Windows  | x64                   | `windows-2025`     | NSIS EXE, ZIP    |
| Windows  | arm64                 | `windows-11-arm`   | NSIS EXE, ZIP    |
| Linux    | x64                   | `ubuntu-24.04`     | AppImage, tar.gz |
| Linux    | arm64                 | `ubuntu-24.04-arm` | AppImage, tar.gz |

Each target runs on its native architecture. Labels follow the
[GitHub-hosted runner reference](https://docs.github.com/en/actions/reference/runners/github-hosted-runners).
The filenames include the version, OS and architecture, so assets cannot collide.
All successful builds upload installers and checksums to Actions Artifacts for 30 days.

## Declare a release with a Changeset

Add a **new** file such as `.changeset/bosi-my-feature.md`:

```md
---
'@xpert-ai/desktop': patch
---

Describe the Desktop change.
```

Use `patch`, `minor`, or `major` as appropriate. `corepack pnpm changeset` can also
create the note. A note declares a future release; it does not request candidate installers.
Shared UI, contracts or protocol changes intended for a Bosi release must include a
Desktop changeset too.

Release tooling and workflow edits still run their existing tests. The standalone
`Desktop validation` check runs on pushes to `develop`, merge groups and PRs
targeting `develop` or `main`. It selects all six native platforms when Desktop
inputs change.

Validation and packaging share download caches for the pnpm store and Electron,
keyed by OS, architecture, Node/pnpm version, isolated lockfile and patches. Packaging
tools have a separate cache so a validation job cannot save an incomplete tool cache.
Cache hits never skip frozen dependency installation, installed-dependency checks,
source tests or builds. No workspace `node_modules`, compiled outputs, installers or
signing credentials are cached.

- **Build Bosi Desktop apps** runs its jobs only after a PR affecting release inputs
  merges into `main`. Pushing to `develop`, updating an open PR, closing a PR without
  merging, and pushing directly to `main` do not run these jobs. There is no manual
  installer trigger. Standalone Desktop validation continues to run before merge.
- Planning, packaging and publication use the merged commit. The planner checks the
  landed change against the previous `main` revision. A new Desktop Changeset alone
  leaves all six installer jobs idle.
- First merge the pending note into `main`, then merge the Changesets version PR
  (or run `corepack pnpm changeset:version` on a branch from that `main`). The matching
  version increase and consumed note authorize the stable build. Keep these as separate
  merges so the previous revision contains the pending release evidence.
- After **all six** stable jobs pass, the production job publishes a GitHub Release
  named `Bosi <version>` with tag `desktop-v<version>` pinned to the source
  commit. It attaches all twelve installers, architecture-specific update feeds,
  `SHA256SUMS.txt` and `release-manifest.json`. No manual draft publication is needed.
  Publication makes its update feeds available to stable installed Desktop apps.

To recover a partial upload left as a draft, rerun the original merged release.
Existing assets must have the same source commit and SHA-256 digests. Published
releases, conflicting tags and assets with different content are never overwritten.

## In-app updates

Stable packages check for updates 15 seconds after launch and every six hours.
The application menu also provides a manual check with version and result feedback.
Downloading and restarting still require an explicit user action.
The host selects published, non-prerelease `desktop-v<version>` releases with a
feed for the running OS/architecture; platform releases in this shared repository
are ignored. No GitHub token or workspace credentials are used. Discovery uses
strict HTTPS independently of connection settings and private-service certificate exceptions.

When an OSS mirror is configured, the updater uses its Electron network session to
read the exit country from Cloudflare's public `https://www.cloudflare.com/cdn-cgi/trace`
endpoint. Mainland China (`CN`) checks OSS first. Other known regions check GitHub
first. If the lookup times out or has no usable country, OSS goes first. An
unreachable or incompatible index or architecture feed triggers the other source.
A manual check also tries GitHub when OSS is at or behind the installed version.
Downloads can retry the same release on the other host after verifying the
installer filename, size and SHA-512 match the original feed.

The account footer shows a download icon, expanding to **Update** on hover/focus.
Downloading starts on click and displays percentage progress. Completion prompts
**Install and restart** or **Later**. Installation first stops Desktop Shell tools,
then hands off to electron-updater with relaunch enabled. Regular app exit does not
automatically install the update. Failed checks/downloads/installation can be retried.

Each feed contains the version, installer filename, size and SHA-512 derived from
the verified release artifacts. Filenames are unique across matrix jobs:

| Platform | x64                     | arm64                           |
| -------- | ----------------------- | ------------------------------- |
| macOS    | `desktop-x64-mac.yml`   | `desktop-arm64-mac.yml`         |
| Windows  | `desktop-x64.yml`       | `desktop-arm64.yml`             |
| Linux    | `desktop-x64-linux.yml` | `desktop-arm64-linux-arm64.yml` |

macOS feeds reference ZIP archives and are produced only for Developer ID signed
builds. Windows feeds reference NSIS installers; Linux feeds reference AppImages.
Full downloads are used, with checksum/signature verification provided by
electron-updater. The embedded `app-update.yml` retains Windows publisher validation.

Candidates, development/browser previews, ad-hoc macOS apps and Linux tarball
executions do not enable updates. Manual/customer packages are opt-out by default;
only the stable release packaging script sets `desktopUpdates: true`. Existing
versions without the updater need one manual installation of an enabled stable
build. End-to-end OS replacement/relaunch must be accepted with two signed releases
on each supported target before distributing to users.

Local UI and real download/checksum checks (the latter runs on macOS and never installs):

```bash
corepack pnpm --filter @xpert-ai/desktop exec vite --host 127.0.0.1 --port 4397 --strictPort
BOSI_UI_BASE=http://127.0.0.1:4397 node apps/desktop/scripts/test-update-ui.mjs
node apps/desktop/scripts/test-update-download.mjs
```

## Dependency isolation and checks

`dependencies.cjs prepare <directory>` copies only Desktop, contracts,
desktop-protocol and shadcn-ui source into a separate workspace, using this profile's
committed pnpm lock. The root API, Angular application and server-native modules
are not installed. Electron's download script is run explicitly after an
`--ignore-scripts` install; repository preparation hooks are not run in CI.

The Desktop build bundles the runtime imports of the linked contracts package
except for Node builtins and the host's shared Zod dependency. Each entry point's
CommonJS and ESM outputs are checked against Desktop's production dependencies
so a hoisted build dependency cannot silently become a required external import.

The build checks and compiles contracts from source, runs Desktop/protocol tests,
typechecks and bundles the renderer, packages with electron-builder, then runs the
packaged Electron in Node mode to verify its version, host modules and renderer
assets. The Bash process suite runs on macOS/Linux; Windows runs every portable
suite. This is a packaging check, not a replacement for native GUI/manual acceptance.

```bash
node .deploy/desktop/dependencies.cjs update
node .deploy/desktop/dependencies.cjs check
npm ci --prefix .deploy/desktop/release-tools --ignore-scripts --no-audit --no-fund
node --test .deploy/desktop/*.test.*
```

The prepare job runs these release checks with only `release-tools` installed.
Tests under `.deploy/desktop/installed/` require the actual Desktop packaging
dependencies and run on every selected build target after its frozen-lockfile
install, before the renderer build:

```bash
cd .local/desktop-ci
node --test .deploy/desktop/installed/*.test.mjs
```

Root `lockfile:update` / `lockfile:check` also maintain this profile, including after
Changesets versioning. CI does not rely on developer-built `dist` directories.

### Validate a Desktop change before PR handoff

`desktop-validation.yml` validates every push to `develop`, every PR targeting
`develop` or `main`, and merge-queue groups. Pushes compare the previous branch
tip with the pushed commit, including all commits in the push. PRs and merge groups
compare the target commit with the proposed merge. Every run tests the workflow
and reports the fixed `Desktop validation` check. The workflow has no path filter.
Unrelated changes and release metadata alone skip the six native
jobs. Detection failures, failed or cancelled jobs and unexpected skips fail the gate.

- For Desktop and its isolated workspace packages, a valid version bump and
  changelog updates alone skip the matrix. A change to dependencies, scripts,
  exports or build settings in the same PR still runs it, as do source and test changes.
- The isolated install uses `.deploy/desktop/package.json` and
  `.deploy/desktop/pnpm-lock.yaml`. Repository scripts and dependencies do not
  enter that install. Root toolchain settings still matter, and the root lockfile
  is a fallback only when the isolated lockfile is absent.
- README, AGENTS, changelog and Desktop documentation edits alone skip the matrix.

Branch names, bot identity and Changeset notes do not exempt a PR from validation.
Installer builds and publication remain controlled by `desktop-release.yml`.
Configure `Desktop validation` from the GitHub Actions app as a required status
check on both target branches.

Use Node 24 and Corepack with the committed pnpm version. From the repository root,
prepare a fresh workspace and run the same validation entry point as CI:

```bash
git rev-parse HEAD
git status --short
desktop_verify_dir="$(mktemp -d "${TMPDIR:-/tmp}/xpert-desktop-verify.XXXXXX")"
node .deploy/desktop/dependencies.cjs prepare "$desktop_verify_dir"
(
  cd "$desktop_verify_dir"
  corepack pnpm install --frozen-lockfile --ignore-scripts
  node .deploy/desktop/dependencies.cjs check-installed
  node node_modules/electron/install.js
  node --test .deploy/desktop/installed/*.test.mjs
  node .deploy/desktop/build.mjs
)
```

This rebuilds contracts from the copied source, runs the full host/renderer test
suite, typechecks Desktop and builds the renderer. It does not publish or install
the application. Native-platform checks still need the corresponding CI runners.
Keep the source commit, uncommitted-file list, command and result with the PR;
rerun affected validation if the source changes afterward.

Focused i18n or component tests are useful during development, but they do not
validate the complete renderer import graph. Running tests directly in a long-lived
checkout can also load outdated `packages/contracts/dist` output. Catalog tests
use `tests/helpers/catalog-renderer.cjs` to load real local components recursively;
keep host I/O and presentation substitutes explicit, and exercise new host calls
through the mounted feature instead of adding empty component stubs.

Repository branch protection must require the final `Desktop validation` check,
not an individual matrix job or the change-detection job. A Changeset, a successful
planning job, or an approval alone is not evidence that Desktop validation passed.
GitHub rulesets are configured through the repository API/settings separately from
this workflow; keep existing approval and branch-protection rules when adding it.

## Connection defaults

Official builds use `https://api.xpertai.cn/api/`, `https://app.xpertai.cn/` and
`https://app.xpertai.cn/chatkit`. Vite embeds the resolved defaults in
`dist/connection-defaults.json`; the packaged runtime check also verifies this
snapshot. Existing user-saved connections are retained.

For manual customer builds, set `XPERT_DESKTOP_API_URL`, `XPERT_DESKTOP_WEB_URL`
and `XPERT_DESKTOP_CHATKIT_URL`, or set `XPERT_DESKTOP_CONNECTION_FILE` to an
absolute JSON file path. See [customer build commands](../../apps/desktop/README.md#customer-builds).
Pass these when running the build step, before packaging. Changing variables only
at packaging time does not alter the already built defaults.

## Optional signing and notarization

Configure the following **repository secrets** for stable builds after merge.

| Platform                                   | Secrets                                                                            |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| macOS Developer ID signing                 | `DESKTOP_MAC_CSC_LINK`, `DESKTOP_MAC_CSC_KEY_PASSWORD`                             |
| macOS notarization, in addition to signing | `DESKTOP_APPLE_ID`, `DESKTOP_APPLE_APP_SPECIFIC_PASSWORD`, `DESKTOP_APPLE_TEAM_ID` |
| Windows certificate signing                | `DESKTOP_WIN_CSC_LINK`, `DESKTOP_WIN_CSC_KEY_PASSWORD`                             |

`CSC_LINK` values use electron-builder's supported certificate URL/base64 format.
When certificates are configured, signing failures fail the job. Partial Apple
notarization credentials also fail instead of silently producing a different build.
GitHub still sets the base branch in the merged PR event. The packaging step
enables `CSC_FOR_PULL_REQUEST` only for a stable release after verifying that the
merged commit belongs to `main`. Open PRs have no signing step.

Without credentials macOS builds use ad-hoc signing and Windows builds are unsigned;
the release manifest and release notes explicitly identify these as test downloads requiring
OS security confirmation. Configure Developer ID + notarization / Windows signing
before distributing trusted installers to end users. No certificates are embedded
in artifacts. The release job uses the production environment and `GITHUB_TOKEN` with
`contents: write`; it publishes automatically after all six native builds pass.

Signing options target the installed electron-builder 26.x API; see the
[versioned signing documentation](https://www.electron.build/v26/docs/features/code-signing/).

## OSS release mirror

Set up the domestic download domain, bucket policy, GitHub OIDC role and repository
variables using the [Bosi OSS rollout guide](oss/README.md). After a successful
GitHub Release, the publisher dispatches `desktop-oss.yml` on `main` with the
published tag when `BOSI_OSS_DOMAIN` is set. The independent run uses the branch
allowed by the `bosi-oss` environment. A reusable workflow would inherit the PR
deployment ref even after merge.

Follow the link in the release job summary to verify synchronization. Dispatch
success confirms that GitHub accepted the request. The mirror reports upload
and index publication results separately. Retry failed jobs in that run, or
dispatch the same tag on `main` to backfill without rebuilding installers.
