# Xpert Sandbox Runtime Suite

This private package is the single source of truth for Xpert Sandbox OCI images, local Runtime assets, immutable Runtime Artifact catalogs, build metadata, and smoke tests. Provider-neutral Runtime Definitions are embedded in OSS Core so production API processes can perform capability discovery without installing this package. Runtime Suite tooling consumes those Definitions when validating images and producing release catalogs.

The suite contains three provider-neutral profiles. `browser/playwright-1.61/v1` supplies Node.js 20.20.2 for general browser automation. `browser/ai-playwright-1.61/v1` adds an immutable, hash-verified AI resource catalog (initially multilingual `Xenova/whisper-tiny:q4` and ONNX Runtime Web) without putting models in plugin packages. `browser/video-playwright-1.61/v1` supplies Node.js 22.17.1, Playwright 1.61.0 with matching Chromium, FFmpeg 6.1, CJK/Emoji fonts, and larger media-oriented resource limits. All profiles use the same generic Runner Host. Plugins contribute versioned Sandbox Action Bundles; they never select an image or pass a command.

## Add an image family

Add the family below `images/`, declare it once in `images/catalog.json`, and implement its image manifest, Artifact Catalog template, Dockerfile, and smoke tests. Add its provider-neutral Runtime Definition to the OSS Core catalog and reference that file from `image.json`. Release workflows derive their build matrix only from the image catalog.

## Local verification

The development-only `document/libreoffice-v1` Binding requires the Node version declared in its Runtime Definition and an executable LibreOffice installation. The API searches `PATH` and standard LibreOffice locations. If LibreOffice is installed elsewhere, set `XPERT_LOCAL_LIBREOFFICE_PATH` to its absolute `soffice` executable path in the local API environment and restart the API. The executable directory is also added to document Job `PATH`. Actions that extract PDF text additionally require `pdftotext` on the API's `PATH`. Runtime source assets remain under `packages/sandbox-runtime`; missing conversion dependencies must not be repaired by creating an unrelated `sandbox-runtime` directory.

```bash
corepack pnpm --filter @xpert-ai/sandbox-runtime install:browser
corepack pnpm --filter @xpert-ai/sandbox-runtime install:ai
corepack pnpm --filter @xpert-ai/sandbox-runtime verify:local-browser
corepack pnpm nx test sandbox-runtime
node packages/sandbox-runtime/scripts/build-matrix.mjs
docker build -f packages/sandbox-runtime/images/browser/Dockerfile -t xpert-sandbox-browser:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family browser --image xpert-sandbox-browser:local
docker build -f packages/sandbox-runtime/images/browser-ai/Dockerfile -t xpert-sandbox-browser-ai:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family browser-ai --image xpert-sandbox-browser-ai:local
docker build -f packages/sandbox-runtime/images/browser-video/Dockerfile -t xpert-sandbox-browser-video:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family browser-video --image xpert-sandbox-browser-video:local
```

The OSS Core always loads the Runtime Definitions, and the API consumes compatible Bindings at their configured concurrency. In `development` or `test`, it also registers process-isolated `local-browser-runtime` Bindings. No profile, image, `CHROME_PATH`, or feature switch is required. If the pinned Playwright browser is missing, health reports the matching install command above. `browser-ai` health deliberately does not download resources: the first AI Sandbox creation installs the fixed catalog into the versioned XDG cache with single-flight concurrency, while `install:ai` prewarms it. In production, local Bindings are not registered and their methods fail closed; Pro registers its Docker Runtime Provider in the API process.

The browser-video Dockerfile and image metadata support native builds for `linux/amd64` and `linux/arm64`. Its Playwright base uses the pinned multi-platform index (the amd64 child remains unchanged). On Apple Silicon, build and verify with the same explicit platform; `verify-image.mjs` otherwise defaults to amd64, and emulated amd64 Chromium may crash under QEMU:

```bash
docker build --platform linux/arm64 -f packages/sandbox-runtime/images/browser-video/Dockerfile -t xpert-sandbox-browser-video:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family browser-video --image xpert-sandbox-browser-video:local --platform linux/arm64
```

Other browser/document families retain their declared platform lists. Current CI smoke checks and release workflows still build and publish only `linux/amd64`; declaring ARM64 in image metadata does not publish an ARM64 release. Release workflows use the digest-pinned defaults from the Dockerfile.

On macOS, a development API in a logged-in GUI session can run the base Browser profile natively. Each Job starts a private launchd agent. Its resource coalition tracks Chromium processes even after reparenting or process-group changes. The supervisor signals by PID version and checks kernel task counts before reporting exit. Runtime health probes use the same supervision path. The local provider requires a working system Python 3 with Unix descriptor passing and the macOS coalition APIs.

Pro development binds the video profile to `xpert-sandbox-browser-video:local`. Build and verify that exact image before restarting the API. This uses the Docker provider with offline networking, non-root execution, a read-only root, resource limits and execution settlement; macOS native supervision is enabled only for the base Browser profile. Production continues to require a released digest in the Runtime lock.

Production OCI Providers consume the released Runtime Artifact Catalog and must pin artifacts with `@sha256:`. Provider release CI turns those catalogs into its own immutable lock file. There is no production image/profile environment-variable override; mutable tags are aliases for development and release discovery only.

