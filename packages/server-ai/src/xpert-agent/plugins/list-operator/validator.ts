import { ChecklistItem, IWFNListOperator, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { EventNameXpertValidate, XpertDraftValidateEvent } from '../../../xpert/shared/index'

@Injectable()
export class WorkflowListOperatorNodeValidator {
    @OnEvent(EventNameXpertValidate)
    handle(event: XpertDraftValidateEvent) {
        const draft = event.draft
        const codeNodes = draft.nodes.filter(
            (node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.LIST_OPERATOR
        )
        const items: ChecklistItem[] = []
        codeNodes.forEach((node) => {
            items.push(...this.check(node))
        })
        return items
    }

    check(node: TXpertTeamNode) {
        const entity = node.entity as IWFNListOperator
        const items: ChecklistItem[] = []

        return items
    }
}
