import { ZardIconComponent } from '../../../../components/icon'
import { Clipboard } from '@angular/cdk/clipboard'

import { Component, HostListener, inject, input, numberAttribute, signal } from '@angular/core'
import { effectAction } from '../../core'
import { timer } from 'rxjs'
import { switchMap, tap } from 'rxjs/operators'

@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-copy',
  templateUrl: 'copy.component.html',
  styleUrls: ['copy.component.scss']
})
export class XpCopyComponent {
  readonly #clipboard = inject(Clipboard)

  // Inputs
  readonly content = input<string | object>()
  readonly timer = input<number, number | string>(3000, {
    transform: numberAttribute
  })

  // States
  readonly copied = signal(false)

  @HostListener('click')
  copy = effectAction((origin$) =>
    origin$.pipe(
      tap(() => {
        const content = this.content()
        this.#clipboard.copy(typeof content === 'string' ? content : JSON.stringify(content))
        this.copied.set(true)
      }),
      switchMap(() => timer(this.timer())),
      tap(() => this.copied.set(false))
    )
  )
}
