import fs from 'node:fs'
import path from 'node:path'

/* eslint-disable */
const workspaceRoot = path.resolve(__dirname, '../..')
const nodeModulesRoot = path.join(workspaceRoot, 'node_modules')
const transformSeedPackages = [
    '@xpert-ai/chatkit-types',
    'oidc-provider',
    'lodash-es',
    'ali-oss',
    'form-data-encoder',
    'nanoid',
    'jose',
    'marked'
]

const readPackageJson = (packageName: string): Record<string, any> | null => {
    const packagePath = path.join(nodeModulesRoot, ...packageName.split('/'), 'package.json')
    try {
        const content = fs.readFileSync(packagePath, 'utf8')
        return JSON.parse(content) as Record<string, any>
    } catch {
        return null
    }
}

const collectTransformPackages = (seedPackages: string[]) => {
    const seen = new Set<string>()
    const queue = [...seedPackages]
    while (queue.length) {
        const name = queue.shift()
        if (!name || seen.has(name)) {
            continue
        }
        seen.add(name)
        const pkg = readPackageJson(name)
        if (!pkg) {
            continue
        }
        const deps = {
            ...pkg.dependencies,
            ...pkg.optionalDependencies,
            ...pkg.peerDependencies
        }
        for (const dep of Object.keys(deps || {})) {
            if (!seen.has(dep)) {
                queue.push(dep)
            }
        }
    }
    return Array.from(seen)
}

const escapeRegex = (value: string) => value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
const transformPackages = collectTransformPackages(transformSeedPackages)
const transformPackagePattern = transformPackages.map(escapeRegex).join('|')
const pnpmTransformPackagePattern = transformPackages.map((name) => escapeRegex(name.replace('/', '+'))).join('|')
const transformPattern = transformPackages.length
    ? `/node_modules/(?!(${transformPackagePattern})(/|$)|\\.pnpm/(${pnpmTransformPackagePattern})@)`
    : '/node_modules/'

export default {
    displayName: 'server-ai',
    preset: '../../jest.preset.js',
    globals: {},
    testEnvironment: 'node',
    transform: {
        '^.+\\.(ts|tsx|cts)$': [
            'ts-jest',
            {
                tsconfig: '<rootDir>/tsconfig.spec.json'
            }
        ],
        '^.+\\.(js|jsx|mjs)$': [
            'babel-jest',
            {
                configFile: path.join(__dirname, 'babel-jest.config.js')
            }
        ]
    },
    moduleFileExtensions: ['ts', 'cts', 'js', 'html'],
    coverageDirectory: '../../coverage/packages/server-ai',
    moduleNameMapper: {
        '^@/icons/(.*)$': '<rootDir>/../shadcn-ui/src/icons/$1',
        '^@xpert-ai/shadcn-ui/brand-icons$': '<rootDir>/../shadcn-ui/src/brand-icons/index.cts',
        '^@xpert-ai/server-core$': '<rootDir>/../server/src/index.ts',
        '^@xpert-ai/cli-model-profiles$': '<rootDir>/../plugins/cli-model-profiles/src/index.ts',
        '^@xpert-ai/contracts$': '<rootDir>/../contracts/src/index.ts',
        '^@xpert-ai/plugin-sdk/analytics$': '<rootDir>/../plugin-sdk/src/analytics.ts',
        '^@xpert-ai/plugin-sdk$': '<rootDir>/../plugin-sdk/src/index.ts'
    },
    transformIgnorePatterns: [transformPattern]
}
