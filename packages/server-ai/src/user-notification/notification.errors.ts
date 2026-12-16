import {
    HttpException,
    BadRequestException,
    ConflictException,
    ForbiddenException,
    NotFoundException
} from '@nestjs/common'
import { t } from 'i18next'

export function notificationError(code: 'invalid' | 'denied' | 'conflict' | 'unavailable' | 'limit') {
    const body = {
        code: `NOTIFICATION_${code.toUpperCase()}`,
        message: t(`server-ai:Error.Notification_${code}`)
    }
    if (code === 'limit') return new HttpException(body, 429)
    if (code === 'denied') return new ForbiddenException(body)
    if (code === 'conflict') return new ConflictException(body)
    if (code === 'unavailable') return new NotFoundException(body)
    return new BadRequestException(body)
}
