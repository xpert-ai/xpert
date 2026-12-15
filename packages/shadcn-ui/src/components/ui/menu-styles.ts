// The 1px border and 5px inset keep the panel and its highlighted rows concentric.
export const menuContentClasses = [
  'z-50 rounded-[16px] border border-border/80 bg-popover p-[5px] text-popover-foreground shadow-lg duration-100',
  'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
  'data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95'
]

export const menuItemClasses = [
  'relative flex cursor-default items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-sm outline-hidden select-none data-inset:pl-7',
  'transition-colors duration-150 motion-reduce:transition-none focus-visible:inset-ring-1 focus-visible:inset-ring-current/25',
  'hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground data-highlighted:bg-accent data-highlighted:text-accent-foreground',
  'data-open:bg-accent data-open:text-accent-foreground aria-checked:font-medium',
  'data-disabled:pointer-events-none data-disabled:opacity-50',
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
]

export const menuActionClasses = [
  'data-[variant=destructive]:text-destructive data-[variant=destructive]:*:[svg]:text-destructive',
  'data-[variant=destructive]:hover:bg-destructive/10 data-[variant=destructive]:hover:text-destructive',
  'data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive',
  'data-[variant=destructive]:data-highlighted:bg-destructive/10 data-[variant=destructive]:data-highlighted:text-destructive'
]
