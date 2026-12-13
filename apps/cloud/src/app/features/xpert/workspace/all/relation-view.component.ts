import { Dialog } from '@angular/cdk/dialog'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  TemplateRef
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { FFlowModule } from '@foblex/flow'
import {
  XpDialogFrameImports,
  XpI18nPipe,
  ZardButtonComponent,
  ZardIconComponent,
  ZardSegmentedComponent
} from '@xpert-ai/headless-ui'
import { EmojiAvatarComponent } from '../../../../@shared/avatar'
import { sections, workspaceText } from '../workspace-labels'
import { keyOf, WorkspaceResource } from './resources'

@Component({
  selector: 'xp-resource-graph',
  imports: [FFlowModule, ZardIconComponent, ZardButtonComponent, EmojiAvatarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full overflow-auto' },
  template: `
    <f-flow
      class="block min-w-[280px] [&_f-connection_circle]:hidden [&_.f-connection-path]:stroke-current [&_.f-connection-path]:stroke-[1.5] [&_circle]:fill-border"
      [style.height.px]="height()"
    >
      <f-background><f-circle-pattern /></f-background>
      <f-canvas>
        @for (node of nodes(); track node.key) {
          <f-connection
            fType="bezier"
            [fOutputId]="node.above ? 'top' : 'bottom'"
            [fInputId]="node.key"
            [fReassignDisabled]="true"
            [class]="node.color"
          />
        }
        @for (node of nodes(); track node.key) {
          <button
            type="button"
            z-button
            zType="outline"
            fNode
            [fNodeId]="node.key"
            [fNodePosition]="node.position"
            class="relative h-11 justify-start gap-2 px-2.5"
            [style.width.px]="nodeWidth()"
            [title]="node.row.name"
            (click)="choose.emit(node.row)"
          >
            <span
              fNodeInput
              [fInputId]="node.key"
              [fInputConnectableSide]="node.above ? 'bottom' : 'top'"
              class="absolute left-1/2"
              [class]="node.above ? 'bottom-0' : 'top-0'"
            ></span>
            <z-icon [zType]="sections[node.row.section].icon" zSize="xl" class="size-5 shrink-0" [class]="node.color" />
            <span class="truncate">{{ node.row.name }}</span>
          </button>
        }
        <div
          fNode
          fNodeId="assistant"
          [fNodePosition]="center()"
          class="flex h-14 items-center gap-2 rounded-lg border border-input bg-background px-3 font-semibold shadow-sm"
          [style.width.px]="centerWidth()"
          [title]="row().name"
        >
          <span
            fNodeOutput
            fOutputId="top"
            fOutputConnectableSide="top"
            [fOutputMultiple]="true"
            class="absolute left-1/2 top-0"
          ></span>
          @if (row().avatar) {
            <emoji-avatar small [avatar]="row().avatar" class="shrink-0 overflow-hidden rounded-md" />
          } @else {
            <z-icon zType="huge-bot" class="size-5 shrink-0" />
          }
          <span class="truncate">{{ row().name }}</span>
          <span
            fNodeOutput
            fOutputId="bottom"
            fOutputConnectableSide="bottom"
            [fOutputMultiple]="true"
            class="absolute left-1/2 bottom-0"
          ></span>
        </div>
      </f-canvas>
    </f-flow>
  `
})
export class ResourceGraphComponent {
  readonly sections = sections
  readonly row = input.required<WorkspaceResource>()
  readonly links = input.required<WorkspaceResource[]>()
  readonly choose = output<WorkspaceResource>()
  readonly width = signal(340)
  readonly nodeWidth = computed(() => Math.min(174, this.width() / 2 - 20))
  readonly centerWidth = computed(() => Math.min(205, this.width() - 80))
  readonly height = computed(() => 346 + Math.max(0, Math.ceil(this.links().length / 4) - 1) * 124)
  readonly center = computed(() => ({ x: (this.width() - this.centerWidth()) / 2, y: this.height() / 2 - 24 }))
  readonly nodes = computed(() =>
    this.links().map((row, i) => {
      const above = i % 4 < 2
      const lastSingle = i % 2 === 0 && i === this.links().length - 1
      const x = lastSingle
        ? (this.width() - this.nodeWidth()) / 2
        : i % 2 === 0
          ? 12
          : this.width() - 12 - this.nodeWidth()
      const dy = 100 + Math.floor(i / 4) * 62
      return {
        row,
        key: keyOf(row),
        above,
        position: { x, y: this.height() / 2 - 20 + (above ? -dy : dy) },
        color: ['text-info', 'text-text-warning', 'text-chart-3', 'text-text-success'][i % 4]
      }
    })
  )
  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement
    const observer = new ResizeObserver(([entry]) => this.width.set(Math.max(280, entry.contentRect.width)))
    observer.observe(host)
    inject(DestroyRef).onDestroy(() => observer.disconnect())
  }
}

