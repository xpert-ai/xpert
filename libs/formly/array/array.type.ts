import { CdkDragDrop, moveItemInArray } from '@angular/cdk/drag-drop'
import { Component } from '@angular/core'
import { FormArray } from '@angular/forms'
import { FieldArrayType } from '@ngx-formly/core'

/**
 * @todo 使用 cdkDragList 后数组中使用 property-select 组件弹出窗口的移动会有问题，暂时禁用 array drag 排序
 */
@Component({
  selector: 'xp-formly-array',
  standalone: false,
  template: `
    @if (to.label) {
      <div class="xp-formly__title">
        <span [class.line-through]="deprecated" [zTooltip]="deprecated" zPosition="top">{{ to.label }}</span>

        @if (props?.help) {
          <a
            [href]="props.help"
            target="_blank"
            rel="noopener noreferrer"
            class="group text-xs font-light text-primary-400 hover:text-primary-600 hover:underline hover:font-normal"
          >
            {{ 'FORMLY.COMMON.Help' | translate: { Default: 'Help' } }}
            <z-icon
              zType="huge-external-link"
              class="inline-flex size-[1em] text-[length:inherit] inline-block group-hover:translate-x-1 transition-transform"
              aria-hidden="true"
            />
          </a>
        }
      </div>
    }
    <div
      class="xp-formly-cdk__drag-list flex flex-col justify-start items-stretch"
      [class.empty]="!field.fieldGroup?.length"
    >
      @if (!field.fieldGroup?.length) {
        <button z-button zType="ghost" type="button" (click)="add()">
          <div class="flex items-center">
            <z-icon zType="huge-add"></z-icon>{{ 'FORMLY.COMMON.ADD' | translate: { Default: 'Add' } }} {{ to.label }}
          </div>
        </button>
      }

      @for (field of field.fieldGroup; track field.name; let i = $index) {
        <div class="xp-formly__array-row relative" cdkDragBoundary=".xp-formly-cdk__drag-list" cdkDrag>
          <div class="text-sm flex justify-between items-center">
            @if (props.labelField) {
              <span>{{ model[i]?.[props.labelField] }}</span>
            }
          </div>

          @if (!to.hideDelete) {
            <button
              z-button
              zType="ghost"
              zSize="icon-xs"
              zShape="circle"
              class="xp-formly__remove text-text-destructive hover:bg-status-error-bg hover:text-text-destructive"
              (click)="remove(i)"
            >
              <z-icon zType="huge-close"></z-icon>
            </button>
          }
          <formly-field class="flex-1" cdkDropList [field]="field"></formly-field>
          <div class="xp-formly-cdk__drag-placeholder" *cdkDragPlaceholder></div>
        </div>
      }
    </div>

    @if (field.fieldGroup?.length) {
      <button z-button zType="ghost" type="button" class="w-full" (click)="add()">
        <div class="flex items-center">
          <z-icon zType="huge-add"></z-icon>
          <span>{{ 'FORMLY.COMMON.ADD' | translate: { Default: 'Add' } }} {{ to.label }}</span>
        </div>
      </button>
    }
  `,
  host: {
    class: 'xp-formly-array'
  },
  styleUrls: ['array.type.scss']
})
export class XpFormlyArrayComponent extends FieldArrayType {
  get deprecated() {
    return this.props?.deprecated
  }

  drop(event: CdkDragDrop<string[]>) {
    if (!Array.isArray(this.field.fieldGroup) || !Array.isArray(this.field.model)) {
      throw new Error(`fieldGroup or model is not an array`)
    }
    moveItemInArray(this.field.fieldGroup, event.previousIndex, event.currentIndex)
    this.field.fieldGroup.forEach((fieldGroup, i) => (fieldGroup.key = `${i}`))
    // done: 在某些情况下下面两行会造成重复操作的问题 ??
    moveItemInArray(this.field.model, event.previousIndex, event.currentIndex)
    moveItemInArray((this.field.formControl as FormArray).controls, event.previousIndex, event.currentIndex)
    this.field.formControl.setValue(this.field.model.map((value) => value ?? {}))
  }
}
