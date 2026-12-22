import {
  AiFeatureEnum,
  AIPermissionsEnum,
  FeatureEnum,
  IOrganization,
  PermissionsEnum,
  RequestScopeLevel,
  RolesEnum
} from '../@core/types'
import { environment } from '../../environments/environment'
import { CloudMenuItem } from './sidebar/cloud-sidebar-menu.types'

export type MenuScope = 'tenant-only' | 'organization-only' | 'dual-scope'
type MenuFeatureKey = AiFeatureEnum | FeatureEnum
type MenuData = {
  translationKey?: string
  permissionKeys?: string[]
  featureKey?: MenuFeatureKey | MenuFeatureKey[]
  inactivePathPrefixes?: string[]
  hideWhenAllChildrenHidden?: boolean
  [key: string]: unknown
}

export interface SettingsMenuItem {
  path: string
  label: string
  icon: string
  deprecated?: boolean
  admin?: boolean
  pathMatch?: 'full' | 'prefix'
  scopeContext?: MenuScope
  subtitleKey?: string
  subtitleDefault?: string
  data?: MenuData
}

type ScopedMenuItem = CloudMenuItem & { scopeContext?: MenuScope }

export function getSettingsMenuItems(scopeLevel: RequestScopeLevel): SettingsMenuItem[] {
  const isTenantScope = scopeLevel === RequestScopeLevel.TENANT
  const items: SettingsMenuItem[] = [
    {
      path: 'account',
      label: 'Account',
      icon: 'huge-user',
      scopeContext: 'dual-scope',
      data: { permissionKeys: [PermissionsEnum.PROFILE_EDIT] }
    },
    ...(environment.settingsExtensions?.menus ?? []),
    {
      path: 'analytics',
      label: 'Analytics',
      icon: 'huge-dashboard',
      scopeContext: 'organization-only',
      data: { translationKey: 'XP.Analytics.Title', permissionKeys: [AIPermissionsEnum.XPERT_EDIT] }
    },
    {
      path: 'data-sources',
      label: 'Data Sources',
      icon: 'huge-database',
      admin: true,
      scopeContext: 'organization-only',
      data: {
        permissionKeys: [PermissionsEnum.DATA_SOURCE_EDIT],
        featureKey: FeatureEnum.FEATURE_DATA_SOURCE
      }
    },
    {
      path: 'assistants',
      label: 'Assistants',
      icon: 'huge-bot',
      scopeContext: 'dual-scope',
      subtitleKey: isTenantScope ? 'XP.Assistant.MenuTenantSubtitle' : 'XP.Assistant.MenuOrganizationSubtitle',
      subtitleDefault: isTenantScope ? 'Tenant defaults' : 'Organization overrides',
      data: {
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [isTenantScope ? PermissionsEnum.SUPER_ADMIN_EDIT : PermissionsEnum.ALL_ORG_EDIT]
      }
    },
    {
      path: 'integration',
      label: 'System Integration',
      icon: 'huge-network',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        featureKey: FeatureEnum.FEATURE_INTEGRATION,
        permissionKeys: [PermissionsEnum.INTEGRATION_EDIT]
      }
    },
    {
      path: 'users',
      label: 'User',
      icon: 'huge-users',
      scopeContext: 'dual-scope',
      data: {
        permissionKeys: [
          PermissionsEnum.ALL_ORG_VIEW,
          PermissionsEnum.ALL_ORG_EDIT,
          PermissionsEnum.ORG_USERS_VIEW,
          PermissionsEnum.ORG_USERS_EDIT
        ],
        featureKey: FeatureEnum.FEATURE_USERS
      }
    },
    {
      path: 'membership',
      label: 'Membership',
      icon: 'huge-credit-card',
      scopeContext: 'dual-scope',
      data: {
        featureKey: AiFeatureEnum.FEATURE_MEMBERSHIP_PLAN,
        permissionKeys: [AIPermissionsEnum.MEMBERSHIP_EDIT]
      }
    },
    {
      path: 'referrals',
      label: 'ReferralRelationships',
      icon: 'huge-share',
      scopeContext: 'tenant-only',
      data: {
        featureKey: FeatureEnum.FEATURE_REFERRAL,
        permissionKeys: [PermissionsEnum.REFERRAL_VIEW]
      }
    },
    {
      path: 'model-access',
      label: 'Model Access',
      icon: 'huge-approval',
      scopeContext: 'dual-scope',
      data: {
        featureKey: [AiFeatureEnum.FEATURE_MEMBERSHIP_PLAN, AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST],
        permissionKeys: [AIPermissionsEnum.MODEL_ACCESS_REQUEST_VIEW, AIPermissionsEnum.MODEL_ACCESS_REQUEST_EDIT]
      }
    },
    {
      path: 'model-gateway',
      label: 'Model API Gateway',
      icon: 'huge-code',
      scopeContext: 'dual-scope',
      data: {
        featureKey: AiFeatureEnum.FEATURE_MODEL_GATEWAY,
        permissionKeys: [AIPermissionsEnum.MODEL_GATEWAY_MANAGE]
      }
    },
    {
      path: 'groups',
      label: 'Groups',
      icon: 'huge-users',
      scopeContext: 'organization-only',
      data: {
        permissionKeys: [PermissionsEnum.ORG_USERS_VIEW, PermissionsEnum.ORG_USERS_EDIT],
        featureKey: FeatureEnum.FEATURE_USER_GROUPS
      }
    },
    {
      path: 'business-area',
      label: 'Business Area',
      icon: 'huge-workflow',
      scopeContext: 'organization-only',
      data: {
        permissionKeys: [PermissionsEnum.BUSINESS_AREA_VIEW]
      }
    },
    {
      path: 'roles',
      label: 'Role & Permission',
      icon: 'huge-users',
      scopeContext: 'tenant-only',
      data: {
        featureKey: FeatureEnum.FEATURE_ROLES_PERMISSION,
        permissionKeys: [PermissionsEnum.CHANGE_ROLES_PERMISSIONS]
      }
    },
    {
      path: 'email-templates',
      label: 'Email Template',
      icon: 'huge-mail',
      scopeContext: 'dual-scope',
      data: {
        permissionKeys: [PermissionsEnum.VIEW_ALL_EMAIL_TEMPLATES],
        featureKey: FeatureEnum.FEATURE_EMAIL_TEMPLATE
      }
    },
    {
      path: scopeLevel === RequestScopeLevel.TENANT ? 'features/tenant' : 'features/organization',
      label: 'Feature',
      icon: 'huge-apps',
      scopeContext: 'dual-scope',
      data: {
        permissionKeys: [PermissionsEnum.CHANGE_ROLES_PERMISSIONS]
      }
    },
    {
      path: 'organizations',
      label: 'Organization',
      icon: 'huge-building',
      scopeContext: 'dual-scope',
      subtitleKey: isTenantScope ? 'XP.Organization.MenuTenantSubtitle' : 'XP.Organization.MenuOrganizationSubtitle',
      subtitleDefault: isTenantScope ? 'Manage all organizations' : 'Review the current organization',
      data: {
        permissionKeys: [
          PermissionsEnum.ALL_ORG_VIEW,
          PermissionsEnum.ALL_ORG_EDIT,
          PermissionsEnum.ORG_USERS_VIEW,
          PermissionsEnum.ORG_USERS_EDIT
        ],
        featureKey: FeatureEnum.FEATURE_ORGANIZATION
      }
    },
    {
      path: 'announcements',
      label: 'Announcements',
      icon: 'huge-bell',
      scopeContext: 'dual-scope',
      data: { permissionKeys: [PermissionsEnum.ANNOUNCEMENT_MANAGE], translationKey: 'XP.Notifications.AdminTitle' }
    },
    {
      path: 'tenant',
      label: 'Tenant',
      icon: 'huge-database',
      scopeContext: 'tenant-only',
      data: {
        permissionKeys: [RolesEnum.SUPER_ADMIN]
      }
    }
  ]

  return items.filter((item) => matchesScope(item.scopeContext ?? 'dual-scope', scopeLevel))
}

