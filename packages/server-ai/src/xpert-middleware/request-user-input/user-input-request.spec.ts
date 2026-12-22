import {
    isRequestUserInputForm,
    isRequestUserInputQuestions,
    USER_INPUT_FORM_SCHEMA,
    USER_INPUT_QUESTIONS_SCHEMA
} from '@xpert-ai/chatkit-types'
import { userInputDefinition } from './user-input-definition'
import { parseUserInput } from './user-input-request'

const options = [
    { label: 'A', description: '' },
    { label: 'B', description: 'B' }
]
const choices = [
    { value: 'a', label: 'A' },
    { value: 'b', label: 'B' }
]
const q = { id: 'one', question: 'Which?', header: 'Options', options }
const meta = { schemaVersion: 1, mode: 'blocking', purpose: 'clarification' }
const question = { ...meta, questions: [q] }
const field = { id: 'name', label: 'Name', type: 'text' }
const form = { ...meta, title: 'Scope', fields: [field] }
const ordinary = userInputDefinition

describe('user-input dispatch definition', () => {
    it('references both ChatKit formats directly without reconstructing their fields', () => {
        expect(ordinary.parameters.oneOf).toHaveLength(2)
        expect(ordinary.parameters.oneOf[0]).toBe(USER_INPUT_QUESTIONS_SCHEMA)
        expect(ordinary.parameters.oneOf[1]).toBe(USER_INPUT_FORM_SCHEMA)
        expect(ordinary.parameters).not.toHaveProperty('properties')
        expect(USER_INPUT_FORM_SCHEMA.properties.fields.items).not.toHaveProperty('allOf')
        expect(USER_INPUT_QUESTIONS_SCHEMA.properties.questions.items.properties.header).not.toHaveProperty('pattern')
        expect(ordinary.validator.validate({ questions: [q] }).valid).toBe(false)
    })

    it.each([
        { ...question, title: 'Header' },
        { ...question, description: 'Intro' },
        { ...question, fields: [field] },
        { ...question, questions: [{ ...q, question: '  \n\t' }] },
        { ...question, questions: [{ ...q, header: '\u3000' }] },
        { ...question, questions: [{ ...q, options: [{ label: ' ', description: '' }, options[1]] }] },
        { ...form, title: '   ' },
        { ...form, mode: 'non_blocking' },
        ...[
            { id: 'prototype' },
            { id: 'constructor' },
            { id: '__proto__' },
            { label: ' \n ' },
            { type: 'number', options: choices },
            { type: 'select' },
            { type: 'multiselect' },
            { type: 'select', options: [{ label: 'A', value: '   ' }] },
            { type: 'boolean', min: 3 },
            { type: 'number', minLength: 2 },
            { type: 'text', minItems: 1 },
            { type: 'select', options: choices, maxItems: 1 }
        ].map((changes) => ({ ...form, fields: [{ ...field, ...changes }] }))
    ])('preserves the original protocol and client-specific constraints (%#)', (args) => {
        expect(isRequestUserInputQuestions(args) || (isRequestUserInputForm(args) && args.mode === 'blocking')).toBe(
            false
        )
        expect(parseUserInput(args).issue).toBeDefined()
    })

    const cases: unknown[] = [
        form,
        question,
        { ...question, questions: [q, q] },
        { ...question, questions: [{ ...q, options: [options[0], options[0]] }] },
        { ...form, fields: [field, field] },
        { ...form, title: '😀'.repeat(80) },
        { ...form, title: '😀'.repeat(81) },
        { ...form, description: '😀'.repeat(1001) },
        { ...question, questions: [{ ...q, header: '😀'.repeat(81) }] },
        { ...question, questions: [{ ...q, question: '😀'.repeat(10001) }] },
        { ...question, questions: [{ ...q, options: [{ label: '😀'.repeat(151), description: '' }, options[1]] }] },
        ...[
            { type: 'boolean' },
            { type: 'date' },
            { type: 'date_range' },
            { type: 'textarea', minLength: 10, maxLength: 10 },
            { type: 'number', min: -100, max: -10 },
            { type: 'select', options: choices },
            { type: 'multiselect', options: choices, minItems: 0, maxItems: 2 },
            { type: 'number', min: Infinity },
            { type: 'number', max: NaN },
            { type: 'number', min: 3, max: 1 },
            { type: 'text', minLength: 2, maxLength: 1 },
            { type: 'multiselect', minItems: 2, maxItems: 1, options: choices },
            { type: 'select', options: [choices[0], { ...choices[0], label: 'C' }] },
            { type: 'text', label: '😀'.repeat(81) },
            { type: 'select', options: [{ label: 'A', value: '😀'.repeat(81) }] }
        ].map((changes) => ({ ...form, fields: [{ ...field, ...changes }] }))
    ]
    it.each(cases)('matches the original ordinary protocol at the boundaries (%#)', (args) => {
        const expected = isRequestUserInputQuestions(args) || (isRequestUserInputForm(args) && args.mode === 'blocking')
        expect(Boolean(parseUserInput(args).request)).toBe(expected)
    })

    it.each([
        [{ ...question, schemaVersion: '1', questions: JSON.stringify([q]) }, '#/schemaVersion'],
        [{ ...question, questions: JSON.stringify([q]) }, '#/questions'],
        [{ ...form, fields: JSON.stringify([field]) }, '#/fields']
    ] as const)('explains native JSON types without coercing stringified arguments (%#)', (args, path) => {
        expect(parseUserInput(args).issue).toEqual({ path, problem: 'Shape' })
    })

    it('reports only safe paths from the relevant schema branch', () => {
        expect(parseUserInput({ ...question, title: 'untrusted' }).issue).toEqual({
            path: '#/title',
            problem: 'Title'
        })
        expect(parseUserInput({ ...question, fields: [] }).issue?.problem).toBe('Mixed')
        expect(parseUserInput({ ...question, questions: [{ ...q, header: '' }] }).issue?.path).toBe(
            '#/questions/0/header'
        )
        expect(parseUserInput({ ...question, untrusted: 'untrusted' }).issue?.path).toBe('#')
        expect(parseUserInput({ ...form, fields: [undefined] }).issue).toBeDefined()
    })
})
