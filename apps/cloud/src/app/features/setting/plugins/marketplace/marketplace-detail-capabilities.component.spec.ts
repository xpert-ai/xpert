import { createComponent, createPlugin, defaultComponents } from './marketplace-detail-test-fixture'
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { Router } from '@angular/router'
import {
  MissingTranslationHandler,
  MissingTranslationHandlerParams,
  TranslateFakeLoader,
  TranslateLoader,
  TranslateModule
} from '@ngx-translate/core'
import { of } from 'rxjs'
import { XpertTypeEnum } from '@xpert-ai/contracts'
import { IPluginComponentDefinition, PLUGIN_COMPONENT_TYPE, PluginAPIService } from '@cloud/app/@core/state'
import { XpertNewBlankComponent } from '../../../xpert/xpert/blank/blank.component'
import { TPluginWithDownloads } from '../types'
import { PluginResourcesComponent } from '../resources/resources.component'
import { PluginMarketplaceDetailComponent } from './marketplace-detail.component'
import { PluginMarketplaceSkillDetailDialogComponent } from './marketplace-skill-detail-dialog.component'
import { PluginSkillTrialLauncherService } from './plugin-skill-trial-launcher.service'

describe('PluginMarketplaceDetailComponent capabilities', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllMocks()
  })

  it('does not expose install action for app contributions without a real app component', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas'
          }
        ]
      }),
      []
    )

    const app = component.appContents()[0]

    expect(app.type).toBe('app')
    expect(component.contents()).toHaveLength(0)
    expect(component.resourceContribution(app)).toBeNull()
    expect(component.appSetupAction(app).type).toBe('details')
    expect(fixture.nativeElement.textContent).not.toContain('Install app')
    expect(fixture.nativeElement.textContent).not.toContain('XP.Plugin.InstallApp')
  })

  it('opens the application detail route with the contributing plugin package', async () => {
    const { component, dialogRef, router } = await createComponent(
      createPlugin({
        name: '@xpert-ai/plugin-factory-operations',
        packageName: '@xpert-ai/plugin-factory-operations',
        contributions: [
          {
            type: 'app',
            name: 'factory-operations',
            displayName: 'Factory Operations'
          }
        ]
      }),
      []
    )
    const app = component.appContents()[0]

    component.handleAppAction(app)

    expect(dialogRef.close).toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'factory-operations'], {
      queryParams: { plugin: '@xpert-ai/plugin-factory-operations' }
    })
  })

  it('initializes the associated assistant template from an app without a real app component', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas'
          },
          {
            type: 'assistant-template',
            name: 'canvas-assistant',
            displayName: 'Canvas Assistant',
            metadata: {
              app: 'canvas'
            }
          }
        ]
      }),
      []
    )

    const app = component.appContents()[0]

    expect(component.appSetupAction(app).type).toBe('initialize-template')

    component.handleAppAction(app)

    expect(dialog.open).toHaveBeenCalledWith(
      XpertNewBlankComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialTemplateId: '@xpert-ai/plugin-salesclaw:canvas-assistant'
        })
      })
    )
  })

  it('falls back to the only assistant template when there is one app and one template', async () => {
    const { component } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas'
          },
          {
            type: 'assistant-template',
            name: 'canvas-assistant',
            displayName: 'Canvas Assistant'
          }
        ]
      }),
      []
    )

    expect(component.appTemplates(component.appContents()[0]).map((template) => template.name)).toEqual([
      'canvas-assistant'
    ])
  })

  it('requires template selection when an app has multiple associated assistant templates', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas'
          },
          {
            type: 'assistant-template',
            name: 'canvas-assistant',
            displayName: 'Canvas Assistant',
            metadata: {
              app: 'canvas'
            }
          },
          {
            type: 'assistant-template',
            name: 'canvas-reviewer',
            displayName: 'Canvas Reviewer',
            metadata: {
              app: 'canvas'
            }
          }
        ]
      }),
      []
    )

    const app = component.appContents()[0]

    expect(component.appSetupAction(app).type).toBe('select-template')

    component.handleAppAction(app)

    expect(component.selectedApp()).toBe(app)
    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('opens plugin resource initialization for app contributions backed by a real app component', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'browser-lab',
            displayName: 'Browser Lab'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.APP,
          componentKey: 'browser-lab',
          definitionHash: 'app-hash'
        }
      ]
    )

    const app = component.appContents()[0]
    const resource = component.resourceContribution(app)
    expect(resource?.componentType).toBe('app')
    expect(component.appSetupAction(app).type).toBe('install-app')

    if (!resource) {
      throw new Error('Expected app resource contribution')
    }
    component.handleAppAction(app)

    expect(dialog.open).toHaveBeenCalledWith(
      PluginResourcesComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialComponents: [
            {
              componentType: 'app',
              componentKey: 'browser-lab'
            }
          ],
          initialInstallMode: 'workspace'
        })
      })
    )
  })

  it('keeps app-owned tool declarations out of standalone resources without a native toolset component', async () => {
    const { component } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'tool',
            name: 'CanvasMiddleware',
            displayName: 'Canvas Agent Tools',
            metadata: {
              app: 'canvas'
            }
          }
        ]
      }),
      []
    )

    expect(component.marketplaceContents()).toHaveLength(1)
    expect(component.contents()).toHaveLength(0)
    expect(component.resourceContribution(component.marketplaceContents()[0])).toBeNull()
  })

  it('keeps standalone MCP declarations outside app capabilities while component definitions load', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'cut',
            displayName: 'Cut'
          },
          {
            type: 'mcp',
            name: 'cut',
            displayName: 'Cut MCP Capabilities',
            metadata: {
              protocol: 'native',
              provider: 'cut'
            }
          }
        ]
      }),
      []
    )

    const app = component.appContents()[0]

    expect(component.contents()).toEqual([])
    expect(component.mcpContents().map((content) => content.displayName)).toEqual(['Cut MCP Capabilities'])
    expect(component.appCapabilities(app)).toEqual([])
    expect(component.resourceContribution(component.mcpContents()[0])).toBeNull()
    expect(fixture.nativeElement.textContent).toContain('Cut MCP Capabilities')
    expect(
      Array.from(fixture.nativeElement.querySelectorAll<HTMLElement>('h3')).map((heading) =>
        heading.textContent?.trim()
      )
    ).toEqual(expect.arrayContaining(['Applications', 'MCP']))
    expect(fixture.nativeElement.querySelector('[data-testid="plugin-primary-sections"]').classList).not.toContain(
      'lg:grid-cols-2'
    )
  })

  it('uses a readable foreground color for MCP badges', async () => {
    const { component } = await createComponent(createPlugin(), [])
    expect(component.contentTypeBadgeClass('mcp')).toContain('text-text-primary')
    expect(component.contentTypeBadgeClass('mcp')).not.toContain('text-accent')
  })

  it('shows declared standalone MCP resources before the plugin is installed', async () => {
    const { component } = await createComponent(
      createPlugin({
        installed: false,
        contributions: [
          {
            type: 'mcp',
            name: 'cut',
            displayName: 'Cut MCP Capabilities'
          }
        ]
      }),
      []
    )

    const content = component.mcpContents()[0]

    expect(content.displayName).toBe('Cut MCP Capabilities')
    expect(component.resourceContribution(content)).toMatchObject({
      type: 'mcp',
      componentType: PLUGIN_COMPONENT_TYPE.TOOLSET
    })
  })

  it('renders native MCP management inline instead of opening another resource dialog', async () => {
    const { component, dialog, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'mcp',
            name: 'browser-lab-mcp',
            displayName: 'Browser Lab MCP'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.TOOLSET,
          componentKey: 'browser-lab-mcp',
          definitionHash: 'mcp-hash',
          config: { provider: 'browser_lab', toolCount: 3, runtimeDiscovered: true, nativeMcp: true },
          metadata: { runtimeDiscovered: true, nativeMcp: true }
        }
      ]
    )

    const resource = component.resourceContribution(component.mcpContents()[0])
    expect(resource?.componentType).toBe('toolset')
    expect(component.runtimeMcpComponent(component.mcpContents()[0])?.componentKey).toBe('browser-lab-mcp')
    expect(fixture.nativeElement.querySelector('[data-testid="inline-mcp-provider"]')).not.toBeNull()
    expect(fixture.nativeElement.textContent).not.toContain('Manage MCP')
    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('renders a runtime MCP provider without a marketplace contribution', async () => {
    const { component, fixture } = await createComponent(createPlugin({ contributions: [] }), [
      {
        componentType: PLUGIN_COMPONENT_TYPE.TOOLSET,
        componentKey: 'runtime-only-mcp',
        definitionHash: 'runtime-only-hash',
        config: {
          provider: 'runtime_only',
          name: 'Runtime-only MCP',
          description: 'Discovered from the active plugin provider registry.',
          toolCount: 4,
          runtimeDiscovered: true,
          nativeMcp: true
        },
        metadata: { runtimeDiscovered: true, nativeMcp: true }
      }
    ])

    expect(component.marketplaceContents()).toEqual([])
    expect(component.mcpContents()).toEqual([
      expect.objectContaining({
        type: 'mcp',
        name: 'runtime-only-mcp',
        displayName: 'Runtime-only MCP'
      })
    ])
    expect(component.runtimeMcpComponent(component.mcpContents()[0])?.componentKey).toBe('runtime-only-mcp')
    expect(fixture.nativeElement.textContent).toContain('Runtime-only MCP')
    expect(fixture.nativeElement.querySelector('[data-testid="inline-mcp-provider"]')).not.toBeNull()
  })

  it('renders multiple independently managed MCP Providers from one plugin', async () => {
    const provider = (
      componentKey: string,
      providerKey: string,
      name: string,
      toolCount: number
    ): IPluginComponentDefinition => ({
      componentType: PLUGIN_COMPONENT_TYPE.TOOLSET,
      componentKey,
      definitionHash: `${componentKey}-hash`,
      config: {
        provider: providerKey,
        name,
        toolCount,
        runtimeDiscovered: true,
        nativeMcp: true
      },
      metadata: { runtimeDiscovered: true, nativeMcp: true }
    })
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'mcp',
            name: 'factory-operations',
            displayName: 'Factory Recovery MCP Capabilities'
          },
          {
            type: 'mcp',
            name: 'factory-operations-insights',
            displayName: 'Factory Operations Insights MCP'
          }
        ]
      }),
      [
        provider('factory-operations', 'factory_ops', 'Factory Recovery MCP Capabilities', 7),
        provider('factory-operations-insights', 'factory_ops_insights', 'Factory Operations Insights MCP', 5)
      ]
    )

    expect(component.mcpContents().map((content) => content.name)).toEqual([
      'factory-operations',
      'factory-operations-insights'
    ])
    expect(fixture.nativeElement.querySelectorAll('[data-testid="inline-mcp-provider"]')).toHaveLength(2)
    expect(fixture.nativeElement.textContent).toContain('Factory Recovery MCP Capabilities')
    expect(fixture.nativeElement.textContent).toContain('Factory Operations Insights MCP')
  })

  it('folds view and middleware content into the selected app capabilities', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas'
          },
          {
            type: 'view',
            name: 'canvas-workbench',
            displayName: 'Canvas Workbench',
            metadata: {
              app: 'canvas'
            }
          },
          {
            type: 'middleware',
            name: 'CanvasMiddleware',
            displayName: 'Canvas Agent Tools',
            metadata: {
              app: 'canvas'
            }
          },
          {
            type: 'tool',
            name: 'CanvasMiddleware',
            displayName: 'Legacy Canvas Agent Tools',
            metadata: {
              app: 'canvas'
            }
          }
        ]
      }),
      []
    )

    const app = component.appContents()[0]
    const capabilities = component.appCapabilities(app)

    expect(component.contents()).toHaveLength(0)
    expect(component.appContents().map((content) => content.type)).toEqual(['app'])
    expect(capabilities.map((content) => content.type)).toEqual(['view', 'middleware'])
    expect(capabilities.map((content) => content.displayName)).toEqual(['Canvas Workbench', 'Canvas Agent Tools'])
    expect(fixture.nativeElement.textContent).toContain('Canvas Workbench')
    expect(fixture.nativeElement.textContent).toContain('Canvas Agent Tools')
    expect(fixture.nativeElement.textContent).not.toContain('Legacy Canvas Agent Tools')
  })

  it('does not render app operation groups in the detail view', async () => {
    const { fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'app',
            name: 'canvas',
            displayName: 'Canvas',
            operations: [
              {
                name: 'create-canvas-documents',
                displayName: 'Create Canvas documents',
                access: 'write'
              },
              {
                name: 'review-canvas-workbench',
                displayName: 'Review Canvas Workbench',
                access: 'read'
              }
            ]
          }
        ]
      }),
      []
    )

    const text = fixture.nativeElement.textContent

    expect(text).not.toContain('create-canvas-documents')
    expect(text).not.toContain('review-canvas-workbench')
  })

  it('opens plugin resource initialization in Xpert mode for hook contributions', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'hook',
            name: 'hooks',
            displayName: 'Browser Safety Hooks'
          }
        ]
      })
    )

    const resource = component.resourceContribution(component.contents()[0])
    expect(resource?.componentType).toBe('hook')

    if (!resource) {
      throw new Error('Expected resource contribution')
    }
    component.initializeResource(resource)

    expect(dialog.open).toHaveBeenCalledWith(
      PluginResourcesComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialComponents: [
            {
              componentType: 'hook',
              componentKey: 'hooks'
            }
          ],
          initialInstallMode: 'xpert'
        })
      })
    )
  })
})
