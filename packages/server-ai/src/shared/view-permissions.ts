/** View-local projection of server decisions. A missing grant cannot enable a control. */
export function createViewPermissions<K extends string>(
    checks: Readonly<Record<K, boolean | undefined | (() => boolean)>>
) {
    return {
        can(key: K): boolean {
            if (!Object.prototype.hasOwnProperty.call(checks, key)) return false
            const check = checks[key]
            return (typeof check === 'function' ? check() : check) === true
        }
    }
}
