/**
 * Which model the agent uses: a small menu next to the agent picker, in the
 * agent chat and at the foot of a comment. The list comes from the agent's own
 * command line where it can say (Copilot, pi), else a short list of names it
 * accepts (Claude Code). "Default" leaves the choice to the agent; "Other…"
 * takes any name you type. Kept in ~/.riff/agent.json with the agent pick.
 */

export interface AgentEntry {
  id: string
  name: string
  available: boolean
  /** Whether a model can be picked for it (older servers leave this out). */
  models?: boolean
  /** The picked model, '' for the agent's default. */
  model?: string
}

export interface ModelOption {
  id: string
  name?: string
  group?: string
}

const OTHER = '\u0000other'

const lists = new Map<string, Promise<ModelOption[]>>()

/** The models an agent offers, asked of Riff's server once per page. */
export const modelsFor = (agent: string): Promise<ModelOption[]> => {
  let p = lists.get(agent)
  if (!p) {
    p = fetch(`/riff/agents/models?agent=${encodeURIComponent(agent)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { models: [] }))
      .then((b) => (Array.isArray(b.models) ? b.models : []))
      .catch(() => [])
    lists.set(agent, p)
  }
  return p
}

export class ModelPicker {
  readonly el: HTMLSpanElement
  private sel: HTMLSelectElement
  private input: HTMLInputElement
  private agent: AgentEntry | null = null
  private models: ModelOption[] = []
  private key = ''

  /**
   * `chosen` gets the server's answer (the new agent list) after a pick;
   * `failed` gets a message to show when the pick didn't take.
   */
  constructor(
    testid: string,
    private chosen: (choice: unknown) => void,
    private failed: (message: string) => void,
  ) {
    this.el = document.createElement('span')
    this.el.className = 'riff-model'
    this.el.hidden = true
    this.sel = document.createElement('select')
    this.sel.dataset.testid = testid
    this.sel.title = 'Which model the agent uses'
    this.sel.setAttribute('aria-label', 'Model')
    this.input = document.createElement('input')
    this.input.dataset.testid = `${testid}-other`
    this.input.placeholder = 'Model name, Enter'
    this.input.setAttribute('aria-label', 'Model name')
    this.input.spellcheck = false
    this.input.autocomplete = 'off'
    this.input.hidden = true
    this.el.append(this.sel, this.input)

    this.sel.addEventListener('change', () => {
      if (this.sel.value === OTHER) return this.typeOne()
      void this.pick(this.sel.value)
    })
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        const v = this.input.value.trim()
        this.showMenu()
        if (v) void this.pick(v)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        this.showMenu()
      }
    })
    this.input.addEventListener('blur', () => !this.input.hidden && this.showMenu())
  }

  /** Show the menu for this agent (hidden for agents that can't be given a model). */
  update(agent: AgentEntry | undefined) {
    if (!agent || !agent.models || !agent.available) {
      this.el.hidden = true
      this.agent = null
      return
    }
    const changedAgent = this.agent?.id !== agent.id
    this.agent = agent
    this.el.hidden = false
    if (changedAgent) {
      this.models = []
      const id = agent.id
      void modelsFor(id).then((m) => {
        if (this.agent?.id !== id) return
        this.models = m
        this.render()
      })
    }
    this.render()
  }

  private render() {
    const a = this.agent
    if (!a) return
    const cur = a.model ?? ''
    // Rebuild the options only when something changed, so an open menu isn't pulled away.
    const key = JSON.stringify([a.id, cur, this.models.length])
    if (key !== this.key) {
      this.key = key
      const opt = (value: string, text: string) => {
        const o = document.createElement('option')
        o.value = value
        o.textContent = text
        return o
      }
      const items: HTMLElement[] = [opt('', 'Default model')]
      if (cur && !this.models.some((m) => m.id === cur)) items.push(opt(cur, cur))
      const groups = new Map<string, HTMLOptGroupElement>()
      for (const m of this.models) {
        const o = opt(m.id, m.name ?? m.id)
        if (!m.group) {
          items.push(o)
          continue
        }
        let g = groups.get(m.group)
        if (!g) {
          g = document.createElement('optgroup')
          g.label = m.group
          groups.set(m.group, g)
          items.push(g)
        }
        g.append(o)
      }
      items.push(opt(OTHER, 'Other model…'))
      this.sel.replaceChildren(...items)
    }
    this.sel.value = cur
    this.sel.title = cur ? `Model: ${cur}` : `${a.name} uses its default model`
  }

  private typeOne() {
    this.sel.hidden = true
    this.input.hidden = false
    this.input.value = this.agent?.model ?? ''
    this.input.focus()
    this.input.select()
  }

  private showMenu() {
    this.input.hidden = true
    this.sel.hidden = false
    this.sel.value = this.agent?.model ?? ''
  }

  private async pick(model: string) {
    const a = this.agent
    if (!a) return
    try {
      const r = await fetch('/riff/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: a.id, model }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error ?? 'Could not change the model')
      this.agent = { ...a, model }
      this.render()
      this.chosen(body)
    } catch (e) {
      this.showMenu()
      this.failed((e as Error).message)
    }
  }
}
