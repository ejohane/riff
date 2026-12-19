import './styles.css'
import { App } from './app'
import { isHosted } from './sync/hosted'
import { perf } from './perf/monitor'
import { Library, boardUrl, lastOpenedBoard } from './library/store'
import { LibraryScreen } from './ui/library'

const params = new URLSearchParams(location.search)
const benchN = params.get('bench')
const embeds = Number(params.get('embeds') ?? 10)
const embedUrl = params.get('embedUrl') ?? `${location.origin}${import.meta.env.BASE_URL}bench-embed.html`
const library = new Library(isHosted())
const root = document.getElementById('app')!

if (params.has('library')) {
  // The library as the whole page: pick a board to open.
  const screen = new LibraryScreen(root, { library, overBoard: false })
  ;(window as any).__riff = { library: screen }
  void screen.open().then(() => (document.body.dataset.ready = 'library'))
} else {
  // No board named: the one you opened last, so `/` takes you back to where you were.
  let boardName = params.get('board') ?? (benchN ? `bench-${benchN}-${embeds}` : null)
  if (!boardName) {
    boardName = lastOpenedBoard() ?? 'default'
    if (boardName !== 'default' && !location.search) history.replaceState(null, '', boardUrl(boardName))
  }
  const app = new App(root, {
    boardName,
    library,
    live: !benchN && (isHosted() || params.has('live')),
    blank: params.has('live'),
    bench: benchN ? { n: Number(benchN), embeds, embedUrl } : undefined,
  })

  // Exposed for the automated tests and benchmarks.
  ;(window as any).__riff = { app, perf }

  void app.start()
}
