type Scope = { generation: number }
type Reference = Scope & { id: string }
export type Product = {
  id: string
  action: 'subscribe' | 'renew' | 'upgrade' | 'none' | 'recharge'
  price: number
  currency: string
  name: string
  points: number | null
  current?: boolean
  canPurchase: boolean
  disabledReason?: string | null
  description?: string | null
}
export type Catalog = Scope & { products: Product[]; organization?: string; disabledReason?: string | null }
export type Purchase = {
  type: 'membership_periods' | 'membership_upgrade' | 'personal_points'
  productId: string
  months?: number
}
export type Order = {
  id: string
  orderNo: string
  orderType: string
  subject?: string
  status: string
  canContinuePayment: boolean
  currency: string
  amount: number
  createdAt: string
  boundOrganizationLabel?: string
}
export type Payment = { order: Order; opened: boolean }
type Quote = {
  amount: number
  currency: string
  idempotencyKey: string
  pointsDelta?: number
  currentPeriodEnd?: string
}
export type Value = string | number | boolean
type Conditions = { show_on?: { variable: string; value: Value }[] | null }
export type Field = Conditions & {
  variable: string
  label: string
  type: string
  required?: boolean
  placeholder?: string
  default?: Value
  max_length?: number
  options: (Conditions & { label: string; value: Value })[]
}
export type Provider = {
  provider: string
  label: string
  fields: Field[]
  modelFields: Field[]
  modelTypes: string[]
  modelScoped: boolean
  custom: boolean
}
export type Connection = { id: string; name: string; provider: string; enabled: boolean; valid: boolean }
export type Directory = Scope & { providers: Provider[]; connections: Connection[] }
export type Model = { model: string; modelType: string }
export type PlanModel = Model & {
  label: string
  available: boolean
  unavailableReason: import('@xpert-ai/contracts').ModelAccessUnavailableReasonEnum | null
}
export type PlanConnection = { provider: string; label: string; name: string; models: PlanModel[] }
export type Discovered = {
  model: string
  modelType: string | null
  label: string
  configuration?: import('@xpert-ai/contracts').ModelConfiguration
}
export type Credentials = Record<string, Value>
export type ConnectionSettings = {
  revision: string
  connectionName: string
  values: Credentials
  configuredSecrets: string[]
  endpointFields: string[]
}
type Check = Scope & { provider: string; validationTarget?: Model } & (
    | { credentials: Credentials }
    | { id: string; revision: string; changes?: Record<string, Value | null> }
  )
type Method<Input, Output = void> = { input: Input; output: Output }

export type RoleChoice = {
  role: import('@xpert-ai/contracts').DefaultModelRole
  modelType: import('@xpert-ai/contracts').AiModelTypeEnum
  mode: import('@xpert-ai/contracts').RoleDefaultSetting['mode']
  unavailable: boolean
  inheritedUnavailable: boolean
  id?: string
  inheritedId?: string
  followers?: { assistants: number; agents: number }
}
export type OrganizationModels = Scope & {
  defaults: RoleChoice[]
}
export interface UsageManagementMethods {
  canManageOrganizationModels: Method<undefined, boolean>
  organizationModels: Method<undefined, OrganizationModels>
  organizationModelOptions: Method<Scope & Pick<RoleChoice, 'role'>, import('../catalog/model-options').ModelOption[]>
  saveOrganizationModels: Method<Scope & { defaults: Pick<RoleChoice, 'role' | 'mode' | 'id'>[] }>
  billingCatalog: Method<undefined, Catalog | null>
  billingOrders: Method<Scope & { skip: number }, { items: Order[]; total: number }>
  billingOrder: Method<Reference, Order>
  billingQuote: Method<Scope & { product: Purchase }, Quote>
  billingPurchase: Method<Scope & { product: Purchase; amount: number; idempotencyKey: string }, Payment>
  billingContinue: Method<Reference, Payment>
  planConnections: Method<{ refresh: boolean } | undefined, PlanConnection[]>
  personalConnections: Method<undefined, Directory>
  connectionSettings: Method<Reference & { provider: string }, ConnectionSettings>
  connectionValidation: Method<
    Scope & { provider: string },
    { method: 'discovery' | 'provider' | 'model'; modelTypes?: string[]; models?: Model[] }
  >
  checkConnection: Method<Check, boolean>
  saveConnection: Method<Check & { connectionName: string }, { id: string | null }>
  enableConnection: Method<Reference & { enabled: boolean }>
  deleteConnection: Method<Reference>
  connectionModels: Method<
    Reference,
    { models: (Model & { label: string; enabled: boolean })[]; discoverySupported: boolean }
  >
  enableConnectionModels: Method<Reference & { models: Model[] }>
  discoverConnectionModels: Method<Reference, Discovered[]>
  importConnectionModels: Method<
    Reference & { models: (Model & Pick<Discovered, 'configuration'>)[] },
    { added: number; skipped: number }
  >
  addConnectionModel: Method<Reference & Model & { credentials: Credentials }>
}
