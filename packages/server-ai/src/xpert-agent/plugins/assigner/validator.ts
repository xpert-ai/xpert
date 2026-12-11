import { ChecklistItem, IWFNAssigner, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { EventNameXpertValidate, XpertDraftValidateEvent } from '../../../xpert/shared/index'

@Injectable()
export class WorkflowAssignerNodeValidator {
    @OnEvent(EventNameXpertValidate)
    handle(event: XpertDraftValidateEvent) {
        const draft = event.draft
        const codeNodes = draft.nodes.filter(
            (node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.ASSIGNER
        )
        const items: ChecklistItem[] = []
        codeNodes.forEach((node) => {
            items.push(...this.check(node))
        })
        return items
    }

    check(node: TXpertTeamNode) {
        const entity = node.entity as IWFNAssigner
        const items: ChecklistItem[] = []

        return items
    }
}
