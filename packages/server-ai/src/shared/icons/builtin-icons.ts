import type { IconDefinition } from '@xpert-ai/contracts'
import Activity01Icon from '@hugeicons/core-free-icons/Activity01Icon'
import SentIcon from '@hugeicons/core-free-icons/SentIcon'
import Airplane01Icon from '@hugeicons/core-free-icons/Airplane01Icon'
import AlertCircleIcon from '@hugeicons/core-free-icons/AlertCircleIcon'
import ArrowShrink01Icon from '@hugeicons/core-free-icons/ArrowShrink01Icon'
import AudioWave01Icon from '@hugeicons/core-free-icons/AudioWave01Icon'
import BookOpen01Icon from '@hugeicons/core-free-icons/BookOpen01Icon'
import BookPlusIcon from '@hugeicons/core-free-icons/BookPlusIcon'
import Books01Icon from '@hugeicons/core-free-icons/Books01Icon'
import BotIcon from '@hugeicons/core-free-icons/BotIcon'
import BrainIcon from '@hugeicons/core-free-icons/BrainIcon'
import Briefcase01Icon from '@hugeicons/core-free-icons/Briefcase01Icon'
import CalendarClockIcon from '@hugeicons/core-free-icons/CalendarClockIcon'
import ChartLineData02Icon from '@hugeicons/core-free-icons/ChartLineData02Icon'
import ClipboardCheckIcon from '@hugeicons/core-free-icons/ClipboardCheckIcon'
import CodeIcon from '@hugeicons/core-free-icons/CodeIcon'
import ComputerIcon from '@hugeicons/core-free-icons/ComputerIcon'
import Cursor01Icon from '@hugeicons/core-free-icons/Cursor01Icon'
import DashboardSquare01Icon from '@hugeicons/core-free-icons/DashboardSquare01Icon'
import DollarCircleIcon from '@hugeicons/core-free-icons/DollarCircleIcon'
import File01Icon from '@hugeicons/core-free-icons/File01Icon'
import FileCodeIcon from '@hugeicons/core-free-icons/FileCodeIcon'
import FileEditIcon from '@hugeicons/core-free-icons/FileEditIcon'
import FilePenLineIcon from '@hugeicons/core-free-icons/FilePenLineIcon'
import FileSearchIcon from '@hugeicons/core-free-icons/FileSearchIcon'
import FileTextIcon from '@hugeicons/core-free-icons/FileTextIcon'
import FilterIcon from '@hugeicons/core-free-icons/FilterIcon'
import FlashIcon from '@hugeicons/core-free-icons/FlashIcon'
import Folder01Icon from '@hugeicons/core-free-icons/Folder01Icon'
import FolderOpenIcon from '@hugeicons/core-free-icons/FolderOpenIcon'
import GameController03Icon from '@hugeicons/core-free-icons/GameController03Icon'
import GitBranchIcon from '@hugeicons/core-free-icons/GitBranchIcon'
import HierarchySquare01Icon from '@hugeicons/core-free-icons/HierarchySquare01Icon'
import Image01Icon from '@hugeicons/core-free-icons/Image01Icon'
import InboxIcon from '@hugeicons/core-free-icons/InboxIcon'
import LinkSquare02Icon from '@hugeicons/core-free-icons/LinkSquare02Icon'
import ListTodoIcon from '@hugeicons/core-free-icons/ListTodoIcon'
import ListViewIcon from '@hugeicons/core-free-icons/ListViewIcon'
import LockKeyIcon from '@hugeicons/core-free-icons/LockKeyIcon'
import MessageQuestionIcon from '@hugeicons/core-free-icons/MessageQuestionIcon'
import MoreHorizontalIcon from '@hugeicons/core-free-icons/MoreHorizontalIcon'
import News01Icon from '@hugeicons/core-free-icons/News01Icon'
import Plug01Icon from '@hugeicons/core-free-icons/Plug01Icon'
import QuoteIcon from '@hugeicons/core-free-icons/QuoteIcon'
import RulerIcon from '@hugeicons/core-free-icons/RulerIcon'
import Search01Icon from '@hugeicons/core-free-icons/Search01Icon'
import ServerIcon from '@hugeicons/core-free-icons/ServerIcon'
import Settings01Icon from '@hugeicons/core-free-icons/Settings01Icon'
import SparklesIcon from '@hugeicons/core-free-icons/SparklesIcon'
import SplitIcon from '@hugeicons/core-free-icons/SplitIcon'
import SquareTerminalIcon from '@hugeicons/core-free-icons/SquareTerminalIcon'
import StethoscopeIcon from '@hugeicons/core-free-icons/StethoscopeIcon'
import SunCloud02Icon from '@hugeicons/core-free-icons/SunCloud02Icon'
import Table02Icon from '@hugeicons/core-free-icons/Table02Icon'
import Target01Icon from '@hugeicons/core-free-icons/Target01Icon'
import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon'
import Upload01Icon from '@hugeicons/core-free-icons/Upload01Icon'
import UserCheck01Icon from '@hugeicons/core-free-icons/UserCheck01Icon'
import UserGroupIcon from '@hugeicons/core-free-icons/UserGroupIcon'
import Video01Icon from '@hugeicons/core-free-icons/Video01Icon'
import WebhookIcon from '@hugeicons/core-free-icons/WebhookIcon'
import Wrench01Icon from '@hugeicons/core-free-icons/Wrench01Icon'