export function getFeatureMenus(
  scopeLevel: RequestScopeLevel,
  _org: IOrganization | null,
  applicationsOnly = false
): CloudMenuItem[] {
  void _org

  const menus: ScopedMenuItem[] = [
    // Xpert AI Features
    {
      title: 'New task',
      icon: 'huge-new-message',
      link: '/chat/bosi/c',
      pathMatch: 'full',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'New task',
        action: 'newBosiConversation',
        onboardingTarget: 'bosi',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [AIPermissionsEnum.XPERT_EDIT]
      }
    },
    {
      title: 'My events',
      icon: 'huge-inbox',
      link: '/chat/event-inbox',
      pathMatch: 'full',
      scopeContext: 'organization-only',
      data: { translationKey: 'My events', featureKey: AiFeatureEnum.FEATURE_XPERT }
    },
    {
      title: 'Automations',
      icon: 'huge-alarm',
      link: '/chat/tasks',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Automations',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [AIPermissionsEnum.XPERT_EDIT]
      }
    },
    {
      title: 'Explore',
      icon: 'huge-discover-circle',
      link: '/explore',
      pathMatch: 'prefix',
      scopeContext: applicationsOnly ? 'organization-only' : 'dual-scope',
      data: {
        translationKey: 'Explore',
        sidebarSection: 'explore',
        panel: applicationsOnly ? 'applications' : 'explore',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: applicationsOnly
          ? [AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.APPLICATION_INSTALL]
          : [AIPermissionsEnum.XPERT_EDIT]
      }
    },
    {
      title: 'Project',
      icon: 'huge-folders',
      link: '/project',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Project',
        sidebarSection: 'projects',
        featureKey: [AiFeatureEnum.FEATURE_XPERT, AiFeatureEnum.FEATURE_XPERT_PROJECT],
        permissionKeys: [AIPermissionsEnum.XPERT_PROJECT_VIEW]
      }
    },
    {
      title: 'Xpert',
      icon: 'huge-apps',
      link: '/xpert',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Workspace',
        sidebarSection: 'workspaces',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [AIPermissionsEnum.XPERT_EDIT],
        onboardingTarget: 'workspace'
      }
    },
    {
      title: 'Data & Ontology',
      icon: 'huge-network',
      link: environment.DATA_ONTOLOGY_URL,
      external: true,
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Data & Ontology',
        featureKey: [AiFeatureEnum.FEATURE_XPERT, AiFeatureEnum.FEATURE_XPERT_DATA_ONTOLOGY]
      }
    },
    {
      title: 'Agent Evolution',
      icon: 'huge-dna',
      link: '/agent-evolution',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Agent Evolution',
        panel: 'evolution',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [AIPermissionsEnum.EVOLUTION_VIEW, AIPermissionsEnum.XPERT_EDIT]
      }
    },
    {
      title: 'Settings',
      icon: 'huge-settings',
      link: '/settings',
      pathMatch: 'prefix',
      admin: true,
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Settings',
        panel: 'settings'
      }
    },
    {
      title: 'Xpert Access Requests',
      icon: 'huge-approval',
      link: '/xpert-access-requests',
      admin: true,
      scopeContext: 'organization-only',
      data: {
        translationKey: 'Xpert Access Requests',
        panel: 'approvals',
        featureKey: [
          AiFeatureEnum.FEATURE_XPERT,
          AiFeatureEnum.FEATURE_XPERT_MARKETPLACE,
          FeatureEnum.FEATURE_USER_GROUPS
        ],
        permissionKeys: [RolesEnum.AI_BUILDER, RolesEnum.ADMIN, RolesEnum.SUPER_ADMIN]
      }
    },
    {
      title: 'Plugins',
      icon: 'huge-plug',
      link: '/plugins',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'Plugins',
        panel: 'plugins',
        featureKey: AiFeatureEnum.FEATURE_XPERT,
        permissionKeys: [AIPermissionsEnum.XPERT_EDIT],
        onboardingTarget: 'plugins-marketplace'
      }
    },
    {
      title: 'MCP Management',
      icon: 'huge-activity',
      link: '/operations',
      pathMatch: 'prefix',
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'MCP Management',
        panel: 'mcp',
        permissionKeys: [RolesEnum.SUPER_ADMIN]
      }
    },
    {
      title: 'Model Providers',
      icon: 'huge-brain',
      link: '/copilot/basic',
      pathMatch: 'prefix',
      admin: true,
      scopeContext: 'dual-scope',
      data: {
        translationKey: 'AI Copilot',
        panel: 'models',
        featureKey: AiFeatureEnum.FEATURE_COPILOT,
        permissionKeys:
          scopeLevel === RequestScopeLevel.ORGANIZATION
            ? [AIPermissionsEnum.COPILOT_VIEW, AIPermissionsEnum.COPILOT_EDIT]
            : [AIPermissionsEnum.COPILOT_EDIT],
        activePathPrefixes: ['/copilot'],
        onboardingTarget: 'model-providers'
      }
    }
  ]

  return menus.filter((item) => matchesScope(item.scopeContext ?? 'dual-scope', scopeLevel))
}

export function syncMenuParentStateFromChildren(item: CloudMenuItem) {
  if (!item.children?.length || !item.data?.hideWhenAllChildrenHidden) {
    return
  }

  const visibleChild = item.children.find((childItem) => !childItem.hidden)

  item.hidden = !visibleChild
  if (visibleChild?.link) {
    item.link = visibleChild.link
  }
}

function matchesScope(scope: MenuScope, level: RequestScopeLevel) {
  if (scope === 'dual-scope') {
    return true
  }

  return (
    (scope === 'tenant-only' && level === RequestScopeLevel.TENANT) ||
    (scope === 'organization-only' && level === RequestScopeLevel.ORGANIZATION)
  )
}
