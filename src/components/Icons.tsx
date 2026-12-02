import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

function Icon({ children, ...props }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  )
}

export const IconHome = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3.5 10.5 12 3.5l8.5 7" />
    <path d="M5.5 9.5V20h13V9.5" />
    <path d="M9.5 20v-6h5v6" />
  </Icon>
)

export const IconBook = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 5.5c2.4-1.2 4.8-1.2 8 0v14c-3.2-1.2-5.6-1.2-8 0z" />
    <path d="M20 5.5c-2.4-1.2-4.8-1.2-8 0v14c3.2-1.2 5.6-1.2 8 0z" />
  </Icon>
)

export const IconPaper = (props: IconProps) => (
  <Icon {...props}>
    <path d="M6 3.5h8l4 4v13H6z" />
    <path d="M14 3.5v4h4" />
    <path d="M9 12h6M9 15.5h6M9 8.5h2.5" />
  </Icon>
)

export const IconNotebook = (props: IconProps) => (
  <Icon {...props}>
    <path d="M5 4.5h14v15H5z" />
    <path d="M8 4.5v15" />
    <path d="M11 8.5h5M11 12h5M11 15.5h3" />
  </Icon>
)

export const IconChart = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 20V4" />
    <path d="M4 20h16" />
    <path d="M8 16v-4M12.5 16V7M17 16v-7" />
  </Icon>
)

export const IconSpeaker = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 9.5h3l4-3.5v12l-4-3.5H4z" />
    <path d="M14.5 8.5c1.6 1.2 2.4 2.4 2.4 3.5s-.8 2.3-2.4 3.5" />
    <path d="M17 5.8c2.3 2 3.4 4.2 3.4 6.2s-1.1 4.2-3.4 6.2" />
  </Icon>
)

export const IconArrowRight = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 12h15" />
    <path d="m14 7 5 5-5 5" />
  </Icon>
)

export const IconChevronLeft = (props: IconProps) => (
  <Icon {...props}>
    <path d="m15 5-7 7 7 7" />
  </Icon>
)

export const IconChevronRight = (props: IconProps) => (
  <Icon {...props}>
    <path d="m9 5 7 7-7 7" />
  </Icon>
)

export const IconSearch = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Icon>
)

export const IconChevronDown = (props: IconProps) => (
  <Icon {...props}>
    <path d="m5 9 7 7 7-7" />
  </Icon>
)

export const IconCheck = (props: IconProps) => (
  <Icon {...props}>
    <path d="m4.5 12.5 5 5 10-11" />
  </Icon>
)

export const IconStar = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.2 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9z" />
  </Icon>
)

export const IconClose = (props: IconProps) => (
  <Icon {...props}>
    <path d="m5 5 14 14M19 5 5 19" />
  </Icon>
)

export const IconPlus = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
)

export const IconPen = (props: IconProps) => (
  <Icon {...props}>
    <path d="m4 20 1.2-5.2L16.5 3.5l4 4L9.2 18.8z" />
    <path d="M13.8 6.2 17.8 10.2" />
  </Icon>
)

export const IconHighlighter = (props: IconProps) => (
  <Icon {...props}>
    <path d="m5 15 7.5-9.5 5 4L10 19H5z" />
    <path d="M4 21h8" />
    <path d="m12 7 3-3.5" />
  </Icon>
)

export const IconEraser = (props: IconProps) => (
  <Icon {...props}>
    <path d="m4.5 14.5 7-8 8 7-5.5 6H8z" />
    <path d="m10 8 7 6" />
    <path d="M8 20h12" />
  </Icon>
)

export const IconUndo = (props: IconProps) => (
  <Icon {...props}>
    <path d="M8.5 6 4 10.5 8.5 15" />
    <path d="M4 10.5h10.5a5 5 0 0 1 0 10H10" />
  </Icon>
)

export const IconRedo = (props: IconProps) => (
  <Icon {...props}>
    <path d="m15.5 6 4.5 4.5-4.5 4.5" />
    <path d="M20 10.5H9.5a5 5 0 0 0 0 10H14" />
  </Icon>
)

export const IconTrash = (props: IconProps) => (
  <Icon {...props}>
    <path d="M4 7h16" />
    <path d="M9 7V4.5h6V7" />
    <path d="m6.5 7 1 13h9l1-13" />
    <path d="M10 11v5M14 11v5" />
  </Icon>
)

export const IconClock = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
)

export const IconFlame = (props: IconProps) => (
  <Icon {...props}>
    <path d="M12.5 21c4 0 6.5-2.7 6.5-6.2 0-3.1-2-5.1-3.5-7.3-.9-1.3-1.4-2.4-1.3-4-2.3.8-4.2 2.7-5.2 5.1-.7-1-1-1.9-1-3-2 1.6-3 4-3 6.5C5.5 17.8 8.2 21 12.5 21Z" />
    <path d="M12 21c-1.8 0-3-1.2-3-2.9 0-1.5 1-2.4 2-3.6.6-.7 1-1.4 1.2-2.3 1.2.8 2.8 2.6 2.8 4.7 0 2.4-1.2 4.1-3 4.1Z" />
  </Icon>
)

export const IconEye = (props: IconProps) => (
  <Icon {...props}>
    <path d="M3 12s3.2-6 9-6 9 6 9 6-3.2 6-9 6-9-6-9-6Z" />
    <circle cx="12" cy="12" r="2.5" />
  </Icon>
)

export const IconKeyboard = (props: IconProps) => (
  <Icon {...props}>
    <rect x="3" y="6.5" width="18" height="11" rx="1.5" />
    <path d="M6.5 10h.01M9.5 10h.01M12.5 10h.01M15.5 10h.01M18 10h.01M7.5 13.5h9" />
  </Icon>
)

export const IconUser = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="8" r="3.5" />
    <path d="M4.5 20c.7-4 3.4-6 7.5-6s6.8 2 7.5 6" />
  </Icon>
)

export const IconSettings = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19 13.5v-3l-2-.7-.8-1.9.9-1.9L15 4.8l-1.9.9-1.9-.8L10.5 3h-3l-.7 2-1.9.8-1.9-.9L1.8 6.1 2.7 8l-.8 1.9-2 .7v3l2 .7.8 1.9-.9 1.9 2.1 2.1 1.9-.9 1.9.8.7 2h3l.7-2 1.9-.8 1.9.9 2.1-2.1-.9-1.9.8-1.9z" transform="translate(2.2 0)" />
  </Icon>
)

export const IconMoon = (props: IconProps) => (
  <Icon {...props}>
    <path d="M20.5 14.3A7.8 7.8 0 0 1 9.7 3.5 8.5 8.5 0 1 0 20.5 14.3Z" />
  </Icon>
)

export const IconSun = (props: IconProps) => (
  <Icon {...props}>
    <circle cx="12" cy="12" r="3.5" />
    <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4" />
  </Icon>
)

