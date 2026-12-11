jest.mock('@cloud/app/@core', () => {
  return {
    getErrorMessage: jest.fn((error: unknown) =>
      error instanceof Error ? error.message : typeof error === 'string' ? error : 'Unknown error'
    ),
    injectToastr: jest.fn(() => ({
      error: jest.fn()
    }))
  }
})

jest.mock('../../../xpert/xpert/blank/blank.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xpert-new-blank',
    template: ''
  })
  class XpertNewBlankComponent {}

  return { XpertNewBlankComponent }
})

jest.mock('../resources/resources.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-plugin-resources',
    template: ''
  })
  class PluginResourcesComponent {}

  return { PluginResourcesComponent }
})

jest.mock('./marketplace-mcp-provider.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-plugin-marketplace-mcp-provider',
    template: '<div data-testid="inline-mcp-provider"></div>'
  })
  class PluginMarketplaceMcpProviderComponent {
    @Input() pluginName?: string
    @Input() component?: unknown
    @Input() showActions?: boolean
    @Input() reload?: () => void
  }

  return { PluginMarketplaceMcpProviderComponent }
})

jest.mock('./marketplace-skill-detail-dialog.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-plugin-marketplace-skill-detail-dialog',
    template: ''
  })
  class PluginMarketplaceSkillDetailDialogComponent {}

  return { PluginMarketplaceSkillDetailDialogComponent }
})

jest.mock('@cloud/app/@shared/avatar/icon/icon.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-icon',
    template: ''
  })
  class IconComponent {
    @Input() icon?: unknown
    @Input() size?: string | number
  }

  return { IconComponent }
})

jest.mock('@cloud/app/@core/state', () => {
  const { inject } = jest.requireActual('@angular/core')

  class PluginAPIService {}
  const PLUGIN_COMPONENT_TYPE = {
    APP: 'app',
    HOOK: 'hook',
    MCP_SERVER: 'mcp_server',
    TOOLSET: 'toolset',
    SKILL: 'skill'
  }

  return {
    PLUGIN_COMPONENT_TYPE,
    PluginAPIService,
    injectPluginAPI: () => inject(PluginAPIService)
  }
})

jest.mock('@xpert-ai/headless-ui', () => {
  const { Component, Directive, Input, Pipe, signal } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'z-badge',
    template: '<ng-content />'
  })
  class ZardBadgeComponent {
    @Input() zType?: string
  }

  @Directive({
    standalone: true,
    selector: '[z-button]'
  })
  class ZardButtonComponent {
    @Input() zType?: string
    @Input() zSize?: string
    @Input() zShape?: string
    @Input() zDisabled?: boolean
  }

  @Component({
    standalone: true,
    selector: 'xp-spin',
    template: ''
  })
  class XpSpinComponent {
    @Input() small?: boolean
  }

  @Pipe({
    name: 'i18n',
    standalone: true
  })
  class XpI18nPipe {
    transform(value: unknown): string {
      if (typeof value === 'string') {
        return value
      }
      if (value && typeof value === 'object') {
        return (
          readI18nProperty(value, 'zh_Hans') ?? readI18nProperty(value, 'en_US') ?? readI18nProperty(value, 'en') ?? ''
        )
      }
      return ''
    }
  }

  function myRxResource<TRequest, TValue>(config: {
    request: () => TRequest | null
    loader: (options: { request: TRequest }) => { subscribe: (observer: { next: (value: TValue) => void }) => void }
  }) {
    const value = signal<TValue | undefined>(undefined)
    const request = config.request()
    if (request) {
      config.loader({ request }).subscribe({
        next: (result: TValue) => value.set(result)
      })
    }
    return {
      value,
      status: signal('idle'),
      error: signal(null),
      reload: jest.fn()
    }
  }

  function readI18nProperty(value: object, key: string) {
    const property = Reflect.get(value, key)
    return typeof property === 'string' ? property : null
  }

  return {
    ZardIconComponent: jest.requireActual('@xpert-ai/headless-ui').ZardIconComponent,
    myRxResource,
    XpI18nPipe,
    XpSpinComponent,
    ZardBadgeComponent,
    ZardButtonComponent,
    XpDialogFrameImports: jest.requireActual('@xpert-ai/headless-ui').XpDialogFrameImports,
    XpDialogActionGroupDirective: jest.requireActual('@xpert-ai/headless-ui').XpDialogActionGroupDirective
  }
})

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

