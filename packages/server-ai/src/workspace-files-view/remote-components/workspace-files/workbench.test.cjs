// Exercise the shipped bundle and real iframe messages; the fixture owns only file I/O.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { dirname, join } = require('node:path')
const { Blob } = require('node:buffer')
const { JSDOM, VirtualConsole } = require('jsdom')

async function until(check) {
    const deadline = Date.now() + 4000
    while (!check()) {
        if (Date.now() > deadline) throw new Error('UI did not reach expected state')
        await new Promise((resolve) => setTimeout(resolve, 10))
    }
}
function host(t, { writable = true, fileWritable = writable, catalog = 'projects' } = {}) {
    const errors = [],
        calls = []
    const files = new Map([
        ['notes.md', '# Initial notes'],
        ['docs/readme.txt', 'nested content']
    ])
    const virtualConsole = new VirtualConsole()
    virtualConsole.on('jsdomError', (error) => errors.push(error.message))
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {
        url: 'http://frame.invalid/',
        runScripts: 'outside-only',
        pretendToBeVisual: true,
        virtualConsole
    })
    const w = dom.window
    w.Blob = Blob
    w.TextEncoder = TextEncoder
    w.TextDecoder = TextDecoder
    w.PointerEvent = w.MouseEvent
    w.ResizeObserver = class {
        observe() {}
        disconnect() {}
        unobserve() {}
    }
    w.HTMLElement.prototype.scrollIntoView = () => {}
    w.HTMLElement.prototype.hasPointerCapture = () => false
    w.HTMLElement.prototype.setPointerCapture = () => {}
    w.HTMLElement.prototype.releasePointerCapture = () => {}
    w.URL.createObjectURL = () => 'blob:fixture'
    w.URL.revokeObjectURL = () => {}
    let generation = 1
    const permissions = { canList: true, canRead: true, canWrite: writable, canDelete: writable }
    const send = (message) =>
        w.dispatchEvent(
            new w.MessageEvent('message', {
                source: parent,
                data: {
                    channel: 'xpertai.remote_component',
                    protocolVersion: 1,
                    instanceId: 'files',
                    scopeRevision: generation,
                    ...message
                }
            })
        )
    function init() {
        send({ type: 'init', locale: 'en-US', theme: { mode: 'light' } })
    }
    const parent = {
        postMessage(message) {
            calls.push(message)
            if (message.type === 'ready') {
                queueMicrotask(init)
                return
            }
            if (!message.requestId) return
            queueMicrotask(() => {
                try {
                    if (message.type === 'requestData') {
                        send({
                            type: 'data',
                            requestId: message.requestId,
                            data: {
                                item: {
                                    catalog,
                                    key: `volume-${generation}`,
                                    capabilities: permissions
                                }
                            }
                        })
                        return
                    }
                    const path = message.input?.path
                    let data
                    switch (message.actionKey) {
                        case 'list': {
                            const prefix = path ? path + '/' : ''
                            const entries = new Map()
                            for (const [name, content] of files) {
                                if (!name.startsWith(prefix)) continue
                                const relative = name.slice(prefix.length),
                                    part = relative.split('/')[0]
                                const folder = relative.includes('/')
                                entries.set(part, {
                                    filePath: part,
                                    fullPath: prefix + part,
                                    fileType: folder ? 'directory' : part.split('.').pop(),
                                    hasChildren: folder,
                                    size: folder ? 0 : Buffer.byteLength(content)
                                })
                            }
                            data = [...entries.values()]
                            break
                        }
                        case 'read':
                            data = { filePath: path, capabilities: { ...permissions, canWrite: fileWritable } }
                            break
                        case 'download': {
                            const text = files.get(path)
                            if (text === undefined) throw Error('File missing')
                            data = {
                                name: path,
                                mimeType: 'text/plain',
                                base64: Buffer.from(text).toString('base64'),
                                size: Buffer.byteLength(text)
                            }
                            break
                        }
                        case 'save':
                            if (!writable) throw Error('Read only')
                            files.set(path, message.input.content)
                            data = { filePath: path }
                            break
                        case 'delete':
                            if (!writable) throw Error('Read only')
                            files.delete(path)
                            break
                        case 'upload':
                            if (!writable) throw Error('Read only')
                            const name = [path, message.file.name].filter(Boolean).join('/')
                            files.set(name, Buffer.from(message.file.buffer).toString())
                            data = { filePath: name }
                            break
                        default:
                            throw Error('Unexpected message: ' + message.type)
                    }
                    send({ type: 'result', requestId: message.requestId, result: { success: true, data } })
                } catch (error) {
                    send({ type: 'error', requestId: message.requestId, message: error.message })
                }
            })
        }
    }
    Object.defineProperty(w, 'parent', { value: parent })
    for (const [pkg, file] of [
        ['react', 'react.production.min.js'],
        ['react-dom', 'react-dom.production.min.js']
    ])
        w.eval(readFileSync(join(dirname(require.resolve(pkg + '/package.json')), 'umd', file), 'utf8'))
    w.eval(readFileSync(join(__dirname, 'app.js'), 'utf8'))
    t.after(() => {
        dom.window.close()
        assert.deepEqual(errors, [])
    })
    const button = (label) =>
        [...w.document.querySelectorAll('button')].find(
            (node) => node.getAttribute('aria-label') === label || node.textContent.trim() === label
        )
    return {
        w,
        files,
        calls,
        button,
        init,
        changeScope() {
            generation++
            init()
        }
    }
}

