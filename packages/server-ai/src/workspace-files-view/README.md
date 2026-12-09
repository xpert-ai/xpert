# Shared Files Workbench View

`platform.workspace-files__files` is the platform-owned file browser for Project and Agent Workbench hosts. See the feature guide in [English](../../../../docs/en/guides/shared-files-workbench.mdx) or [简体中文](../../../../docs/zh-Hans/guides/shared-files-workbench.mdx) for usage, host bindings, supported formats, limits, and authorization.

`remote-components/workspace-files/src` adapts the existing `chatkit-js/packages/chatkit-ui/src/workbench/native/files` UI and selected preview utilities. The upstream checkout is not a runtime/build dependency and was not modified for this extraction. Its Apache-2.0 license is retained in `THIRD_PARTY_LICENSES.txt` and included in the generated bundle.

`WorkspaceFilesBinding` is the only filesystem dependency of the provider. Domain adapters choose and authorize the volume on the server. Do not accept a raw VolumeScope from a View action, derive storage identity from query parameters, or use Studio permissions for an Agent runtime binding. `bindVolumeFiles` can adapt any VolumeCatalog when its owner supplies fresh authorization; it does not itself grant access to every catalog.

Project and Assistant adapters deliberately retain their domain services for managed content, membership, runtime grants, owner roots and user isolation. To add another domain entry, register its host slot and supply its authorized binding; reuse the existing UI/bridge. Tests using temporary volumes demonstrate the common interface, not authorization to a real knowledge base, skill, environment or job.

Build with `node remote-components/workspace-files/build.mjs`; `--check` verifies generated assets. `node --test remote-components/workspace-files/workbench.test.cjs` executes the real built script with a representative View Host. Generated entry code must never import a sibling ChatKit checkout or access Web Storage.
