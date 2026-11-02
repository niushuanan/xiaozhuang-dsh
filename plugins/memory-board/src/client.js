/** Minimal native memory map, contributed through the existing DSH main/sidebar slots. */
import { layoutMap, formatMemory } from './map.js'

window.__ModuleLoader__.load({
  id: '@deepseek-ai/dsh-memory-board',
  factory: require => {
    const React = require('react')
    const h = React.createElement
    const NS = 'memoryBoard', PANEL = 'memory-board', API = '/plugins/memory-board'
    const zh = {
      title: '内存看板', device: '这台 Mac', close: '关闭看板', live: '实时', stale: '连接已中断', loading: '正在读取这台 Mac 的内存…',
      normal: '内存充裕', warning: '内存有点吃紧', critical: '内存严重不足', unknown: '压力状态暂不可用',
      normalNote: '当前无需清理', warningNote: '可以退出暂时不用的应用', criticalNote: '建议先退出占用较大的应用', unknownNote: '仍可查看实际内存用量',
      used: '正在使用', cached: '可回收缓存', free: '空闲', mapHint: '应用占用 · 含压缩与磁盘交换', appCount: '个应用',
      background: '系统与后台', processes: '个进程', quit: '退出应用', force: '强制退出', quitting: '正在退出…',
      waiting: '应用仍在运行，请检查是否正在等待保存。', exited: '应用已退出', quitFailed: '未能退出，请重试',
      forceConfirm: '强制退出可能丢失未保存的内容。确定强制退出此应用？', protected: '由 macOS 管理',
      detail: '系统明细', compressed: '已压缩', wired: '系统固定占用', swap: '磁盘交换',
      method: '应用数值包含压缩与磁盘交换，合计可能超过物理内存；整机用量单独读取。',
      cacheNote: '缓存会在需要时自动腾出。', nativeNote: '读取 macOS 原生统计与应用内存足迹，同一应用的进程合并显示。',
      unavailable: '暂时无法读取内存', retry: '重试', macOnly: '此看板需要在 Mac 上运行 DSH', helperMissing: '本机采集组件尚未构建',
      processDetail: '进程明细', dismiss: '取消选择', noApps: '暂未读取到应用',
    }
    const en = {
      title: 'Memory', device: 'This Mac', close: 'Close board', live: 'Live', stale: 'Connection lost', loading: 'Reading this Mac’s memory…',
      normal: 'Memory is comfortable', warning: 'Memory is under pressure', critical: 'Memory is critically low', unknown: 'Pressure is unavailable',
      normalNote: 'No cleanup needed', warningNote: 'Quit apps you aren’t using', criticalNote: 'Quit a large app to ease pressure', unknownNote: 'Live memory usage is still available',
      used: 'In use', cached: 'Reclaimable cache', free: 'Free', mapHint: 'App footprints · includes compression & swap', appCount: 'apps',
      background: 'System & background', processes: 'processes', quit: 'Quit app', force: 'Force quit', quitting: 'Quitting…',
      waiting: 'Still running. Check whether the app is waiting to save.', exited: 'App quit', quitFailed: 'Could not quit. Try again.',
      forceConfirm: 'Force quitting may lose unsaved work. Force quit this app?', protected: 'Managed by macOS',
      detail: 'System details', compressed: 'Compressed', wired: 'Wired memory', swap: 'Disk swap',
      method: 'App values include compressed and swapped memory and may exceed physical RAM. System usage is measured separately.',
      cacheNote: 'The system reclaims cache when needed.', nativeNote: 'Native macOS statistics and application footprints. App processes are grouped together.',
      unavailable: 'Memory is unavailable', retry: 'Retry', macOnly: 'This board requires DSH running on a Mac', helperMissing: 'Build the native collector on this Mac first',
      processDetail: 'Processes', dismiss: 'Clear selection', noApps: 'No application data yet',
    }
    const brandColors = {
      'com.google.Chrome': '#4285f4', 'com.openai.codex': '#648c82', 'com.openai.chat': '#10a37f',
      'com.tencent.xinWeChat': '#07ad51', 'com.electron.lark': '#3370ff', 'com.docker.docker': '#2496ed',
      'com.microsoft.VSCode': '#007acc', 'com.apple.Safari': '#13a6e8', 'com.apple.Terminal': '#66716c',
      'com.figma.Desktop': '#a259ff', 'com.kingsoft.wpsoffice.mac': '#e54d42', 'com.apple.finder': '#20a1e9',
    }
    function label(app, t) { return app.background ? t('background') : app.name }
    function Icon({ size = 18 }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true },
        h('rect', { x: 5, y: 5, width: 14, height: 14, rx: 3 }), h('path', { d: 'M9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3' }))
    }
    async function readResponse(response) {
      const value = await response.json()
      if (!response.ok) throw new Error(value.error ?? 'native-unavailable')
      return value
    }
    function Board({ ctx, t }) {
      const [data, setData] = React.useState(null), [error, setError] = React.useState('')
      const [selected, setSelected] = React.useState(null), [pending, setPending] = React.useState(null), [notice, setNotice] = React.useState('')
      const [size, setSize] = React.useState({ width: 900, height: 480 })
      const map = React.useRef(null), refresh = React.useRef(() => {}), alive = React.useRef(false), actionAbort = React.useRef(null)
      const pendingRef = React.useRef(pending); pendingRef.current = pending
      React.useEffect(() => {
        alive.current = true
        let timer, request, disposed = false, loading = false
        async function load() {
          if (disposed || document.hidden || loading) return
          clearTimeout(timer); loading = true; request = new AbortController()
          let interval = 3000
          try {
            const next = await readResponse(await fetch(`${API}/api/snapshot`, { cache: 'no-store', signal: request.signal }))
            if (disposed) return
            interval = next.refreshIntervalMs
            setData(next); setError('')
            const waiting = pendingRef.current
            if (waiting) {
              const app = next.apps.find(item => item.id === waiting.id && item.pid === waiting.pid)
              if (!app) { setPending(null); setSelected(null); setNotice(t('exited')) }
              else if (Date.now() - waiting.at > 7000) { setPending(null); setNotice(t('waiting')) }
            }
          } catch (failure) { if (!disposed && !request.signal.aborted) setError(failure.message) }
          finally { loading = false; if (!disposed && !document.hidden) timer = setTimeout(load, interval) }
        }
        function visibility() { if (document.hidden) { clearTimeout(timer); request?.abort() } else void load() }
        refresh.current = load
        document.addEventListener('visibilitychange', visibility)
        void load()
        return () => { alive.current = false; disposed = true; clearTimeout(timer); request?.abort(); actionAbort.current?.abort(); document.removeEventListener('visibilitychange', visibility) }
      }, [t])
      React.useEffect(() => {
        if (!map.current) return
        const observer = new ResizeObserver(entries => {
          const rect = entries[0].contentRect
          setSize({ width: rect.width, height: rect.height })
        })
        observer.observe(map.current)
        return () => observer.disconnect()
      }, [Boolean(data)])
      React.useEffect(() => {
        function key(event) {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          if (selected) setSelected(null)
          else ctx.layout.selectPanel(null)
        }
        document.addEventListener('keydown', key)
        return () => document.removeEventListener('keydown', key)
      }, [selected, ctx])
      const apps = data?.apps ?? []
      const app = apps.find(item => item.id === selected)
      async function quit(force) {
        if (!app || pending || (force && !window.confirm(t('forceConfirm')))) return
        const target = { id: app.id, pid: app.pid, at: Date.now() }
        setPending(target); setNotice('')
        actionAbort.current = new AbortController()
        try {
          await readResponse(await fetch(`${API}/api/quit`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: app.id, pid: app.pid, force }), signal: actionAbort.current.signal }))
          if (alive.current) void refresh.current()
        } catch (failure) {
          if (alive.current && !actionAbort.current.signal.aborted) { setPending(null); setNotice(t('quitFailed')); void refresh.current() }
        }
      }
      const pressure = data?.pressure ?? 'unknown'
      const tiles = layoutMap(apps, size.width, size.height)
      return h('section', { className: 'mb-board', 'aria-label': t('title') },
        h('header', { className: 'mb-header' },
          h('div', { className: 'mb-heading' }, h('h1', null, t('title')), h('span', { className: 'mb-device' }, t('device'))),
          h('div', { className: 'mb-header-actions' }, data && h('span', { className: 'mb-live', 'data-stale': Boolean(error) }, h('i'), error ? t('stale') : t('live')),
            h('button', { className: 'mb-icon-button', onClick: () => ctx.layout.selectPanel(null), title: t('close'), 'aria-label': t('close') }, '×'))),
        !data ? h('div', { className: 'mb-empty', role: 'status' }, error ? h(React.Fragment, null,
          h('p', null, t(error === 'mac-only' ? 'macOnly' : error === 'helper-unavailable' ? 'helperMissing' : 'unavailable')),
          h('button', { className: 'mb-secondary', onClick: () => { void refresh.current() } }, t('retry'))) : t('loading')) : h(React.Fragment, null,
          h('div', { className: 'mb-overview' },
            h('div', null, h('h2', { className: 'mb-status', 'data-pressure': error ? 'unknown' : pressure }, h('i'), error ? t('stale') : t(pressure)),
              h('p', { className: 'mb-subtitle' }, error ? t('unavailable') : t(`${pressure}Note`))),
            h('div', { className: 'mb-total' }, h('strong', null, (data.used / 1024 ** 3).toFixed(1)), h('span', null, ` / ${Math.round(data.total / 1024 ** 3)} GB`))),
          h('div', { className: 'mb-memory-bar', 'aria-label': t('used') }, ['used', 'cached', 'free'].map(key => h('span', { key, className: `mb-segment mb-${key}`, style: { width: `${data[key] / data.total * 100}%` }, title: `${t(key)} ${formatMemory(data[key])}` }))),
          h('div', { className: 'mb-memory-legend' }, ['used', 'cached', 'free'].map(key => h('span', { key, title: key === 'cached' ? t('cacheNote') : undefined }, h('i', { className: `mb-${key}` }), t(key), h('b', null, formatMemory(data[key]))))),
          h('div', { className: 'mb-map-heading' }, h('span', null, t('mapHint')), h('span', null, `${apps.filter(item => !item.background).length} ${t('appCount')}`)),
          h('div', { className: 'mb-map', ref: map }, tiles.map(tile => {
            const item = tile.app, text = label(item, t), color = item.background ? '#77818b' : brandColors[item.bundleId] ?? item.color
            const small = tile.width < 150 || tile.height < 105, tiny = tile.width < 75 || tile.height < 58
            return h('button', { key: item.id, className: 'mb-tile', 'data-small': small, 'data-tiny': tiny, 'aria-pressed': selected === item.id,
              'data-app-id': item.id, 'aria-label': `${text}, ${formatMemory(item.bytes)}`, title: `${text} · ${formatMemory(item.bytes)}`,
              style: { left: tile.x, top: tile.y, width: tile.width, height: tile.height, '--mb-theme': color },
              onClick: () => { setSelected(selected === item.id ? null : item.id); setNotice('') } },
            h('img', { src: item.icon, alt: '', className: 'mb-app-icon', draggable: false }),
            h('div', { className: 'mb-tile-copy' }, h('span', { className: 'mb-app-name' }, text), h('strong', { className: 'mb-app-value' }, formatMemory(item.bytes))))
          })),
          h('div', { className: 'mb-action-space', 'aria-live': 'polite' }, app ? h('div', { className: 'mb-selection' },
            h('img', { src: app.icon, alt: '', className: 'mb-selection-icon' }),
            h('span', { className: 'mb-selection-name' }, label(app, t)), h('strong', null, formatMemory(app.bytes)),
            h('span', { className: 'mb-selection-meta' }, `${app.processCount} ${t('processes')}`),
            h('span', { className: 'mb-action-fill' }),
            app.canQuit ? h(React.Fragment, null,
              h('button', { className: 'mb-force', disabled: Boolean(pending), onClick: () => { void quit(true) } }, t('force')),
              h('button', { className: 'mb-quit', disabled: Boolean(pending), onClick: () => { void quit(false) } }, pending?.id === app.id ? t('quitting') : t('quit')))
              : h('span', { className: 'mb-selection-meta' }, t('protected')),
            h('button', { className: 'mb-icon-button', 'aria-label': t('dismiss'), onClick: () => setSelected(null) }, '×')) : null,
            notice && h('p', { className: 'mb-notice' }, notice)),
          h('details', { className: 'mb-details' }, h('summary', null, t('detail')),
            h('div', { className: 'mb-detail-metrics' }, ['compressed', 'wired', 'swap'].map(key => h('span', { key }, t(key), h('b', null, formatMemory(data[key]))))),
            h('p', null, t('cacheNote')), h('p', null, t('nativeNote')),
            app && h('div', { className: 'mb-processes' }, h('h3', null, `${label(app, t)} · ${t('processDetail')}`),
              app.processes.map(process => h('div', { key: process.pid }, h('span', null, process.name), h('small', null, `PID ${process.pid}`), h('b', null, formatMemory(process.bytes)))))),
          h('p', { className: 'mb-method' }, t('method'))))
    }
    return {
      name: 'memory-board',
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'memory-board: dictionaries')
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = `${API}/board.css`
          document.head.appendChild(link)
          return () => link.remove()
        }, 'memory-board: stylesheet')
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL, locale: NS }, props => h(Board, { ...props, ctx })))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL, order: 20, label: () => t('title'), locale: NS }, Icon))
      },
    }
  },
})
