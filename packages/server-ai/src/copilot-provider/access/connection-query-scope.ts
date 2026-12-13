import { BadRequestException } from '@nestjs/common'
import { And, Equal, FindManyOptions, FindOperator, FindOptionsWhere, IsNull, Not } from 'typeorm'
import { t } from 'i18next'
import { Copilot } from '../../copilot/copilot.entity'
import { visibleProviderScope } from '../../copilot/provider-access'
import { CopilotProvider } from '../copilot-provider.entity'
import { CopilotProviderModel } from '../models/copilot-provider-model.entity'

/** Do not forward arbitrary relation graphs or unscoped, empty OR predicates to TypeORM. */
export function providerListOptions<T>(options?: FindManyOptions<T> | null): FindManyOptions<T> {
    if (options == null) return {}
    const { where, order, skip, take } = options
    if (where != null && (typeof where !== 'object' || (Array.isArray(where) && !where.length))) {
        throw new BadRequestException(t('server-ai:Error.ProviderAccessDenied'))
    }
    return { where, order, skip, take }
}

/** A LEFT JOIN also returns NULL visibility for a missing or soft-deleted parent. Only live rows can be legacy shared. */
export function liveConnectionWhere(where: FindOptionsWhere<Copilot>): FindOptionsWhere<Copilot> {
    const present = Not(IsNull())
    const id = where.id
    return {
        ...where,
        id: id == null ? present : And(present, typeof id === 'string' ? Equal(id) : id),
        deletedAt: IsNull()
    }
}

/** Intersect visibility with caller filters, including each branch of a relation OR. */
export function scopedConnectionWhere(
    where?: FindOptionsWhere<CopilotProvider>['copilot']
): FindOptionsWhere<Copilot> | FindOptionsWhere<Copilot>[] {
    if (Array.isArray(where) && where.length)
        return where.map((condition) => liveConnectionWhere(scopedConnectionCondition(condition)))
    if (Array.isArray(where) || where instanceof FindOperator || typeof where === 'boolean')
        throw new BadRequestException(t('server-ai:Error.ProviderAccessDenied'))
    return liveConnectionWhere(scopedConnectionCondition(where))
}

export function scopedConnectionCondition(where: FindOptionsWhere<Copilot> = {}): FindOptionsWhere<Copilot> {
    const visibility = where.visibility
    return {
        ...where,
        visibility:
            visibility === undefined
                ? visibleProviderScope()
                : And(typeof visibility === 'string' ? Equal(visibility) : visibility, visibleProviderScope())
    }
}

export function scopedProviderWhere(
    where?: FindOptionsWhere<CopilotProviderModel>['provider']
): FindOptionsWhere<CopilotProvider> | FindOptionsWhere<CopilotProvider>[] {
    if (Array.isArray(where) && where.length)
        return where.map((condition) => ({ ...condition, copilot: scopedConnectionWhere(condition.copilot) }))
    if (Array.isArray(where) || where instanceof FindOperator || typeof where === 'boolean')
        throw new BadRequestException(t('server-ai:Error.ProviderAccessDenied'))
    return { ...where, copilot: scopedConnectionWhere(where?.copilot) }
}