function type(h, input, value) {
    const prototype = input.tagName === 'TEXTAREA' ? h.w.HTMLTextAreaElement.prototype : h.w.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value)
    input.dispatchEvent(new h.w.Event('input', { bubbles: true }))
}

test('real Files bundle browses, previews, edits and persists using only the bound bridge', async (t) => {
    const h = host(t)
    await until(() => h.w.document.querySelector('[role="treeitem"]'))
    const note = [...h.w.document.querySelectorAll('[role="treeitem"]')].find((n) => n.textContent.includes('notes.md'))
    note.click()
    await until(() => h.w.document.querySelector('.workspace-markdown')?.textContent.includes('Initial notes'))
    h.button('Open in editor').click()
    await until(() => h.w.document.querySelector('textarea'))
    const input = h.w.document.querySelector('textarea')
    Object.getOwnPropertyDescriptor(h.w.HTMLTextAreaElement.prototype, 'value').set.call(input, '# Saved notes')
    input.dispatchEvent(new h.w.Event('input', { bubbles: true }))
    await until(() => h.button('Save') && !h.button('Save').disabled)
    h.button('Save').click()
    await until(() => h.files.get('notes.md') === '# Saved notes' && h.button('Save').disabled)
    h.button('Back to files').click()
    await until(() => !h.w.document.querySelector('textarea'))
    h.changeScope()
    await until(() => h.w.document.querySelector('[role="treeitem"]'))
    assert.ok(h.calls.some((message) => message.actionKey === 'save'))
    assert.ok(
        h.calls
            .filter((message) => message.input)
            .every(
                (message) =>
                    !('catalog' in message.input) && !('tenantId' in message.input) && !('projectId' in message.input)
            )
    )
})