class TestMissingTranslationHandler implements MissingTranslationHandler {
  handle(params: MissingTranslationHandlerParams) {
    const interpolateParams = params.interpolateParams
    if (interpolateParams && typeof interpolateParams === 'object') {
      const defaultValue = Reflect.get(interpolateParams, 'Default')
      if (typeof defaultValue === 'string') {
        return defaultValue
      }
    }
    return params.key
  }
}

export function createPlugin(overrides: Partial<TPluginWithDownloads> = {}): TPluginWithDownloads {
  return {
    name: '@xpert-ai/plugin-salesclaw',
    packageName: '@xpert-ai/plugin-salesclaw',
    displayName: 'SalesClaw',
    description: 'SalesClaw plugin',
    version: '0.0.1',
    category: 'middleware',
    icon: {
      type: 'font',
      value: 'ri-puzzle-2-line'
    },
    author: {
      name: 'XpertAI',
      url: ''
    },
    installed: true,
    contributions: [
      {
        type: 'assistant-template',
        name: 'salesclaw-business-assistant',
        displayName: 'SalesClaw Business Assistant Template'
      }
    ],
    ...overrides
  } as TPluginWithDownloads
}

export const defaultComponents: IPluginComponentDefinition[] = [
  {
    componentType: PLUGIN_COMPONENT_TYPE.SKILL,
    componentKey: 'browser-research',
    definitionHash: 'skill-hash'
  },
  {
    componentType: PLUGIN_COMPONENT_TYPE.HOOK,
    componentKey: 'hooks',
    definitionHash: 'hook-hash'
  }
]

export async function createComponent(
  plugin: TPluginWithDownloads,
  components: IPluginComponentDefinition[] = defaultComponents,
  data?: { showActions?: boolean }
) {
  const dialogRef = {
    close: jest.fn()
  }
  const dialog = {
    open: jest.fn(() => ({
      closed: of({
        xpert: {
          id: 'xpert-1'
        },
        status: 'created'
      })
    }))
  }
  const router = {
    navigate: jest.fn()
  }
  const pluginAPI = {
    getPluginComponents: jest.fn(() => of({ items: components }))
  }
  const trialLauncher = {
    openInstallDialog: jest.fn(() => Promise.resolve(null)),
    tryInClawXpert: jest.fn(() => Promise.resolve(true))
  }

  await TestBed.configureTestingModule({
    imports: [
      TranslateModule.forRoot({
        loader: {
          provide: TranslateLoader,
          useClass: TranslateFakeLoader
        },
        missingTranslationHandler: {
          provide: MissingTranslationHandler,
          useClass: TestMissingTranslationHandler
        }
      }),
      PluginMarketplaceDetailComponent
    ],
    providers: [
      {
        provide: DIALOG_DATA,
        useValue: { plugin, ...data }
      },
      {
        provide: DialogRef,
        useValue: dialogRef
      },
      {
        provide: Dialog,
        useValue: dialog
      },
      {
        provide: Router,
        useValue: router
      },
      {
        provide: PluginAPIService,
        useValue: pluginAPI
      },
      {
        provide: PluginSkillTrialLauncherService,
        useValue: trialLauncher
      }
    ]
  }).compileComponents()

  const fixture = TestBed.createComponent(PluginMarketplaceDetailComponent)
  fixture.detectChanges()
  await fixture.whenStable()
  fixture.detectChanges()
  await fixture.whenStable()

  return {
    component: fixture.componentInstance,
    dialog,
    dialogRef,
    fixture,
    pluginAPI,
    router,
    trialLauncher
  } satisfies {
    component: PluginMarketplaceDetailComponent
    dialog: typeof dialog
    dialogRef: typeof dialogRef
    fixture: ComponentFixture<PluginMarketplaceDetailComponent>
    pluginAPI: typeof pluginAPI
    router: typeof router
    trialLauncher: typeof trialLauncher
  }
}
