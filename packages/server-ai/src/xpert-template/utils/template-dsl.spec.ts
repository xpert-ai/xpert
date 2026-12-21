import { parse } from 'yaml'
import { parseCapabilityTemplateDraft } from '../capabilities/template-draft'
import { parseTemplateDsl } from './template-dsl'

jest.mock('yaml', () => ({ ...jest.requireActual('yaml'), parse: jest.fn(jest.requireActual('yaml').parse) }))

afterEach(() => jest.clearAllMocks())

it('reads compact plugin JSON without running YAML on embedded images', () => {
    const draft = {
        team: { avatar: { url: 'data:image/png;base64,' + 'a'.repeat(65536) } },
        nodes: [],
        connections: []
    }
    expect(parseCapabilityTemplateDraft(JSON.stringify(draft))).toEqual(draft)
    expect(parse).not.toHaveBeenCalled()
})

it.each(['team: {name: Desk}', '{"team": {name: Desk}}', '{ "team": { "name": "Desk" } }'])(
    'retains the YAML parser for %s',
    (content) => {
        expect(parseTemplateDsl(content)).toEqual({ team: { name: 'Desk' } })
        expect(parse).toHaveBeenCalledTimes(1)
    }
)

it('rejects duplicate keys and malformed drafts instead of silently replacing values', () => {
    expect(() => parseCapabilityTemplateDraft('{"team":{},"team":{},"nodes":[],"connections":[]}')).toThrow()
    expect(() => parseCapabilityTemplateDraft('{"team":{},"nodes":{},"connections":[]}')).toThrow()
    expect(() => parseCapabilityTemplateDraft('{"team":[')).toThrow()
})
