import { Component, inject, signal } from '@angular/core'
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { ZardButtonComponent, ZardFormImports, ZardInputDirective } from '@xpert-ai/headless-ui'
import { ActivatedRoute, Router } from '@angular/router'
import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { matchWithValidator } from '@cloud/app/auth'
import { ITenant, Store } from '@cloud/app/@core/state'
import { XpCommonModule } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { OnboardingHeaderComponent } from '@cloud/app/@shared/onboarding/onboarding-header.component'
import {
  AuthStrategy,
  BonusTypeEnum,
  CopilotServerService,
  CurrenciesEnum,
  DEFAULT_TENANT,
  DefaultValueDateTypeEnum,
  IOrganization,
  TenantService,
  ToastrService,
  getErrorMessage,
  injectHelpWebsite,
  injectLanguage
} from '../../@core'

@Component({
  standalone: true,
  selector: 'xp-tenant-details',
  templateUrl: './tenant-details.component.html',
  styleUrls: ['./tenant-details.component.scss'],
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    OnboardingHeaderComponent,
    ...ZardFormImports,
    ZardInputDirective,
    XpCommonModule,
    ZardButtonComponent
  ]
})
export class TenantDetailsComponent {
  readonly #store = inject(Store)
  private readonly tenantService = inject(TenantService)
  readonly #copilotServer = inject(CopilotServerService)
  private readonly authStrategy = inject(AuthStrategy)
  private readonly _formBuilder = inject(FormBuilder)
  private readonly router = inject(Router)
  private readonly route = inject(ActivatedRoute)
  private readonly toastrService = inject(ToastrService)
  readonly currentLanguage = injectLanguage()
  readonly helpWebsite = injectHelpWebsite()

  readonly password = this._formBuilder.control('', [Validators.required, Validators.minLength(8)])
  userFormGroup: FormGroup = this._formBuilder.group({
    firstName: [''],
    lastName: [''],
    email: ['', [Validators.required, Validators.email]],
    organizationName: ['', [Validators.required]],
    password: this.password,
    confirmPassword: ['', [Validators.required, Validators.minLength(8), matchWithValidator(this.password)]]
  })

  readonly loading = signal(false)
  readonly tenantCompleted = signal(false)

  minlengthError() {
    return this.userFormGroup.get('password').getError('minlength')
  }

  mustMatchError() {
    return this.userFormGroup.get('confirmPassword').getError('mismatch')
  }

  async onboard() {
    this.loading.set(true)
    let tenant: ITenant
    try {
      tenant = await this.tenantService.onboard({
        name: DEFAULT_TENANT,
        superAdmin: {
          firstName: this.userFormGroup.get('firstName').value,
          lastName: this.userFormGroup.get('lastName').value,
          email: this.userFormGroup.get('email').value,
          hash: this.userFormGroup.get('password').value,
          preferredLanguage: this.currentLanguage()
        },
        defaultOrganization: {
          name: this.userFormGroup.get('organizationName').value,
          preferredLanguage: this.currentLanguage(),
          invitesAllowed: true,
          currency: CurrenciesEnum.USD,
          profile_link: '',
          imageUrl: '',
          isDefault: true,
          client_focus: '',
          defaultValueDateType: DefaultValueDateTypeEnum.TODAY,
          bonusType: BonusTypeEnum.PROFIT_BASED_BONUS,
          tenant: null
        }
      })

      this.tenantCompleted.set(true)

      // this.defaultOrganization.set(tenant.organizations[0])
    } catch (error) {
      console.error(error)
      this.loading.set(false)
      this.toastrService.error(getErrorMessage(error))
      return
    }

    try {
      await this.afterOnboard(tenant.organizations[0])
    } catch (error) {
      console.error(error)
      this.toastrService.error(getErrorMessage(error))
      this.loading.set(false)
      const returnUrl = this.router
        .createUrlTree(['/onboarding/models'], { queryParams: this.resumeParams() })
        .toString()
      await this.router.navigate(['/auth/login'], { queryParams: { returnUrl } })
      return
    }

    this.loading.set(false)
    await this.router.navigate(['/onboarding/models'], { queryParams: this.resumeParams() })
  }

  async afterOnboard(organization: IOrganization) {
    const login = await firstValueFrom(
      this.authStrategy.login({
        email: this.userFormGroup.get('email').value,
        password: this.userFormGroup.get('password').value
      })
    )

    if (!login.isSuccess()) throw new Error(login.getErrors().join(', '))
    this.#store.setOrganizationScope(organization)
    this.#copilotServer.refresh()
  }
  private resumeParams() {
    const returnUrl = applicationSetupTarget(this.route.snapshot.queryParamMap.get('returnUrl'))
    return returnUrl ? { returnUrl } : {}
  }
}
