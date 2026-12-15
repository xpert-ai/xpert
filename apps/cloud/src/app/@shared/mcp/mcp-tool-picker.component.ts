import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import type { IXpertTool } from '@xpert-ai/contracts'
import { ZardCheckboxComponent, ZardInputDirective } from '@xpert-ai/headless-ui'

@Component({
  selector: 'xp-mcp-tool-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslateModule, ZardCheckboxComponent, ZardInputDirective],
  template: `
    <div class="space-y-2">
      @if (tools().length > 6) {
        <input
          z-input
          type="search"
          [placeholder]="'XP.MCP.SearchTools' | translate"
          [attr.aria-label]="'XP.MCP.SearchTools' | translate"
          [(ngModel)]="search"
        />
      }
      <p class="text-xs text-muted-foreground" aria-live="polite">
        {{ 'XP.MCP.ToolSelection' | translate: { count: selection().length, total: tools().length } }}
      </p>
      <div class="max-h-64 divide-y divide-border overflow-y-auto overscroll-contain">
        @for (tool of visible(); track tool.name) {
          <div class="py-2">
            <z-checkbox
              [disabled]="disabled()"
              [ngModel]="selection().includes(tool.name)"
              (ngModelChange)="toggle(tool.name, $event)"
            >
              <span class="break-all font-medium">{{ tool.name }}</span>
            </z-checkbox>
            @if (tool.description) {
              <p class="mt-1 line-clamp-2 break-words pl-6 text-xs text-muted-foreground" [title]="tool.description">
                {{ tool.description }}
              </p>
            }
          </div>
        } @empty {
          <p class="py-2 text-sm text-muted-foreground">{{ 'XP.MCP.NoMatchingTools' | translate }}</p>
        }
      </div>
    </div>
  `
})
export class McpToolPickerComponent {
  readonly tools = input.required<IXpertTool[]>()
  readonly disabled = input(false)
  readonly selection = model.required<string[]>()
  readonly search = signal('')
  readonly visible = computed(() => {
    const text = this.search().trim().toLowerCase()
    return this.tools().filter(
      (tool) => !text || [tool.name, tool.description].some((s) => s?.toLowerCase().includes(text))
    )
  })

  toggle(name: string, checked: boolean) {
    if (this.disabled()) return
    this.selection.update((items) => (checked ? [...new Set([...items, name])] : items.filter((item) => item !== name)))
  }
}
