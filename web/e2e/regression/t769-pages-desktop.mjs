// cadora: T-769 C1 C2
import { checkScenarios } from './mock-coverage-preview.mjs'
import { pageCases } from './coverage-pages-scenarios.mjs'

await checkScenarios(pageCases, 1280)
