import type { ExecutionI18n } from './i18n/core'
import { button, el, hasSelection, text } from './dom'
import { publicReply } from './model'
import { JsonTree } from './json-tree'
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { MarkdownContent } from './markdown-content'

/** Keep disclosures and text nodes mounted across Activity updates. */
export class ReplyContent {
    readonly element = el('div', '', 'reply-content')
    private message = el('div', '', 'public-message searchable')
    private markdown?: Root
    private renderedText?: string
    private renderedMarkdown?: boolean
    private raw = el('section', '', 'raw-result')
    private title = el('span', '', 'raw-result-title')
    private tree: JsonTree
    private original = ''
    private copy = button('', () => this.onCopy(this.original))
    constructor(
        private i18n: ExecutionI18n,
        private onCopy: (value: string) => void
    ) {
        this.raw.hidden = true
        this.tree = new JsonTree(i18n)
        const header = el('div', '', 'raw-result-header')
        header.append(this.title, this.copy)
        this.raw.append(header, this.tree.element)
        this.element.append(this.message, this.raw)
    }
    update(value: string, structured = true) {
        if (hasSelection(this.element)) return
        const reply = structured ? publicReply(value) : { text: value }
        this.original = reply.raw ?? value
        this.message.hidden = !reply.text
        if (this.renderedText !== reply.text || this.renderedMarkdown !== structured) {
            if (structured) {
                const root = (this.markdown ??= createRoot(this.message))
                flushSync(() => root.render(createElement(MarkdownContent, { value: reply.text })))
            } else {
                this.dispose()
                text(this.message, reply.text)
            }
            this.renderedText = reply.text
            this.renderedMarkdown = structured
        }
        this.raw.hidden = !reply.raw
        if (reply.data !== undefined) this.tree.update(reply.data, !reply.text)
        const title = reply.text ? this.i18n.t('json.rawResult') : this.i18n.t('json.result')
        text(this.title, title)
        const copyLabel = this.i18n.t('json.copyOriginal')
        text(this.copy, copyLabel)
        this.copy.title = copyLabel
        this.copy.setAttribute('aria-label', copyLabel)
    }
    dispose() {
        this.markdown?.unmount()
        this.markdown = undefined
        this.renderedText = undefined
        this.renderedMarkdown = undefined
    }
}
