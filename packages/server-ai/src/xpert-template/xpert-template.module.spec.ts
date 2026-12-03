import { Type } from '@nestjs/common'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'

function importedModules(module: Type<unknown>): unknown[] {
    const imports: unknown = Reflect.getMetadata(MODULE_METADATA.IMPORTS, module)
    if (!Array.isArray(imports)) {
        throw new Error('Module imports are missing')
    }
    return imports.map((item) =>
        item && typeof item === 'object' && 'forwardRef' in item && typeof item.forwardRef === 'function'
            ? item.forwardRef()
            : item
    )
}

describe('skill repository and Assistant template module wiring', () => {
    it.each(['repository', 'template'] as const)('resolves module imports when %s loads first', (entry) => {
        jest.isolateModules(() => {
            if (entry === 'repository') {
                require('../skill-repository/skill-repository.module')
            } else {
                require('./xpert-template.module')
            }
            const { SkillRepositoryModule } = require('../skill-repository/skill-repository.module')
            const { SkillPackageModule } = require('../skill-package/skill-package.module')
            const { XpertTemplateModule } = require('./xpert-template.module')
            expect(importedModules(XpertTemplateModule)).toContain(SkillRepositoryModule)
            expect(importedModules(SkillPackageModule)).toContain(XpertTemplateModule)
            expect(importedModules(SkillRepositoryModule)).toContain(SkillPackageModule)
            for (const module of [SkillRepositoryModule, SkillPackageModule, XpertTemplateModule]) {
                expect(importedModules(module)).not.toContain(undefined)
            }
        })
    })

    it('constructs template skill synchronization without an undefined constructor dependency', async () => {
        const { TemplateSkillSyncService } = require('./template-skill-sync.service')
        const module = await Test.createTestingModule({ providers: [TemplateSkillSyncService] })
            .useMocker(() => ({}))
            .compile()
        try {
            expect(module.get(TemplateSkillSyncService)).toBeInstanceOf(TemplateSkillSyncService)
        } finally {
            await module.close()
        }
    })
})
