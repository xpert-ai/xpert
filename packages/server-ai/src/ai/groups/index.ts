import { GroupCardsController } from './cards/group-cards.controller'
import { GroupComposerController } from './group-composer.controller'
import { GroupsController } from './group.controller'
import { GroupViewsController, GroupWorkbenchContextController } from './group-workbench.controller'
import { GroupViewFilesController } from './group-view-files.controller'
import { GroupProjectController } from './group-project.controller'
import { GroupArtifactsController } from './group-artifacts.controller'

export const GROUP_CONTROLLERS = [
    GroupCardsController,
    GroupArtifactsController,
    GroupProjectController,
    GroupsController,
    GroupComposerController,
    GroupViewsController,
    GroupWorkbenchContextController,
    GroupViewFilesController
]
