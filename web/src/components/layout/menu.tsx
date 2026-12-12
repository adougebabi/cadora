import { createContext, useContext, type ReactNode } from 'react'
import { Menu } from 'lucide-react'
import { Button } from '@/components/ui/button'

const NavigationContext = createContext<(() => void) | null>(null)

export function NavigationProvider({ open, children }: { open: () => void; children: ReactNode }) {
  return <NavigationContext.Provider value={open}>{children}</NavigationContext.Provider>
}

export function NavigationMenu() {
  const open = useContext(NavigationContext)
  return open && <Button variant="ghost" size="icon-touch" aria-label="项目导航" aria-haspopup="dialog" onClick={open}><Menu /></Button>
}
