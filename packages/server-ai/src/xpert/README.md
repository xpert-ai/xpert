# Xpert feature layout

The root contains the main entity, subscriber, service, controller and NestJS module. Feature services remain registered in `XpertModule`; a directory does not imply a separate NestJS module.

| Directory               | Responsibility                                                  |
| ----------------------- | --------------------------------------------------------------- |
| `assistant-files`       | Assistant file access, Studio file facade and downloads         |
| `assistant-principal`   | Assistant execution identity and principal provisioning         |
| `assistant-template`    | Template dependencies and workspace initialization              |
| `enterprise-chatkit`    | Enterprise ChatKit sessions and endpoints                       |
| `frequent-questions`    | Suggested questions and their persisted cache                   |
| `model-selection`       | Runtime model selection                                         |
| `model-validation`      | Draft model access validation                                   |
| `profile`               | Profile identity, indicators and tag usage                      |
| `published-access`      | Published Assistant authorization and catalog queries           |
| `published-access/http` | Published Assistant access endpoints                            |
| `trigger-connection`    | Trigger connections and graph updates                           |
| `user-preferences`      | Per-user Assistant preferences                                  |
| `shared`                | Reusable graph, model, execution and access helpers             |
| `shared/template`       | Template source identity, external bindings and import recovery |

Keep tests next to their implementation. Each feature exposes its public definitions through `index.ts`; cross-feature consumers use that entry point. Imports within a feature refer directly to the implementation file to avoid importing their own barrel.

Keep public barrels focused on the dependencies their consumers need. HTTP registration and template helpers have separate entry points so loading access policies or graph helpers does not initialize unrelated controllers or services. The TypeORM entity registry imports entity files directly to preserve relation initialization order.

The root `index.ts` preserves the existing package exports. `testing/submodule-exports.spec.ts` checks that public imports retain defined module registrations and constructor injection tokens.