OSS also includes the production `nsjail-compute` Provider for `compute/node-python/v1`. It uses a separate, offline Jobs protocol on the configured NsJail Runner, whose image embeds this suite's pinned Node/Python rootfs and Runner Host. It does not need a separately published Compute OCI image. See [NsJail Compute deployment and verification](../../.deploy/nsjail-runner/README.md#open-source-compute-jobs) for the paired API/Runner upgrade, cgroup v2 requirements and boundaries. This does not enable production local process bindings or Browser/Document profiles.

Docker Provider health only validates an already-cached image. A missing digest-pinned `browser-ai` image is reported as cold-start capable and is pulled only when the first matching Sandbox is created; concurrent first jobs share one pull. Operators can remove that first-job latency by pulling the exact digest from the provider runtime lock before accepting traffic.

## CI and release flow

Application images and Runtime images intentionally use different workflows:

- `.github/workflows/docker-publish.yml` publishes only `xpert-api` and `xpert-webapp`.
- `.github/workflows/sandbox-runtime-publish.yml` owns Runtime image validation and candidate aliases.
- `.github/workflows/publish-npm-packages.yml` publishes immutable Runtime Suite version tags when `@xpert-ai/sandbox-runtime` is versioned.

Pull requests that touch `packages/sandbox-runtime/**` or Runtime Definitions build and smoke-test the affected image families but do not push images. Pushes to `develop` for the same paths build, smoke-test, and push only `develop-candidate` and `sha-<commit>` aliases. Platform git tags do not rebuild Runtime images; they create `xpert-<tag>` aliases for already-published Runtime Suite version tags.

Platform tags use `MAJOR.MINOR.PATCH`, optionally prefixed with `v` and optionally followed by a SemVer prerelease suffix. Desktop and package tags (such as `desktop-v0.2.0`) cannot create Runtime aliases. Before any alias job starts, a shared gate checks every image family in every registry. Existing complete Runtime releases pass immediately; missing tags wait up to 90 minutes for the same commit's `Publish npm packages` workflow on `main`, then recheck all sources. A failed publisher, absent release run, missing tags after successful publication, or timeout blocks all alias jobs and reports the missing images and publisher status. Fix the upstream release before retrying the failed gate; do not rebuild images in the alias workflow.

## Ownership boundary

- `@xpert-ai/sandbox-runtime`: OCI image, local development Runner/browser dependency, manifest, artifact catalog, release metadata and smoke production; never a production API dependency.
- OSS Sandbox Jobs Core: Runtime Definitions, Action validation, Job state, Binding selection, capacity, files, audit and health aggregation.
- Runtime Provider plugins: turn a compatible Binding into one isolated Runtime instance.
- Sandbox Action plugins: declare only an Action, version and required Runtime Profile.

## Managed native and Java document conversion

`document/node-20/v1` (`document-node`) provides Node 20.20.2 and AnyDoc 0.2.4 with its platform-native module. `document/java-17/v1` (`document-java`) provides the shared Node Runner, Temurin Java 17.0.16+8 and the official OpenDataLoader PDF 2.5.8 CLI. Plugin Actions carry conversion logic; the Runtime owns these offline dependencies. No parser-specific executable path or runtime download is accepted from a document.

The dependency locks pin npm SRI or archive/JAR SHA-256 values. Their digest appears in the manifest and Runtime Definition. Local installs publish a complete versioned cache atomically; missing or mismatched caches fail health checks. The local Provider exposes `XPERT_SANDBOX_DOCUMENT_DEPENDENCY_ROOT` from that managed cache. OCI images expose the same contract through a root-owned dependency directory. This variable is internal to the trusted Runtime Provider, not application/parser configuration.

Use Node 20.20.2 when running the local installation and verification commands:

```sh
corepack pnpm --filter @xpert-ai/sandbox-runtime install:document-node
corepack pnpm --filter @xpert-ai/sandbox-runtime install:document-java
corepack pnpm --filter @xpert-ai/sandbox-runtime verify:local-document-node
corepack pnpm --filter @xpert-ai/sandbox-runtime verify:local-document-java
```

From the repository root, build and smoke-test the production images using the existing release tooling:

```sh
docker build --platform linux/amd64 -f packages/sandbox-runtime/images/document-node/Dockerfile -t xpert-document-node:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family document-node --image xpert-document-node:local
docker build --platform linux/amd64 -f packages/sandbox-runtime/images/document-java/Dockerfile -t xpert-document-java:local .
node packages/sandbox-runtime/scripts/verify-image.mjs --family document-java --image xpert-document-java:local
```

Neither command installs a plugin into an API process. Production activation still requires publishing the Runtime artifact and binding its digest through the configured Provider. Local process bindings remain disabled outside development/test.

## LibreOffice preview readiness

The document image includes `poppler-utils`, fontconfig, Noto CJK and Noto Color Emoji. Its build and image smoke check execute `images/document/runtime/verify-document-preview.mjs`: tool versions, exact font matches, a two-page DOCX conversion, PDF signature and UTF-8 text with page delimiters. Docker action readiness and NsJail's isolated document probe run the same check. Local development needs these dependencies on its effective PATH as well.

Release this change through the Runtime Suite version/Changesets workflow and regenerate the Pro release lock with the published digest. Do not overwrite an existing image version or fabricate a production digest. Action failures now distinguish `SANDBOX_DEPENDENCY_MISSING`, `EXPORT_CONVERSION_FAILED`, `EXPORT_TEXT_EXTRACTION_FAILED` and `EXPORT_TIMEOUT`; both PDF and text remain required outputs.
