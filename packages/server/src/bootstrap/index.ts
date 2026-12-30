// import csurf from 'csurf';
import {
	API_PRINCIPAL_USER_ID_HEADER,
	MCP_HTTP_CORS_EXPOSED_HEADERS,
	MCP_HTTP_CORS_REQUEST_HEADERS,
	XPERT_VIEW_CONVERSATION_ID_HEADER,
	XPERT_VIEW_PROJECT_ID_HEADER
} from '@xpert-ai/contracts'
import { INestApplication, Logger as NestLogger, Type } from '@nestjs/common'
import { NestFactory, Reflector } from '@nestjs/core'
import { NestExpressApplication } from '@nestjs/platform-express'
// import { SentryService } from '@ntegral/nestjs-sentry';
import { Logger } from 'nestjs-pino'
import expressSession from 'express-session'
import helmet from 'helmet'
import chalk from 'chalk'
import { urlencoded, json } from 'express'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { EntitySubscriberInterface } from 'typeorm'
import { getConfig, setConfig, environment as env } from '@xpert-ai/server-config'
import { coreEntities } from '../core/entities'
import { coreSubscribers } from './../core/entities/subscribers'
import { AppService } from '../app.service'
import { resolveNestLogLevels } from '../logger'
import { collectPluginOrmMetadata, mergeEntityClasses, mergeSubscriberClasses } from '../plugin/plugin-orm-metadata'
import { ServerAppModule } from '../server.module'
import { AuthGuard, PluginScopeGuard } from './../shared/guards'

export async function bootstrap(pluginConfig?: Partial<any>): Promise<INestApplication> {
	const config = await registerPluginConfig(pluginConfig)

	const { BootstrapModule } = await import('./bootstrap.module')
	const app = await NestFactory.create<NestExpressApplication>(BootstrapModule, {
		bufferLogs: true
	})
	const trustProxy = resolveTrustProxy(env.env?.TRUST_PROXY)
	if (trustProxy !== undefined) {
		app.set('trust proxy', trustProxy)
	} else if (env.deploymentTarget === 'cloud') {
		app.set('trust proxy', 1)
	}

	app.useLogger(app.get(Logger))
	NestLogger.overrideLogger(resolveNestLogLevels())

	// This will lockdown all routes and make them accessible by authenticated users only.
	const reflector = app.get(Reflector)
	app.useGlobalGuards(new AuthGuard(reflector), new PluginScopeGuard(reflector))

	// app.useLogger(app.get(SentryService));
	app.use(json({ limit: '50mb' }))
	app.use(urlencoded({ extended: true, limit: '50mb' }))

	app.enableCors({
		origin: '*',
		methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
		credentials: true,
		allowedHeaders: `Authorization, Language, Tenant-Id, Organization-Id, X-Scope-Level, X-Requested-With, X-Auth-Token, X-HTTP-Method-Override, If-Match, Content-Type, Content-Language, Accept, Accept-Language, Observe, X-Api-Key, X-Client-Secret, X-Xpert-Display-Snapshot, X-Xpert-Agent-Transcript, ${API_PRINCIPAL_USER_ID_HEADER}, ${XPERT_VIEW_PROJECT_ID_HEADER}, ${XPERT_VIEW_CONVERSATION_ID_HEADER}, ${MCP_HTTP_CORS_REQUEST_HEADERS.join(', ')}`,
		exposedHeaders: [...MCP_HTTP_CORS_EXPOSED_HEADERS, 'Retry-After', 'X-Request-ID'].join(', ')
	})

	// TODO: enable csurf
	// As explained on the csurf middleware page https://github.com/expressjs/csurf#csurf,
	// the csurf module requires either a session middleware or cookie-parser to be initialized first.
	// app.use(csurf());

	app.use(
		expressSession({
			secret: env.EXPRESS_SESSION_SECRET,
			resave: true,
			saveUninitialized: true
		})
	)

	app.use(helmet())
	const globalPrefix = 'api'
	app.setGlobalPrefix(globalPrefix, {
		exclude: ['a', 'a/(.*)', '.well-known/oauth-protected-resource/(.*)']
	})

	const service = app.select(ServerAppModule).get(AppService)
	await service.seedDBIfEmpty()

	const options = new DocumentBuilder().setTitle('Metad API').setVersion('1.0').addBearerAuth().build()

	const document = SwaggerModule.createDocument(app, options)
	SwaggerModule.setup('swg', app, document)

	let { port, host } = config.apiConfigOptions
	if (!port) {
		port = 3000
	}
	if (!host) {
		host = '0.0.0.0'
	}

	console.log(chalk.green(`Configured Host: ${host}`))
	console.log(chalk.green(`Configured Port: ${port}`))

	await app.listen(port, host, () => {
		console.log(chalk.magenta(`Listening at http://${host}:${port}/${globalPrefix}`))
		//Seed Demo Server
		service.excuteDemoSeed()
	})

	return app
}

function resolveTrustProxy(value?: string): boolean | number | string | undefined {
	const normalized = value?.trim()
	if (!normalized) {
		return undefined
	}
	if (normalized === 'true' || normalized === 'false') {
		return normalized === 'true'
	}
	if (/^\d+$/.test(normalized)) {
		return Number(normalized)
	}
	return normalized
}

/**
 * Setting the global config must be done prior to loading the Bootstrap Module.
 */
export async function registerPluginConfig(pluginConfig: Partial<any> = {}) {
	if (Object.keys(pluginConfig).length > 0) {
		setConfig(pluginConfig)
	}

	console.log(chalk.green(`DB Config: ${JSON.stringify(getConfig().dbConnectionOptions)}`))

	const entities = await registerAllEntities(pluginConfig)
	const subscribers = await registerAllSubscribers(pluginConfig)
	setConfig({
		dbConnectionOptions: {
			entities,
			subscribers
		}
	})

	const registeredConfig = getConfig()
	return registeredConfig
}

/**
 * Returns an array of core entities and any additional entities defined in plugins.
 */
export async function registerAllEntities(pluginConfig: Partial<any> = {}) {
	const plugins = pluginConfig.plugins ?? getConfig().plugins
	const { entities: pluginEntities } = collectPluginOrmMetadata(plugins)

	return mergeEntityClasses(coreEntities as Array<Type<any>>, pluginEntities)
}

export async function registerAllSubscribers(pluginConfig: Partial<any> = {}) {
	const plugins = pluginConfig.plugins ?? getConfig().plugins
	const { subscribers: pluginSubscribers } = collectPluginOrmMetadata(plugins)

	return mergeSubscriberClasses(coreSubscribers as Array<Type<EntitySubscriberInterface>>, pluginSubscribers)
}

export * from './cache'
export * from './bull'
export * from './i18n'
export * from './i18next'
export * from './event'
export * from './task'
