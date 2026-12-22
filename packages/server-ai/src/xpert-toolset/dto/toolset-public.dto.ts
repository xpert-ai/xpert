import {
    IUser,
    IXpertToolset,
    TToolCredentials,
    TXpertToolsetOptions,
    XpertToolsetCategoryEnum
} from '@xpert-ai/contracts'
import { UserPublicDTO } from '@xpert-ai/server-core'
import { Exclude, Expose, Transform } from 'class-transformer'

@Expose()
export class ToolsetPublicDTO implements IXpertToolset {
    name: string

    @Expose()
    @Transform(({ value, obj }: { value?: TXpertToolsetOptions; obj: IXpertToolset }) => {
        const options: TXpertToolsetOptions = {}
        if (value?.capabilityBindingKey) options.capabilityBindingKey = value.capabilityBindingKey
        if (obj.category === XpertToolsetCategoryEnum.MCP) {
            if (typeof value?.disableToolDefault === 'boolean') options.disableToolDefault = value.disableToolDefault
            if (typeof value?.trustToolAnnotations === 'boolean')
                options.trustToolAnnotations = value.trustToolAnnotations
        }
        return Object.keys(options).length ? options : undefined
    })
    declare options: TXpertToolsetOptions

    @Exclude()
    declare credentials?: TToolCredentials

    @Transform(({ value }) => (value ? new UserPublicDTO(value) : null))
    @Expose()
    createdBy?: IUser

    @Transform(({ value }) => (value ? new UserPublicDTO(value) : null))
    @Expose()
    updatedBy?: IUser

    constructor(partial: Partial<ToolsetPublicDTO>) {
        Object.assign(this, partial)
    }
}
