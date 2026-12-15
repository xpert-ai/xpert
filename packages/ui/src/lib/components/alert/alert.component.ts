import { ChangeDetectionStrategy, Component, computed, input, TemplateRef, ViewEncapsulation } from '@angular/core'

import { NgIcon, provideIcons } from '@ng-icons/core'
import { lucideCircleAlert } from '@ng-icons/lucide'
import type { ClassValue } from 'clsx'
import { ZardIconComponent } from '../icon'

import { ZardStringTemplateOutletDirective } from '../../core/directives/string-template-outlet/string-template-outlet.directive'
import { mergeClasses } from '../../utils/merge-classes'

import {
  alertDescriptionVariants,
  alertIconVariants,
  alertTitleVariants,
  alertVariants,
  type ZardAlertTypeVariants
} from './alert.variants'

@Component({
  selector: 'z-alert, [z-alert]',
  imports: [NgIcon, ZardIconComponent, ZardStringTemplateOutletDirective],
  template: `
    @if (zIcon() || zType() === 'destructive') {
      <span [class]="iconClasses()" data-slot="alert-icon">
        <ng-container *zStringTemplateOutlet="zIcon()">
          @if (iconName(); as customIcon) {
            @if (customIcon.startsWith('huge-')) {
              <z-icon [zType]="customIcon" class="size-4" />
            } @else {
              <ng-icon [name]="customIcon" class="size-4!" />
            }
          } @else {
            <z-icon zType="huge-alert" class="size-4" />
          }
        </ng-container>
      </span>
    }

    <div class="flex-1">
      @if (zTitle()) {
        <div [class]="titleClasses()" data-slot="alert-title">
          <ng-container *zStringTemplateOutlet="zTitle()">{{ zTitle() }}</ng-container>
        </div>
      }

      @if (zDescription()) {
        <div [class]="descriptionClasses()" data-slot="alert-description">
          <ng-container *zStringTemplateOutlet="zDescription()">{{ zDescription() }}</ng-container>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  viewProviders: [provideIcons({ lucideCircleAlert })],
  host: {
    role: 'alert',
    '[class]': 'classes()',
    '[attr.data-slot]': '"alert"'
  },
  exportAs: 'zAlert'
})
export class ZardAlertComponent {
  readonly class = input<ClassValue>('')
  readonly zTitle = input<string | TemplateRef<void>>('')
  readonly zDescription = input<string | TemplateRef<void>>('')
  readonly zIcon = input<TemplateRef<void> | string>()
  readonly zType = input<ZardAlertTypeVariants>('default')

  protected readonly classes = computed(() => mergeClasses(alertVariants({ zType: this.zType() }), this.class()))

  protected readonly iconClasses = computed(() => alertIconVariants())

  protected readonly titleClasses = computed(() => alertTitleVariants())

  protected readonly descriptionClasses = computed(() => alertDescriptionVariants({ zType: this.zType() }))

  protected readonly iconName = computed((): string | undefined => {
    const customIcon = this.zIcon()
    if (customIcon && !(customIcon instanceof TemplateRef)) {
      return customIcon
    }

    return undefined
  })
}