@Component({
  selector: 'xp-resource-relations',
  imports: [
    FormsModule,
    ...XpDialogFrameImports,
    XpI18nPipe,
    ZardSegmentedComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ResourceGraphComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h3 class="text-base font-semibold">{{ copy.related | i18n }}</h3>
      <z-segmented
        [zAriaLabel]="copy.related | i18n"
        [ngModel]="view()"
        (ngModelChange)="view.set($event)"
        [zOptions]="[
          { value: 'list', label: copy.list | i18n },
          { value: 'graph', label: copy.graph | i18n }
        ]"
      />
    </div>
    <div role="tabpanel" [id]="view() + '-panel'" [attr.aria-labelledby]="view() + '-tab'">
      @if (!links().length) {
        <p class="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          {{ copy.noLinks | i18n }}
        </p>
      } @else if (view() === 'graph') {
        <div class="relative overflow-hidden rounded-lg border border-border">
          <button
            z-button
            zType="outline"
            zSize="icon-sm"
            class="absolute top-2 right-2 z-10"
            [attr.aria-label]="copy.expand | i18n"
            (click)="expand(graph)"
          >
            <z-icon zType="huge-expand" />
          </button>
          <xp-resource-graph [row]="row()" [links]="links()" (choose)="choose.emit($event)" />
        </div>
      } @else {
        @for (item of links(); track keyOf(item)) {
          <button z-button zType="ghost" class="w-full justify-start" (click)="choose.emit(item)">
            <z-icon [zType]="sections[item.section].icon" /><span class="truncate">{{ item.name }}</span>
            <span class="ml-auto text-xs text-muted-foreground">{{ sections[item.section].label | i18n }}</span>
          </button>
        }
      }
    </div>
    <ng-template #graph let-dialog="dialogRef">
      <section xpDialogLayout="wide" class="max-h-[85dvh] w-[min(90vw,800px)]">
        <header xpDialogHeader>
          <h2 xpDialogHeading class="truncate">{{ row().name }} · {{ copy.related | i18n }}</h2>
          <button
            z-button
            zType="ghost"
            zSize="icon"
            xpDialogCloseButton
            [attr.aria-label]="copy.collapse | i18n"
            (click)="dialog.close()"
          >
            <z-icon zType="huge-close" />
          </button>
        </header>
        <div xpDialogBody>
          <xp-resource-graph [row]="row()" [links]="links()" (choose)="dialog.close(); choose.emit($event)" />
        </div>
      </section>
    </ng-template>
  `
})
export class RelationViewComponent {
  readonly copy = workspaceText
  readonly sections = sections
  readonly keyOf = keyOf
  readonly row = input.required<WorkspaceResource>()
  readonly links = input.required<WorkspaceResource[]>()
  readonly choose = output<WorkspaceResource>()
  readonly view = signal('graph')
  readonly #dialog = inject(Dialog)
  readonly #destroy = inject(DestroyRef)
  expand(graph: TemplateRef<unknown>) {
    const ref = this.#dialog.open(graph, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)'
    })
    const unregister = this.#destroy.onDestroy(() => ref.close())
    ref.closed.subscribe(() => unregister())
  }
}
