// Keep the real feature services without loading the unrelated auth module through the barrel.
jest.mock('../../../@core/services', () => ({
  ...jest.requireActual('../../../@core/services/feature/feature.service'),
  ...jest.requireActual('../../../@core/services/feature/feature-store.service'),
  ...jest.requireActual('../../../@core/services/store.service')
}))

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { ActivatedRoute } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import {
  AiFeatureEnum,
  FeatureEnum,
  IFeature,
  IFeatureOrganization,
  LanguagesEnum,
  RequestScopeLevel
} from '@xpert-ai/contracts'
import { resolveLegacyIcon, ZARD_ICONS, ZardTooltipDirective } from '@xpert-ai/headless-ui'
import { BehaviorSubject, EMPTY, NEVER, of, Subject } from 'rxjs'
import { FeatureService, Store } from '../../../@core/services'
import { FeatureToggleComponent } from './feature-toggle.component'

import {
  childFeature,
  parentFeature,
  xpertLeafFeature,
  legacyTopLevelXpertFeature,
  xpertClawxpertFeature,
  xpertFeatureGroup,
  homeFeature,
  organizationFeature,
  smtpFeature,
  rolePermissionFeature,
  integrationFeature,
  referralFeature,
  membershipPlanFeature,
  membershipPurchaseFeature,
  customChildFeature,
  customParentFeature,
  tenantFeatureOrganization,
  childTenantFeatureOrganization,
  MockFeatureService,
  MockStore
} from './feature-toggle.test-fixtures'

