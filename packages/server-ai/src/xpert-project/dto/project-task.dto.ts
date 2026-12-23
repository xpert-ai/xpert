import { IUser, IXpertProjectTask } from '@xpert-ai/contracts'
import { UserPublicDTO } from '@xpert-ai/server-core'
import { ApiProperty } from '@nestjs/swagger'
import { Expose, Transform, TransformFnParams } from 'class-transformer'
import { IsObject, IsOptional } from 'class-validator'
import { projectTaskExecutionForReader } from '../runtime/project-task-execution-identity'

@Expose()
export class XpertProjectTaskDto implements Partial<IXpertProjectTask> {
    @ApiProperty({ type: () => Object, readOnly: true })
    @IsOptional()
    @IsObject()
    @Transform(({ value }: TransformFnParams) => value && new UserPublicDTO(value))
    readonly createdBy: IUser

    @ApiProperty({ type: () => Object, readOnly: true })
    @IsOptional()
    @IsObject()
    @Transform(({ value }: TransformFnParams) => value && new UserPublicDTO(value))
    readonly owner: IUser

    constructor(partial: Partial<XpertProjectTaskDto | IXpertProjectTask>) {
        Object.assign(this, partial)
        if (partial?.executions) {
            this.executions = partial.executions.map((item) => projectTaskExecutionForReader(item, partial.controlKind))
        }
    }

    declare readonly controlKind?: IXpertProjectTask['controlKind']
    declare readonly executions?: IXpertProjectTask['executions']
}
