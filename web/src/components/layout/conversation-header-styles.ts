// The project pane starts one border pixel inside the desktop workspace inset.
export const PROJECT_PANE_INSET = 'lg:pt-3.5 lg:pe-3.5'

export const desktopConversationHeaderStyles = {
  row: 'flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 bg-background px-4',
  titleBlock: 'min-w-0 flex-1 basis-40',
  title: 'truncate text-[15px] font-semibold',
  titleSuffix: 'font-normal text-muted-foreground',
  subtitle: 'flex items-center gap-1.5 text-xs text-muted-foreground',
  actions: 'flex items-center text-muted-foreground [&_[data-slot=button]]:rounded-full [&_svg]:size-[18px]',
}

export const mobileChatActionsClassName = 'flex shrink-0 items-center gap-1 [&_:is(button,a:where([data-slot=button]))]:size-11 [&_:is(button,a:where([data-slot=button]))]:rounded-full [&_:is(button,a:where([data-slot=button]))]:border [&_:is(button,a:where([data-slot=button]))]:border-border [&_:is(button,a:where([data-slot=button]))]:bg-card/60 [&_svg]:size-[19px]'
