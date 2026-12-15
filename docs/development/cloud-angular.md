# Cloud Angular development

The Cloud application uses Angular 21.1.4, TypeScript 5.9.3 and Nx 22.5.1 in the root workspace. Check the root `package.json` and lockfile when comparing a local environment with a release branch. Use the repository's pnpm version and run commands from the repository root.

## Entrypoints and tests

- `apps/cloud/src/main.ts` bootstraps `AppModule` through `platformBrowserDynamic`. Keep root providers and initialization compatible with that entrypoint.
- `apps/cloud/src/test-setup.ts` calls `setupZoneTestEnv` for Angular tests. Components using asynchronous change detection should run under this setup.
- The Cloud build and tests use the Nx project targets. A successful development build alone does not exercise production optimization or lazy routes.

```sh
corepack pnpm exec nx test cloud
corepack pnpm exec nx build cloud
```

## Verify a dependency change

Open the application and sign in. Navigate between lazy routes and refresh a nested route. Check a Markdown response with code blocks, resize a dashboard containing charts and Gridster widgets, and open a Monaco editor. Check the browser console for injection, component initialization and worker loading errors. When a check fails, record the route, the dependency versions and whether it reproduces in the production build.

See the [release guide](../en/guides/release.mdx) for packaging and publishing.
