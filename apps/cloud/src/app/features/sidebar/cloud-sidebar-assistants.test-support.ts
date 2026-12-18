import { Component, Directive, EventEmitter, Input, Output } from '@angular/core'

@Component({ selector: 'z-icon', template: '' })
class ZardIconComponent {
  @Input() zType?: string
  @Input() zStrokeWidth?: number
}

@Directive({ selector: '[z-button]' })
class ZardButtonComponent {
  @Input() zType?: string
  @Input() zSize?: string
  @Input() zDisabled?: boolean
  @Input() zLoading?: boolean
}

@Directive({ selector: '[zTooltip]' })
class ZTooltipDirective {
  @Input() zTooltip?: string
  @Input() zPosition?: string
  @Input() zDisabled?: boolean
}

@Component({ selector: 'xp-sidebar-groups', template: '<span data-inline-groups></span>' })
class GroupsStub {
  @Input() query = ''
}

export const groups = { CloudSidebarGroupsComponent: GroupsStub }

@Component({ selector: 'z-search-input', template: '<input [value]="value" (input)="onInput($event)" />' })
class SearchInputStub {
  onInput(event: Event) {
    if (event.target instanceof HTMLInputElement) this.valueChange.emit(event.target.value)
  }
  @Input() value = ''
  @Input() placeholder = ''
  @Input() clearLabel = ''
  @Input('aria-label') ariaLabel = ''
  @Output() valueChange = new EventEmitter<string>()
}

const { ZardPopoverComponent, ZardPopoverDirective } = jest.requireActual('@xpert-ai/headless-ui')

export const headlessUi = {
  ZardSearchInputComponent: SearchInputStub,
  XpDialogFrameImports: [],
  ZardButtonComponent,
  ZardIconComponent,
  ZardTooltipImports: [ZTooltipDirective],
  ZardMenuImports: [],
  ZardPopoverComponent,
  ZardPopoverDirective
}

export const core = {
  AiFeatureEnum: {
    FEATURE_XPERT: 'FEATURE_XPERT',
    FEATURE_XPERT_BOSI: 'FEATURE_XPERT_BOSI'
  },
  AIPermissionsEnum: {
    XPERT_VIEW: 'XPERT_VIEW',
    XPERT_EDIT: 'XPERT_EDIT'
  },
  AssistantBindingScope: {
    TENANT: 'tenant',
    ORGANIZATION: 'organization',
    USER: 'user'
  },
  AssistantCode: {
    CHAT_COMMON: 'chat_common',
    XPERT_SHARED: 'xpert_shared',
    BOSI: 'bosi'
  },
  RequestScopeLevel: {
    TENANT: 'tenant',
    ORGANIZATION: 'organization'
  },
  OrderTypeEnum: {
    DESC: 'DESC'
  },
  AssistantBindingService: class {},
  ChatConversationService: class {},
  ScopeService: class ScopeService {},
  Store: class {},
  XpertWorkspaceService: class {},
  XpertAPIService: class {},
  ViewExtensionApiService: class {}
}
