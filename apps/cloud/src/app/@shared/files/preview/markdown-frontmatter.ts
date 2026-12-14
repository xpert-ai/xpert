// Keep delimiters and original line endings intact when editing the document body.
export function splitMarkdownFrontmatter(content: string) {
  const closing = /^\uFEFF?---[ \t]*\r?\n/.test(content) && /\n---[ \t]*(?:\r?\n|$)/.exec(content)
  if (!closing) return { header: '', body: content }
  const end = closing.index + closing[0].length
  return { header: content.slice(0, end), body: content.slice(end) }
}

export function joinMarkdownFrontmatter(header: string, body: string) {
  if (!header || !body || header.endsWith('\n')) return header + body
  // A YAML-only file can end directly at the closing delimiter.
  return header + (header.includes('\r\n') ? '\r\n' : '\n') + body
}
