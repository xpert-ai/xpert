/** One exact replacement hunk; unchanged prefix and suffix are omitted. */
export function fileDifference(before: string, after: string) {
  if (before === after) return ''
  const a = before.split('\n'),
    b = after.split('\n')
  let start = 0,
    endA = a.length,
    endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--
    endB--
  }
  return [
    `@@ -${start + 1},${endA - start} +${start + 1},${endB - start} @@`,
    ...a.slice(start, endA).map((line) => `- ${line}`),
    ...b.slice(start, endB).map((line) => `+ ${line}`)
  ].join('\n')
}
