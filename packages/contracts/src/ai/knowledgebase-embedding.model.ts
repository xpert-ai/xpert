import type { TCopilotModel } from './copilot-model.model'

export function getKnowledgebaseEmbeddingModelName(model: Partial<TCopilotModel> | null | undefined): string | null {
  return model?.model || model?.copilot?.copilotModel?.model || null
}

/** A provider/connection change alone does not require re-embedding a knowledgebase. */
export function requiresKnowledgebaseEmbeddingMigration(
  active: Partial<TCopilotModel> | null | undefined,
  selected: Partial<TCopilotModel> | null | undefined
): boolean {
  const activeName = getKnowledgebaseEmbeddingModelName(active)
  const selectedName = getKnowledgebaseEmbeddingModelName(selected)
  return !!activeName && !!selectedName && activeName !== selectedName
}
