/**
 * Riff's tools: the one list of everything Riff lets a program do.
 *
 * This is Riff's foundation for working together. Each way in is a thin layer
 * over this list and adds no abilities of its own:
 *
 * - riff-mcp.ts    MCP servers (Claude Code, Claude Desktop, VS Code, ...)
 * - riff-tool.ts   the `riff` shell command
 * - copilot.ts     the canvas in the GitHub Copilot app
 * - host.ts        plain HTTP on this computer: GET /riff/tools, POST /riff/tool
 *
 * They all end in `RiffHost.tool`, which checks the input against this list and
 * runs it on the live board. To give Riff a new ability, add it here and there;
 * every way in has it at once. Anything a person can do in the app is reached
 * through `use_app` (src/buddy/commandList.ts); tests/tools.test.ts fails when
 * a menu entry or a drawing tool can't be.
 */
import { z } from 'zod'
import { COMMANDS_HELP } from '../src/buddy/commandList'
import { OPS_HELP } from './opsHelp'

export interface RiffTool {
  name: string
  title: string
  description: string
  input: z.ZodRawShape
}

/** What an agent should know before using any of them. */
export const RIFF_GUIDE =
  'Riff is an infinite canvas app. You and the person share boards: a board holds items, and a board can sit inside another board as an item (a nested board). These tools connect to the Riff the person is already running, if there is one. ' +
  'Tools use the board the person used last unless you pass `board`; every answer names the board it used, so pass that name from then on. ' +
  'If no browser tab shows the board (openViews is 0), call open_board and give the person the link. ' +
  'Use get_view to see what they are looking at and what they selected, read_board to read items, apply_ops to change the board ' +
  '(batch related changes into one call), show to move their view, and snapshot to look at the board as an image. ' +
  'Only change the board when the person asks. ' +
  'The library holds all of the person\'s boards and you can read every one of them, but only change the board they are on (it is read only across boards). ' +
  'list_boards with outline: true gives each board\'s outline; search_boards searches every board at once by words, so send several phrasings (synonyms, singular and plural, related terms); ' +
  'follow_connections walks from an item or board to what it connects to, on every board: arrows, links, mentions; ' +
  'to see what links to a note, call it with kinds ["link","mention"]: each one found has the words around the link (says), and says whether it points in or out; ' +
  'link things you write to what they are about, as [words](riff://<board>/<item id>) in the markdown of a document or note: links are how the person\'s notes hang together, on any board; ' +
  'read_board and find_items read any board by name; copy_items brings items from another board onto the one they are on, as copies or (shared: true) as the same thing on both. ' +
  'When you answer with something from a board, link it as [short label](riff://<board>/<item id>) (search hits carry it as cite) so the person can click to fly there. ' +
  'The person can also leave comments on the board: list_comments shows them, reply_comment answers one. ' +
  'Beyond the board, use_app runs anything the person can do in the app (navigation, diving, tools, the pointer, keys, search, bookmarks, the library), ' +
  'get_screen says what the app is showing, and point_at moves your companion cursor to show the person something. ' +
  'The person can also talk to you through that cursor: buddy_messages reads the conversation, buddy_reply answers it. ' +
  'Riff itself can be changed too: its settings, look (CSS), commands, toolbar buttons and item types live in the ~/.riff folder. ' +
  'Use read_riff_folder (read README.md there first) and write_riff_file when the person asks to change Riff, not a board; every change is recorded and can be undone with riff_folder_history.'

const boardArg = z.string().optional().describe('Board name. Default: the board the person used last.')
const boxSchema = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })

