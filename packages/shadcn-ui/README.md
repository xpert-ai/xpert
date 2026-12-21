# Shared shadcn UI

React remote Views use the official **Radix Nova** preset. It shares the Nova
appearance of the Base UI examples at `https://ui.shadcn.com/docs/components/base/dialog`
while retaining this workspace's Radix interaction API.

## Upstream baseline

- Preset: `radix-nova`, Lucide icons, CSS variables enabled in `components.json`.
- Generated with the official `shadcn@4.22.1` CLI on 2026-10-24.
- Registry: `https://ui.shadcn.com/r/styles/radix-nova/{component}.json`.
- Upstream reference: `shadcn-ui/ui@ffd225775bbb7955a673f08bb9be4a63600d9dfb`.
- `src/styles/shadcn.css` contains the official state variants, accordion keyframes
  and scrollbar utility from that revision's `packages/shadcn/src/tailwind.css`.
- The upstream MIT license is retained in `LICENSE.shadcn.md`.

The 33 existing primitives follow this preset; `InputGroup` is included because
the current official Command component depends on it. Keep the official component
classes and variants together. Do not mix `new-york` components into this package
or add View-specific skins to the shared primitives.

Workspace integration changes are deliberately small: imports use the existing
`cn` helper; Button, composed triggers and overlay wrappers preserve React 18
DOM ref forwarding (the upstream code targets React 19); Tabs
continues forwarding `orientation` to Radix for vertical keyboard navigation.
Dialog footer spacing follows the workspace standard described below.

Horizontal page tabs that meet a divider compose `TabsHeader` with a direct
`TabsList variant="line"` child and optional sibling actions. `TabsHeader` owns
the divider, row height and indicator alignment. Keep its vertical padding at
zero and do not wrap the list in an overflow container or override trigger
offsets in consumers. The indicator stays inside the row and touches the divider.
This is an explicit layout composition; standalone line Tabs, default segmented
Tabs and vertical Tabs retain the upstream geometry. Preserve this composition
when updating the preset and verify both alignment and clipping with the browser
tests below.

## Theme and consumers

Import `@xpert-ai/shadcn-ui/styles.css` in the consumer's Tailwind entry and scan
its TSX sources. In a Workbench iframe, import `connect` from
`@xpert-ai/plugin-sdk/remote-component` and call `applyRemoteComponentTheme(locale, theme)`
from the init callback. This applies the host language, color mode, density and
tokens to the document. Host color, font and radius tokens remain authoritative; Nova
uses semantic variables such as `--popover`, `--muted`, `--border` and `--radius`.
The radius scale follows the official multiplier scale, with explicit host small,
medium and large radii taking precedence.

Compose DialogHeader, DialogTitle, DialogDescription and DialogFooter directly.
Nova owns the dialog padding, title, corner button, ring and muted footer surface.
The workspace overrides DialogFooter and AlertDialogFooter to use `px-4 py-2.5`,
with horizontal padding aligned with the content. Both axes follow Tailwind's
spacing scale and host density; do not substitute arbitrary pixel values. Keep
the vertical inset smaller than the horizontal inset, including compact density;
do not restore uniform `p-4` when refreshing the preset. Wrapped actions retain
this spacing and grow naturally without shrinking their touch targets.
Consumers may constrain width/height and scrolling, but should not repeat those
styles or set `p-0` on an ordinary Dialog. Rebuild consumers after updating shared
source: existing compiled remote bundles do not update merely by importing the
same package name.

Dialog and Sheet preserve outside-pointer eligibility at the start of each
gesture. A nested Select can close on `pointerdown`, before Radix processes the
parent's deferred `click`; that same gesture must not also dismiss the parent.
The shared guard records eligibility in the content's owning document, so it
also works in remote View iframes. Normal backdrop dismissal, Escape, explicit
close controls and consumer `preventDefault()` policies remain available.

## Validation

The package build uses its declared React 18 types for React, ReactDOM and the JSX
runtimes. Its TypeScript paths resolve package-local types first, then the
workspace's hoisted types, so nested Radix dependencies cannot mix in Desktop's
React 19 types. These aliases only affect this package's typecheck and declaration
build; Desktop checks shared sources with its own TypeScript configuration, and
the remote View and Desktop runtime versions are unchanged.

From the repository root:

```bash
corepack pnpm --dir packages/shadcn-ui test
corepack pnpm exec jest --config packages/shadcn-ui/jest.config.ts --runInBand
node --test tools/testing/shadcn-nova.e2e.mjs
```