describe('FeatureToggleComponent', () => {
  it('shows tenant and dual-scope feature toggles in tenant feature management', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: false } },
            data: of({ isOrganization: false })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()

    const groupIds = fixture.componentInstance
      .visibleFeatureGroups([
        rolePermissionFeature,
        integrationFeature,
        referralFeature,
        membershipPlanFeature,
        membershipPurchaseFeature,
        parentFeature
      ])
      .map((group) => group.id)

    expect(groupIds).toContain(FeatureEnum.FEATURE_ROLES_PERMISSION)
    expect(groupIds).toContain(FeatureEnum.FEATURE_REFERRAL)
    expect(groupIds).toContain(FeatureEnum.FEATURE_INTEGRATION)
    expect(groupIds).toContain(AiFeatureEnum.FEATURE_MEMBERSHIP_PLAN)
    expect(groupIds).toContain(AiFeatureEnum.FEATURE_MEMBERSHIP_PURCHASE)
    expect(groupIds).toContain(AiFeatureEnum.FEATURE_XPERT)
    expect(
      fixture.componentInstance
        .summaryCards([rolePermissionFeature, integrationFeature, parentFeature])
        .find((summary) => summary.id === 'groups')?.value
    ).toBe(3)
  })

  it('shows organization and dual-scope feature toggles in organization feature management', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()

    const groupIds = fixture.componentInstance
      .visibleFeatureGroups([
        rolePermissionFeature,
        integrationFeature,
        referralFeature,
        membershipPlanFeature,
        membershipPurchaseFeature,
        parentFeature
      ])
      .map((group) => group.id)

    expect(groupIds).toContain(FeatureEnum.FEATURE_INTEGRATION)
    expect(groupIds).toContain(AiFeatureEnum.FEATURE_MEMBERSHIP_PLAN)
    expect(groupIds).toContain(AiFeatureEnum.FEATURE_XPERT)
    expect(groupIds).not.toContain(FeatureEnum.FEATURE_ROLES_PERMISSION)
    expect(groupIds).not.toContain(AiFeatureEnum.FEATURE_MEMBERSHIP_PURCHASE)
  })

  it('renders feature toggles with z-checkbox and uses indeterminate state for partial groups', async () => {
    const featureService = {
      getParentFeatures: jest.fn(() => of({ items: [xpertFeatureGroup], total: 1 })),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const store = new MockStore(
      [],
      [
        {
          id: 'tenant-xpert',
          featureId: xpertLeafFeature.id,
          feature: xpertLeafFeature,
          isEnabled: true
        },
        {
          id: 'tenant-bosi',
          featureId: xpertClawxpertFeature.id,
          feature: xpertClawxpertFeature,
          isEnabled: false
        }
      ]
    )
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()

    const element = fixture.nativeElement as HTMLElement
    const groupCheckbox = element.querySelector('[data-feature-parent-checkbox][data-feature-code="GROUP_XPERT"]')

    expect(element.querySelector('z-switch')).toBeNull()
    expect(groupCheckbox).not.toBeNull()
    expect(groupCheckbox?.getAttribute('data-indeterminate')).toBe('')
    expect(element.querySelector('[data-feature-parent-status="partial"]')).not.toBeNull()
    expect(element.querySelectorAll('[data-feature-checkbox]').length).toBe(2)
  })

  it('restores the clicked checkbox when feature toggle confirmation is cancelled', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)
    const component = fixture.componentInstance
    const checkboxControl = {
      writeValue: jest.fn(),
      setIndeterminateState: jest.fn()
    }

    fixture.detectChanges()
    jest.spyOn(component, 'confirm').mockReturnValue(EMPTY)

    component.featureChanged(true, organizationFeature, checkboxControl)

    expect(checkboxControl.writeValue).toHaveBeenCalledWith(false)
    expect(checkboxControl.setIndeterminateState).toHaveBeenCalledWith(false)
  })

  it('emits a disable request when unchecking an enabled child feature checkbox', async () => {
    const featureService = {
      getParentFeatures: jest.fn(() => of({ items: [xpertFeatureGroup], total: 1 })),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureToggle: jest.fn(() => NEVER),
      featuresToggle: jest.fn(() => NEVER),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const store = new MockStore(
      [],
      [
        {
          id: 'tenant-xpert',
          featureId: xpertLeafFeature.id,
          feature: xpertLeafFeature,
          isEnabled: true
        },
        {
          id: 'tenant-bosi',
          featureId: xpertClawxpertFeature.id,
          feature: xpertClawxpertFeature,
          isEnabled: true
        }
      ]
    )
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)
    const component = fixture.componentInstance

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    jest.spyOn(component, 'confirm').mockImplementation((_info, execution) => execution ?? of(true))

    const checkboxInput = fixture.nativeElement.querySelector(
      '[data-feature-checkbox][data-feature-code="FEATURE_XPERT"] input'
    ) as HTMLInputElement
    expect(checkboxInput.checked).toBe(true)

    checkboxInput.click()
    fixture.detectChanges()

    expect(featureService.featureToggle).toHaveBeenCalledWith(
      expect.objectContaining({
        featureId: xpertLeafFeature.id,
        isEnabled: false,
        organizationId: 'org-1'
      })
    )
    expect(featureService.featuresToggle).not.toHaveBeenCalled()
  })

  it('uses feature ids before feature codes when legacy duplicate feature codes exist', async () => {
    const featureService = {
      getParentFeatures: jest.fn(() => of({ items: [xpertFeatureGroup], total: 1 })),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureToggle: jest.fn(() => NEVER),
      featuresToggle: jest.fn(() => NEVER),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const store = new MockStore(
      [],
      [
        {
          id: 'tenant-legacy-xpert',
          featureId: legacyTopLevelXpertFeature.id,
          feature: legacyTopLevelXpertFeature,
          isEnabled: true
        },
        {
          id: 'tenant-xpert',
          featureId: xpertLeafFeature.id,
          feature: xpertLeafFeature,
          isEnabled: false
        },
        {
          id: 'tenant-bosi',
          featureId: xpertClawxpertFeature.id,
          feature: xpertClawxpertFeature,
          isEnabled: false
        }
      ]
    )
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.componentInstance.enabledFeature(xpertLeafFeature)).toBe(false)
    expect(fixture.nativeElement.querySelector('[data-feature-parent-status="disabled"]')).not.toBeNull()
  })

  it('keeps the clicked child feature checkbox unchecked while disable confirmation is pending', async () => {
    const featureService = {
      getParentFeatures: jest.fn(() => of({ items: [xpertFeatureGroup], total: 1 })),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureToggle: jest.fn(() => of(true)),
      featuresToggle: jest.fn(() => of([true])),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const store = new MockStore(
      [],
      [
        {
          id: 'tenant-xpert',
          featureId: xpertLeafFeature.id,
          feature: xpertLeafFeature,
          isEnabled: true
        },
        {
          id: 'tenant-bosi',
          featureId: xpertClawxpertFeature.id,
          feature: xpertClawxpertFeature,
          isEnabled: true
        }
      ]
    )
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)
    const component = fixture.componentInstance

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    jest.spyOn(component, 'confirm').mockReturnValue(NEVER)

    const checkboxInput = fixture.nativeElement.querySelector(
      '[data-feature-checkbox][data-feature-code="FEATURE_XPERT"] input'
    ) as HTMLInputElement
    expect(checkboxInput.checked).toBe(true)

    checkboxInput.click()
    fixture.detectChanges()

    expect(checkboxInput.checked).toBe(false)
  })

  it('disables child feature toggles when unchecking a partially enabled feature group checkbox', async () => {
    const featureService = {
      getParentFeatures: jest.fn(() => of({ items: [xpertFeatureGroup], total: 1 })),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureToggle: jest.fn(() => NEVER),
      featuresToggle: jest.fn(() => NEVER),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const store = new MockStore(
      [],
      [
        {
          id: 'tenant-xpert',
          featureId: xpertLeafFeature.id,
          feature: xpertLeafFeature,
          isEnabled: true
        },
        {
          id: 'tenant-bosi',
          featureId: xpertClawxpertFeature.id,
          feature: xpertClawxpertFeature,
          isEnabled: false
        }
      ]
    )
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)
    const component = fixture.componentInstance

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    jest.spyOn(component, 'confirm').mockImplementation((_info, execution) => execution ?? of(true))

    const groupCheckboxInput = fixture.nativeElement.querySelector(
      '[data-feature-parent-checkbox][data-feature-code="GROUP_XPERT"] input'
    ) as HTMLInputElement
    expect(groupCheckboxInput.indeterminate).toBe(true)

    groupCheckboxInput.click()
    fixture.detectChanges()

    expect(featureService.featuresToggle).toHaveBeenCalledWith([
      expect.objectContaining({
        featureId: xpertLeafFeature.id,
        isEnabled: false,
        organizationId: 'org-1'
      }),
      expect.objectContaining({
        featureId: xpertClawxpertFeature.id,
        isEnabled: false,
        organizationId: 'org-1'
      })
    ])
  })

  it('updates child feature toggles only when disabling a feature group', async () => {
    const featureService = new MockFeatureService()
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()
    fixture.componentInstance.emitFeatureToggle({ feature: parentFeature, isEnabled: false })

    expect(featureService.featureToggle).toHaveBeenCalledWith(
      expect.objectContaining({
        featureId: childFeature.id,
        isEnabled: false,
        organizationId: 'org-1'
      })
    )
    expect(featureService.featuresToggle).not.toHaveBeenCalled()
  })

  it('updates child feature toggles only when enabling a feature group', async () => {
    const featureService = new MockFeatureService()
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()
    fixture.componentInstance.emitFeatureToggle({ feature: parentFeature, isEnabled: true })

    expect(featureService.featureToggle).toHaveBeenCalledWith(
      expect.objectContaining({
        featureId: childFeature.id,
        isEnabled: true,
        organizationId: 'org-1'
      })
    )
    expect(featureService.featuresToggle).not.toHaveBeenCalled()
  })

  it('ships translations for the Bosi feature toggle description', () => {
    const locales = [
      ['en', 'Show the Bosi entry in the chat sidebar.'],
      ['zh-Hans', '在聊天左侧边栏中显示 Bosi 入口。'],
      ['zh-Hant', '在聊天左側邊欄中顯示 Bosi 入口。'],
      ['zh-CN', '在聊天左侧边栏中显示 Bosi 入口。']
    ]

    locales.forEach(([locale, expected]) => {
      const messages = JSON.parse(readFileSync(join(__dirname, '../../../../assets/i18n', `${locale}.json`), 'utf8'))
      const features = messages.XP?.Feature?.Features ?? messages.Feature?.Features

      expect(features[AiFeatureEnum.FEATURE_XPERT_BOSI].Description).toBe(expected)
    })
  })

  it('ships translations for the agent marketplace feature toggle description', () => {
    const locales = [
      ['en', 'Show the agent marketplace and access approval entry points.'],
      ['en-US', 'Show the agent marketplace and access approval entry points.'],
      ['zh-Hans', '显示智能体广场及访问审批入口。'],
      ['zh-Hant', '顯示智能體廣場及訪問審批入口。'],
      ['zh-CN', '显示智能体广场及访问审批入口。']
    ]

    locales.forEach(([locale, expected]) => {
      const messages = JSON.parse(readFileSync(join(__dirname, '../../../../assets/i18n', `${locale}.json`), 'utf8'))
      const features = messages.XP?.Feature?.Features ?? messages.Feature?.Features

      expect(features[AiFeatureEnum.FEATURE_XPERT_MARKETPLACE].Description).toBe(expected)
    })
  })

  it('ships membership purchase feature translations for every supported locale', () => {
    const locales = [
      ['en', 'Membership Purchase', 'Enable membership plan and personal point purchases.'],
      ['en-US', 'Membership Purchase', 'Enable membership plan and personal point purchases.'],
      ['zh-CN', '会员购买', '启用会员套餐和个人积分购买。'],
      ['zh-Hans', '会员购买', '启用会员套餐和个人积分购买。'],
      ['zh-Hant', '會員購買', '啟用會員套餐和個人積分購買。']
    ]

    locales.forEach(([locale, expectedName, expectedDescription]) => {
      const messages = JSON.parse(readFileSync(join(__dirname, '../../../../assets/i18n', `${locale}.json`), 'utf8'))
      const feature = messages.XP?.Feature?.Features?.[AiFeatureEnum.FEATURE_MEMBERSHIP_PURCHASE]

      expect(feature?.Name).toBe(expectedName)
      expect(feature?.Description).toBe(expectedDescription)
    })
  })

  it('ships management overview translations for every supported locale', () => {
    const locales = ['en', 'en-US', 'zh-CN', 'zh-Hans', 'zh-Hant']

    locales.forEach((locale) => {
      const messages = JSON.parse(readFileSync(join(__dirname, '../../../../assets/i18n', `${locale}.json`), 'utf8'))
      const featureMessages = messages.XP?.Feature

      expect(featureMessages?.Enabled).toBeTruthy()
      expect(featureMessages?.Disabled).toBeTruthy()
      expect(featureMessages?.AllEnabled).toBeTruthy()
      expect(featureMessages?.PartiallyEnabled).toBeTruthy()
      expect(featureMessages?.AllDisabled).toBeTruthy()
      expect(featureMessages?.Groups?.Organization).toBeTruthy()
      expect(featureMessages?.Features?.GROUP_XPERT?.Name).toBeTruthy()
      expect(featureMessages?.Filters?.AllStatus).toBeTruthy()
      expect(featureMessages?.Summary?.Enabled).toBeTruthy()
      expect(featureMessages?.Summary?.Groups).toBeTruthy()
      expect(featureMessages?.Summary?.Items).toBeTruthy()
      expect(featureMessages?.EmptyTitle).toBeTruthy()
    })
  })

  it('initializes the real feature toggle view without recursive refreshes', async () => {
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    expect(() => {
      fixture.detectChanges()
    }).not.toThrow()
  })

  it('does not rewrite unchanged organization feature state during initialization', async () => {
    const store = new MockStore()
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()

    expect(store.featureOrganizationSetCount).toBe(0)
  })

  it('treats missing organization feature state as an empty list during initialization', async () => {
    const store = new MockStore(undefined)
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useClass: MockFeatureService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    expect(() => {
      fixture.detectChanges()
    }).not.toThrow()
    expect(store.featureOrganizationSetCount).toBe(0)
  })

  it('keeps loading while parent features are loading', async () => {
    const parentFeatures$ = new Subject<{ items: IFeature[]; total: number }>()
    const featureService = {
      getParentFeatures: jest.fn(() => parentFeatures$.asObservable()),
      getFeatureOrganizations: jest.fn(() => of({ items: [], total: 0 })),
      featureDefinitionsRefreshed$: new Subject<void>().asObservable()
    }
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()

    expect(fixture.componentInstance.loading()).toBe(true)

    parentFeatures$.next({ items: [parentFeature], total: 1 })
    parentFeatures$.complete()
    fixture.detectChanges()

    expect(fixture.componentInstance.loading()).toBe(false)
  })

  it('reloads parent features when feature definitions are refreshed', async () => {
    const featureService = new MockFeatureService()
    const fixture = await TestBed.configureTestingModule({
      imports: [FeatureToggleComponent, TranslateModule.forRoot()],
      providers: [
        {
          provide: FeatureService,
          useValue: featureService
        },
        {
          provide: Store,
          useClass: MockStore
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { data: { isOrganization: true } },
            data: of({ isOrganization: true })
          }
        }
      ]
    }).createComponent(FeatureToggleComponent)

    fixture.detectChanges()
    featureService.notifyFeatureDefinitionsRefreshed()
    fixture.detectChanges()

    expect(featureService.parentFeaturesRequestCount).toBe(2)
  })
})
