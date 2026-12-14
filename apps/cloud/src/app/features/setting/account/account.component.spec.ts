import { DOCUMENT } from '@angular/common'
import { Clipboard } from '@angular/cdk/clipboard'
import { TestBed } from '@angular/core/testing'
import { ReferralService } from '@cloud/app/@core/state'
import { TranslateService } from '@ngx-translate/core'
import { AIPermissionsEnum, UserType } from '@xpert-ai/contracts'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { BehaviorSubject, of } from 'rxjs'
import { Store, ToastrService } from '../../../@core'
import { XpAccountComponent } from './account.component'

jest.mock('@cloud/app/@core/state', () => ({
  ReferralService: class ReferralService {}
}))

jest.mock('../../../@core', () => ({
  Store: class Store {},
  ToastrService: class ToastrService {},
  routeAnimations: []
}))

jest.mock('../../../@shared/mcp/inspector/my-authorizations.component', () => ({
  MyMcpAuthorizationsComponent: class MyMcpAuthorizationsComponent {}
}))

jest.mock('../../../@shared/pipes', () => ({
  UserPipe: class UserPipe {}
}))

jest.mock('../../../@shared/user', () => ({
  UserAvatarEditorComponent: class UserAvatarEditorComponent {}
}))

describe('XpAccountComponent template', () => {
  it('only offers personal MCP authorizations to chat users in an active organization', () => {
    const organizationId = new BehaviorSubject<string | null>(null)
    const user = new BehaviorSubject({ id: 'member', type: UserType.USER })
    const permissions = new BehaviorSubject([AIPermissionsEnum.CHAT_VIEW])
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: {
            selectOrganizationId: () => organizationId,
            user$: user,
            userRolePermissions$: permissions,
            featureContextHydrated$: of(true),
            hasPermission: (permission: AIPermissionsEnum) => permissions.value.includes(permission),
            hasFeatureEnabled: () => false
          }
        },
        { provide: ReferralService, useValue: {} },
        { provide: Clipboard, useValue: {} },
        { provide: ZardAlertDialogService, useValue: {} },
        { provide: TranslateService, useValue: {} },
        { provide: ToastrService, useValue: {} }
      ]
    })
    const account = TestBed.runInInjectionContext(() => new XpAccountComponent())
    expect(account.canUseMcp()).toBe(false)
    organizationId.next('org')
    expect(account.canUseMcp()).toBe(true)
    organizationId.next(null)
    expect(account.canUseMcp()).toBe(false)
    organizationId.next('other')
    expect(account.canUseMcp()).toBe(true)
    permissions.next([])
    expect(account.canUseMcp()).toBe(false)
    user.next({ id: 'bot', type: UserType.COMMUNICATION })
    permissions.next([AIPermissionsEnum.CHAT_VIEW])
    expect(account.canUseMcp()).toBe(false)
  })

  it('keeps invitation actions in a separate section after the personal information form', () => {
    const template = readFileSync(join(__dirname, 'account.component.html'), 'utf8')
    const copyActionIndex = template.indexOf('data-referral-copy')
    const regenerateActionIndex = template.indexOf('data-referral-regenerate')
    const routerOutletIndex = template.indexOf('<router-outlet')

    expect(routerOutletIndex).toBeGreaterThan(-1)
    expect(copyActionIndex).toBeGreaterThan(routerOutletIndex)
    expect(regenerateActionIndex).toBeGreaterThan(copyActionIndex)
    expect(template).toContain("o.activatedRoute.snapshot.routeConfig?.path === 'profile'")
    expect(template).toContain('canUseReferral() && referralCode()')
    expect(template).toMatch(/data-referral-copy[\s\S]*?class="pointer-coarse:min-h-\[44px\]"/)
    expect(template).toMatch(/data-referral-regenerate[\s\S]*?class="pointer-coarse:min-h-\[44px\]"/)
    expect(template).not.toContain("['configuration']")
  })

  it('copies the loaded invitation code', async () => {
    const copy = jest.fn().mockReturnValue(true)
    const setTimeout = jest.fn()
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Clipboard,
          useValue: { copy }
        },
        {
          provide: Store,
          useValue: {
            selectOrganizationId: () => of(null),
            user$: of(null),
            userRolePermissions$: of([]),
            featureContextHydrated$: of(true),
            featureContextHydrated: true,
            hasFeatureEnabled: jest.fn(() => false),
            hasPermission: jest.fn(() => false)
          }
        },
        {
          provide: ReferralService,
          useValue: {
            getMyCode: jest.fn()
          }
        },
        {
          provide: ZardAlertDialogService,
          useValue: {
            confirm: jest.fn(() => of(false))
          }
        },
        {
          provide: TranslateService,
          useValue: {
            instant: jest.fn((key: string) => key)
          }
        },
        {
          provide: ToastrService,
          useValue: {
            success: jest.fn(),
            error: jest.fn()
          }
        },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              navigator: {},
              setTimeout
            }
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new XpAccountComponent())
    component.referralCode.set('ABC234DEFG')

    await component.copyReferralCode()

    expect(copy).toHaveBeenCalledWith('ABC234DEFG')
    expect(component.referralCodeCopied()).toBe(true)
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), 1500)
  })

  it('replaces the invitation code only after destructive confirmation', async () => {
    const regenerateMyCode = jest.fn().mockResolvedValue({ code: 'XYZ234DEFG' })
    const confirm = jest.fn(() => of(true))
    const toastr = {
      success: jest.fn(),
      error: jest.fn()
    }
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: {
            selectOrganizationId: () => of(null),
            user$: of(null),
            userRolePermissions$: of([]),
            featureContextHydrated$: of(true),
            featureContextHydrated: true,
            hasFeatureEnabled: jest.fn(() => false),
            hasPermission: jest.fn(() => false)
          }
        },
        {
          provide: ReferralService,
          useValue: {
            getMyCode: jest.fn(),
            regenerateMyCode
          }
        },
        {
          provide: ZardAlertDialogService,
          useValue: {
            confirm
          }
        },
        {
          provide: TranslateService,
          useValue: {
            instant: jest.fn((key: string) => key)
          }
        },
        {
          provide: ToastrService,
          useValue: toastr
        },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: null
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new XpAccountComponent())
    component.referralCode.set('ABC234DEFG')

    await component.regenerateReferralCode()

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ destructive: true }))
    expect(regenerateMyCode).toHaveBeenCalledTimes(1)
    expect(component.referralCode()).toBe('XYZ234DEFG')
    expect(toastr.success).toHaveBeenCalledWith(
      'XP.Referral.RegenerateSuccess',
      expect.objectContaining({ Default: 'Invitation code regenerated.' })
    )
  })

  it('keeps the current code when regeneration confirmation is cancelled', async () => {
    const regenerateMyCode = jest.fn()
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Store,
          useValue: {
            selectOrganizationId: () => of(null),
            user$: of(null),
            userRolePermissions$: of([]),
            featureContextHydrated$: of(true),
            featureContextHydrated: true,
            hasFeatureEnabled: jest.fn(() => false),
            hasPermission: jest.fn(() => false)
          }
        },
        {
          provide: ReferralService,
          useValue: {
            getMyCode: jest.fn(),
            regenerateMyCode
          }
        },
        {
          provide: ZardAlertDialogService,
          useValue: {
            confirm: jest.fn(() => of(false))
          }
        },
        {
          provide: TranslateService,
          useValue: {
            instant: jest.fn((key: string) => key)
          }
        },
        {
          provide: ToastrService,
          useValue: {
            success: jest.fn(),
            error: jest.fn()
          }
        },
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: null
          }
        }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new XpAccountComponent())
    component.referralCode.set('ABC234DEFG')

    await component.regenerateReferralCode()

    expect(regenerateMyCode).not.toHaveBeenCalled()
    expect(component.referralCode()).toBe('ABC234DEFG')
  })
})
