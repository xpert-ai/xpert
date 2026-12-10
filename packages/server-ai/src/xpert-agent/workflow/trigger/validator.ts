import { ChecklistItem, IWFNTrigger, TXpertGraph, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { OnEvent } from '@nestjs/event-emitter'
import { RequestContext, WorkflowTriggerRegistry } from '@xpert-ai/plugin-sdk'
import { EventNameXpertValidate, XpertDraftValidateEvent } from '../../../xpert/shared/index'

@Injectable()
export class WorkflowTriggerValidator {
    constructor(private readonly triggerRegistry: WorkflowTriggerRegistry) {}

    @OnEvent(EventNameXpertValidate)
    async handle(event: XpertDraftValidateEvent) {
        const draft = event.draft
        const triggerNodes = draft.nodes.filter(
            (node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.TRIGGER
        )
        const items: ChecklistItem[] = []

        // Only one chat trigger node is allowed for an expert.
        const chatTriggerNodes = triggerNodes.filter((node) => {
            const entity = <IWFNTrigger>node.entity
            return !entity.from || entity.from === 'chat'
        })
        if (chatTriggerNodes.length > 1) {
            for (const node of chatTriggerNodes.slice(1)) {
                items.push({
                    node: node.key,
                    ruleCode: 'TRIGGER_NODE_ONLY_ONE',
                    field: 'nodes',
                    value: '',
                    message: {
                        en_US: `Only one chat trigger node is allowed`,
                        zh_Hans: `一个专家只能有一个对话触发器节点`
                    },
                    level: 'error'
                })
            }
        }

        for await (const node of triggerNodes) {
            const entity = <IWFNTrigger>node.entity
            if (!entity.from || entity.from === 'chat') {
                items.push(...this.check(node, draft))
                continue
            }

            const provider = this.triggerRegistry.get(entity.from)
            if (!provider) {
                items.push({
                    node: node.key,
                    ruleCode: 'TRIGGER_PROVIDER_NOT_FOUND',
                    field: 'from',
                    value: entity.from,
                    message: {
                        en_US: `Trigger node "${entity.from}" provider not found`,
                        zh_Hans: `触发器节点 "${entity.from}" 提供者未找到`
                    },
                    level: 'error'
                })
            } else {
                const results = await provider.validate({
                    xpertId: draft.team.id,
                    scope: RequestContext.getScope(),
                    node,
                    config: entity.config
                })
                items.push(...results)
            }
        }

        if (event.draft.team.agent?.options?.hidden && triggerNodes.length === 0) {
            items.push({
                ruleCode: 'TRIGGER_NODE_MISSING',
                field: 'nodes',
                value: '',
                message: {
                    en_US: `At least one trigger node is required when there is no primary agent`,
                    zh_Hans: `无主智能体时至少需要一个触发器节点`
                },
                level: 'error'
            })
        }
        return items
    }

    check(node: TXpertTeamNode, graph: TXpertGraph) {
        const entity = <IWFNTrigger>node.entity
        const items: ChecklistItem[] = []
        const exist = graph.nodes.some(
            (n) =>
                n.type === 'workflow' &&
                n.entity.type === WorkflowNodeTypeEnum.TRIGGER &&
                (<IWFNTrigger>n.entity).from === entity.from &&
                n.key !== node.key
        )
        if (exist) {
            items.push({
                node: node.key,
                ruleCode: 'TRIGGER_NODE_DUPLICATE',
                field: 'from',
                value: entity.from,
                message: {
                    en_US: `Trigger node "${entity.from}" is duplicated`,
                    zh_Hans: `触发器节点 "${entity.from}" 重复`
                },
                level: 'error'
            })
        } else {
            entity.parameters?.forEach((param, index) => {
                if (!param.name) {
                    items.push({
                        node: node.key,
                        ruleCode: 'TRIGGER_NODE_PARAMETER_NAME_EMPTY',
                        field: 'parameters',
                        value: `${index}`,
                        message: {
                            en_US: `Parameter name is empty`,
                            zh_Hans: `参数名称为空`
                        },
                        level: 'error'
                    })
                }
            })
        }
        return items
    }
}
