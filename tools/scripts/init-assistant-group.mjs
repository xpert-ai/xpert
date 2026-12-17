#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import {
  parseCliArgs,
  requireAuthentication,
  createRequestHeaders,
  handleCliError,
  LocalPluginCliError,
  requestJson
} from './local-plugin-cli.mjs'
import { resolveApiRoot } from './assistant-suite/profile.mjs'
import { readReceipt, saveReceipt, lockReceipt } from './assistant-suite/state.mjs'
import { ensureSuiteGroup, suiteGroupIdentity } from './assistant-suite/group.mjs'

async function suiteHeaders(args, apiRoot, tenantId, orgId) {
  if ([args.tenantId, process.env.XPERT_TENANT_ID].some((id) => id && id !== tenantId))
    throw new LocalPluginCliError('Configured tenant does not match the suite tenant.')
  const auth = await requireAuthentication(args)
  let authenticatedTenant = auth.tenantId
  if (!authenticatedTenant) {
    // A tenant header selects a scope. It cannot prove the token belongs to that tenant.
    const headers = createRequestHeaders({ scope: 'tenant', tenantId }, auth.token, tenantId)
    const { ok, body } = await requestJson('GET', apiRoot + '/user/me', headers)
    if (ok) authenticatedTenant = body?.tenantId ?? body?.user?.tenantId
  }
  if (authenticatedTenant !== tenantId)
    throw new LocalPluginCliError('Authentication could not be verified for the suite tenant.')
  return createRequestHeaders({ scope: 'organization', orgId, tenantId }, auth.token, tenantId)
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2), { booleanFlags: ['help', 'noKeychain', 'dryRun'] })
  if (args.help)
    return console.log(
      'assistant:suite:group --installation-file <completed suite> --title <title> --manifest-file <private group receipt> [--api-url <origin>] [--dry-run]'
    )
  if (!args.installationFile || !args.manifestFile || !args.title)
    throw new LocalPluginCliError('Specify --installation-file, --title and --manifest-file.')
  const installation = readReceipt(args.installationFile)
  const { tenantId, organizationId } = installation?.scope ?? {}
  if (![tenantId, organizationId].every((id) => typeof id === 'string' && id.trim()))
    throw new LocalPluginCliError('The suite receipt must specify a tenant and organization.')
  if (args.dryRun) {
    suiteGroupIdentity(installation, args.title)
    return console.log('Dry run only. No API request was sent.')
  }
  const apiRoot = resolveApiRoot(args)
  const headers = await suiteHeaders(args, apiRoot, tenantId, organizationId)
  const file = path.resolve(args.manifestFile)
  const release = lockReceipt(file)
  try {
    const result = await ensureSuiteGroup({
      title: args.title,
      installation,
      previous: fs.existsSync(file) ? readReceipt(file) : null,
      save: (state) => saveReceipt(file, state),
      async request(method, suffix, body) {
        const response = await requestJson(method, apiRoot + '/ai/groups' + suffix, headers, body)
        if (!response.ok)
          throw new LocalPluginCliError(
            'Group API ' + method + ' failed (' + response.status + '). Inspect the saved receipt before retrying.'
          )
        return response.body
      }
    })
    console.log('Verified owner and ' + result.ids.length + ' Assistant members. No messages sent.')
  } finally {
    release()
  }
}
main().catch((error) => handleCliError('assistant:suite:group', error))
