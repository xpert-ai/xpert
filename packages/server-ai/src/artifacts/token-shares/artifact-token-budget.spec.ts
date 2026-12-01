import { ArtifactTokenBudget } from './artifact-token-budget'
jest.mock('i18next', () => ({ t: (key: string) => key }))
describe('Bearer work capacity', () => {
    it('bounds concurrent work per grant and frees failed or completed work exactly once', () => {
        const budget = new ArtifactTokenBudget()
        const release = Array.from({ length: 8 }, () => budget.acquire('grant', 0))
        expect(() => budget.acquire('grant', 0)).toThrow()
        release[0]()
        release[0]()
        budget.acquire('grant', 0)
        expect(() => budget.acquire('grant', 0)).toThrow()
        expect(() => budget.acquire('another', 0)).not.toThrow()
    })
    it('limits repeated completed requests until the window expires', () => {
        const budget = new ArtifactTokenBudget()
        for (let i = 0; i < 120; i++) budget.acquire('grant', 0)()
        expect(() => budget.acquire('grant', 59_999)).toThrow()
        expect(() => budget.acquire('grant', 60_000)).not.toThrow()
    })
    it('bounds total concurrent work across grants', () => {
        const budget = new ArtifactTokenBudget()
        for (let i = 0; i < 64; i++) budget.acquire(String(i), 0)
        expect(() => budget.acquire('new', 0)).toThrow()
    })
})
