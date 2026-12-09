/**
 * dsh-plugin-trellis-statusline — browser half.
 *
 * Shipped in the module-loader bundle form: this file's only job is to register a factory
 * with the shell's loader, which materializes it as a plugin when the web shell needs it.
 * `react` is resolved from the platform baseline, so this bundle requests nothing else.
 *
 * Two additive surfaces, one per session state:
 *
 * - `conversation.session.header.actions` — the title-adjacent actions row, immediately right of
 *   the session-preset selector — carries the pill in an ordinary conversation;
 * - `conversation.input.dock` — the composer's own flow row above the input card — carries it in
 *   a brand-new (blank) session, whose header the shell hides.
 *
 * Both ask the Host half over the private `/trellis-statusline` channel and render nothing at all
 * when there is nothing to say — a conversation must not grow a control for a capability it is
 * not using.
 *
 * It registers its own locale namespace and lets the seat project `t`, which is how the
 * official same-header cells stay translatable without re-registering on a locale change.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-trellis-statusline',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    /**
     * Portals. The one thing an in-tree overlay cannot do in this shell: the session header's
     * title cluster clips and masks its overflow, so the dropdown has to be rendered under
     * document.body instead of inside the seat (the seat's own contract says as much:
     * "conversation.session.header.actions" — overlays must portal). react-dom is a platform
     * seed word, resolved from the shell's frozen module table next to react.
     */
    const ReactDOM = require('react-dom')

    const name = 'dsh-plugin-trellis-statusline'
    const inject = ['slots', 'locale', 'timer']

    /** Named-route prefix the Host half owns on the composition's web server. */
    const ROUTE_PREFIX = '/trellis-statusline'
    const ENDPOINT_READ = 'task/read'

    /** The seat: title-adjacent session actions, in ascending order. */
    const SEAT = 'conversation.session.header.actions'
    const CELL_ID = 'trellis-statusline'
    /**
     * Right of the session-preset selector (`agent-preset`, order -10) and left of the
     * background-jobs counter (`job-list`, order 20). The title-adjacent row has room for a
     * task title where the right-aligned utilities row does not.
     */
    const CELL_ORDER = 10

    /**
     * The second seat: the composer's input dock — a session-scoped `list` row that renders in
     * **both** session states, so the brand-new-session pill needs no measurement at all. The
     * composer stack is `HeroShell → heroWorkspaceRow → conversation.input.dock → inputBar`, so
     * this row sits directly above the input card.
     *
     * Two measurements are behind this choice and both are worth keeping:
     *
     * 1. `conversation.composer.dock` — the row *below* the card — renders nothing in a blank
     *    session: its render site is gated on `variant === "composer"` while the hero passes
     *    `"hero"` (`dsh-client-ui-conversation/lib/client.js:16259`). Read the render site, not
     *    the catalog description ("below the composer card").
     * 2. The first version therefore used the frame-wide `shell.overlay` and positioned itself
     *    under the card by measuring. That works, but `shell.overlay` is shared, unmanaged space:
     *    the sibling `dsh-plugin-ollama-usage` anchors its own hero pill there, and the two landed
     *    13px apart (gap 6 vs 8 + a half-height offset) — overlapping by ~40% instead of stacking.
     *    Nothing in the shell arranges overlay entries; each cell owns its coordinates.
     *
     * A flow row cannot collide with anyone, which is what this seat buys.
     */
    const DOCK_SEAT = 'conversation.input.dock'
    const DOCK_CELL_ID = 'trellis-statusline-dock'
    /** Behind the composer's own queue row (order 20): our pill is ambient, the queue is content. */
    const DOCK_CELL_ORDER = 30

    const REFRESH_INTERVAL_MS = 10_000

    /**
     * Geometry of the portaled dropdown: a 12px viewport gutter, 6px from the pill, the widest
     * the menu may get, and the room below which it prefers to open upwards (the composer dock
     * sits against the viewport's bottom edge).
     */
    const MENU_EDGE = 12
    const MENU_GAP = 6
    const MENU_MAX_WIDTH = 460
    const MENU_MAX_HEIGHT = 420
    const MENU_MIN_HEIGHT = 120
    const MENU_MIN_ROOM = 240

    /**
     * Statuses this seat has words for. Trellis' full vocabulary is
     * `planning | in_progress | review | completed` (`task.py`'s `--status` help); the session
     * pointer is the only source and it is unfiltered, so any of the four can arrive. Anything
     * outside this table falls back to a generic word rather than leaking a raw token into the
     * header.
     */
    const STATE_KEYS = {
      in_progress: 'state.in_progress',
      planning: 'state.planning',
      review: 'state.review',
      completed: 'state.completed',
    }
    const STATE_UNKNOWN = 'state.unknown'

    /**
     * The only two roles there are (R7): the tree's top ancestor is the one and only parent
     * task, and every other member — grandchildren included — is a subtask. There is no third
     * label to pick, which is what makes the header readable on an arbitrarily deep tree.
     */
    const ROLE_KEYS = { root: 'role.root', child: 'role.child' }

    /** Simplified Chinese dictionary (the key-set source of truth). */
    const zh = {
      'state.in_progress': '进行中',
      'state.planning': '规划中',
      'state.review': '审核中',
      'state.completed': '已完成',
      'state.unknown': '未知状态',
      'role.root': '父任务',
      'role.child': '子任务',
      'menu.aria': 'Trellis 任务树',
      'workspace.count': '工作区 {n} 个活动任务',
      'workspace.menu.aria': '工作区活动任务',
    }
    /** English dictionary, key-identical to the Chinese source of truth. */
    const en = {
      'state.in_progress': 'in progress',
      'state.planning': 'planning',
      'state.review': 'in review',
      'state.completed': 'completed',
      'state.unknown': 'unknown state',
      'role.root': 'parent task',
      'role.child': 'subtask',
      'menu.aria': 'Trellis task tree',
      'workspace.count': '{n} active task(s) in workspace',
      'workspace.menu.aria': 'Active tasks in workspace',
    }

    /**
     * Theme tokens only, so the pill follows light/dark without its own palettes.
     *
     * The chevron is drawn with two borders rather than a `▾` character: same reasoning as the
     * tree indent, which uses nesting margins instead of `├`/`└` — a glyph depends on the font
     * the user happens to run.
     */
    const CSS = [
      '.trellis-statusline{box-sizing:border-box;min-width:0;max-width:100%;align-items:center;display:inline-flex;position:relative;font-size:12px;line-height:18px}',
      '.trellis-statusline-pill{box-sizing:border-box;min-width:0;max-width:100%;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:0;border-radius:8px;align-items:center;gap:4px;padding:2px 8px;font:inherit;white-space:nowrap;display:inline-flex}',
      'button.trellis-statusline-pill{cursor:pointer}',
      'button.trellis-statusline-pill:hover{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary)}',
      'button.trellis-statusline-pill:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}',
      // The seat's anchor is `display:contents` (a pure addressable surface), so a list entry is a
      // direct child of the composer's *column* stack: one row each. That contract — the catalog
      // calls the seat "full-width entries above the composer card" — is right for the queue/todo/
      // goal panels, but it splits two compact pills that belong on one line. The anchor is
      // therefore turned into a wrapping row; full-width entrants still take a line of their own.
      // `!important` is required because the shell sets `display:contents` inline.
      '[data-slot="conversation.input.dock"]{display:flex !important;flex-flow:row wrap;justify-content:center;align-items:center;gap:var(--dsh-composer-stack-gap,6px)}',
      // `inline-flex` + no width: the pill sizes to its content so it can share that line.
      '.trellis-statusline-dock{box-sizing:border-box;display:inline-flex;align-items:center;min-width:0}',
      '.trellis-statusline-priority{flex:none;color:var(--dsw-alias-brand-primary);font-weight:500;font-variant-numeric:tabular-nums}',
      '.trellis-statusline-title{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      // The workspace-activity pill: the same pill, same font, same colour — no role chip, because
      // a workspace listing is not one task in a tree. What it does carry is a leading glyph: a
      // fixed 14x14 box that never shrinks, painted in the pill's own colour so it follows the
      // light/dark theme like the text does. `data-kind` is kept as a semantic hook but
      // deliberately carries no styling of its own: a de-emphasised pill next to the task pill read
      // as an inconsistency, not as a signal. The chevron appears only when the Host sent a task
      // list, so a count nothing can open still looks exactly as inert as it is.
      '.trellis-statusline-glyph{flex:none;width:14px;height:14px;display:block;color:currentColor}',
      '.trellis-statusline-count{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.trellis-statusline-separator{flex:none;opacity:.6}',
      '.trellis-statusline-state{flex:none}',
      '.trellis-statusline[data-status="in_progress"] .trellis-statusline-state{color:var(--dsw-alias-state-success-primary)}',
      '.trellis-statusline[data-status="planning"] .trellis-statusline-state{color:var(--dsw-alias-state-warn-primary)}',
      '.trellis-statusline-role{flex:none;border-radius:4px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);padding:0 4px;font-size:11px;line-height:16px}',
      '.trellis-statusline-role[data-role="root"]{color:var(--dsw-alias-brand-primary)}',
      '.trellis-statusline-chevron{flex:none;width:5px;height:5px;margin-left:2px;border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;transform:rotate(45deg) translate(-1px,-1px)}',
      '.trellis-statusline-chevron[data-open="true"]{transform:rotate(-135deg) translate(-1px,-1px)}',
      // The dropdown is portaled to document.body and positioned with the measured fixed
      // coordinates (see `dropdown`); the top/left here are only the fallback a shell that cannot
      // measure degrades to. The z-index matches the shell's own portaled header menu, which
      // documents the same band ("above the right sidebar (at most 40), below modal overlays (1000)").
      // The type scale is pinned here because the portal left the pill's font box behind: an
      // inherited `body` size rendered the whole menu one step too large.
      '.trellis-statusline-menu{position:fixed;top:12px;left:12px;z-index:100;box-sizing:border-box;font-size:12px;line-height:18px;min-width:240px;max-width:min(460px,calc(100vw - 24px));max-height:min(60vh,420px);overflow:auto;margin:0;padding:4px;list-style:none;background:var(--dsw-alias-bg-overlay);border:.5px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:var(--dsw-elevation-prominent,0 8px 24px rgb(0 0 0 / 18%));color:var(--dsw-alias-label-primary)}',
      '.trellis-statusline-menurow{box-sizing:border-box;align-items:center;gap:6px;padding:3px 8px;border-radius:6px;white-space:nowrap;overflow:hidden;display:flex}',
      '.trellis-statusline-menurow:not([data-depth="0"]){border-left:1px solid var(--dsw-alias-border-l1)}',
      '.trellis-statusline-menurow[data-current="true"]{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-brand-primary)}',
      '.trellis-statusline-menurow[data-current="true"] .trellis-statusline-menustate{color:var(--dsw-alias-brand-primary)}',
      '.trellis-statusline-menupriority{flex:none;font-variant-numeric:tabular-nums;opacity:.9}',
      '.trellis-statusline-menutitle{min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.trellis-statusline-menustate{flex:none;color:var(--dsw-alias-label-secondary)}',
    ].join('\n')

    const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
    const readText = (value) => (typeof value === 'string' ? value.trim() : '')

    /** Depth ceiling for decoding a tree: the Host sends a shallow one, and a malformed reply
     * must not be able to recurse the browser half off the stack. */
    const NODE_MAX_DEPTH = 8

    function errorMessage(error) {
      if (error === null || error === undefined) return 'unknown error'
      const message = error.message
      if (typeof message === 'string' && message.length > 0) return message
      return String(error)
    }

    /**
     * Chinese unless the locale service says otherwise — the same default the sibling plugin
     * uses, so a service that cannot answer does not silently flip the UI to English.
     */
    function activeIsChinese(locale) {
      try {
        const active = readText(locale.getLocale().active)
        return active.length === 0 ? true : active.indexOf('zh') === 0
      } catch {
        return true
      }
    }

    /**
     * Re-narrow the Host half's reply rather than trusting it. Anything that is not exactly
     * `{ status: 'ok', task: { title, status, ... } }` means "nothing to show" — the same
     * `null` this seat renders for a session without a task.
     *
     * `tree` is optional and decoded defensively: a tree the browser half cannot trust is
     * dropped rather than partially rendered, which degrades to the plain pill.
     */
    function decodeTask(value) {
      if (!isRecord(value) || value.status !== 'ok' || !isRecord(value.task)) return null
      const id = readText(value.task.id)
      const title = readText(value.task.title)
      const status = readText(value.task.status)
      if (title.length === 0 || status.length === 0) return null

      const task = { id, title, status, priority: readText(value.task.priority), tree: null }
      const tree = decodeNode(value.tree, 0)
      // A tree that does not contain the task it claims to describe is unusable: both the role
      // chip and the highlight are keyed off that id.
      if (tree !== null && id.length > 0 && containsId(tree, id)) task.tree = tree
      return task
    }

    /**
     * The workspace-activity reply: `{ status: 'workspace', activeTasks, tasks }`.
     *
     * This is what a session the session pointer does not name gets instead of a task. The count
     * is the pill; `tasks` is what its dropdown opens into. Neither is presented as this
     * session's task (prd.md R1/R2), so the pill keeps no title of its own.
     *
     * Only a positive safe integer counts; `0`, a negative, a float or a missing field all mean
     * "nothing to show". `tasks` is decoded defensively and is optional: a Host that predates the
     * list still yields the count, and the pill degrades to the old non-interactive form rather
     * than opening an empty menu.
     */
    function decodeWorkspace(value) {
      if (!isRecord(value) || value.status !== 'workspace') return null
      const count = value.activeTasks
      if (!Number.isSafeInteger(count) || count <= 0) return null
      const tasks = []
      if (Array.isArray(value.tasks)) {
        for (const entry of value.tasks) {
          const node = decodeNode(entry, 0)
          if (node !== null) tasks.push(node)
        }
      }
      return { count, tasks }
    }

    /** Fill the `{n}` placeholder of the one parameterised dictionary entry. */
    function formatCount(template, count) {
      return template.split('{n}').join(String(count))
    }


    /**
     * One tree node. The shape is the Host's `{ id, title, status, priority?, current?,
     * children? }`; anything unrecognised inside it is skipped instead of being trusted.
     */
    function decodeNode(value, depth) {
      if (!isRecord(value) || depth > NODE_MAX_DEPTH) return null
      const id = readText(value.id)
      const title = readText(value.title)
      const status = readText(value.status)
      if (id.length === 0 || title.length === 0 || status.length === 0) return null

      const node = {
        id,
        title,
        status,
        priority: readText(value.priority),
        current: value.current === true,
        children: [],
      }
      if (Array.isArray(value.children)) {
        for (const child of value.children) {
          const decoded = decodeNode(child, depth + 1)
          if (decoded !== null) node.children.push(decoded)
        }
      }
      return node
    }

    /** Whether `id` names a node anywhere in the decoded tree. */
    function containsId(node, id) {
      if (node.id === id) return true
      return node.children.some((child) => containsId(child, id))
    }

    /**
     * Depth-first rows for the dropdown, each carrying its own indent level. Kept as data (not
     * nested markup) so the menu stays a flat list the owner can scroll.
     */
    function flattenRows(node, depth, rows) {
      rows.push({ node, depth })
      for (const child of node.children) flattenRows(child, depth + 1, rows)
      return rows
    }

    function makeApply(ctx) {
      const h = React.createElement
      const copy = activeIsChinese(ctx.locale) ? zh : en

      /**
       * The workspace-activity glyph: a 14x14 list-checks drawn inline on the platform's figma
       * 14x14 artboard, `stroke:currentColor` — the same icon language the official status glyphs
       * in `dsh-client-ui-conversation` use, and the same artboard the sibling ollama-usage pill
       * reserves for its glyph box. Decoration only: `aria-hidden`, `focusable="false"`, no
       * handler and no tab stop, whether the pill around it is a button or a plain span.
       */
      function workspaceGlyph() {
        return h(
          'svg',
          {
            className: 'trellis-statusline-glyph',
            viewBox: '0 0 14 14',
            width: 14,
            height: 14,
            fill: 'none',
            'aria-hidden': 'true',
            focusable: 'false',
          },
          h('path', {
            d: 'M1.75 9.92L2.92 11.08L5.25 8.75M1.75 4.08L2.92 5.25L5.25 2.92M7.58 3.5H12.25M7.58 7H12.25M7.58 10.5H12.25',
            stroke: 'currentColor',
            strokeWidth: 1.4,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
          }),
        )
      }

      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.dataset.plugin = name
        tag.textContent = CSS
        document.head.append(tag)
        return () => tag.remove()
      }, 'trellis-statusline: stylesheet')

      // Dictionaries are registered under the cell id, which is also the namespace handed to
      // the seat, so the `t` a cell receives resolves against exactly these keys. A namespace
      // that is refused (it is already taken, say) must cost the *shared* dictionaries only:
      // `StatuslineCell` reads the same table directly when the seat projects no `t`, so the
      // pill keeps working instead of the whole client half failing.
      try {
        ctx.effect(() => ctx.locale.register(CELL_ID, { zh, en }), 'trellis-statusline: dictionaries')
      } catch (error) {
        console.error(`[trellis-statusline] locale namespace unavailable: ${errorMessage(error)}`)
      }

      /**
       * The page's own origin, mirroring the shipped client halves.
       *
       * A page that is not served over http (Electron loads the built files over `file://`)
       * has origin `null`; the placeholder then points at nothing and the request fails into
       * the same "nothing to show" path as any other rejection.
       *
       * @returns the base URL the Host half's route is resolved against.
       */
      function hostBase() {
        const origin = globalThis.location?.origin
        return origin !== undefined && origin !== 'null' ? origin : 'http://dsh.internal'
      }

      /**
       * One request to the Host half's route. A rejection is not an error surface: every
       * caller treats "no answer" as "nothing to show".
       *
       * The route applies the composition's trust fence before it answers, so a 401/403 and a
       * plain network failure are the same thing here.
       *
       * @param endpoint - the endpoint segment under {@link ROUTE_PREFIX}.
       * @param query - query parameters for the request.
       * @returns the answer's `value`, or null when the Host did not send one.
       */
      async function request(endpoint, query) {
        const url = new URL(`${ROUTE_PREFIX}/${endpoint}`, hostBase())
        for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
        const response = await fetch(url, { headers: { accept: 'application/json' } })
        if (!response.ok) return null
        const answered = await response.json()
        if (!isRecord(answered) || answered.ok !== true) return null
        return answered.value
      }

      /**
       * The pill's state and markup, shared by both seats.
       *
       * A hook rather than a component: both seats need the same polling, the same dismissal
       * listeners and the same markup, and a component boundary would only add a nesting level
       * that changes nothing — while forcing the Hero seat to render it in order to decide
       * whether to show anything at all.
       *
       * @param sessionId - the session whose workspace to report on.
       * @param t - the seat's namespace translator, when it projects one; the same dictionaries
       *   are read directly otherwise, so a seat without a translator degrades to the locale
       *   captured at apply time instead of blanking out or throwing.
       * @param enabled - when false no request is made at all, so the seat that is not showing
       *   costs nothing. Effects still run unconditionally, as React requires.
       * @returns the pill element, or `null` when there is nothing to show.
       */
      function useTaskPill(sessionId, t, enabled) {
        const [task, setTask] = React.useState(null)
        const [workspace, setWorkspace] = React.useState(null)
        // Which menu the user opened — 'tree', 'workspace', or null. Storing the kind (rather
        // than a boolean) is what keeps a poll that swaps one surface for the other from
        // rendering the new surface's menu for a frame before an effect can close it.
        const [open, setOpen] = React.useState(null)
        const rootRef = React.useRef(null)
        /** The portaled menu, which is no longer a descendant of `rootRef` — dismissal needs both. */
        const menuRef = React.useRef(null)
        /** Fixed coordinates for the portaled menu: null until the shell can measure the pill. */
        const [position, setPosition] = React.useState(null)
        const say = typeof t === 'function' ? t : (key) => copy[key] ?? key

        /**
         * The workspace reply is openable only when every decoded row can account for the count.
         * A count the list does not match (a malformed or half-decoded reply) still renders as a
         * number, but never opens a menu that would contradict it.
         */
        const workspaceReady =
          workspace !== null && workspace.tasks.length > 0 && workspace.tasks.length === workspace.count

        /**
         * What the pill can open right now, if anything. A pill whose surface disappears — the
         * pointer starts naming a stand-alone task, the workspace list empties — has no menu to
         * keep open, so the effect below closes it instead of leaving document listeners behind.
         */
        const menuKind =
          task === null
            ? workspaceReady
              ? 'workspace'
              : null
            : task.tree !== null
              ? 'tree'
              : null

        /** Whether the menu the user opened still has a surface to render into. */
        const menuOpen = open !== null && open === menuKind

        /**
         * Where the portaled menu should sit, measured from the pill.
         *
         * The menu cannot be laid out by its seat: the session header's title cluster clips and
         * masks everything past its own box, and the composer dock carries the same note, so the
         * dropdown is portaled out and positioned here instead. Below the pill by default; above
         * it when the room below is smaller than both the room above and the menu's minimum
         * useful height (the dock's pill sits against the viewport's bottom edge).
         *
         * @returns `{ placement, style }`, or null when this shell cannot measure — the class's
         *   static fallback is then what keeps the menu on screen.
         */
        function measure() {
          const root = rootRef.current
          if (root === null || typeof root.getBoundingClientRect !== 'function') return null
          const rect = root.getBoundingClientRect()
          const window_ = globalThis.window
          const view = typeof window_?.innerWidth === 'number' ? window_ : document.defaultView
          const width = typeof view?.innerWidth === 'number' ? view.innerWidth : 0
          const height = typeof view?.innerHeight === 'number' ? view.innerHeight : 0
          const menuWidth = width > 0 ? Math.min(MENU_MAX_WIDTH, width - MENU_EDGE * 2) : MENU_MAX_WIDTH
          const left =
            width > 0
              ? Math.max(MENU_EDGE, Math.min(rect.left, width - MENU_EDGE - menuWidth))
              : Math.max(MENU_EDGE, rect.left)
          const room = height > 0 ? height - rect.bottom - MENU_GAP - MENU_EDGE : MENU_MIN_ROOM
          const above = rect.top - MENU_GAP - MENU_EDGE
          const style = { left: `${Math.round(left)}px` }
          if (room >= MENU_MIN_ROOM || room >= above) {
            style.top = `${Math.round(rect.bottom + MENU_GAP)}px`
            if (height > 0) {
              style.maxHeight = `${Math.round(Math.min(MENU_MAX_HEIGHT, Math.max(MENU_MIN_HEIGHT, room)))}px`
            }
            return { placement: 'below', style }
          }
          style.bottom = `${Math.round(Math.max(MENU_EDGE, height - rect.top + MENU_GAP))}px`
          style.maxHeight = `${Math.round(Math.min(MENU_MAX_HEIGHT, Math.max(MENU_MIN_HEIGHT, above)))}px`
          return { placement: 'above', style }
        }

        /**
         * The dropdown itself: one flat list under `document.body`, never inside the seat.
         *
         * Portaling is a contract, not a preference — the seat declares that its overflow is
         * clipped and faded and that overlays must portal, which is exactly why an in-tree
         * `position: absolute` menu painted nothing at all.
         *
         * @param label - the list's accessible name.
         * @param rows - the decoded rows to render.
         * @returns the portal holding the menu.
         */
        function dropdown(label, rows) {
          const menu = h(
            'ul',
            {
              className: 'trellis-statusline-menu',
              key: 'menu',
              'aria-label': label,
              ref: menuRef,
              'data-placement': position === null ? undefined : position.placement,
              style: position === null ? undefined : position.style,
            },
            rows,
          )
          return ReactDOM.createPortal(menu, document.body)
        }

        // Nothing below the pill holds the menu to it any more, so the coordinates are taken when
        // it opens and refreshed while the page moves underneath — both listeners exist only while
        // the menu does.
        React.useEffect(() => {
          if (!enabled || !menuOpen) {
            setPosition(null)
            return undefined
          }
          const place = () => setPosition(measure())
          place()
          const window_ = globalThis.window
          const view = typeof window_?.addEventListener === 'function' ? window_ : document.defaultView
          if (view === null || view === undefined || typeof view.addEventListener !== 'function') return undefined
          view.addEventListener('scroll', place, true)
          view.addEventListener('resize', place)
          return () => {
            view.removeEventListener('scroll', place, true)
            view.removeEventListener('resize', place)
          }
        }, [menuOpen, enabled])

        /**
         * One dropdown row, shared by both menus so they cannot drift apart.
         *
         * The task tree adds its depth, its role and the session-task highlight; the workspace
         * list is a flat list of peers with nothing highlighted. Both read their state through
         * the same words and the same markup — a user who opened one already knows how to read
         * the other.
         *
         * @param node - a decoded task (or tree node).
         * @param depth - indent level; the workspace list is always 0.
         * @param currentId - the session's own task, or null when there is none to mark.
         * @param role - 'root'/'child' for tree rows; omitted for the workspace list, which is
         *   not a structure and must not claim a role.
         */
        function menuRow(node, depth, currentId, role) {
          const rowParts = []
          if (node.priority.length > 0) {
            rowParts.push(
              h('span', { className: 'trellis-statusline-menupriority', key: 'priority' }, `[${node.priority}]`),
              ' ',
            )
          }
          rowParts.push(
            h('span', { className: 'trellis-statusline-menutitle', key: 'title' }, node.title),
            h('span', { className: 'trellis-statusline-separator', key: 'separator' }, ' · '),
            h(
              'span',
              { className: 'trellis-statusline-menustate', key: 'state' },
              say(STATE_KEYS[node.status] ?? STATE_UNKNOWN),
            ),
          )
          const props = {
            className: 'trellis-statusline-menurow',
            key: node.id,
            'data-depth': String(depth),
            'data-current': node.id === currentId ? 'true' : 'false',
            // Nested guide lines need the row's own edge to move inward, which padding does not
            // do — hence margin, with the CSS border sitting on that edge.
            style: { marginLeft: `${depth * 14}px` },
            title: node.title,
          }
          if (role !== undefined) props['data-role'] = role
          return h('li', props, ...rowParts)
        }

        React.useEffect(() => {
          if (!enabled) return undefined
          let live = true
          const refresh = () => {
            request(ENDPOINT_READ, { sessionId }).then(
              (value) => {
                if (!live) return
                // Mutually exclusive by wire contract: a named task, or the workspace's count
                // and list, or neither. Both are re-derived from every answer, so a session
                // switch or an archived task cannot leave a stale pill behind.
                setTask(decodeTask(value))
                setWorkspace(decodeWorkspace(value))
              },
              () => {
                if (!live) return
                setTask(null)
                setWorkspace(null)
              },
            )
          }
          refresh()
          // Owned by this component: a new sessionId disposes it and starts a fresh one, and
          // unmounting leaves no timer behind.
          const stop = ctx.interval(refresh, REFRESH_INTERVAL_MS)
          return () => {
            live = false
            stop()
          }
        }, [sessionId, enabled])

        // Another session's tree, a menu with nothing left to open, or a seat that stopped being
        // enabled (the dock is still mounted after the first message, but hidden) has nothing to
        // do with an open menu. Without `enabled` here, hiding the dock would leave the
        // document listeners attached to a component that renders nothing.
        React.useEffect(() => {
          setOpen(null)
        }, [sessionId, menuKind, enabled])

        // While the menu is open, both dismissal routes live on `document` so they work no
        // matter where focus went. One effect owns both listeners so they can only be removed
        // together — and only while this cell is mounted and enabled. `enabled` is in the
        // dependency list for the dock's blank-to-active flip: the hook keeps its last reply
        // there, so `menuOpen` alone would not notice that the seat went dark.
        React.useEffect(() => {
          if (!enabled || !menuOpen) return undefined
          const onPointerDown = (event) => {
            // Two boxes now: the pill, and the portaled menu that is no longer inside it. A
            // pointer inside either one is not a dismissal — the menu scrolls.
            const inside = (element) =>
              element !== null && typeof element?.contains === 'function' && element.contains(event.target)
            if (!inside(rootRef.current) && !inside(menuRef.current)) setOpen(null)
          }
          const onKeyDown = (event) => {
            if (event.key === 'Escape') setOpen(null)
          }
          document.addEventListener('pointerdown', onPointerDown)
          document.addEventListener('keydown', onKeyDown)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown)
            document.removeEventListener('keydown', onKeyDown)
          }
        }, [menuOpen, enabled])

        // No named task: the workspace's activity count is all that is left to say, with its
        // task list one click behind it. No member of that list is presented as this session's
        // task, which is what keeps one session's work out of another's pill.
        if (task === null) {
          if (workspace === null) return null
          const rows = workspace.tasks.map((node) => menuRow(node, 0, null, undefined))
          // The click target exists only when there is something to open. A Host that predates
          // the list (or a reply whose list did not decode) keeps the old inert span, so the
          // count is never a button onto an empty or self-contradictory menu.
          const clickable = workspaceReady
          const pillProps = { className: 'trellis-statusline-pill', 'data-kind': 'workspace' }
          if (clickable) {
            pillProps.type = 'button'
            pillProps['aria-haspopup'] = 'true'
            pillProps['aria-expanded'] = menuOpen ? 'true' : 'false'
            pillProps.onClick = () =>
              setOpen((current) => (current === 'workspace' ? null : 'workspace'))
          }
          const parts = [
            workspaceGlyph(),
            h(
              'span',
              { className: 'trellis-statusline-count', key: 'workspace' },
              formatCount(say('workspace.count'), workspace.count),
            ),
          ]
          if (clickable) {
            parts.push(
              h('span', {
                className: 'trellis-statusline-chevron',
                key: 'chevron',
                'data-open': menuOpen ? 'true' : 'false',
              }),
            )
          }
          // Same outer box as the task pill, for a reason that is easy to lose: the pill's
          // `font:inherit` resolves against `.trellis-statusline`, and that box is what pins
          // 12px/18px. A pill rendered on its own inherits the host's font size and looks
          // oversized next to the task pill — which is exactly what shipped once. The ref is the
          // dropdown's inside/outside test, so the workspace menu dismisses like the task tree.
          return h(
            'span',
            { className: 'trellis-statusline', 'data-role': 'none', ref: rootRef },
            h(clickable ? 'button' : 'span', pillProps, ...parts),
            clickable && menuOpen ? dropdown(say('workspace.menu.aria'), rows) : null,
          )
        }

        const tree = task.tree
        // Only two roles exist (R7): the root ancestor is the one and only parent task, and
        // every other member of the tree — grandchildren included — is a subtask.
        const role = tree === null ? null : tree.id === task.id ? 'root' : 'child'
        const state = say(STATE_KEYS[task.status] ?? STATE_UNKNOWN)
        const bracket = task.priority.length === 0 ? null : `[${task.priority}]`

        const parts = []
        if (bracket !== null) parts.push(h('span', { className: 'trellis-statusline-priority', key: 'priority' }, bracket), ' ')
        parts.push(h('span', { className: 'trellis-statusline-title', key: 'title' }, task.title))
        parts.push(h('span', { className: 'trellis-statusline-separator', key: 'separator' }, ' · '))
        parts.push(h('span', { className: 'trellis-statusline-state', key: 'state' }, state))
        if (role !== null) {
          parts.push(h('span', { className: 'trellis-statusline-separator', key: 'role-separator' }, ' · '))
          parts.push(h('span', { className: 'trellis-statusline-role', key: 'role', 'data-role': role }, say(ROLE_KEYS[role])))
          parts.push(h('span', { className: 'trellis-statusline-chevron', key: 'chevron', 'data-open': menuOpen ? 'true' : 'false' }))
        }

        // A stand-alone task gets a plain `span`: no click target, no focus ring, no tab stop.
        const pillProps = { className: 'trellis-statusline-pill' }
        if (tree !== null) {
          pillProps.type = 'button'
          pillProps['aria-haspopup'] = 'true'
          pillProps['aria-expanded'] = menuOpen ? 'true' : 'false'
          pillProps.onClick = () => setOpen((current) => (current === 'tree' ? null : 'tree'))
        }
        const pill = h(tree === null ? 'span' : 'button', pillProps, ...parts)

        let menu = null
        if (menuOpen) {
          const rows = flattenRows(tree, 0, []).map(({ node, depth }) =>
            menuRow(node, depth, task.id, depth === 0 ? 'root' : 'child'),
          )
          menu = dropdown(say('menu.aria'), rows)
        }

        return h(
          'span',
          {
            className: 'trellis-statusline',
            'data-status': task.status,
            'data-role': role ?? 'none',
            title: task.title,
            ref: rootRef,
          },
          pill,
          menu,
        )
      }

      /** The session-header cell: the pill as the header's title-adjacent action. */
      function StatuslineCell({ sessionId, t }) {
        return useTaskPill(sessionId, t, true)
      }

      /**
       * The composer-dock cell: the same pill, in the composer's flow row just above the input
       * card, for a session that has not started yet.
       *
       * A blank session hides the entire session header (`.wSkVaW_headerHidden{display:none}`), so
       * this is the only pill it has; the header cell stays *mounted* there and cannot be the one
       * that decides to appear elsewhere. The cell therefore keys off the same fact the shell uses
       * to pick the Hero — `SessionListState.byId[id].blank`, which `ConversationRoot` reads as
       * `summaryBlank` — and only *while* the session is blank: an ordinary conversation already
       * carries the header pill, and two pills would say the same thing twice.
       *
       * Unlike the overlay this replaced, the seat is a flow row: no coordinates, no measurement,
       * no observer, and nothing to collide with the sibling usage plugin's own hero pill. It is
       * also conversation-scoped by construction, so it cannot float over Settings or a board the
       * way the frame-wide overlay could.
       */
      function DockStatuslineCell({ sessionId, t, useSessions }) {
        // Selectors each return a primitive: one building a fresh object would defeat the
        // store's reference comparison on every read. Fail closed when the shell does not expose
        // the blank bit: a duplicate pill is worse than a missing one.
        const blank =
          typeof useSessions === 'function' && sessionId !== undefined
            ? useSessions((state) => state.byId[sessionId]?.blank)
            : undefined
        const pill = useTaskPill(sessionId, t, blank === true)
        // The blank bit is checked *here*, not only inside the hook: `enabled: false` stops the
        // polling but leaves the hook's last reply in its state, and the composer dock stays
        // mounted when a blank session becomes active. Without this guard the stale pill would sit
        // beside the header pill the moment the first message is sent.
        if (blank !== true || pill === null) return null
        return h('div', { className: 'trellis-statusline-dock' }, pill)
      }

      // `slots.inject` defers registration until the seat exists; a seat that was renamed or
      // is never rendered leaves this plugin inert instead of failing the client half.
      ctx.slots.inject(SEAT, () =>
        ctx.slots.register({ name: SEAT, id: CELL_ID, order: CELL_ORDER, locale: CELL_ID }, StatuslineCell),
      )
      // A flow row inside the composer, above the input card: no coordinates, no observer, and
      // nothing to collide with the sibling usage plugin's own hero pill.
      ctx.slots.inject(DOCK_SEAT, () =>
        ctx.slots.register(
          { name: DOCK_SEAT, id: DOCK_CELL_ID, order: DOCK_CELL_ORDER, locale: CELL_ID },
          DockStatuslineCell,
        ),
      )
    }

    function apply(ctx) {
      makeApply(ctx)
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