export const RIFF_TOOLS: RiffTool[] = [
  {
    name: 'open_board',
    title: 'Open the board',
    description: 'Get the link to the live board (and optionally open it in the default browser). The person and you both see and edit this board.',
    input: { board: boardArg, open: z.boolean().optional().describe('Also open it in the default browser on this computer.') },
  },
  {
    name: 'list_boards',
    title: 'List boards',
    description:
      'Every board in the library: name, when last saved, how many browser tabs show it, whether you may change it, and the board the person is on. ' +
      'With outline: true, also what each board holds (item counts, the titled things at its top level, its nested boards), so you know where to look before reading.',
    input: { outline: z.boolean().optional().describe('Include an outline of every board.') },
  },
  {
    name: 'read_board',
    title: 'Read the board',
    description:
      'Read items as structured data: id, type, position and size, text, colours, arrow ends, document text as markdown. ' +
      'Works on any board in the library (pass `board`); boards the person is not on are read only. ' +
      'By default reads the top level. Pass `inside` with a board/document/embed id to read what is inside it, in its own coordinates. ' +
      'Items with `children` contain more items.',
    input: {
      shared: z.boolean().optional().describe('Put the same documents, notes and apps there instead of copies. Default false.'),
      board: boardArg,
      inside: z.string().optional().describe('Id of a nested board, document or embed to read inside.'),
      deep: z.boolean().optional().describe('Include items at every depth, not just one level.'),
      region: boxSchema.optional().describe('Only items overlapping this box.'),
      docText: z.boolean().optional().describe('Include document text (default true).'),
      limit: z.number().int().positive().optional(),
    },
  },
  {
    name: 'find_items',
    title: 'Find items',
    description: 'Search one whole board (every depth) by text and/or type. Matches shape labels, notes, text, arrow labels, board titles, embed titles and URLs, and document text. To search every board, use search_boards.',
    input: {
      board: boardArg,
      text: z.string().optional(),
      type: z.enum(['shape', 'arrow', 'text', 'note', 'board', 'doc', 'embed', 'link', 'image', 'pdf', 'media', 'file', 'ink', 'custom', 'app']).optional(),
      inside: z.string().optional().describe('Only items inside this item, at any depth.'),
      fields: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe('Only items with these fields, e.g. {"status": "Doing"}; true matches any value.'),
    },
  },
  {
    name: 'search_boards',
    title: 'Search every board',
    description:
      'Search all the boards in the library at once (every depth: notes, shapes, text, documents, nested board titles, links, file names). ' +
      'It matches words, not meaning: every word of a query must appear. So send several phrasings of what you are after in one call ' +
      '(e.g. ["pricing", "price", "what we charge", "cost per seat"]). Hits found by more phrasings come first. ' +
      'Each hit names its board, item id, where it sits, and a cite link to paste into your answer. Read more with read_board (board, inside).',
    input: {
      queries: z.array(z.string().min(1)).min(1).max(12).describe('Several phrasings. Quotes keep a phrase together.'),
      boards: z.array(z.string()).optional().describe('Only these boards.'),
      type: z.enum(['shape', 'arrow', 'text', 'note', 'board', 'doc', 'embed', 'link', 'image', 'pdf', 'media', 'file', 'custom', 'app']).optional(),
      limit: z.number().int().positive().max(100).optional().describe('Default 30.'),
    },
  },
  {
    name: 'follow_connections',
    title: 'Follow connections',
    description:
      'Start at a thing (a note, document, labelled shape, file, nested board or whole board) and walk what it connects to, on every board: arrows (with their words), links, ' +
      'mentions of it, its name in other text, the same web page or file elsewhere, and what it sits on or holds. ' +
      'Use it for questions like "what does the launch depend on?" or "where else does this come up?"; use search_boards to find where to start. ' +
      'Nearest first, strongest connection first. Each result says how it is connected (for links in text, also the line the link is in), how many connections it has itself, and has a cite link. Changes nothing.',
    input: {
      board: boardArg,
      id: z.string().optional().describe('The item to start from. Leave out to start from the board itself.'),
      steps: z.number().int().min(1).max(4).optional().describe('How many connections away to go (default 1).'),
      kinds: z.array(z.enum(['arrow', 'link', 'mention', 'name', 'same', 'on', 'also'])).optional().describe('Only follow these. "also" is the same thing on another board. "on" is what a thing sits on or holds: leave it out to follow meaning, not layout.'),
      limit: z.number().int().positive().max(200).optional().describe('Default 40.'),
    },
  },
  {
    name: 'copy_items',
    title: 'Copy items from another board',
    description:
      'Copy items (and everything inside them) from any board onto the board the person is on. The other board is not changed. ' +
      'Documents keep their text, pictures and files their bytes, arrows the shapes they join. By default the copies land in the middle of what the person ' +
      'is looking at (inside the nested board they are in), sized to read well, and get selected so they see them. Answers with the new ids. ' +
      'With shared: true, documents, notes and apps are not copied: the same thing is then on both boards, and a change to what it says on one shows on the other. ' +
      'Use that when the person wants it to stay the same in both places ("put the PRD on this board too"); other items are still copied. ' +
      'Items with shared: true in read_board are on other boards already: changing their text changes it everywhere, so say so. use_app make_separate ends that for the selection.',
    input: {
      from: z.string().describe('The board to copy from.'),
      ids: z.array(z.string()).min(1).describe('Items to copy, from read_board, find_items or search_boards.'),
      board: boardArg,
      inside: z.string().optional().describe('Put the copies inside this nested board on the destination.'),
      at: z.object({ x: z.number(), y: z.number() }).optional().describe('Leave out unless the person named a place: Riff then picks a free spot they can see (beside their work, clear of the chat). Otherwise where the middle of the copies goes, in the coordinates of where they land.'),
      show: z.boolean().optional().describe('Select the copies in the person\'s view (default true).'),
    },
  },
  {
    name: 'apply_ops',
    title: 'Change the board',
    description: OPS_HELP,
    input: {
      board: boardArg,
      ops: z.array(z.object({ op: z.enum(['create', 'update', 'move', 'delete', 'group', 'ungroup', 'order']) }).passthrough()).min(1),
      show: z.boolean().optional().describe('Also glide the person\'s view to what changed (default false).'),
    },
  },
  {
    name: 'get_view',
    title: 'See what the person sees',
    description:
      'What the person is looking at right now: the visible region (top-level world coordinates), zoom, the item they have dived into, ' +
      'and the items they have selected (with full details). Use this to resolve "this", "these" or "here".',
    input: { board: boardArg },
  },
  {
    name: 'show',
    title: "Move the person's view",
    description: "Glide the person's view to items or a region, optionally diving into a board, document or embed. Use sparingly: it moves their screen.",
    input: {
      board: boardArg,
      ids: z.array(z.string()).optional().describe('Frame these items.'),
      region: boxSchema.optional().describe('Or frame this top-level world region.'),
      dive: z.string().optional().describe('Dive into this board, document or embed.'),
      select: z.boolean().optional().describe('Also select the items.'),
    },
  },
  {
    name: 'snapshot',
    title: 'Look at the board',
    description:
      'A PNG picture of part of the board, rendered by the open view. Default: what the person currently sees. ' +
      'Live websites and videos appear as labelled cards. Use it to check layout after changes.',
    input: {
      board: boardArg,
      ids: z.array(z.string()).optional().describe('Picture just these items.'),
      region: boxSchema.optional().describe('Or this top-level world region.'),
      maxSize: z.number().int().min(200).max(2000).optional().describe('Longest side in pixels (default 1200).'),
    },
  },
  {
    name: 'list_comments',
    title: 'Read comments',
    description:
      'Comments the person left on the board. Each has its conversation (person and agent messages), its status ' +
      '(waiting = the person asked and nobody has answered yet), what it is pinned on, the area it is about and the items in that area. ' +
      'Answer a waiting comment with reply_comment. Use snapshot with the area as `region` (top-level coordinates, when `inside` is null) to see it.',
    input: {
      board: boardArg,
      include: z.enum(['open', 'waiting', 'all']).optional().describe('open (default): not resolved. waiting: only ones waiting for an answer. all: resolved ones too.'),
      items: z.boolean().optional().describe('Include the items in each comment\'s area (default true).'),
    },
  },
  {
    name: 'reply_comment',
    title: 'Answer a comment',
    description: 'Reply in a comment thread on the board. The reply shows up in the thread right away, next to what the person pointed at. Keep it short, like a comment.',
    input: {
      board: boardArg,
      id: z.string().describe('The comment id from list_comments.'),
      text: z.string().min(1).describe('Your reply. Plain text; **bold**, `code` and - bullets are fine.'),
      by: z.string().optional().describe('Your name as shown on the reply, e.g. "Claude Code" or "Copilot".'),
      resolve: z.boolean().optional().describe('Also mark the comment resolved.'),
    },
  },
  {
    name: 'get_screen',
    title: 'See what the app shows',
    description:
      'What Riff is showing the person right now, beyond the board items: the board, which nested board or document they are inside, page or full screen, ' +
      'the tool, the selection, items in view, open panels (library, search, menu, comment), bookmarks, and where their pointer is and what it is over.',
    input: { board: boardArg },
  },
  {
    name: 'use_app',
    title: 'Use the app',
    description: COMMANDS_HELP,
    input: {
      board: boardArg,
      command: z.string().describe('One of the commands above.'),
      args: z.record(z.string(), z.any()).optional().describe('The command\'s arguments.'),
    },
  },
  {
    name: 'point_at',
    title: 'Point at something',
    description: 'Move your companion cursor to items (or a spot, top-level board coordinates) and show a word or two next to it, so the person sees what you mean. Does not change anything.',
    input: {
      board: boardArg,
      ids: z.array(z.string()).optional(),
      at: z.object({ x: z.number(), y: z.number() }).optional(),
      say: z.string().max(200).optional().describe('A short label, e.g. "this one" or "the gap is here".'),
    },
  },
  {
    name: 'buddy_messages',
    title: 'Read the companion conversation',
    description: 'What the person said to their companion cursor and what was answered. Status waiting means they asked and nobody has answered: answer with buddy_reply.',
    input: { last: z.number().int().positive().optional().describe('How many recent messages (default 20).') },
  },
  {
    name: 'buddy_reply',
    title: 'Answer through the companion',
    description: 'Answer the person in their companion conversation (the chat in the bottom-right corner). Keep it short.',
    input: { text: z.string().min(1), by: z.string().optional().describe('Your name, e.g. "Claude Code".') },
  },
  {
    name: 'read_riff_folder',
    title: "Read Riff's own folder",
    description:
      "Riff's settings, style and extensions live in ~/.riff and apply live, without a reload. Without path: the files there, " +
      'what Riff made of them (settings problems, extensions on, off or failed with the error) and recent history. ' +
      'With path: one file (README.md explains everything: read it before your first change).',
    input: { path: z.string().optional().describe('README.md, settings.json, style.css or extensions/<name>.ts|js|mjs') },
  },
  {
    name: 'write_riff_file',
    title: 'Change Riff itself',
    description:
      'Write a whole file in ~/.riff (settings.json, style.css or extensions/<name>.ts|js|mjs), or remove one. Open Riff tabs apply it within a second, ' +
      "and the answer says how it went: compile errors, settings problems, whether the extension loaded or failed and why. Fix and write again if it failed. " +
      'Each write is recorded in the folder history with your note. Only do this when the person asked to change Riff.',
    input: {
      path: z.string().describe('settings.json, style.css or extensions/<name>.ts|js|mjs'),
      text: z.string().optional().describe('The whole new file.'),
      remove: z.boolean().optional().describe('Remove the file instead.'),
      note: z.string().optional().describe('What you changed and why, in a few words. Shown in the history.'),
    },
  },
  {
    name: 'riff_folder_history',
    title: "Riff folder history",
    description: 'Recorded versions of ~/.riff, newest first. Pass restore with an id to put the folder back the way it was then (recorded as a new version, so it can be undone too).',
    input: { limit: z.number().int().positive().optional(), restore: z.string().optional().describe('A version id from the list.') },
  },
]

const byName = new Map(RIFF_TOOLS.map((t) => [t.name, t]))

export interface ToolManifestEntry {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
}

/** The list as plain JSON, with JSON Schema inputs: all another way in needs to offer the tools. */
export const toolManifest = (): ToolManifestEntry[] =>
  RIFF_TOOLS.map((t) => {
    const { $schema: _, ...inputSchema } = z.toJSONSchema(z.looseObject(t.input), { io: 'input' }) as Record<string, unknown>
    return { name: t.name, title: t.title, description: t.description, inputSchema }
  })

/** Checks a call's input, whichever way it came in. Throws with what is wrong, in words an agent can act on. */
export const checkToolInput = (name: string, input: Record<string, unknown>) => {
  const t = byName.get(name)
  if (!t) return
  const r = z.looseObject(t.input).safeParse(input)
  if (!r.success) throw new Error(`${name}: ${r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
}
