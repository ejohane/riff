/** The apply_ops tool description: the whole vocabulary an agent needs, in one place. */
export const OPS_HELP = `Change the board. Pass a list of ops; they apply together as one step (the person can undo it with Cmd+Z). Everything is checked first: if any op is invalid, nothing changes and the error names the op.

Coordinates: top-level items use world units (x right, y down). Items inside a nested board, document or embed use that item's own units, with (0,0) at its top-left. Read the board first so new items don't overlap existing ones. Typical sizes: shape 160x90, note 200x200, text 24px, document 440x320, board 960x600.

Refer to items by id, or to items created earlier in the same call by "$ref".

create  {op:"create", type, ref?, parent?, ...}
  shape:  x, y, w?, h?, kind? (rect|ellipse|diamond|triangle|hexagon|parallelogram|cylinder|pill), text? (label), color?, fill? (none|tint|solid), dash? (solid|dashed|dotted), size? (outline), fontSize?
  text:   x, y, text, color?, fontSize? (16|24|36|56), w? (wrap width)
  note:   x, y, w?, h?, text, color? (yellow|pink|green|blue)
  formatted text: shapes, text, notes and arrows take markdown instead of text for bold and the rest, e.g. "markdown":"Ship **Friday**, not _Monday_". Marks: **bold** _italic_ <u>underline</u> ~~strike~~ \`code\` ==highlight==, and for size or colour of some words or lines <span size="XL" color="red">…</span> (size S|L|XL, relative to the item's own; colour a name or hex), e.g. "<span size=\"XL\">**Launch**</span>\\nowner <span color=\"blue\">Erik</span>". Reading gives markdown alongside text when an item has formatting.
  arrow / line: from, to (each an item id, "$ref", or {x,y}; ends on items attach and follow them), fromAt?/toAt? (which spot on the item: top|right|bottom|left, or {x,y} from 0 to 1 across its box; leave out and Riff picks the best side; elbow arrows go around the items), text? (label), route? (straight|curve|elbow), startHead?/endHead? (none|arrow|triangle|dot|bar|diamond), color?, dash?, size?
  board:  x, y, w?, h?, title  (a nested board: a board inside this one; put items in it with parent)
  doc:    x, y, w?, h?, markdown, title?  (title names it; without one it goes by its first line. Rich text document, GitHub markdown: # to ### headings, - bullets, 1. lists, - [ ] checklists, > quotes, \`\`\`lang fenced code, | tables |, [links](url), **bold** _italic_ \`code\` ~~strike~~, ---)
  embed:  x, y, w?, h?, url, title?  (live website, YouTube or Figma link)
  link:   x, y, url, title?  (link card: the open board fills in the page's title, summary and picture)
  ink:    points [[x,y], ...], color?, size?, highlight?  (freehand stroke: circle things, underline, sketch)
  app:    x, y, w?, h?, title, html, state?  (a small web app saved inside the board: kanban, timeline, poll, calculator… Write one self-contained HTML page with inline <style> and <script>; no network, no external files. It gets a global \`riff\`: riff.state (its saved JSON), riff.setState(patch) to save, riff.onState(fn) called now and on every change (its own setState, undo, your updates): render from state there. Keep all data in state so it is saved, synced and readable here.)
  custom: x, y, w?, h?, custom (the item type's name), data? (plain JSON)  (an item type added by an extension in ~/.riff/extensions; read_board shows existing ones with their custom name and data)
  parent: put the item inside a board, document or embed; x, y are then in that item's own units.
  While the person is inside a nested board (get_view focus), items without parent belong to it and stay with it (x, y still in top-level coordinates, like the view); parent: null puts one on the top level. A nested board keeps the size it has: past its edges it goes on forever for someone inside it, but from outside only what is within its frame shows. So when you put things in one with parent, lay them out within its frame, or make the board big enough first.
  colors: black, red, blue, green, orange, purple, grey, white, or #rrggbb.
update  {op:"update", id, ...any create field to change...}. Documents also take markdown (replace) or appendMarkdown. Arrows take new from/to and fromAt/toAt (null: Riff picks). Custom items take data (merged in; null removes a field). Apps take html (replaces the app) and state (merged in; null removes a field).
move    {op:"move", ids, dx, dy}  (contents and attached arrows come along)
delete  {op:"delete", ids}  (contents too)
group / ungroup  {op:"group", ids}
order   {op:"order", ids, to: "front"|"back"}

Example, a two-step flowchart:
[{"op":"create","ref":"a","type":"shape","x":0,"y":0,"text":"Draft"},
 {"op":"create","ref":"b","type":"shape","kind":"diamond","x":260,"y":-10,"text":"Approved?"},
 {"op":"create","type":"arrow","from":"$a","to":"$b"}]

Returns the new ids by ref.`
