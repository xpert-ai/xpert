export type InstallShadcnThemeVarsOptions = {
  density?: 'default' | 'compact'
  styleId?: string
}

/**
 * Apply the host theme and locale to a Workbench iframe, including the shadcn
 * variable mappings from {@link installShadcnThemeVars}. If the host omits
 * density, the iframe uses compact density.
 */
export function applyRemoteComponentTheme(
  locale: string,
  theme?: {
    mode?: string
    density?: InstallShadcnThemeVarsOptions['density']
    tokens?: Record<string, string | number>
  }
) {
  const root = document.documentElement
  for (const [key, value] of Object.entries(theme?.tokens ?? {})) {
    root.style.setProperty(`--xui-${key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())}`, String(value))
  }
  installShadcnThemeVars({ density: theme?.density ?? 'compact' })
  root.classList.toggle('dark', theme?.mode === 'dark')
  root.lang = locale
}

/**
 * Install shadcn CSS variable mappings for a document whose theme is managed
 * by the caller. An explicit density updates the document's density marker.
 * Omitting density preserves the current marker.
 */
export function installShadcnThemeVars(options: InstallShadcnThemeVarsOptions = {}) {
  const styleId = options.styleId ?? 'xpert-shadcn-ui-theme-vars'
  if (typeof document === 'undefined') {
    return
  }

  if (options.density === 'compact') {
    document.documentElement.dataset.xuiDensity = 'compact'
  } else if (options.density === 'default') {
    delete document.documentElement.dataset.xuiDensity
  }

  let style = document.getElementById(styleId) as HTMLStyleElement | null
  if (!style) {
    style = document.createElement('style')
    style.id = styleId
    document.head.appendChild(style)
  }

  style.textContent = `
    :root {
      --background: var(--xui-color-background, #ffffff);
      --foreground: var(--xui-color-foreground, #18181b);
      --card: var(--xui-color-card, var(--background));
      --card-foreground: var(--xui-color-card-foreground, var(--foreground));
      --popover: var(--xui-color-popover, var(--card));
      --popover-foreground: var(--xui-color-popover-foreground, var(--foreground));
      --primary: var(--xui-color-primary, #0f766e);
      --primary-foreground: var(--xui-color-primary-foreground, #ffffff);
      --secondary: var(--xui-color-secondary, var(--xui-color-muted, #f4f4f5));
      --secondary-foreground: var(--xui-color-secondary-foreground, var(--foreground));
      --muted: var(--xui-color-muted, #f4f4f5);
      --muted-foreground: var(--xui-color-muted-foreground, #71717a);
      --accent: var(--xui-color-accent, oklch(0.58 0.18 255));
      --accent-foreground: var(--xui-color-accent-foreground, oklch(0.985 0 0));
      --destructive: var(--xui-color-destructive, #dc2626);
      --destructive-foreground: var(--xui-color-destructive-foreground, #ffffff);
      --success: var(--xui-color-success, #047857);
      --warning: var(--xui-color-warning, #b45309);
      --info: var(--xui-color-info, #2563eb);
      --border: var(--xui-color-border, #e4e4e7);
      --input: var(--xui-color-input, var(--border));
      --ring: var(--xui-color-ring, var(--primary));
      --chart-1: var(--xui-color-chart-1, #0f766e);
      --chart-2: var(--xui-color-chart-2, #2563eb);
      --chart-3: var(--xui-color-chart-3, #f59e0b);
      --chart-4: var(--xui-color-chart-4, #dc2626);
      --chart-5: var(--xui-color-chart-5, #7c3aed);
      --radius: var(--xui-radius-lg, 0.5rem);
      --font-sans: var(--xui-font-family, Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    }

    .dark,
    [data-theme='dark'] {
      --background: var(--xui-color-background, #09090b);
      --foreground: var(--xui-color-foreground, #fafafa);
      --card: var(--xui-color-card, #18181b);
      --card-foreground: var(--xui-color-card-foreground, var(--foreground));
      --popover: var(--xui-color-popover, var(--card));
      --popover-foreground: var(--xui-color-popover-foreground, var(--foreground));
      --secondary: var(--xui-color-secondary, #27272a);
      --secondary-foreground: var(--xui-color-secondary-foreground, var(--foreground));
      --muted: var(--xui-color-muted, #27272a);
      --muted-foreground: var(--xui-color-muted-foreground, #a1a1aa);
      --accent: var(--xui-color-accent, oklch(0.58 0.18 255));
      --accent-foreground: var(--xui-color-accent-foreground, oklch(0.985 0 0));
      --destructive: var(--xui-color-destructive, #f87171);
      --destructive-foreground: var(--xui-color-destructive-foreground, #ffffff);
      --success: var(--xui-color-success, #34d399);
      --warning: var(--xui-color-warning, #fbbf24);
      --info: var(--xui-color-info, #60a5fa);
      --border: var(--xui-color-border, #27272a);
      --input: var(--xui-color-input, var(--border));
    }
  `
}
