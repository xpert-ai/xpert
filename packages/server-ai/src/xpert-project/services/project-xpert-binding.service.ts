import { IXpert } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Not, Repository, type EntityManager } from 'typeorm'
import { Xpert } from '../../xpert/xpert.entity'
import { isSameXpertFamily } from '../../xpert/shared/index'
import { XpertProject } from '../entities/project.entity'
import { resolveInitialProjectAssistants } from './project-initial-assistants'

export type XpertProjectXpertScope = {
    tenantId: string
    organizationId?: string | null
}

/**
 * Project relations identify an Xpert family, while published version snapshots
 * are implementation history. The current Xpert record is the canonical stored relation.
 */
@Injectable()
export class XpertProjectXpertBindingService {
    constructor(
        @InjectRepository(Xpert) private readonly xpertRepository: Repository<Xpert>,
        @InjectRepository(XpertProject) private readonly projectRepository: Repository<XpertProject>
    ) {}

    isSameXpert(left: IXpert, right: IXpert) {
        return isSameXpertFamily(left, right)
    }

    contains(project: XpertProject, xpert: IXpert) {
        return project.xperts?.some((linkedXpert) => this.isSameXpert(linkedXpert, xpert)) ?? false
    }

    async resolveCurrent(xpert: IXpert): Promise<IXpert> {
        if (xpert.latest === true) return xpert

        return (
            (await this.xpertRepository.findOne({
                where: {
                    tenantId: xpert.tenantId,
                    organizationId: xpert.organizationId ?? IsNull(),
                    workspaceId: xpert.workspaceId ?? IsNull(),
                    type: xpert.type,
                    slug: xpert.slug,
                    latest: true,
                    publishAt: Not(IsNull())
                },
                relations: ['agent']
            })) ?? xpert
        )
    }

    async resolveCurrentById(id: string, scope: XpertProjectXpertScope): Promise<IXpert | null> {
        const xpert = await this.xpertRepository.findOne({
            where: {
                id,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId ?? IsNull(),
                publishAt: Not(IsNull())
            },
            relations: ['agent']
        })

        if (!xpert) return null
        const currentXpert = await this.resolveCurrent(xpert)
        return currentXpert.latest === true ? currentXpert : null
    }

    resolveInitialMembers(roots: IXpert[], scope: XpertProjectXpertScope): Promise<IXpert[]> {
        return resolveInitialProjectAssistants(roots, scope, (id) => this.resolveCurrentById(id, scope))
    }

    async changeMembers<T>(id: string, change: (project: XpertProject, manager: EntityManager) => Promise<T>) {
        return this.projectRepository.manager.transaction(async (manager) => {
            await manager.findOneOrFail(XpertProject, {
                select: { id: true },
                where: { id },
                lock: { mode: 'pessimistic_write' }
            })
            const current = await manager.findOneOrFail(XpertProject, { where: { id }, relations: ['xperts'] })
            return change(current, manager)
        })
    }

    async normalize(project: XpertProject, options: { persist?: boolean } = {}): Promise<XpertProject> {
        if (options.persist) {
            project.xperts = await this.changeMembers(project.id, async (fresh, manager) => {
                const ids = fresh.xperts.map((x) => x.id)
                await this.normalize(fresh)
                if (ids.length !== fresh.xperts.length || fresh.xperts.some((x, i) => x.id !== ids[i]))
                    await manager
                        .getRepository(XpertProject)
                        .save({ id: project.id, xperts: fresh.xperts, updatedAt: new Date() })
                return fresh.xperts
            })
            return project
        }
        const linkedXperts = project.xperts ?? []
        const currentXperts: IXpert[] = []

        for (const linkedXpert of linkedXperts) {
            const currentXpert = await this.resolveCurrent(linkedXpert)
            if (currentXperts.some((item) => this.isSameXpert(item, currentXpert))) {
                continue
            }
            currentXperts.push(currentXpert)
        }

        project.xperts = currentXperts
        return project
    }
}
