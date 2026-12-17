import { createContext, useContext, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { Action } from '@/components/patterns'

const NavigationContext = createContext<(() => void) | null>(null)

export function NavigationProvider({ open, children }: { open: () => void; children: ReactNode }) {
  return <NavigationContext.Provider value={open}>{children}</NavigationContext.Provider>
}

export function NavigationMenu() {
  const open = useContext(NavigationContext)
  return open && <Action variant="ghost" iconOnly aria-label="项目导航" aria-haspopup="dialog" onClick={open}><Menu /></Action>
}
