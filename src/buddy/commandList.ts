/**
 * Everything the person can do in Riff, as named commands an agent can run in
 * the person's open tab (the `use_app` tool). Kept free of browser code so the
 * server can put the same list in the tool's description.
 *
 * The person's companion runs these through its own cursor: it flies to where
 * the command happens, so the person always sees what it is doing.
 */
export interface CommandSpec {
  args?: string
  help: string
}

export const APP_COMMANDS: Record<string, CommandSpec> = {
  // Seeing and moving around
  zoom_to_fit: { help: 'Fit everything on the current board in view (Shift+1).' },
  zoom_to_selection: { help: 'Fit the selection in view (Shift+2).' },
  zoom_in: { help: 'Zoom in one step (Cmd +).' },
  zoom_out: { help: 'Zoom out one step (Cmd -).' },
  reset_zoom: { help: 'Zoom to 100% (Cmd 0).' },
  go_to: { args: '{ids?: string[], region?: {x,y,w,h}}', help: 'Fly the view to items (any depth: dives into the boards around them) or to a top-level region.' },
  back: { help: 'Go back to where the view was before the last jump (Alt+Left).' },
  // Diving
  dive: { args: '{id}', help: 'Dive into a board, document, note or embed (double-click). A document opens as a page.' },
  exit: { help: 'Back out one level (Esc).' },
  exit_to: { args: '{id: string|null}', help: 'Jump out to a level of the breadcrumb (null = the root board).' },
  fullscreen: { args: '{id?}', help: 'Full screen the item (or the selection, or the item you are in) (F).' },
  exit_fullscreen: { help: 'Leave full screen.' },
  // Selecting and arranging
  select: { args: '{ids: string[]}', help: 'Select these items (empty list clears).' },
  select_all: { help: 'Select everything on the current level (Cmd+A).' },
  delete_selection: { help: 'Delete the selection (Delete).' },
  duplicate: { help: 'Duplicate the selection (Cmd+D).' },
  make_separate: { args: '{ids?: string[]}', help: 'Items that are also on other boards (shared: true in read_board) keep what they say and stop changing with the others. Without ids: the selection.' },
  group: { help: 'Group the selection (Cmd+G).' },
  ungroup: { help: 'Ungroup the selection (Shift+Cmd+G).' },
  lock: { help: 'Lock or unlock the selection (Shift+Cmd+L).' },
  unlock_all: { help: 'Unlock everything.' },
  bring_to_front: { help: 'Bring the selection to the front (]).' },
  send_to_back: { help: 'Send the selection to the back ([).' },
  align: { args: '{to: left|hcenter|right|top|vcenter|bottom}', help: 'Align the selection.' },
  distribute: { args: '{axis: x|y}', help: 'Space the selection evenly.' },
  style: {
    args: '{color?, fill?: none|tint|solid, kind?: rect|ellipse|diamond|triangle|hexagon|parallelogram|cylinder|pill, size?: number, dash?: solid|dashed|dotted, textSize?: S|M|L|XL, align?: start|middle|end, route?: straight|curve|elbow, startHead?, endHead?}',
    help: 'Restyle the selection with the style bar (and set the style for what is drawn next).',
  },
  undo: { help: 'Undo the last change, the person\'s or yours (Cmd+Z).' },
  redo: { help: 'Redo (Shift+Cmd+Z).' },
  // Tools and adding things
  set_tool: { args: '{tool: select|draw|highlight|eraser|hand|shape|arrow|line|text|note|comment}', help: 'Pick a tool, as the toolbar does. Then use `pointer` to draw with it.' },
  add_doc: { help: 'Add an empty document in the middle of the view and start writing in it.' },
  add_board: { help: 'Add an empty nested board in the middle of the view.' },
  add_embed: { args: '{url}', help: 'Embed a live website, YouTube or Figma link in the middle of the view.' },
  type_text: { args: '{text}', help: 'Type into whatever is being edited (a document, note, label or text field) at the caret.' },
  toggle_grid: { help: 'Show or hide the dot grid (Cmd+\').' },
  toggle_map: { help: 'Show or hide the minimap (M).' },
  // Finding things
  search: { args: '{query?}', help: 'Open search (/) with this query typed in: this board first, then their other boards. The person sees the results; Enter in `keys` goes to the first.' },
  close_search: { help: 'Close search.' },
  follow_connections: { args: '{id?, board?}', help: 'Show the person what an item connects to, on every board (X): it sits in the middle with its connections around it. Without id: the board itself. To read connections yourself use the follow_connections tool.' },
  bookmark: { args: '{name?}', help: 'Bookmark the current view (B).' },
  go_to_bookmark: { args: '{name}', help: 'Fly to a bookmark by name.' },
  comment: { help: 'Start a comment on the selection (Shift+C).' },
  list_commands: { help: "Every command of Riff's menus and of the person's extensions in ~/.riff, with its id, shortcut and whether it can run right now. Changes nothing." },
  run_command: { args: '{id}', help: 'Run one of those commands by id.' },
  // Boards and the library
  open_library: { help: 'Show the library: all boards (Cmd+O).' },
  close_library: { help: 'Close the library.' },
  open_board: { args: '{name}', help: 'Open another board in the person\'s tab (the page changes to it).' },
  new_board: { args: '{name, open?: boolean}', help: 'Make a new empty board in the library (and open it if open is true).' },
  rename_board: { args: '{name, to}', help: 'Rename a board.' },
  delete_board: { args: '{name}', help: 'Move a board to the trash (the library offers Undo). Only when the person asks.' },
  export: { args: '{format: png|svg, scope?: auto|all}', help: 'Download a picture of the selection or the whole board.' },
  save_file: { help: 'Save the board as a .riff file (Cmd+S).' },
  shortcuts: { help: 'Show the list of shortcuts (?).' },
  // Raw input: anything else the person can do
  keys: { args: '{combo: string}', help: 'Press a key or shortcut, e.g. "Escape", "Enter", "cmd+z", "shift+1", "r". Same as the person pressing it.' },
  pointer: {
    args: '{action: click|double_click|drag|right_click, at?: {x,y}, on?: itemId, path?: [[x,y],...], screen?: boolean, shift?, alt?, meta?}',
    help:
      'Use the pointer with the current tool, like the person\'s mouse. `at`/`path` are top-level board coordinates (or window pixels with screen: true); `on` clicks the middle of an item. ' +
      'drag moves along `path` with the button held: with the draw tool it draws ink, with shape/arrow tools it makes them, with select it moves or brush-selects. Toolbar buttons can be clicked with screen: true.',
  },
}

export const COMMANDS_HELP =
  'Use Riff the way the person does, in their open tab: run one of these commands. Your companion cursor flies to where each one happens so the person sees what you do.\n' +
  Object.entries(APP_COMMANDS)
    .map(([n, c]) => `${n}${c.args ? ' ' + c.args : ''}: ${c.help}`)
    .join('\n')
