import { createContext, type ReactNode } from 'react'

export const MarkdownReferences = createContext<((text: string) => ReactNode) | null>(null)
