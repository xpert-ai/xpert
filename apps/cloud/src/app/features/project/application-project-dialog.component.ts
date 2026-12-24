import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { Component, computed, inject, signal } from '@angular/core'
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardCheckboxComponent,
  ZardFormImports,
  ZardIconComponent,
  ZardInputDirective
} from '@xpert-ai/headless-ui'

import { projectTeam, type ApplicationProjectTeam } from '../../../../../../libs/utils/application-project-team'

export type ApplicationProjectSelection = { name: string; xpertIds: string[] }

@Component({
  standalone: true,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    ZardCheckboxComponent,
    TranslateModule,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ...ZardFormImports,
    ...XpDialogFrameImports
  ],
  template: `
    <form
      class="w-md max-w-full"
      xpDialogLayout="standard"
      xpDialogPurpose="workflow"
      [formGroup]="form"
      (ngSubmit)="submit()"
    >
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
        @if (data.name) {
          <p class="break-words text-sm font-medium">{{ data.name }}</p>
        } @else {
          <z-form-field appearance="fill" class="w-full">
            <z-form-label [zRequired]="true">{{ 'XP.XProject.ProjectName' | translate }}</z-form-label>
            <input
              z-input
              formControlName="name"
              [placeholder]="'XP.XProject.ProjectName' | translate"
              maxlength="120"
            />
          </z-form-field>
        }
        @if (team().roles.length) {
          <fieldset class="mt-4 grid gap-2">
            <legend class="mb-2 text-sm font-medium">{{ 'XP.XProject.SelectByRole' | translate }}</legend>
            @for (role of team().roles; track role.key) {
              <z-checkbox
                [ngModel]="role.checked"
                [ngModelOptions]="standalone"
                [indeterminate]="role.mixed"
                [zDisabled]="role.disabled"
                (checkChange)="change(role.ids, $event)"
              >
                {{ role.title }}
                @if (!role.ids.length) {
                  <span class="text-muted-foreground">{{ 'XP.XProject.NoRoleExperts' | translate }}</span>
                }
              </z-checkbox>
            }
          </fieldset>
        }
        <fieldset class="mt-4 grid gap-2">
          <legend class="mb-2 w-full">
            <span class="flex items-center justify-between gap-2 text-sm font-medium">
              {{ 'XP.XProject.TeamExperts' | translate }} ({{ team().ids.length }})
              @if (hasChoice()) {
                <button type="button" z-button zType="ghost" (click)="toggleAll()">
                  {{ (allSelected() ? 'XP.XProject.ClearOptional' : 'XP.XProject.SelectAllExperts') | translate }}
                </button>
              }
            </span>
          </legend>
          @for (expert of team().assistants; track expert.id) {
            <z-checkbox
              [ngModel]="expert.checked"
              [ngModelOptions]="standalone"
              [zDisabled]="expert.locked"
              (checkChange)="change([expert.id], $event)"
            >
              {{ expert.name }}
              @if (expert.locked) {
                <span class="text-muted-foreground">
                  {{
                    (expert.id === data.entry ? 'XP.XProject.EntryExpert' : 'XP.XProject.RequiredExpert') | translate
                  }}
                </span>
              }
            </z-checkbox>
          }
        </fieldset>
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
  readonly dialog = inject<DialogRef<ApplicationProjectSelection>>(DialogRef)
  readonly data = inject<ApplicationProjectTeam & { entry: string; name?: string }>(DIALOG_DATA)
  readonly standalone = { standalone: true }
  readonly selected = signal<string[] | undefined>(undefined)
  readonly team = computed(() => projectTeam(this.data, this.data.entry, this.selected()))
  readonly hasChoice = computed(
    () => this.data.assistants.length > projectTeam(this.data, this.data.entry, []).ids.length
  )
  readonly allSelected = computed(() => this.team().ids.length === this.data.assistants.length)

  change(ids: string[], checked: boolean) {
    this.selected.set(this.team().change(ids, checked))
  }

  toggleAll() {
    this.change(
      this.data.assistants.map((item) => item.id),
      !this.allSelected()
    )
  }

  readonly name = new FormControl(this.data.name ?? '', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(120)]
  })
  readonly form = new FormGroup({ name: this.name })

  submit() {
    if (this.name.valid && this.team().ids.includes(this.data.entry))
      this.dialog.close({ name: this.name.value.trim(), xpertIds: this.team().ids })
  }
}
