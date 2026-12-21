import type { I18nObject } from '@xpert-ai/contracts'

export const projectTaskLabels = {
    title: { en_US: 'Project tasks', zh_Hans: '项目任务', zh_Hant: '專案任務' },
    openExecution: { en_US: 'Open execution', zh_Hans: '打开执行', zh_Hant: '開啟執行' },
    setContext: { en_US: 'Set pipeline context', zh_Hans: '设置流水线上下文', zh_Hant: '設定流水線上下文' },
    rememberPosition: {
        en_US: 'Remember pipeline position',
        zh_Hans: '记住流水线浏览位置',
        zh_Hant: '記住流水線瀏覽位置'
    },
    previewAssistants: { en_US: 'Preview project assistants', zh_Hans: '预览项目助手', zh_Hant: '預覽專案助理' },
    addAssistants: { en_US: 'Add project assistants', zh_Hans: '补齐项目助手', zh_Hant: '補齊專案助理' },
    configurePipeline: { en_US: 'Save pipeline configuration', zh_Hans: '保存流水线配置', zh_Hant: '儲存流水線設定' },
    configureResponsibility: { en_US: 'Configure responsibility', zh_Hans: '配置执行分工', zh_Hant: '設定執行分工' },
    savedConfigurations: {
        en_US: 'Saved pipeline configurations',
        zh_Hans: '已保存配置',
        zh_Hant: '已儲存的流水線設定'
    },
    taskResult: { en_US: 'Task result', zh_Hans: '任务结果', zh_Hant: '任務結果' },
    updatePlan: { en_US: 'Update task plan', zh_Hans: '更新任务计划', zh_Hant: '更新任務計畫' }
} satisfies Record<string, I18nObject>
