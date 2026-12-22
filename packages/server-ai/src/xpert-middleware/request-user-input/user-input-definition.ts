import { Validator } from '@langchain/core/utils/json_schema'
import { USER_INPUT_FORM_SCHEMA, USER_INPUT_QUESTIONS_SCHEMA } from '@xpert-ai/chatkit-types'
type Schema = Exclude<ConstructorParameters<typeof Validator>[0], boolean>

// Use ChatKit's two complete ordinary formats as-is.
export const REQUEST_USER_INPUT_SCHEMA = {
    type: 'object',
    oneOf: [USER_INPUT_QUESTIONS_SCHEMA, USER_INPUT_FORM_SCHEMA]
} as Schema

export const userInputDefinition = {
    parameters: REQUEST_USER_INPUT_SCHEMA,
    validator: new Validator(REQUEST_USER_INPUT_SCHEMA),
    description:
        'Use the integer 1 for schemaVersion. Use native JSON arrays for questions, fields and options. Never encode them as strings. ' +
        'Ask only for missing clarification. Prefer a dedicated selection tool for managed resources. Never copy a resource list into options. Use unique IDs, nonblank labels and headings, and unique option labels or values within an item. Use one of these two shapes. Questions have a header per question and no top-level title or description. ' +
        '{"schemaVersion":1,"mode":"blocking","purpose":"clarification","questions":[{"id":"scope","header":"Scope","question":"Which period?","options":[{"label":"Month","description":"Current month"},{"label":"Year","description":"Current year"}]}]}. ' +
        'For typed data use a form without questions. Only select and multiselect fields take options and must include them. Use min/max for numbers, minLength/maxLength for text and minItems/maxItems for multiselect. {"schemaVersion":1,"mode":"blocking","purpose":"clarification","title":"Scope","fields":[{"id":"since","type":"date","label":"Start date"}]}.'
}
