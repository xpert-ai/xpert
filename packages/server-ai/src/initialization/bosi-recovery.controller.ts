import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { Permissions } from '@xpert-ai/server-core'
import { Controller, Get, Post } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { BosiRecoveryService } from './bosi-recovery.service'

@ApiTags('Initialization')
@ApiBearerAuth()
@Controller(['initialization/bosi', 'initialization/clawxpert'])
@Permissions(AIPermissionsEnum.XPERT_EDIT)
export class BosiRecoveryController {
    constructor(private readonly recovery: BosiRecoveryService) {}

    @Get()
    getStatus() {
        return this.recovery.getStatus()
    }

    @Post()
    recover() {
        return this.recovery.recover()
    }
}
