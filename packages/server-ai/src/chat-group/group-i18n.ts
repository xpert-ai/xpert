import { t } from 'i18next'

const translated = (key: string, fallback: string, options: Record<string, string | number>) => {
    const value = t(key, options)
    return typeof value === 'string' && value !== key && value.trim() ? value : fallback
}

export function groupEventAutoFollowUp(title: string, question: string) {
    return translated('server-ai:GroupEvent.AutoFollowUp', `Automatic follow-up: ${title}. ${question}`, {
        title,
        question
    })
}

export function groupCardReviewRequest(sequence: number, quote: string) {
    return translated(
        'server-ai:GroupCard.ReviewRequest',
        `Please independently review message ${sequence} in this group concerning ${quote}. Use only the currently authorized evidence, explain your basis and uncertainties, and do not act on behalf of another person.`,
        { sequence, quote }
    )
}
