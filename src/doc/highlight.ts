import { createLowlight } from 'lowlight'
import bash from 'highlight.js/lib/languages/bash'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import { LANG_ALIASES } from './shared'

/** Syntax colours for code blocks. Its own chunk: only loaded once a document has code in it. */
const lowlight = createLowlight({ bash, css, diff, go, java, javascript, json, markdown, python, rust, sql, swift, typescript, xml, yaml })
lowlight.registerAlias(Object.entries(LANG_ALIASES).reduce<Record<string, string[]>>((a, [alias, lang]) => ((a[lang] ??= []).push(alias), a), {}))

export interface Span {
  from: number
  to: number
  cls: string
}

type HNode = { type: string; value?: string; properties?: { className?: string[] }; children?: HNode[] }

/** Coloured spans of a code block's text, as offsets into it. Unknown or missing language: guessed. */
export const highlightCode = (code: string, language: string | null): Span[] => {
  const tree = (language && lowlight.registered(language) ? lowlight.highlight(language, code) : lowlight.highlightAuto(code)) as unknown as HNode
  const out: Span[] = []
  let pos = 0
  const walk = (n: HNode, cls: string[]) => {
    if (n.type === 'text') {
      const len = n.value?.length ?? 0
      if (cls.length && len) out.push({ from: pos, to: pos + len, cls: cls.join(' ') })
      pos += len
      return
    }
    const next = n.properties?.className ? [...cls, ...n.properties.className] : cls
    for (const c of n.children ?? []) walk(c, next)
  }
  walk(tree, [])
  return out
}
