// cadora: T-769 C1 C2
import { checkScenarios } from './mock-coverage-preview.mjs'
import { chatCases } from './coverage-chat-scenarios.mjs'

await checkScenarios(chatCases, 1280)
