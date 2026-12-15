import * as React from 'react'
type IconSvgObject = ReadonlyArray<readonly [string, Readonly<Record<string, string | number>>]>

export type RoundedIconProps = React.SVGProps<SVGSVGElement> & {
  size?: string | number
  absoluteStrokeWidth?: boolean
}
export type RoundedIcon = React.ForwardRefExoticComponent<RoundedIconProps & React.RefAttributes<SVGSVGElement>>

export function createRoundedIcon(name: string, icon: IconSvgObject): RoundedIcon {
  const Icon = React.forwardRef<SVGSVGElement, RoundedIconProps>(
    ({ size = 24, strokeWidth = 1.5, absoluteStrokeWidth = false, children, ...props }, ref) => {
      const width = absoluteStrokeWidth ? (Number(strokeWidth) * 24) / Number(size) : strokeWidth
      return (
        <svg
          ref={ref}
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden={props['aria-label'] || props['aria-labelledby'] ? undefined : true}
          data-icon-provider="hugeicons"
          data-icon-name={name}
          {...props}
        >
          {icon.map(([tag, attrs], index) =>
            React.createElement(tag, { ...attrs, key: attrs.key ?? index, strokeWidth: width })
          )}
          {children}
        </svg>
      )
    }
  )
  Icon.displayName = name
  return Icon
}