// Trusted, bundled Hugeicons Free Stroke Rounded data; never serialize caller-provided SVG.
const icons = {
    activity: Activity01Icon,
    search: Search01Icon,
    image: Image01Icon,
    video: Video01Icon,
    weather: SunCloud02Icon,
    finance: DollarCircleIcon,
    design: RulerIcon,
    travel: Airplane01Icon,
    social: UserGroupIcon,
    news: News01Icon,
    medical: StethoscopeIcon,
    productivity: FlashIcon,
    education: BookOpen01Icon,
    business: Briefcase01Icon,
    entertainment: GameController03Icon,
    utilities: Wrench01Icon,
    analysis: ChartLineData02Icon,
    sandbox: SquareTerminalIcon,
    project: Folder01Icon,
    agent: BotIcon,
    other: MoreHorizontalIcon,
    tasks: ClipboardCheckIcon,
    settings: Settings01Icon,
    schedule: CalendarClockIcon,
    files: FolderOpenIcon,
    widgets: DashboardSquare01Icon,
    reference: LinkSquare02Icon,
    browser: ComputerIcon,
    summary: FileTextIcon,
    goal: Target01Icon,
    structured: CodeIcon,
    todo: ListTodoIcon,
    question: MessageQuestionIcon,
    quote: QuoteIcon,
    voice: AudioWave01Icon,
    apps: Plug01Icon,
    filter: FilterIcon,
    compress: ArrowShrink01Icon,
    office: FileEditIcon,
    memory: BrainIcon,
    service: ServerIcon,
    file: File01Icon,
    map: GitBranchIcon,
    parse: FileSearchIcon,
    inbox: InboxIcon,
    outbox: SentIcon,
    skillCreate: BookPlusIcon,
    skill: BookOpen01Icon,
    upload: Upload01Icon,
    split: SplitIcon,
    splitMarkdown: FileCodeIcon,
    splitHierarchy: HierarchySquare01Icon,
    retrieve: FileSearchIcon,
    transform: FileTextIcon,
    success: Tick02Icon,
    error: AlertCircleIcon,
    hook: WebhookIcon,
    knowledge: Books01Icon,
    write: FilePenLineIcon,
    clientTools: Cursor01Icon,
    human: UserCheck01Icon,
    effect: SparklesIcon,
    table: Table02Icon,
    list: ListViewIcon,
    lock: LockKeyIcon
}

export type BuiltinIconName = keyof typeof icons

export function builtinIconDefinition(name: BuiltinIconName): IconDefinition {
    return { type: 'svg', value: builtinIcon(name) }
}

function attributeValue(value: string | number): string {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Existing SVG contracts remain usable in Angular, remote views and standalone icon resources. */
export function builtinIcon(name: BuiltinIconName, size: 16 | 24 = 24): string {
    const data: ReadonlyArray<readonly [string, Readonly<Record<string, string | number>>]> = icons[name]
    const paths = data
        .map(([tag, attributes]) => {
            const values = Object.entries(attributes)
                .filter(([key]) => key !== 'key' && key !== 'strokeWidth')
                .map(
                    ([key, value]) =>
                        `${key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())}="${attributeValue(value)}"`
                )
                .join(' ')
            return `<${tag} ${values} stroke-width="1.5"/>`
        })
        .join('')
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" data-icon-provider="hugeicons" data-icon-name="${name}">${paths}</svg>`
}
