/** Presentation only, shared by the built-in application view and its server-side data source. */
export type ApplicationPrimaryHint = {
    inherited: boolean
    issue?:
        | 'defaultMissing'
        | 'defaultDisabled'
        | 'defaultAccess'
        | 'defaultMembership'
        | 'defaultPlan'
        | 'defaultCapability'
}
