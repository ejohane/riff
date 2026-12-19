import './styles.css'
import { App } from './app'
import { isHosted } from './sync/hosted'
import { perf } from './perf/monitor'

const params = new URLSearchParams(location.search)
const benchN = params.get('bench')
const embeds = Number(params.get('embeds') ?? 10)
const embedUrl = params.get('embedUrl') ?? `${location.origin}${import.meta.env.BASE_URL}bench-embed.html`

const app = new App(document.getElementById('app')!, {
  boardName: params.get('board') ?? (benchN ? `bench-${benchN}-${embeds}` : 'default'),
  live: !benchN && (isHosted() || params.has('live')),
  blank: params.has('live'),
  bench: benchN ? { n: Number(benchN), embeds, embedUrl } : undefined,
})

// Exposed for the automated tests and benchmarks.
;(window as any).__riff = { app, perf }

void app.start()
