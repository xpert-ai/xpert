# Application Docker image releases

`.github/workflows/docker-publish.yml` validates affected images on pull requests
and pushes to `develop`. Pushes to `main` build only affected or explicitly declared
images and publish their `main` and `latest` aliases for the verified commit.
Unchanged images keep their existing aliases and digests; there is no new SHA tag
for an image that was not rebuilt. Changesets authorize numbered versions. Arbitrary Git/npm
tags do not run this workflow.

The workflow checks dependencies, builds each selected image once, checks API/Web
startup and health, and saves verified images selected for publication on `main`.
Publication loads those artifacts after every selected build succeeds. API and Web
dependency workflows are reusable prerequisites, rather than parallel independent
image builds. NsJail unit and checkout/disk regression tests remain in their own
workflow. Its image is built only here, with all five isolation, workspace identity,
managed app-data, Compute and Document probes run against that exact image.
NsJail CI-only inputs still select a validation build, including on `main`, without
authorizing publication. Rootfs builds remove unused hosted-runner SDKs only when
the Docker filesystem has less than 25 GiB free, and recheck capacity afterward.

Pull requests and pushes to `develop` run the shared image build with read-only
permissions. The runner loads each image locally for its health check and skips
registry login, cache export and publication artifact upload. All builds read the
public, trusted `main` cache anonymously. New PR revisions cancel obsolete runs;
branch publication runs are never cancelled by this policy.
Main runs have independent concurrency groups so a newer unrelated push cannot
replace a queued image build. Normal and recovery publishers serialize per image.
Before advancing aliases, a normal publisher checks the latest main tree: later
changes to that image's inputs supersede it, while unrelated changes do not strand
its verified artifact. Recovery retains its stricter fixed-head check.

On pushes to `main`, BuildKit reads and writes the per-image intermediate-layer
cache at `ghcr.io/<owner>/<repository>-buildcache:<image>-linux-amd64-main`.
PR and develop runs cannot write this cache or import untrusted PR/develop caches.
The publication job uses the production environment for registry credentials.

## Select images for a version bump

| Changeset package         | Version source                        | Image                 |
| ------------------------- | ------------------------------------- | --------------------- |
| `@xpert-ai/xpert-api`     | `apps/api/package.json`               | `xpert-api`           |
| `@xpert-ai/xpert-ui`      | `apps/cloud/package.json`             | `xpert-webapp`        |
| `@xpert-ai/nsjail-runner` | `packages/nsjail-runner/package.json` | `xpert-nsjail-runner` |

All three packages are private and versioned by Changesets; they are not published
to npm. NsJail's manifest versions the Xpert runner image, independently of the
upstream NsJail binary version pinned in its Dockerfile. Its implementation stays
in `.deploy/nsjail-runner`.

Add a **new** Changeset for the image(s) to version, for example:

```md
---
'@xpert-ai/xpert-api': patch
---

Fix the API startup configuration.
```

This requests only the API image. A single note can name multiple applications.
Use `patch`, `minor` or `major` as appropriate. Desktop-only changesets, unrelated
npm package notes, unrelated documentation, and edits/renames of existing notes
alone do not request a numbered release.

On `develop` or a pull request, once an application has a pending Changeset, a subsequent change to its source,
shared build inputs, Dockerfile or dependency lock requests a new candidate for
the fixing commit. It reuses the pending note and does not require another note
just to retry a failed build. Only affected applications are rebuilt; the highest
pending bump still determines their candidate base version. Source-only changes
without an application note are built and checked, but never published. NsJail
runtime inputs are stricter: changes under `.deploy/nsjail-runner/` (except
README/CHANGELOG/AGENTS and `test_*.py` files) require a matching image release
declaration. Its shared Compute Runtime manifest/smoke, Runner Host and embedded
Compute Definition also require a Runner image release. Both Git hooks and CI reject a missing declaration, including
deletions and renames. CI can reuse a pending NsJail note for subsequent repairs.
Local hooks require a **new** note in each runtime-changing commit or outgoing
push batch, unless the update consumes notes with a valid version bump. An old
note left on `develop` may already have been consumed on `main`, so it cannot
safely declare a new runtime change for the next merge.
The exact NsJail image is checked for isolation and managed `.apps` protection
before it is saved for publication.

## Branch tags and numbered versions

- A new application note, or a relevant fix with a pending note, on `develop` builds
  `<next-version>-candidate.develop.<sha12>` locally for validation. The highest
  pending bump determines the next version. Registry tags are written only on `main`.
- A successful push to `main` publishes affected or declared images with `sha-<full-commit>`,
  `main` and `latest`. Documentation-only and unrelated Desktop changes skip these
  builds. Shared source, dependency patches and build inputs select all their
  consumers. Both aliases use the same
  verified image. API and Web use the production stage. NsJail uses its final stage.
