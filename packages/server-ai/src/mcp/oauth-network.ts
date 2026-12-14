import { environment } from '@xpert-ai/server-config'
import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
const OAUTH_REMOTE_MAX_BYTES = 128 * 1024
const NON_PUBLIC_NETWORKS = createNonPublicNetworkBlockList()
export function normalizeTrustedUrl(value: string, label: string) {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new BadRequestException(
            t('server-ai:Error.McpOAuthInvalidUrl', {
                defaultValue: '{{label}} URL is invalid.',
                label
            })
        )
    }
    const hostname = normalizeHostname(url.hostname)
    const localDevelopmentHost = !isProductionRuntime() && isLocalhost(hostname)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localDevelopmentHost)) {
        throw new BadRequestException(
            t('server-ai:Error.McpOAuthHttpsRequired', {
                defaultValue: '{{label}} URL must use HTTPS.',
                label
            })
        )
    }
    if (url.username || url.password || url.hash) {
        throw new BadRequestException(
            t('server-ai:Error.McpOAuthUnsafeUrl', {
                defaultValue: '{{label}} URL must not contain credentials or fragments.',
                label
            })
        )
    }
    if (isIP(hostname) && isNonPublicAddress(hostname) && !isPrivateHostAllowed(hostname)) {
        throw privateNetworkDenied(label)
    }
    return url
}

export async function guardedOAuthFetch(
    value: string | URL,
    label: string,
    init: Pick<RequestInit, 'body' | 'headers' | 'method' | 'signal'>
) {
    const url = normalizeTrustedUrl(value.toString(), label)
    await assertPublicResolution(url, label)
    const response = await fetch(url, { ...init, redirect: 'manual' })
    if (response.status >= 300 && response.status < 400) {
        throw new Error(`${label} redirects are not allowed`)
    }
    const contentLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > OAUTH_REMOTE_MAX_BYTES) {
        throw new Error(`${label} response is too large`)
    }
    const body = await readBoundedResponseBody(response, OAUTH_REMOTE_MAX_BYTES, label)
    const headers = new Headers(response.headers)
    headers.delete('content-encoding')
    headers.set('content-length', String(body.byteLength))
    return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers
    })
}

export async function assertPublicResolution(url: URL, label: string) {
    const hostname = normalizeHostname(url.hostname)
    if (isPrivateHostAllowed(hostname)) return
    if (isIP(hostname)) {
        if (isNonPublicAddress(hostname)) throw privateNetworkDenied(label)
        return
    }
    const addresses = await lookup(hostname, { all: true, verbatim: true })
    if (!addresses.length || addresses.some(({ address }) => isNonPublicAddress(address))) {
        throw privateNetworkDenied(label)
    }
}

async function readBoundedResponseBody(response: Response, maxBytes: number, label: string) {
    if (!response.body) return new Uint8Array()
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    let complete = false
    try {
        while (!complete) {
            const { done, value } = await reader.read()
            if (done) {
                complete = true
                continue
            }
            total += value.byteLength
            if (total > maxBytes) {
                await reader.cancel()
                throw new Error(`${label} response is too large`)
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }
    const body = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        body.set(chunk, offset)
        offset += chunk.byteLength
    }
    return body
}

function isProductionRuntime() {
    return environment.production || process.env.NODE_ENV === 'production'
}

function isPrivateHostAllowed(hostname: string) {
    if (!isProductionRuntime() && isLocalhost(hostname)) return true
    return (process.env.XPERT_MCP_OAUTH_PRIVATE_HOST_ALLOWLIST ?? '')
        .split(',')
        .map((value) => normalizeHostname(value.trim()))
        .filter(Boolean)
        .includes(hostname)
}

function normalizeHostname(hostname: string) {
    return hostname.replace(/^\[|\]$/g, '').toLowerCase()
}

function isLocalhost(hostname: string) {
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '::1'
}

function isNonPublicAddress(address: string) {
    const family = isIP(address)
    return family === 4
        ? NON_PUBLIC_NETWORKS.check(address, 'ipv4')
        : family === 6
          ? NON_PUBLIC_NETWORKS.check(address, 'ipv6')
          : true
}

function createNonPublicNetworkBlockList() {
    const blockList = new BlockList()
    for (const [address, prefix] of [
        ['0.0.0.0', 8],
        ['10.0.0.0', 8],
        ['100.64.0.0', 10],
        ['127.0.0.0', 8],
        ['169.254.0.0', 16],
        ['172.16.0.0', 12],
        ['192.0.0.0', 24],
        ['192.0.2.0', 24],
        ['192.168.0.0', 16],
        ['198.18.0.0', 15],
        ['198.51.100.0', 24],
        ['203.0.113.0', 24],
        ['224.0.0.0', 3]
    ] as const) {
        blockList.addSubnet(address, prefix, 'ipv4')
    }
    for (const [address, prefix] of [
        ['::', 128],
        ['::1', 128],
        ['100::', 64],
        ['2001:db8::', 32],
        ['fc00::', 7],
        ['fe80::', 10],
        ['ff00::', 8]
    ] as const) {
        blockList.addSubnet(address, prefix, 'ipv6')
    }
    return blockList
}

function privateNetworkDenied(label: string) {
    return new BadRequestException(
        t('server-ai:Error.McpOAuthPrivateNetworkDenied', {
            defaultValue: '{{label}} URL must not resolve to a private, loopback, link-local, or reserved network.',
            label
        })
    )
}
