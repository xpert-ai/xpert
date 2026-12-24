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
import { TPluginMarketplaceContribution, TPluginWithDownloads } from '../types'
import { PluginResourcesComponent } from '../resources/resources.component'
import { PluginMarketplaceDetailComponent } from './marketplace-detail.component'
import { PluginMarketplaceSkillDetailDialogComponent } from './marketplace-skill-detail-dialog.component'
import { PluginSkillTrialLauncherService } from './plugin-skill-trial-launcher.service'

describe('PluginMarketplaceDetailComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllMocks()
  })

  it('identifies assistant template contributions', async () => {
    const { component } = await createComponent(createPlugin())
    const content = component.contents()[0]

    expect(component.isAssistantTemplate(content)).toBe(true)
    expect(component.contentTypeIcon(content.type)).toBe('huge-bot')
  })

  it('styles content type badges by contribution type', async () => {
    const { fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research Skill'
          }
        ]
      })
    )

    const badges = Array.from(fixture.nativeElement.querySelectorAll<HTMLElement>('z-badge'))

    expect(badges.some((badge) => badge.className.includes('bg-state-success-hover/20'))).toBe(true)
  })

  it('renders declared resource contents before the plugin is installed', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        installed: false,
        contributions: [
          {
            type: 'skill',
            name: 'product-design',
            displayName: 'Product Design'
          }
        ]
      }),
      []
    )

    expect(component.contents().map((content) => content.name)).toEqual(['product-design'])
    expect(component.resourceContribution(component.contents()[0])?.componentType).toBe(PLUGIN_COMPONENT_TYPE.SKILL)
    expect(fixture.nativeElement.textContent).toContain('Product Design')
    expect(fixture.nativeElement.textContent).not.toContain('No assistant templates or installable resources')
  })

  it('shows a bundled skill without marketplace contents and opens its details and workspace installer', async () => {
    const skill = {
      componentType: PLUGIN_COMPONENT_TYPE.SKILL,
      componentKey: 'workspace-script-dataset',
      definitionHash: 'script-hash'
    }
    const { component, fixture, dialog } = await createComponent(createPlugin({ contributions: [] }), [skill])

    expect(component.contents().map((content) => content.name)).toEqual([skill.componentKey])
    expect(fixture.nativeElement.textContent).not.toContain('No assistant templates or installable resources')
    const row = fixture.debugElement.query(By.css('[role="button"]'))
    expect(row.nativeElement.textContent).toContain(skill.componentKey)
    row.nativeElement.click()
    expect(dialog.open).toHaveBeenCalledWith(
      PluginMarketplaceSkillDetailDialogComponent,
      expect.objectContaining({ data: expect.objectContaining({ component: skill }) })
    )

    dialog.open.mockClear()
    row.query(By.css('button')).nativeElement.click()
    expect(dialog.open).toHaveBeenCalledTimes(1)
    expect(dialog.open).toHaveBeenCalledWith(
      PluginResourcesComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialComponents: [{ componentType: 'skill', componentKey: skill.componentKey }],
          initialInstallMode: 'workspace'
        })
      })
    )
  })

  it('keeps declared skill metadata and adds only missing skills from a partially documented bundle', async () => {
    const declared: TPluginMarketplaceContribution = {
      type: 'skill',
      name: 'browser-research',
      displayName: 'Browser Research',
      description: 'Research websites'
    }
    const { component } = await createComponent(
      createPlugin({ contributions: [declared, { type: 'assistant-template', name: 'writer' }] }),
      [
        ...defaultComponents,
        { componentType: PLUGIN_COMPONENT_TYPE.SKILL, componentKey: 'writer', definitionHash: 'writer' }
      ]
    )

    expect(component.contents()).toEqual([
      declared,
      { type: 'assistant-template', name: 'writer' },
      expect.objectContaining({ type: 'skill', name: 'writer' })
    ])
  })

  it('renders artifact namespace when provided by marketplace metadata', async () => {
    const { fixture } = await createComponent(
      createPlugin({
        artifactNamespace: 'office_editor'
      })
    )

    expect(fixture.nativeElement.textContent).toContain('Artifact namespace')
    expect(fixture.nativeElement.textContent).toContain('office_editor')
  })

  it('renders localized plugin, template, and app metadata', async () => {
    const { fixture } = await createComponent(
      createPlugin({
        displayName: {
          en_US: 'BOM Document Intake',
          zh_Hans: 'BOM 文档接入'
        },
        description: {
          en_US: 'Parse and review BOM documents.',
          zh_Hans: '解析并复核 BOM 文档。'
        },
        contributions: [
          {
            type: 'assistant-template',
            name: 'bom-contract-assistant',
            displayName: {
              en_US: 'BOM Contract Intake Assistant Template',
              zh_Hans: 'BOM 合同接入助手模板'
            },
            description: {
              en_US: 'Parse BOM contracts.',
              zh_Hans: '解析 BOM 合同。'
            }
          },
          {
            type: 'app',
            name: 'bom-document-intake',
            displayName: {
              en_US: 'BOM Document Intake App',
              zh_Hans: 'BOM 文档接入应用'
            },
            description: {
              en_US: 'Review BOM changes.',
              zh_Hans: '复核 BOM 变更。'
            }
          }
        ]
      })
    )

    const textContent = fixture.nativeElement.textContent
    expect(textContent).toContain('BOM 文档接入')
    expect(textContent).toContain('解析并复核 BOM 文档。')
    expect(textContent).toContain('BOM 合同接入助手模板')
    expect(textContent).toContain('解析 BOM 合同。')
    expect(textContent).toContain('BOM 文档接入应用')
    expect(textContent).toContain('复核 BOM 变更。')
    expect(textContent).not.toContain('Parse and review BOM documents.')
  })

  it('hides setup actions in read-only detail mode', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research'
          },
          {
            type: 'assistant-template',
            name: 'salesclaw-business-assistant',
            displayName: 'SalesClaw Business Assistant Template'
          },
          {
            type: 'app',
            name: 'salesclaw',
            displayName: 'SalesClaw'
          }
        ]
      }),
      defaultComponents,
      {
        showActions: false
      }
    )

    expect(component.showActions).toBe(false)
    expect(fixture.nativeElement.querySelectorAll('button')).toHaveLength(1)
  })

  it('does not initialize assistant templates before the plugin is installed', async () => {
    const { component, dialog } = await createComponent(createPlugin({ installed: false }))

    component.initializeAssistantTemplate(component.contents()[0])

    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('opens the Xpert wizard with the resolved namespaced template id', async () => {
    const { component, dialog, dialogRef, router } = await createComponent(createPlugin())

    component.initializeAssistantTemplate(component.contents()[0])

    expect(dialog.open).toHaveBeenCalledWith(
      XpertNewBlankComponent,
      expect.objectContaining({
        disableClose: true,
        data: expect.objectContaining({
          allowedModes: [XpertTypeEnum.Agent],
          allowWorkspaceSelection: true,
          completionMode: 'create',
          initialStartMode: 'template',
          initialTemplateId: '@xpert-ai/plugin-salesclaw:salesclaw-business-assistant',
          lockStartMode: true,
          lockType: true,
          type: XpertTypeEnum.Agent
        })
      })
    )
    expect(dialogRef.close).toHaveBeenCalled()
    expect(router.navigate).toHaveBeenCalledWith(['/xpert/x/', 'xpert-1'])
  })

  it('uses metadata.templateId when provided', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'assistant-template',
            name: 'ignored-template-key',
            metadata: {
              templateId: '@acme/plugin-crm:crm-business-assistant'
            }
          }
        ]
      })
    )

    component.initializeAssistantTemplate(component.contents()[0])

    expect(dialog.open).toHaveBeenCalledWith(
      XpertNewBlankComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialTemplateId: '@acme/plugin-crm:crm-business-assistant'
        })
      })
    )
  })

  it('opens plugin resource initialization for skill contributions', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research Skill'
          }
        ]
      })
    )

    const resource = component.resourceContribution(component.contents()[0])
    expect(resource?.componentType).toBe('skill')

    if (!resource) {
      throw new Error('Expected resource contribution')
    }
    component.initializeResource(resource)

    expect(dialog.open).toHaveBeenCalledWith(
      PluginResourcesComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          plugin: expect.objectContaining({
            name: '@xpert-ai/plugin-salesclaw',
            loadStatus: 'loaded'
          }),
          initialComponents: [
            {
              componentType: 'skill',
              componentKey: 'browser-research'
            }
          ],
          initialInstallMode: 'workspace'
        })
      })
    )
  })

  it('opens the skill detail dialog for skill contributions', async () => {
    const { component, dialog } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research Skill'
          }
        ]
      })
    )

    const content = component.contents()[0]
    const resource = component.resourceContribution(content)
    if (!resource) {
      throw new Error('Expected skill resource contribution')
    }

    component.openSkillDetail(resource, content)

    expect(dialog.open).toHaveBeenCalledWith(
      PluginMarketplaceSkillDetailDialogComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          content,
          resource,
          component: expect.objectContaining({
            componentType: 'skill',
            componentKey: 'browser-research'
          })
        })
      })
    )
  })

  it('opens skill details from the item row while keeping the skill action button as install', async () => {
    const { dialog, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research Skill'
          }
        ]
      })
    )

    const skillRow = fixture.debugElement
      .queryAll(By.css('[role="button"]'))
      .find((element) => element.nativeElement.textContent?.includes('Browser Research Skill'))
    expect(skillRow).toBeTruthy()

    skillRow?.nativeElement.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    fixture.detectChanges()

    expect(dialog.open).toHaveBeenCalledWith(
      PluginMarketplaceSkillDetailDialogComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          content: expect.objectContaining({
            type: 'skill',
            name: 'browser-research'
          })
        })
      })
    )

    dialog.open.mockClear()
    const installButton = fixture.debugElement
      .queryAll(By.css('button'))
      .find((button) => button.nativeElement.textContent?.includes('Install'))
    expect(installButton).toBeTruthy()

    installButton?.nativeElement.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    fixture.detectChanges()

    expect(dialog.open).toHaveBeenCalledWith(
      PluginResourcesComponent,
      expect.objectContaining({
        data: expect.objectContaining({
          initialComponents: [
            {
              componentType: 'skill',
              componentKey: 'browser-research'
            }
          ],
          initialInstallMode: 'workspace'
        })
      })
    )
    expect(dialog.open).not.toHaveBeenCalledWith(PluginMarketplaceSkillDetailDialogComponent, expect.anything())
  })

  it('closes the plugin detail dialog when skill trial starts', async () => {
    const { component, dialog, dialogRef } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'browser-research',
            displayName: 'Browser Research Skill'
          }
        ]
      })
    )
    dialog.open.mockReturnValueOnce({
      closed: of({ action: 'trial-started' })
    })

    const content = component.contents()[0]
    const resource = component.resourceContribution(content)
    if (!resource) {
      throw new Error('Expected skill resource contribution')
    }

    component.openSkillDetail(resource, content)

    expect(dialogRef.close).toHaveBeenCalled()
  })

  it('renders up to three executable trial shortcuts and launches Bosi with the prompt', async () => {
    const { component, dialogRef, fixture, trialLauncher } = await createComponent(
      createPlugin({
        icon: {
          type: 'font',
          value: 'ri-file-text-line'
        },
        screenshots: ['/assets/images/plugins/documents-trial.png'],
        contributions: [
          {
            type: 'skill',
            name: 'documents',
            displayName: 'Documents',
            icon: {
              type: 'font',
              value: 'ri-file-text-line'
            }
          }
        ],
        trialShortcuts: [
          {
            id: 'memo',
            label: 'Draft a project memo',
            prompt: 'Draft a project memo as a document',
            skillKey: 'documents'
          },
          {
            id: 'outline',
            label: 'Create from outline',
            prompt: 'Create a document from this outline',
            skillKey: 'documents'
          },
          {
            id: 'plan',
            label: 'Polish a plan',
            prompt: 'Write a polished doc for this plan',
            skillKey: 'documents'
          },
          {
            id: 'ignored',
            label: 'Ignored',
            prompt: 'This prompt should not be rendered',
            skillKey: 'documents'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.SKILL,
          componentKey: 'documents',
          definitionHash: 'skill-hash'
        }
      ]
    )

    const shortcuts = component.trialShortcuts()
    expect(shortcuts).toHaveLength(3)
    expect(shortcuts.map((shortcut) => shortcut.id)).toEqual(['memo', 'outline', 'plan'])

    const shortcutButtons = fixture.debugElement.queryAll(By.css('.plugin-trial-card button'))
    expect(shortcutButtons).toHaveLength(3)
    expect(fixture.nativeElement.textContent).toContain('Draft a project memo')
    expect(fixture.nativeElement.textContent).not.toContain('Ignored')

    shortcutButtons[0].nativeElement.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    fixture.detectChanges()

    expect(trialLauncher.tryInBosi).toHaveBeenCalledWith({
      plugin: expect.objectContaining({
        name: '@xpert-ai/plugin-salesclaw'
      }),
      resource: expect.objectContaining({
        name: 'documents',
        componentType: PLUGIN_COMPONENT_TYPE.SKILL
      }),
      label: 'Documents',
      prompt: 'Draft a project memo as a document'
    })
    expect(dialogRef.close).toHaveBeenCalledWith({ action: 'trial-started' })
  })

  it('shows a declared trial card background without fake shortcut buttons when no shortcut can run', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        screenshots: ['/assets/images/plugins/documents-trial.png'],
        contributions: [
          {
            type: 'skill',
            name: 'documents',
            displayName: 'Documents'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.SKILL,
          componentKey: 'documents',
          definitionHash: 'skill-hash'
        }
      ]
    )

    expect(component.trialShortcuts()).toEqual([])
    expect(component.trialCardBackgroundImage()).toBe('url("/assets/images/plugins/documents-trial.png")')
    expect(fixture.debugElement.query(By.css('.plugin-trial-card'))).not.toBeNull()
    expect(fixture.debugElement.queryAll(By.css('.plugin-trial-card button'))).toHaveLength(0)
  })

  it('does not render the trial card when the plugin does not declare a background image', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        contributions: [
          {
            type: 'skill',
            name: 'documents',
            displayName: 'Documents'
          }
        ],
        trialShortcuts: [
          {
            id: 'memo',
            label: 'Draft a project memo',
            prompt: 'Draft a project memo as a document',
            skillKey: 'documents'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.SKILL,
          componentKey: 'documents',
          definitionHash: 'skill-hash'
        }
      ]
    )

    expect(component.trialCardBackgroundImage()).toBeNull()
    expect(component.trialShortcuts().map((shortcut) => shortcut.id)).toEqual(['memo'])
    expect(fixture.debugElement.query(By.css('.plugin-trial-card'))).toBeNull()
    expect(fixture.nativeElement.textContent).not.toContain('Draft a project memo')
  })

  it('filters ambiguous prompt-only shortcuts when a plugin exposes multiple skills', async () => {
    const { component, fixture } = await createComponent(
      createPlugin({
        screenshots: ['/assets/images/plugins/writer-trial.png'],
        contributions: [
          {
            type: 'skill',
            name: 'writer',
            displayName: 'Writer'
          },
          {
            type: 'skill',
            name: 'reviewer',
            displayName: 'Reviewer'
          }
        ],
        trialShortcuts: [
          {
            id: 'ambiguous',
            label: 'Ambiguous prompt',
            prompt: 'Use whichever skill fits'
          },
          {
            id: 'writer',
            label: 'Draft with Writer',
            prompt: 'Draft a memo',
            skillKey: 'writer'
          }
        ]
      }),
      [
        {
          componentType: PLUGIN_COMPONENT_TYPE.SKILL,
          componentKey: 'writer',
          definitionHash: 'writer-hash'
        },
        {
          componentType: PLUGIN_COMPONENT_TYPE.SKILL,
          componentKey: 'reviewer',
          definitionHash: 'reviewer-hash'
        }
      ]
    )

    expect(component.trialShortcuts().map((shortcut) => shortcut.id)).toEqual(['writer'])
    expect(fixture.nativeElement.textContent).toContain('Draft with Writer')
    expect(fixture.nativeElement.textContent).not.toContain('Ambiguous prompt')
  })
})