- Land the notes on `main` first. Then merge the Changesets version PR, or use
  `corepack pnpm changeset:version` on a branch from that `main`. This separate
  commit must consume all pending application notes and increase the manifest
  version by their requested bump. The push to `main` builds the stable version
  and publishes `<version>`, `sha-<full-commit>`, `main` and `latest`.
- A version bump without a previously landed application note does not authorize
  a numbered image tag. Wrong version bumps and unconsumed notes fail before building.
  Version commits on `develop` remain candidates. PRs can validate either plan
  but cannot publish images or access registry credentials.

For an explicit Changesets `fixed` group, the highest pending group bump determines
all member versions. Each application still needs its own release note. Stable
releases must consume every pending group note and keep all members at one version.

When first introducing a fixed group, its manifests may align to the group's
existing highest version within the same major. All existing notes must remain
unchanged and every member must use that exact baseline. Alignment preserves pending notes. A numbered tag still requires a version release.
The core platform group starts at `3.24.0`, with `3.25.0` queued as its next minor.

When a single outgoing batch also merges `main`, alignment may use the highest
version from that newly merged ancestor. A removed note counts as already consumed
only if its unchanged content existed at the common fork and is absent from the
merged main tree. Downstream notes must still be retained. This remains a candidate
baseline for a future numbered release.

When `main` is merged back into `develop`, its application and shared-package
versions are already the release baseline. The workflow supplies the fetched
`main` SHA through `IMAGE_RELEASE_MAIN` (`mainSha` for API callers). The planner
uses only its common ancestor with the exact source SHA, and only if that ancestor
was not already included in the previous revision. Matching version increases
reuse remaining application notes for candidates; they never authorize stable
tags. Unmerged main commits, different versions and main pushes retain the normal
versioning checks. Shared-package releases already present in that ancestor do
not require consuming the downstream application notes a second time.

Downstream wrappers may explicitly select `retainedChangesetPolicy: 'candidate'`
when synchronizing upstream releases. The version increase must match the notes
actually consumed. If application notes remain, the next candidate version is
calculated from the new manifest and those remaining notes, for validation and `develop` builds. Production aliases on `main` follow the exact commit. A version bump consuming no application note still
fails. The default policy remains `reject`.

Fixed groups use the highest bump among consumed group notes for an opted-in
candidate synchronization, and the highest remaining group bump for its next
candidate. The default policy still requires complete group-note consumption.

An aggregated downstream merge may contain an upstream note and the commit that
consumed it, leaving the note absent from both comparison endpoints. Candidate
retention verifies every source version transition against its own parent with the
strict release gate, including shared-package coverage. Missing declarations,
incorrect intermediate bumps and sibling-branch evidence cannot fill a version gap.
This history can authorize candidates only when application notes remain.

Downstream callers can pass an exact `upstreamMainSha` together with candidate
retention. Only the upstream ancestor already merged into the checked source and
newly introduced since the previous revision can supply an adopted baseline.
Fixed-group alignment may use this verified baseline. Adoption cannot authorize
numbered tags, use an unmerged upstream version, or replace application notes.

### Optional downstream hook policy

The open-source repository does not include a `release-policy.json`; its hooks keep
the default strict policy and existing `origin/main` handling, without fetching an
additional repository. A downstream clone may opt in by committing
`.deploy/application-images/release-policy.json` with an explicit
`upstreamMainRepository` and `retainedChangesetPolicy` set to `candidate`.

Commit checks read this policy from the staged snapshot; push checks read it from
each outgoing commit. Unstaged edits cannot enable or change it. Before planning,
the hooks fetch only the configured repository's `main` into
`refs/xpert/application-images/upstream-main`, leaving `origin/main` and
`FETCH_HEAD` unchanged. A refresh failure stops validation instead of reusing a
cached baseline. Release-note coverage and stable-release constraints still apply.
This policy is a downstream hook option; enabling it does not change the default
planner or the open-source CI workflow.

Wrappers may also select `applicationNames` from the service registry. Selection
scopes both version validation and shared-package coverage before constructing the
matrix; unrelated image release failures do not block that wrapper. The default
checks API, Web and NsJail.

Selected images build for `linux/amd64`. Approved `main` releases publish to
GHCR, Docker Hub (`metadc`) and Aliyun ACR (`metad`). API/Web use the `candidate` or
`production` Docker stage; NsJail uses its default final stage. The registry names,
credentials and runtime image behavior are unchanged.

## Failure recovery and image identity

Dependency, build or health-check failures prevent all publication jobs. Fix the
source and push the repair; pending application notes authorize the next candidate
with the repair's SHA. Re-running an old GitHub Actions run still builds the old
commit and cannot pick up a newer repair.

