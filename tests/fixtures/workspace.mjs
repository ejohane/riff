// A small working library, as board ops: a daily note, a roadmap, a PRD, a
// design doc, a sprint, a retro and a team status board that refer to each
// other the way real ones do. Used by the tests and the recording.
const note = (ref, x, y, text, color, more = {}) => ({ op: 'create', ref, type: 'note', x, y, w: 220, h: 200, text, color, ...more })
const shape = (ref, x, y, text, color, more = {}) => ({ op: 'create', ref, type: 'shape', x, y, w: 240, h: 110, text, color, ...more })
const doc = (ref, x, y, markdown, more = {}) => ({ op: 'create', ref, type: 'doc', x, y, w: 520, h: 460, markdown, ...more })
const arrow = (from, to, text) => ({ op: 'create', type: 'arrow', from: `$${from}`, to: `$${to}`, ...(text ? { text } : {}) })

export const workspace = {
  Roadmap: [
    shape('s', 0, 0, 'Share links', 'blue'),
    shape('l', 420, 0, 'Launch to everyone', 'green'),
    shape('m', 420, 260, 'Phone app', 'orange'),
    note('p', 0, 260, 'Pricing page has to go live the same day', 'pink'),
    arrow('s', 'l', 'blocks'), arrow('p', 'l', 'needed for'), arrow('l', 'm', 'then'),
  ],
  'Share links': [
    doc('prd', 0, 0, '# Share links PRD\n\nPeople want to show a board to someone who does not have Riff.\n\n## What it does\n\n- One click makes a link\n- The link opens read only\n- Turning it off works at once\n\n## Not now\n\nEditing through a link.'),
    doc('tdd', 720, 0, '# Link service design\n\nHow we build what the Share links PRD asks for.\n\n## Parts\n\n1. A token per board\n2. A read-only viewer\n3. A switch to turn it off'),
    note('q', 260, 620, 'Do links expire? Ask Priya', 'yellow'),
    note('r', 760, 620, 'Risk: old links stay in the cache for a minute', 'pink'),
    arrow('tdd', 'prd', 'builds'), arrow('q', 'prd', 'about'), arrow('r', 'tdd', 'risk for'),
  ],
  'Sprint 14': [
    { op: 'create', ref: 'doing', type: 'board', x: 0, y: 0, w: 620, h: 760, title: 'Doing', color: 'blue' },
    { op: 'create', ref: 'next', type: 'board', x: 700, y: 0, w: 620, h: 760, title: 'Up next', color: 'orange' },
    note('v', 40, 90, 'Read-only viewer, from the Link service design', 'blue', { parent: '$doing' }),
    note('t', 320, 90, 'Make and store tokens', 'blue', { parent: '$doing' }),
    note('o', 740, 90, 'Switch to turn a link off', 'orange', { parent: '$next' }),
    note('c', 1020, 90, 'Clear the cache when a link is turned off', 'orange', { parent: '$next' }),
    arrow('t', 'v', 'first'), arrow('o', 'c', 'needs'),
  ],
  'Retro 13': [
    note('g', 0, 0, 'Went well: the daily note kept everyone in step', 'green'),
    note('b', 300, 0, 'Got stuck: nobody owned the cache', 'pink'),
    note('a', 600, 0, 'Try: name an owner for each risk in the Link service design', 'blue'),
    arrow('b', 'a', 'so'),
  ],
  'Team status': [
    shape('priya', 0, 0, 'Priya: Share links', 'green'),
    shape('sam', 320, 0, 'Sam: read-only viewer', 'orange'),
    shape('lee', 640, 0, 'Lee: pricing page', 'purple'),
    note('w', 320, 220, 'Waiting on the Share links PRD being signed off', 'yellow'),
    arrow('w', 'sam', 'holds up'),
  ],
  Today: [
    doc('d', 0, 0, '# Tuesday\n\nMorning: read the Share links PRD again. The question about expiry is still open.\n\nAfternoon: Sprint 14 planning, then write up Retro 13.\n\n- [x] Reply to Priya\n- [ ] Sign off the Link service design'),
    note('i', 640, 0, 'Idea: a link that shows a board changing live', 'yellow'),
    note('k', 640, 260, 'Lunch with Lee about pricing', 'green'),
    arrow('i', 'd'),
  ],
}
