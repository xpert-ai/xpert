import type { I18nObject } from '@xpert-ai/contracts'

export const PROJECT_TASKS_MIDDLEWARE = 'project-tasks'
export const PROJECT_TASKS_MIDDLEWARE_NODE = '__project_tasks__'

export enum ProjectToolEnum {
    /** Read the current or a retained round's committed outputs. */
    GetPipeline = 'project_get_pipeline',
    /** Present explicitly selected committed outputs in the current reply. */
    PresentPipelineResults = 'project_present_pipeline_results',
    StartPipeline = 'project_start_pipeline',
    UpdatePlan = 'project_update_task_plan',
    ListTasks = 'project_list_tasks',
    CreateTasks = 'project_create_tasks',
    UpdateTasks = 'project_update_tasks',
    DecideTask = 'project_decide_task',
    DispatchTask = 'project_dispatch_task',
    RecoverDelivery = 'project_recover_task_delivery',
    GetTask = 'project_get_task',
    ControlExecution = 'project_control_task_execution',
    ReadResult = 'project_read_task_result',
    ListRuntimes = 'project_list_task_runtimes'
}

export const PROJECT_TASK_TOOL_TITLES: Record<ProjectToolEnum, I18nObject> = {
    [ProjectToolEnum.GetPipeline]: { en_US: 'Read project pipeline', zh_Hans: '查看项目流水线' },
    [ProjectToolEnum.PresentPipelineResults]: { en_US: 'Present pipeline results', zh_Hans: '展示流水线成果' },
    [ProjectToolEnum.StartPipeline]: { en_US: 'Start project pipeline', zh_Hans: '启动项目流水线' },
    [ProjectToolEnum.UpdatePlan]: { en_US: 'Update task plan', zh_Hans: '更新任务依赖与计划' },
    [ProjectToolEnum.DecideTask]: { en_US: 'Decide project task', zh_Hans: '确认任务结果' },
    [ProjectToolEnum.ListTasks]: { en_US: 'List project tasks', zh_Hans: '列出项目任务' },
    [ProjectToolEnum.CreateTasks]: { en_US: 'Create project tasks', zh_Hans: '创建项目任务' },
    [ProjectToolEnum.UpdateTasks]: { en_US: 'Update project tasks', zh_Hans: '更新项目任务' },
    [ProjectToolEnum.DispatchTask]: { en_US: 'Delegate project task', zh_Hans: '委托项目任务' },
    [ProjectToolEnum.RecoverDelivery]: { en_US: 'Recover task delivery', zh_Hans: '恢复任务交付' },
    [ProjectToolEnum.ReadResult]: { en_US: 'Read task result', zh_Hans: '分段读取任务结果' },
    [ProjectToolEnum.GetTask]: { en_US: 'View project task', zh_Hans: '查看项目任务' },
    [ProjectToolEnum.ControlExecution]: { en_US: 'Control task execution', zh_Hans: '控制任务执行' },
    [ProjectToolEnum.ListRuntimes]: { en_US: 'List task runtimes', zh_Hans: '列出任务执行器' }
}

export const PROJECT_TASKS_ICON = {
    type: 'svg' as const,
    value: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m3 6 2 2 4-4m-6 9 2 2 4-4m-6 9 2 2 4-4M12 6h9M12 13h9M12 20h9"/></svg>'
}