Registry-only failures can retry the publication job using its saved image, without
rebuilding. The publisher verifies the artifact's image ID, source revision and
version labels before writing any tags. Existing version and SHA tags must resolve
to that same image; a different image is rejected. Matching tags are skipped during
partial retries. Channel aliases move only after immutable tags succeed on every
mirror. A superseded run finishes its immutable tags and checks the current Git
`main` head before moving either alias. The production environment approval remains on the publication job.

Docker containerd stores identify images by their manifest/index digest; classic
stores use the config digest. The publisher checks these identities against the
registry's original manifest bytes. Transient pushes retry at most three times,
with live upload progress; authentication and immutable-tag conflicts stay fatal.

If the publisher itself needs a repair, use **Retry application image publication**
on `main` with the original workflow run ID. This downloads the original artifacts
and executes the repaired publisher without rebuilding images. Recovery requires
a completed `main` push, successful release checks and every image build, and
unexpired artifacts from that run. Only the explicitly listed publication scripts,
tests, recovery workflow and release documentation may have changed since the
source commit. Runtime, dependency and build changes block recovery. Channel
aliases can advance only while the validated recovery commit remains `main`.

Verified image artifacts are retained for seven days. After artifact expiry a full
run is required; immutable-tag checks still reject a different rebuilt image for an
already published version. Formal release versioning and note consumption are
unchanged; publication retries do not create or consume Changesets.

## Shared package coverage

Application source imports are not fully represented by package dependencies.
The release check therefore uses the shared workspace packages in the API/Web
Docker dependency profiles, plus the browser-safe plugin-sdk sources copied by
Web. When adding a Changeset for one of these packages, also add a **new** Changeset
for every consuming application, either in the same file or another new file.

- `@xpert-ai/contracts` and `@xpert-ai/plugin-sdk`: declare API and Web.
- `@xpert-ai/server-ai`: declare API.
- UI/Formly packages in the Web dependency profile: declare Web.
- Packages unrelated to those profiles: no application declaration is required.

When consuming shared package notes with a version increase, consume and version
the corresponding application notes in the same release. Merely adding an
application candidate note at this stage is insufficient. Errors list the exact
missing applications. Existing pending shared notes on an unrelated push are
ignored, so a Desktop update does not request a numbered application release.

Dockerfile, dependency-lock and configuration changes need an application note when
they should request a numbered release. On `develop` and PRs, changes without an
application note trigger validation only.

## Local verification

### Commit and push hooks

The repository's `prepare` script enables `git-hooks`. To enable them explicitly
and install the same small, locked checker dependencies used by CI:

```bash
git config core.hooksPath git-hooks
npm ci --prefix .deploy/application-images/release-tools --ignore-scripts --no-audit --no-fund
```

`pre-commit` checks the staged release metadata before formatting or regenerating
locks. It reuses the CI planner against an unreferenced Git snapshot of the index,
including pending merge parents, without changing the branch or staged contents.
Stage both the shared package note and the required application notes; an unstaged
fix cannot satisfy the check. Deletion-only version commits are checked as well.
Initial commits without a release baseline follow CI's skip behavior.

When changing required image runtime inputs, stage a **new** Changeset naming
the affected application in the same commit. Keeping, editing or renaming an old
pending note does not satisfy this check, even if it still authorizes a candidate
on the current branch. This prevents a runtime change from passing locally only
because `develop` retains notes already consumed on `main`. Normal version
releases that consume notes and bump the application version remain valid;
documentation and unit-test-only changes do not need new notes.

`pre-push` checks the full outgoing update of existing `main` and `develop` branches.
This covers automatic merges and batches of commits that may bypass `pre-commit`.
The fresh runtime note may be in any commit within that outgoing update, allowing
a later declaration to repair an earlier omitted one before pushing.
Both hooks run locally without fetching, installing dependencies, building images,
or publishing. Commits without release metadata changes skip the planner. CI keeps
the authoritative check, since local hooks can be disabled or bypassed.

To check the current index manually:

```bash
corepack pnpm check:application-changesets
```

### Planner tests

The planner installs only five small release-tool packages, without application
dependencies or native server modules:

```bash
npm ci --prefix .deploy/application-images/release-tools --ignore-scripts --no-audit --no-fund
node --test .deploy/application-images/*.test.mjs
```

To inspect a committed push without publishing anything:

```bash
IMAGE_RELEASE_BEFORE="$(git rev-parse HEAD^)" \
IMAGE_RELEASE_AFTER="$(git rev-parse HEAD)" \
IMAGE_RELEASE_EVENT=push \
IMAGE_RELEASE_REF=refs/heads/develop \
node .deploy/application-images/release-plan.mjs
```

The planner reads exact Git revisions, including deleted Changesets, and prints
the selected images, versions and tags. Unit tests use temporary Git histories to
exercise candidates, repair commits, stable releases, unrelated commits, coverage
failures, workflow ordering, artifact identity and partial publication retries.
