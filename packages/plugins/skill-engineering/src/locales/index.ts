import en from './en.json'
import zh from './zh-Hans.json'

export { en, zh }

/** Platform metadata uses language keys distinct from the UI locale tags. */
export const label = (key: keyof typeof en) => ({ en_US: en[key], zh_Hans: zh[key] })
