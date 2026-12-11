import { ZardIconComponent } from '@xpert-ai/headless-ui'

import { Component, model } from '@angular/core'
import { IKnowledgeDocument } from '@cloud/app/@core'

/**
 * @deprecated Not used yet
 */
@Component({
  standalone: true,
  imports: [ZardIconComponent],
  selector: 'xp-knowledge-web-crawl',
  templateUrl: 'web-crawl.component.html',
  styleUrls: ['web-crawl.component.scss']
})
export class KnowledgeWebCrawlComponent {
  readonly documents = model<Partial<IKnowledgeDocument>[]>(null)
}
