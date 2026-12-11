import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import Copy01Icon from '@hugeicons/core-free-icons/Copy01Icon'
import Download01Icon from '@hugeicons/core-free-icons/Download01Icon'
import Cancel01Icon from '@hugeicons/core-free-icons/Cancel01Icon'
import ArrowUp02Icon from '@hugeicons/core-free-icons/ArrowUp02Icon'
import ArrowDown02Icon from '@hugeicons/core-free-icons/ArrowDown02Icon'
import CheckmarkCircle02Icon from '@hugeicons/core-free-icons/CheckmarkCircle02Icon'
import CancelCircleIcon from '@hugeicons/core-free-icons/CancelCircleIcon'
import Loading03Icon from '@hugeicons/core-free-icons/Loading03Icon'
import PauseIcon from '@hugeicons/core-free-icons/PauseIcon'

export const statusIcons = {
  search: Search01Icon,
  copy: Copy01Icon,
  download: Download01Icon,
  close: Cancel01Icon,
  up: ArrowUp02Icon,
  down: ArrowDown02Icon,
  check: CheckmarkCircle02Icon,
  error: CancelCircleIcon,
  running: Loading03Icon,
  pause: PauseIcon
}

/** DOM transcript views use the same static glyphs and stroke as React controls. */
export function createStatusIcon(name: keyof typeof statusIcons): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [attribute, value] of Object.entries({
    viewBox: '0 0 24 24',
    width: '24',
    height: '24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    'data-icon-provider': 'hugeicons'
  }))
    svg.setAttribute(attribute, value)
  for (const [tag, attributes] of statusIcons[name]) {
    const element = document.createElementNS(ns, tag)
    for (const [attribute, value] of Object.entries(attributes)) {
      if (attribute === 'key') continue
      const svgAttribute = attribute.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
      element.setAttribute(svgAttribute, attribute === 'strokeWidth' ? '1.5' : String(value))
    }
    svg.append(element)
  }
  return svg
}
