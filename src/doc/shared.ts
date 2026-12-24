import { signal } from '@preact/signals-core'
import type { Editor } from '@tiptap/core'

/**
 * The light half of documents: what the board's UI needs without loading the
 * editor. The editor itself (src/doc/editor.ts) is a separate chunk that loads
 * in parallel with the app, so opening a board doesn't wait for it.
 */

/** Code block languages, in the order the language picker lists them. */
export const CODE_LANGUAGES: [id: string, label: string][] = [
  ['', 'Auto'],
  ['typescript', 'TypeScript'],
  ['javascript', 'JavaScript'],
  ['python', 'Python'],
  ['json', 'JSON'],
  ['bash', 'Shell'],
  ['sql', 'SQL'],
  ['go', 'Go'],
  ['rust', 'Rust'],
  ['java', 'Java'],
  ['swift', 'Swift'],
  ['css', 'CSS'],
  ['xml', 'HTML'],
  ['yaml', 'YAML'],
  ['markdown', 'Markdown'],
  ['diff', 'Diff'],
]

export const LANG_ALIASES: Record<string, string> = { ts: 'typescript', tsx: 'typescript', js: 'javascript', jsx: 'javascript', sh: 'bash', shell: 'bash', zsh: 'bash', html: 'xml', py: 'python', yml: 'yaml', md: 'markdown' }

/**
 * Hooks the document UI (src/ui/docBar.ts) fills in, so editor shortcuts can
 * open its popovers without the editor knowing about the UI.
 */
export const docUi: {
  openLink?: (editor: Editor) => void
  /** What a riff:// link leads to, in words; null when it is gone. */
  linkName?: (href: string) => Promise<string | null>
  /** Go where a riff:// link leads. */
  follow?: (href: string) => void
} = {}

/** What a [[ link was pointed at: its address (riff://board/id) and the words to show. */
export interface LinkPick {
  href: string
  title: string
}
/** The list [[ opens, in documents and in text on the board alike. `src/nav/linkMenu.ts` fills it in. */
export interface LinkMenuUi {
  readonly isOpen: boolean
  /** `query` is what follows [[ . `pick` gets the link and exactly what was typed after [[ for it. `from` is the item written in. */
  update(query: string, at: { x: number; y: number; above: number }, from: string, pick: (link: LinkPick, typed: string) => void): void
  /** Returns whether the key was used. */
  key(e: KeyboardEvent): boolean
  close(): void
}
export const linkUi: { menu?: LinkMenuUi } = {}

/** Keys a document's own menu used (Escape closing the / menu), so the board leaves them alone. */
export const docKeysUsed = new WeakSet<Event>()

/** Every live document editor, by item id, so the format bar can find the one being edited. */
export const docEditors = new Map<string, Editor>()
/** Bumped whenever an editor is created or destroyed. */
export const docEditorsChanged = signal(0)

let loading: Promise<typeof import('./editor')> | null = null
/** The editor chunk. Called early (as the app starts) so it's usually there before any document is shown. */
export const loadDocEditor = () => (loading ??= import('./editor'))