for (const scope of [
    { catalog: 'knowledges', writable: false },
    { catalog: 'projects', writable: false },
    { catalog: 'projects', writable: true, fileWritable: false },
    { catalog: 'projects', writable: false, fileWritable: true }
]) {
    test(`read-only file preview blocks saves for ${JSON.stringify(scope)}`, async (t) => {
        const h = host(t, scope)
        await until(() => h.w.document.querySelector('[role="treeitem"]'))
        const note = [...h.w.document.querySelectorAll('[role="treeitem"]')].find((n) =>
            n.textContent.includes('notes.md')
        )
        note.click()
        await until(() => h.w.document.querySelector('.workspace-markdown'))
        h.button('Open in editor').click()
        await until(() => h.w.document.body.textContent.includes('Read only'))
        assert.equal(h.button('Save')?.disabled, true)
        assert.match(h.button('Save').title, /read-only/i)
        h.button('Save').click()
        assert.equal(h.w.document.querySelector('textarea'), null)
        assert.equal(
            h.calls.some((message) => ['save', 'upload', 'delete'].includes(message.actionKey)),
            false
        )
    })
}

test('search locates nested paths and a stale save keeps edits without overwriting server content', async (t) => {
    const h = host(t, { catalog: 'user-xperts' })
    await until(() => h.w.document.querySelector('input[type="search"]'))
    const search = h.w.document.querySelector('input[type="search"]')
    type(h, search, 'docs/readme.txt')
    await until(() => search.value === 'docs/readme.txt')
    search.dispatchEvent(new h.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await until(() => h.w.document.querySelector('pre')?.textContent === 'nested content')
    h.button('Open in editor').click()
    await until(() => h.w.document.querySelector('textarea'))
    type(h, h.w.document.querySelector('textarea'), 'my draft')
    await until(() => !h.button('Save').disabled)
    h.files.set('docs/readme.txt', 'changed elsewhere')
    h.button('Save').click()
    await until(() => h.w.document.body.textContent.includes('This file changed elsewhere'))
    assert.equal(h.files.get('docs/readme.txt'), 'changed elsewhere')
    assert.equal(h.w.document.querySelector('textarea').value, 'my draft')
    h.button('Back to files').click()
    await until(() => h.w.document.querySelector('[role="alertdialog"]'))
    h.button('Cancel').click()
    await until(() => !h.w.document.querySelector('[role="alertdialog"]'))
    assert.equal(h.w.document.querySelector('textarea').value, 'my draft')
})

test('new empty files use the file bridge and delete requires confirmation', async (t) => {
    const h = host(t)
    await until(() => h.button('File actions'))
    h.button('File actions').dispatchEvent(new h.w.PointerEvent('pointerdown', { button: 0, bubbles: true }))
    await until(() =>
        [...h.w.document.querySelectorAll('[role="menuitem"]')].some((n) => n.textContent.includes('New file'))
    )
    const menu = (text) =>
        [...h.w.document.querySelectorAll('[role="menuitem"]')].find((n) => n.textContent.includes(text))
    menu('New file').click()
    await until(() => h.w.document.querySelector('[role="alertdialog"] input'))
    type(h, h.w.document.querySelector('[role="alertdialog"] input'), 'empty.txt')
    await until(() => h.button('Create') && !h.button('Create').disabled)
    h.button('Create').click()
    await until(() => h.files.has('empty.txt') && h.w.document.querySelector('textarea'))
    assert.equal(h.files.get('empty.txt'), '')
    assert.equal(h.calls.find((m) => m.type === 'executeFileAction').file.buffer.byteLength, 0)
    h.button('Back to files').click()
    await until(() => !h.w.document.querySelector('textarea'))
    const empty = [...h.w.document.querySelectorAll('[role="treeitem"]')].find((n) =>
        n.textContent.includes('empty.txt')
    )
    empty.click()
    h.button('File actions').dispatchEvent(new h.w.PointerEvent('pointerdown', { button: 0, bubbles: true }))
    await until(() => menu('Delete'))
    menu('Delete').click()
    await until(() => h.w.document.querySelector('[role="alertdialog"]'))
    h.button('Cancel').click()
    await until(() => !h.w.document.querySelector('[role="alertdialog"]'))
    assert.equal(h.files.has('empty.txt'), true)
    assert.equal(
        h.calls.some((m) => m.actionKey === 'delete'),
        false
    )
})
