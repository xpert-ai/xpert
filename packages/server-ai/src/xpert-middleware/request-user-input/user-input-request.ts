import type { Validator } from '@langchain/core/utils/json_schema'
import {
    USER_INPUT_FORM_SCHEMA,
    USER_INPUT_QUESTIONS_SCHEMA,
    type RequestUserInputForm,
    type RequestUserInputQuestions
} from '@xpert-ai/chatkit-types'
import { userInputDefinition } from './user-input-definition'

export type ParsedUserInput =
    | { kind: 'questions'; params: RequestUserInputQuestions }
    | { kind: 'form'; params: RequestUserInputForm }

type Issue = ReturnType<Validator['validate']>['errors'][number]
export type UserInputIssue = {
    problem:
        | 'Shape'
        | 'Mixed'
        | 'Title'
        | 'Description'
        | 'Mode'
        | 'Unique'
        | 'Range'
        | 'Length'
        | 'Finite'
        | 'Syntax'
        | 'Field'
        | 'Questions'
    path: string
}
type ParseResult = { request: ParsedUserInput; issue?: never } | { issue: UserInputIssue; request?: never }

// Keep arbitrary field names, input values and unrelated oneOf alternatives out of diagnostics.
const knownPath =
    /^#\/(?:title|description|mode|schemaVersion|purpose|(?:questions|fields)(?:\/\d{1,4}(?:\/(?:id|header|question|type|label|description|required|min|max|minLength|maxLength|minItems|maxItems|options(?:\/\d{1,4}(?:\/(?:label|value|description))?)?))?)?)$/

function diagnose(input: unknown, errors: Issue[]): UserInputIssue {
    if (!input || typeof input !== 'object') return { path: '#', problem: 'Shape' }
    if ('questions' in input && 'fields' in input) return { path: '#', problem: 'Mixed' }
    if ('mode' in input && input.mode !== 'blocking') return { path: '#/mode', problem: 'Mode' }
    if ('questions' in input && !('schemaVersion' in input)) return { path: '#/schemaVersion', problem: 'Shape' }
    const questions = 'questions' in input
    const branch = questions ? '#/oneOf/0/' : '#/oneOf/1/'
    if (
        questions &&
        errors.some((e) => e.keyword === 'additionalProperties' && e.keywordLocation === branch + e.keyword)
    ) {
        if ('title' in input) return { path: '#/title', problem: 'Title' }
        if ('description' in input) return { path: '#/description', problem: 'Description' }
    }
    const relevant = errors.filter((e) => e.keywordLocation.startsWith(branch) && knownPath.test(e.instanceLocation))
    const path = relevant.reduce(
        (p, issue) => (issue.instanceLocation.length > p.length ? issue.instanceLocation : p),
        '#'
    )
    if (
        path === '#' ||
        path === '#/schemaVersion' ||
        relevant.some(
            (issue) => issue.keyword === 'type' && ['#/questions', '#/fields'].includes(issue.instanceLocation)
        )
    )
        return { path, problem: 'Shape' }
    if (path.startsWith('#/fields')) return { path, problem: 'Field' }
    if (path.startsWith('#/questions')) return { path, problem: 'Questions' }
    return { path, problem: 'Syntax' }
}

function duplicate(values: string[]) {
    return new Set(values).size !== values.length
}

// Compatibility conditions absent from the exported JSON schemas include nonblank
// display text, field-dependent bounds, unique IDs and UTF-16 length limits.
const q = USER_INPUT_QUESTIONS_SCHEMA.properties.questions.items.properties
const form = USER_INPUT_FORM_SCHEMA.properties
const f = form.fields.items.properties

function relations(request: ParsedUserInput): UserInputIssue | undefined {
    if (request.kind !== 'form') {
        const questions = request.params.questions
        if (duplicate(questions.map((item) => item.id))) return { path: '#/questions', problem: 'Unique' }
        for (const [i, item] of questions.entries()) {
            const path = '#/questions/' + i
            if (!item.header.trim()) return { path: path + '/header', problem: 'Syntax' }
            if (!item.question.trim()) return { path: path + '/question', problem: 'Syntax' }
            if (item.options.some((option) => !option.label.trim()))
                return { path: path + '/options', problem: 'Syntax' }
            if (duplicate(item.options.map((o) => o.label))) return { path: path + '/options', problem: 'Unique' }
            const o = q.options.items.properties
            if (
                item.header.length > q.header.maxLength ||
                item.question.length > q.question.maxLength ||
                item.options.some(
                    (v) => v.label.length > o.label.maxLength || v.description.length > o.description.maxLength
                )
            )
                return { path, problem: 'Length' }
        }
        return
    }
    const { fields, title, description } = request.params
    if (!title.trim()) return { path: '#/title', problem: 'Syntax' }
    if (title.length > form.title.maxLength) return { path: '#/title', problem: 'Length' }
    if (description?.length > form.description.maxLength) return { path: '#/description', problem: 'Length' }
    if (duplicate(fields.map((item) => item.id))) return { path: '#/fields', problem: 'Unique' }
    for (const [i, field] of fields.entries()) {
        const path = '#/fields/' + i
        if (['constructor', 'prototype', '__proto__'].includes(field.id))
            return { path: path + '/id', problem: 'Field' }
        if (!field.label.trim()) return { path: path + '/label', problem: 'Syntax' }
        if (
            (field.type === 'select' || field.type === 'multiselect') !== Boolean(field.options) ||
            field.options?.some((o) => !o.value.trim() || !o.label.trim())
        )
            return { path: path + '/options', problem: 'Field' }
        if (field.options && duplicate(field.options.map((o) => o.value)))
            return { path: path + '/options', problem: 'Unique' }
        const o = f.options.items.properties
        if (
            field.label.length > f.label.maxLength ||
            field.description?.length > f.description.maxLength ||
            field.options?.some((v) => v.value.length > o.value.maxLength || v.label.length > o.label.maxLength)
        )
            return { path, problem: 'Length' }
        for (const [applies, min, max] of [
            [field.type === 'number', field.min, field.max],
            [field.type === 'text' || field.type === 'textarea', field.minLength, field.maxLength],
            [field.type === 'multiselect', field.minItems, field.maxItems]
        ] as const) {
            if (!applies && (min !== undefined || max !== undefined)) return { path, problem: 'Field' }
            if ((min !== undefined && !Number.isFinite(min)) || (max !== undefined && !Number.isFinite(max)))
                return { path, problem: 'Finite' }
            if (min !== undefined && max !== undefined && min > max) return { path, problem: 'Range' }
        }
    }
}

export function parseUserInput(input: unknown): ParseResult {
    let result: ReturnType<Validator['validate']>
    try {
        result = userInputDefinition.validator.validate(input)
    } catch {
        // Non-JSON values such as undefined cannot be visited by the JSON Schema implementation.
        return { issue: { path: '#', problem: 'Syntax' } }
    }
    if (!result.valid) return { issue: diagnose(input, result.errors) }
    // The selected schema proves one exclusive shape. Validator.validate does not narrow its argument.
    if (!input || typeof input !== 'object') return { issue: { path: '#', problem: 'Shape' } }
    const request: ParsedUserInput =
        'questions' in input
            ? { kind: 'questions', params: input as RequestUserInputQuestions }
            : { kind: 'form', params: input as RequestUserInputForm }
    const issue = relations(request)
    return issue ? { issue } : { request }
}
