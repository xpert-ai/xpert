import { Validator } from '@langchain/core/utils/json_schema'
import { USER_INPUT_FORM_SCHEMA, USER_INPUT_QUESTIONS_SCHEMA } from '@xpert-ai/chatkit-types'
type Schema = Exclude<ConstructorParameters<typeof Validator>[0], boolean>

// Use ChatKit's two complete ordinary formats as-is.
export const REQUEST_USER_INPUT_SCHEMA = {
    type: 'object',
    oneOf: [USER_INPUT_QUESTIONS_SCHEMA, USER_INPUT_FORM_SCHEMA]
} as Schema

export const userInputDefinition: {
    parameters: Schema
    validator: InstanceType<typeof Validator>
    description: string
} = {
    parameters: REQUEST_USER_INPUT_SCHEMA,
    validator: new Validator(REQUEST_USER_INPUT_SCHEMA),
    description:
        'Start with {"schemaVersion":1,"mode":"blocking","purpose":"clarification"}. Keep schemaVersion numeric (1). Do not quote the number. Use native JSON arrays for questions, fields and options. ' +
        'Inspect available context first. Ask only for essential missing clarification. Batch related questions. Prefer a task tool that can request its own missing inputs. Do not collect secrets. ' +
        'For short clarifications use 1 to 3 questions, each with 2 or 3 useful options. The user can write a custom answer. Do not add an Other option. Never mix questions and fields. ' +
        'A submitted answer supplies information only and never grants approval. If cancelled, explain the limitation or proceed only with safe, explicit assumptions. Do not immediately repeat the request. ' +
        'Prefer a dedicated selection tool for managed resources. Never copy a resource list into options. Use unique IDs, nonblank labels and headings, and unique option labels or values within an item. Use one of these two shapes. Questions have a header per question and no top-level title or description. ' +
        '{"schemaVersion":1,"mode":"blocking","purpose":"clarification","questions":[{"id":"scope","header":"Scope","question":"Which period?","options":[{"label":"Month","description":"Current month"},{"label":"Year","description":"Current year"}]}]}. ' +
        'For typed data use a form without questions. Only select and multiselect fields take options and must include them. Use min/max for numbers, minLength/maxLength for text and minItems/maxItems for multiselect. {"schemaVersion":1,"mode":"blocking","purpose":"clarification","title":"Scope","fields":[{"id":"since","type":"date","label":"Start date"}]}.'
}
