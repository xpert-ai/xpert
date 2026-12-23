import * as dotenv from 'dotenv'
dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env' })
import {
  DEFAULT_API_HOST,
  DEFAULT_API_PORT,
  DEFAULT_API_BASE_URL,
  DEFAULT_GRAPHQL_API_PATH,
  IPluginConfig
} from '@xpert-ai/server-common'
import chalk from 'chalk'
import path from 'path'
import { dbConnectionConfig } from './database'
import { readManagedQueueConfig } from './managed-queue-config'
import { readPluginInstallationConfig } from './plugin-installation-config'
import { readAppPlatformConfig } from './app-platform-config'
import { readBillingConfig } from './billing-config'
import { readClientBaseUrl } from './client-base-url-config'
import { readProjectExecutionConfig } from './project-execution-config'
import { readStorageQuotaConfig } from './storage-quota-config'

process.cwd()

let assetPath = ''
let assetPublicPath = ''
let serverRoot = ''
let dataPath = ''

console.log(chalk.blueBright('Default Config -> __dirname: ' + __dirname))
console.log(chalk.blueBright('Plugin Config -> process.cwd: ' + process.cwd()))

// TODO: maybe better to use process.cwd() instead of __dirname?

// for Docker
if (process.env.IS_DOCKER && process.env.IS_DOCKER.toLowerCase() === 'true') {
  serverRoot = '/srv/xpert/'
  assetPath = serverRoot + 'assets'
  assetPublicPath = serverRoot + 'public'
  dataPath = '/var/lib/xpert/data/'
} else if (process.env.NODE_ENV === 'production') {
  serverRoot = process.cwd()
  assetPath = path.join(serverRoot, 'assets')
  assetPublicPath = path.join(serverRoot, '..', 'public')
  dataPath = '/var/lib/xpert/data/'
} else {
  serverRoot = path.resolve(__dirname, '../../../')
  assetPath = path.join(serverRoot, ...['apps', 'api', 'src', 'assets'])
  assetPublicPath = path.join(serverRoot, ...['apps', 'api', 'public'])
  dataPath = path.join(serverRoot, 'tmp', 'data/')
}

// Writable paths can be isolated while packaged read-only assets retain their source location.
dataPath = process.env.XPERT_DATA_PATH ? path.resolve(process.env.XPERT_DATA_PATH) : dataPath
assetPublicPath = process.env.XPERT_PUBLIC_PATH ? path.resolve(process.env.XPERT_PUBLIC_PATH) : assetPublicPath

console.log(chalk.blueBright('Default Config -> serverRoot: ' + serverRoot))
console.log(chalk.blueBright('Default Config -> assetPath: ' + assetPath))
console.log(chalk.blueBright('Default Config -> assetPublicPath: ' + assetPublicPath))

/**
 * The default configurations.
 */
export const defaultConfiguration: IPluginConfig = {
  storageQuotaOptions: readStorageQuotaConfig(process.env),
  appPlatform: readAppPlatformConfig(process.env),
  billing: readBillingConfig(process.env),
  projectExecutionOptions: readProjectExecutionConfig(process.env),
  clientBaseUrl: readClientBaseUrl(process.env),
  // Allow at least one full instance heartbeat TTL after the first confirmed miss.
  threadOwnerGraceSeconds: Math.max(45, positiveInteger(process.env.XPERT_THREAD_OWNER_GRACE_SECONDS, 120)),
  managedQueueOptions: readManagedQueueConfig(process.env),
  pluginInstallationOptions: readPluginInstallationConfig(process.env),
  apiConfigOptions: {
    host: process.env.HOST || DEFAULT_API_HOST,
    port: process.env.PORT || DEFAULT_API_PORT,
    baseUrl: process.env.API_BASE_URL || DEFAULT_API_BASE_URL,
    middleware: [],
    graphqlConfigOptions: {
      path: DEFAULT_GRAPHQL_API_PATH,
      playground: true,
      debug: true
      // apolloServerPlugins: []
    }
  },
  dbConnectionOptions: {
    ...dbConnectionConfig
  },
  plugins: [],
  sandboxJobOptions: {
    globalLimit: positiveInteger(process.env.SANDBOX_JOB_GLOBAL_LIMIT, 20),
    tenantLimit: positiveInteger(process.env.SANDBOX_JOB_TENANT_LIMIT, 4),
    userLimit: positiveInteger(process.env.SANDBOX_JOB_USER_LIMIT, 2),
    capacityPollMs: Math.max(250, positiveInteger(process.env.SANDBOX_JOB_CAPACITY_POLL_MS, 1000))
  },
  authOptions: {
    expressSessionSecret: process.env.SESSION_SECRET || 'metad',
    userPasswordBcryptSaltRounds: 12,
    jwtSecret: process.env.JWT_SECRET || 'secretKey'
  },
  assetOptions: {
    assetPath: assetPath,
    assetPublicPath: assetPublicPath,
    serverRoot,
    dataPath,
    agentPluginPath: process.env.XPERT_AGENT_PLUGIN_PATH || undefined,
    pluginPath: process.env.XPERT_PLUGIN_PATH ? path.resolve(process.env.XPERT_PLUGIN_PATH) : undefined
  }
}

function positiveInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 1 ? Math.trunc(parsed) : fallback
}