The package test includes `tools/testing/shadcn-nested-dismiss.test.cjs`, which
mounts real Dialog/Sheet/Select primitives with both the remote and Desktop React
runtimes. It covers separate pointerdown/click phases, nested dialogs, focus
restoration, option selection and caller cancellation. The matching
`test/nested-dismiss-preview.tsx` fixture can also run in an isolated Electron
window without accessing platform data. To compare uncommitted changes with the
HEAD components, run `NESTED_DISMISS_BASELINE=1 node --test tools/testing/shadcn-nested-dismiss.test.cjs`.

The browser test builds the actual shared TSX and stylesheet, checks native
control states, dialog layout and focus in light/dark/compact/narrow scenarios,
and writes screenshots to `SHADCN_E2E_OUTPUT` or an OS temporary directory.

Built-in consumers (Conversation Map, Scheduler, Knowledge Workbench, Coding
Execution and Agent Results) use the same primitives and host density. The stable
DOM transcript/results renderers reuse `buttonVariants`; the transcript search
mounts the shared uncontrolled Input once to preserve its DOM identity. Domain
graph geometry, document content and transcript formatting remain View-owned.

After rebuilding each affected remote View with its `build.mjs`, run:

```bash
node --test tools/testing/builtin-views-nova.e2e.mjs
```

This exercises all five built bundles in light, dark and narrow layouts, including
dialog focus restoration, form submissions, native Select/Tabs and transcript
search. It uses synthetic data only and writes screenshots to
`BUILTIN_VIEWS_E2E_OUTPUT` or an OS temporary directory.

## Schema forms in React Views

Import `SchemaForm` and `resolveSchemaForm` from the existing package entry point.
The View owns its draft, save action, data access and custom widgets. The form
renders an object schema, including nested objects, typed arrays, enums, sliders,
checkboxes, switches, masked fields and JSON inputs.

```tsx
import { useState } from 'react'
import { Button, SchemaForm, resolveSchemaForm, type SchemaFormField, type SchemaFormValues } from '@xpert-ai/shadcn-ui'

const schema = {
  type: 'object',
  required: ['title'],
  properties: {
    title: { type: 'string', title: { en_US: 'Name', zh_Hans: '名称' } },
    enabled: { type: 'boolean', default: true },
    tags: { type: 'array', items: { type: 'string' }, 'x-ui': { span: 2 } }
  }
} satisfies SchemaFormField

function Editor({
  save,
  locale,
  saveLabel
}: {
  save: (values: SchemaFormValues) => void
  locale: string
  saveLabel: string
}) {
  const [draft, setDraft] = useState<SchemaFormValues>({})
  const form = resolveSchemaForm(schema, draft)
  return (
    <>
      <SchemaForm schema={schema} value={draft} onChange={setDraft} locale={locale} columns={2} />
      <Button disabled={!form.valid} onClick={() => save(form.values)}>
        {saveLabel}
      </Button>
    </>
  )
}
```

- Pass the same `context` to the component and the resolver. The resolver returns the values with defaults applied and a map of field issues keyed by JSON Pointer. Use its values even if no field was touched.
- Use `x-ui.cols` and `x-ui.span` for a grid of up to four columns. Fields stack in narrow containers. The `include` predicate splits top-level fields between sections while preserving shared validation.
- Register a renderer with `widgets={{ remoteSelect: props => <MySelector {...props} /> }}`. Renderers own their labels and use `field`, `value`, `onChange`, `required`, `disabled`, `path` and resolved `dependencies`. Pass `renderVariablePicker` for fields marked `x-ui.variable`. The form never fetches a schema-provided URL. Attach an `isEmpty` callback to a parsed field if a required widget can have an empty composite value.
- For a configured write-only field, set `x-ui.storedSecret` to `'keep'` and omit the value. The mask stays out of form data. Starting a replacement emits an empty string until the user enters a key. Canceling omits the field again. Use `'replace'` to require a fresh value and enforce that policy on the server.
- Validate external schemas at the View boundary. Decide which secrets may be received or submitted there and in the owning service. Password masking only affects presentation. Keep authoritative schema validation and access checks in the service.
- Object variants with a common, distinct `const` discriminator support branch selection. Other unions use JSON editing. Resolve external references in the consumer before rendering.

The Assistant Settings View under `packages/server-ai/src/xpert/remote-components/assistant-settings` demonstrates provider parsing, registered widgets and an allowlist of remote option sources.
