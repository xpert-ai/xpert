import { DialogRef } from '@angular/cdk/dialog'
import { Component, inject } from '@angular/core'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardFormImports,
  ZardIconComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'

@Component({
  standalone: true,
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ...ZardFormImports,
    ...XpDialogFrameImports
  ],
  template: `
    <form xpDialogLayout="standard" xpDialogPurpose="workflow" [formGroup]="form" (ngSubmit)="submit()">
      <header xpDialogHeader>
        <h2 xpDialogHeading>{{ 'XP.XProject.NewProject' | translate }}</h2>
        <button
          z-button
          zType="ghost"
          xpDialogCloseButton
          zSize="icon"
          type="button"
          [attr.aria-label]="'XP.XProject.Close' | translate"
          (click)="dialog.close()"
        >
          <z-icon zType="huge-close" aria-hidden="true" />
        </button>
      </header>
      <div xpDialogBody>
        <z-form-field appearance="fill" class="w-full">
          <z-form-label [zRequired]="true">{{ 'XP.XProject.ProjectName' | translate }}</z-form-label>
          <input z-input formControlName="name" [placeholder]="'XP.XProject.ProjectName' | translate" maxlength="120" />
        </z-form-field>
      </div>
      <footer xpDialogFooter>
        <button z-button zType="outline" type="button" (click)="dialog.close()">
          {{ 'XP.XProject.Close' | translate }}
        </button>
        <button z-button zType="default" type="submit" [zDisabled]="name.invalid">
          {{ 'XP.XProject.CreateProject' | translate }}
        </button>
      </footer>
    </form>
  `
})
export class ApplicationProjectDialogComponent {
  readonly dialog = inject<DialogRef<string>>(DialogRef)
  readonly name = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(120)]
  })
  readonly form = new FormGroup({ name: this.name })

  submit() {
    if (this.name.valid) this.dialog.close(this.name.value.trim())
  }
}
