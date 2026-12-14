import { writeProjectAppFixture } from '../projects/project-app-fixture'

export async function writePipelineTemplateFixture(root: string, version = '1.0.0') {
    const { put, app, pipeline } = await writeProjectAppFixture(root)
    const key = 'agent-plugin:example:delivery'
    pipeline.template.key = key
    pipeline.template.version = version
    pipeline.template.projectTypes = [{ applicationKey: 'example-existing', projectTypeKey: 'project' }]
    pipeline.binding.templateRef = `${key}@${version}`
    const declaration = {
        schemaVersion: 1,
        key: 'delivery',
        version,
        title: { en_US: 'Delivery', zh_Hans: '交付' },
        projectTypes: pipeline.template.projectTypes,
        pipeline: 'app/pipeline.json',
        form: 'app/form.json',
        stages: app.stages,
        skillKey: 'example'
    }
    const manifest = {
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name: 'example',
        version,
        extensions: { xpertai: { version: 4, pipelineTemplates: [{ key: 'delivery', path: 'app/sop.json' }] } }
    }
    await put('plugin.json', manifest)
    await put('app/sop.json', declaration)
    await put('app/pipeline.json', pipeline)
    await put('app/form.json', {
        templateRef: pipeline.binding.templateRef,
        description: { en_US: 'Delivery' },
        assistantSlots: [{ slot: 'assistant', label: { en_US: 'Assistant' } }],
        parameters: []
    })
    await put(
        'skills/example/SKILL.md',
        '---\nname: example\ndescription: Produce and review files\n---\nComplete the assigned stage.'
    )
    return { put, declaration, pipeline, manifest }
}
