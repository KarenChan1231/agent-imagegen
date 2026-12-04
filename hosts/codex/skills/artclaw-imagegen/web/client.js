/**
 * artclaw 生图控制条 — Client half.
 *
 * A compact strip under the composer:
 *  - the pill is the on/off switch, and its caret only shows on hover;
 *  - the panel holds the artclaw parameters, with every ratio and resolution
 *    drawn as a shape instead of a number, greyed out when the model refuses it;
 *  - a live strip pops above the pill while a run is in flight, so each finished
 *    image shows up immediately instead of after the whole batch.
 */
window.__ModuleLoader__.load({
  id: '@local/artclaw-imagegen',

  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (reactDom && typeof reactDom.createPortal === 'function') createPortal = reactDom.createPortal
    } catch {
      createPortal = null
    }

    const NS = 'artclaw-imagegen'

    const DICT_ZH = {
      'bar.label': 'artclaw 生图',
      'bar.on': 'artclaw 生图 · 已开启',
      'bar.off': 'artclaw 生图 · 已关闭',
      'bar.open': '生图参数',
      'bar.running': '生成中',
      'bar.done': '刚生成',
      'panel.title': 'artclaw 生图参数',
      'panel.enable': '出图时自动使用 artclaw',
      'panel.policy': '生图模式',
      'policy.off': '关闭',
      'policy.auto': '自动',
      'policy.manual': '手动',
      'policy.off.hint': '完全不介入：需要出图时我会先问你要不要用 artclaw',
      'policy.auto.hint': '由我判断何时出图，参数也由我定，不超预算就直接生',
      'policy.manual.hint': '严格按下面的参数，像要图的内容直接生',
      'panel.locked': '自动模式下参数由我决定，这里只是偏好',
      'panel.noMcp': '模型目录尚未校验。生图前会检查当前聊天的 ArtClaw 连接并刷新可用模型。',
      'panel.model': '模型',
      'panel.model.unavailable': '不可用',
      'panel.ratio': '宽高比',
      'panel.resolution': '分辨率',
      'panel.channel': '渠道',
      'panel.channel.speed': '低价慢速',
      'panel.channel.quality': '官方快速',
      'panel.count': '张数',
      'panel.budget': '预算上限（积分）',
      'panel.cost': '预计消耗',
      'panel.cost.each': '单张',
      'panel.cost.total': '合计',
      'panel.cost.over': '超出预算上限，本轮会被拒',
      'panel.cost.adopt': '设为本轮上限',
      'panel.balance': '余额',
      'panel.balance.unset': '未校准',
      'panel.balance.spent': '已花',
      'panel.balance.cal': '校准',
      'panel.balance.save': '保存',
      'panel.balance.clear': '清除',
      'panel.budget.hint': '按本次任务累计计算，多批次共用预算上限',
      'panel.close': '收起',
      'panel.error': '读写失败',
      'panel.retry': '重试',
      'panel.gallery': '最近生成',
      'panel.gallery.empty': '还没有出图记录。开启后对我说一句要画什么就行。',
      'panel.gallery.clear': '清空记录',
      'panel.gallery.running': '生成中',
      'panel.gallery.done': '已完成',
      'panel.gallery.failed': '失败',
      'mode.speed.hint': '先走低价通道，失败且预算允许时转官方',
      'mode.quality.hint': '只走官方快速通道',
      'res.auto': '自动',
      'ratio.auto': '自动',
    }

    const DICT_EN = {
      'bar.label': 'artclaw image',
      'bar.on': 'artclaw image · on',
      'bar.off': 'artclaw image · off',
      'bar.open': 'Image settings',
      'bar.running': 'generating',
      'bar.done': 'just now',
      'panel.title': 'artclaw image settings',
      'panel.enable': 'Use artclaw automatically',
      'panel.policy': 'Generation mode',
      'policy.off': 'Off',
      'policy.auto': 'Auto',
      'policy.manual': 'Manual',
      'policy.off.hint': 'Stays out of the way: I ask before using artclaw at all',
      'policy.auto.hint': 'I pick when to generate and with which settings, within budget',
      'policy.manual.hint': 'Follow the settings below and just generate for image-shaped asks',
      'panel.locked': 'Auto mode: I choose the parameters, these are preferences',
      'panel.model': 'Model',
      'panel.model.unavailable': 'unavailable',
      'panel.ratio': 'Aspect ratio',
      'panel.resolution': 'Resolution',
      'panel.channel': 'Channel',
      'panel.channel.speed': 'Cheap / slow',
      'panel.channel.quality': 'Official / fast',
      'panel.count': 'Batch',
      'panel.budget': 'Budget cap (credits)',
      'panel.cost': 'Estimated cost',
      'panel.cost.each': 'each',
      'panel.cost.total': 'total',
      'panel.cost.over': 'Above the budget cap — this run gets rejected',
      'panel.cost.adopt': 'Use as this run’s cap',
      'panel.balance': 'Balance',
      'panel.balance.unset': 'not calibrated',
      'panel.balance.spent': 'spent',
      'panel.balance.cal': 'Calibrate',
      'panel.balance.save': 'Save',
      'panel.balance.clear': 'Clear',
      'panel.budget.hint': 'All batches in this task share one cumulative budget cap',
      'panel.close': 'Collapse',
      'panel.error': 'Request failed',
      'panel.retry': 'Retry',
      'panel.gallery': 'Recent runs',
      'panel.gallery.empty': 'No runs yet. Turn it on and tell me what to draw.',
      'panel.gallery.clear': 'Clear',
      'panel.gallery.running': 'running',
      'panel.gallery.done': 'done',
      'panel.gallery.failed': 'failed',
      'mode.speed.hint': 'Cheap lane first, official fallback within budget',
      'mode.quality.hint': 'Official fast lane only',
      'res.auto': 'Auto',
      'ratio.auto': 'Auto',
    }

    const CSS = `
.aci-hero{display:inline-flex;align-items:center;margin-left:6px;flex:0 0 auto}
.aci-root{position:relative;display:inline-flex;align-items:center;font-size:12px;line-height:1;
  --aci-bg:#0a1022;--aci-bg2:#111a30;--aci-bg3:#18213c;--aci-line:#222e4d;--aci-line-soft:#1a2340;
  --aci-fg:#e8eefb;--aci-dim:#8794b5;--aci-faint:#5b6791;--aci-acc:#4c7dff;--aci-acc-soft:rgba(76,125,255,.16);
  --aci-ok:#33cc7f;--aci-warn:#f0b45f}
.aci-pill{display:inline-flex;align-items:center;gap:7px;height:26px;padding:0 9px 0 10px;border-radius:999px;
  border:1px solid var(--aci-line);background:linear-gradient(180deg,#0d1428,#0a1022);
  color:var(--aci-dim);font:inherit;cursor:pointer;transition:border-color .16s,color .16s,background .16s;
  font-variant-numeric:tabular-nums}
.aci-pill:hover{border-color:#2c3b61;color:var(--aci-fg)}
.aci-pill.is-on{color:var(--aci-fg);border-color:rgba(76,125,255,.55);
  background:linear-gradient(180deg,rgba(76,125,255,.20),rgba(76,125,255,.06))}
.aci-dot{width:6px;height:6px;border-radius:50%;background:#3d4a6b;flex:none;transition:background .16s,box-shadow .16s}
.aci-pill.is-on .aci-dot{background:var(--aci-ok);box-shadow:0 0 0 3px rgba(51,204,127,.16)}
.aci-pill.is-run .aci-dot{background:var(--aci-acc);box-shadow:0 0 0 3px rgba(76,125,255,.2);animation:aci-pulse 1.4s ease-in-out infinite}
@keyframes aci-pulse{0%,100%{opacity:1}50%{opacity:.45}}
.aci-sum{color:var(--aci-dim);font-size:11.5px;letter-spacing:.01em}
.aci-badge{color:var(--aci-acc);font-size:11px;font-weight:600;padding:1px 5px;border-radius:5px;
  background:var(--aci-acc-soft);font-variant-numeric:tabular-nums}
.aci-pill:focus-visible{outline:2px solid var(--aci-acc);outline-offset:2px}

.aci-panel{position:fixed;z-index:70;box-sizing:border-box;padding:13px 13px 11px;border-radius:14px;
  border:1px solid #24304f;color:var(--aci-fg);font-size:12px;
  background:linear-gradient(180deg,#0c1428 0%,#0a1022 100%);
  box-shadow:0 22px 48px rgba(3,7,18,.6),0 0 0 1px rgba(255,255,255,.02) inset;
  max-height:min(70vh,560px);overflow:auto;display:flex;flex-direction:column;gap:11px;
  font-variant-numeric:tabular-nums}
.aci-panel-inline{position:absolute;left:0;bottom:calc(100% + 8px)}
.aci-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-title{font-size:12.5px;font-weight:600;letter-spacing:.02em}
.aci-x{width:20px;height:20px;border:0;border-radius:6px;background:transparent;color:var(--aci-dim);
  cursor:pointer;line-height:1;font-size:13px;display:flex;align-items:center;justify-content:center}
.aci-x:hover{color:var(--aci-fg);background:#161f38}

.aci-policy{display:flex;flex-direction:column;gap:6px}
.aci-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding:3px;border-radius:10px;
  background:#0b1226;border:1px solid var(--aci-line)}
.aci-seg-btn{position:relative;height:26px;border:0;border-radius:7px;background:transparent;color:var(--aci-dim);
  font:inherit;font-size:11.5px;cursor:pointer;transition:background .14s,color .14s,box-shadow .14s}
.aci-seg-btn:hover{color:var(--aci-fg);background:#16203a}
.aci-seg-btn.is-active{color:#fff;font-weight:600;
  background:linear-gradient(180deg,rgba(76,125,255,.34),rgba(76,125,255,.16));
  box-shadow:0 0 0 1px rgba(76,125,255,.55) inset,0 2px 8px rgba(76,125,255,.18)}
.aci-seg-btn.is-off.is-active{background:linear-gradient(180deg,#26314e,#1a2340);box-shadow:0 0 0 1px #33405f inset}
.aci-policy-hint{font-size:10.5px;line-height:1.4;color:var(--aci-dim);padding:0 2px}
.aci-panel.is-locked .aci-lockable{opacity:.42;filter:saturate(.5);pointer-events:none}

.aci-field{display:flex;flex-direction:column;gap:7px}
.aci-label{color:var(--aci-faint);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}

.aci-mdl{display:flex;align-items:center;justify-content:space-between;gap:8px;height:30px;padding:0 9px;
  border-radius:9px;border:1px solid var(--aci-line);background:var(--aci-bg2);color:var(--aci-fg);
  font:inherit;cursor:pointer;width:100%}
.aci-mdl:hover{border-color:#2d3c62}
.aci-mdl-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-mdl-cv{color:var(--aci-dim);flex:none;display:flex}
.aci-mdl.is-open .aci-mdl-cv svg{transform:rotate(180deg)}
.aci-mlist{display:flex;flex-direction:column;gap:1px;max-height:186px;overflow:auto;padding:4px;
  border-radius:9px;border:1px solid var(--aci-line);background:#0b1226}
.aci-mitem{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 6px 20px;border-radius:6px;
  background:transparent;border:0;color:var(--aci-fg);font:inherit;text-align:left;cursor:pointer;width:100%}
.aci-mitem:hover{background:#16203a}
.aci-mitem.is-active{background:rgba(76,125,255,.22);color:#fff;font-weight:600}
.aci-mitem.is-active::before{content:'';position:absolute;left:7px;top:50%;width:3px;height:14px;margin-top:-7px;
  border-radius:2px;background:var(--aci-acc)}
.aci-mitem-tick{flex:none;color:var(--aci-acc);display:flex;align-items:center}
.aci-mitem-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-mitem:disabled{color:var(--aci-faint);cursor:not-allowed}
.aci-mitem:disabled:hover{background:transparent}
.aci-mitem-tag{font-size:10px;color:var(--aci-faint);flex:none}

.aci-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.aci-grid.two{grid-template-columns:repeat(2,1fr)}
.aci-cell{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;
  height:46px;border-radius:9px;border:1px solid var(--aci-line);background:var(--aci-bg2);
  color:var(--aci-dim);font:inherit;cursor:pointer;transition:border-color .13s,background .13s,color .13s;padding:0}
.aci-cell:hover:not(:disabled){border-color:#31416a;color:var(--aci-fg);background:#141d36}
.aci-cell.is-active{border-color:var(--aci-acc);background:rgba(76,125,255,.20);color:#fff;font-weight:600;
  box-shadow:0 0 0 1.5px var(--aci-acc) inset,0 0 14px rgba(76,125,255,.22)}
.aci-cell:disabled{opacity:.34;cursor:not-allowed;pointer-events:none;border-style:dashed;border-color:#1d2743;
  background:#0a1020;color:var(--aci-faint);
  background-image:repeating-linear-gradient(45deg,rgba(255,255,255,.045) 0 2px,transparent 2px 3px)}
.aci-cell.tall{height:34px;flex-direction:row;gap:6px}
.aci-cap{font-size:9.5px;letter-spacing:.02em;line-height:1}
.aci-shape{display:block;height:18px;max-height:18px;max-width:30px;border-radius:2px;
  border:1.5px solid currentColor;opacity:.9}
.aci-cell.is-active .aci-shape{border-color:#fff}
.aci-auto{display:flex;align-items:center;justify-content:center;width:20px;height:16px;border-radius:3px;
  border:1.5px dashed currentColor;font-size:8px;letter-spacing:0}
.aci-px{display:block;width:20px;height:15px;border-radius:3px;border:1px solid currentColor;
  background-image:linear-gradient(to right,currentColor 1px,transparent 1px),linear-gradient(to bottom,currentColor 1px,transparent 1px);
  opacity:.85}
.aci-px.d1{background-size:50% 50%;opacity:.45}
.aci-px.d2{background-size:33.33% 33.33%;opacity:.65}
.aci-px.d3{background-size:25% 25%;opacity:.85}

.aci-num{width:100%;height:30px;box-sizing:border-box;border-radius:9px;border:1px solid var(--aci-line);
  background:var(--aci-bg2);color:var(--aci-fg);font:inherit;padding:0 9px}
.aci-num:focus{outline:none;border-color:var(--aci-acc)}
.aci-err{color:#ff8f8f;font-size:11px}

.aci-cost{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 11px;
  border-radius:10px;border:1px solid rgba(76,125,255,.42);
  background:linear-gradient(180deg,rgba(76,125,255,.17),rgba(76,125,255,.07))}
.aci-cost-main{display:flex;align-items:baseline;gap:7px;color:#fff;min-width:0}
.aci-cost-label{font-size:11px;color:var(--aci-dim);flex:none}
.aci-cost-num{font-size:17px;font-weight:700;letter-spacing:.2px;line-height:1.1}
.aci-cost-sub{font-size:10px;color:var(--aci-faint);flex:none}
.aci-cost.is-over{border-color:rgba(255,130,130,.55);
  background:linear-gradient(180deg,rgba(255,96,96,.19),rgba(255,96,96,.09))}
.aci-cost.is-over .aci-cost-num{color:#ff9b9b}
.aci-cost-adopt{flex:none;height:24px;padding:0 9px;border-radius:7px;border:1px solid var(--aci-line);
  background:var(--aci-bg2);color:var(--aci-dim);font:inherit;font-size:10px;cursor:pointer}
.aci-cost-adopt:hover{color:#fff;border-color:var(--aci-acc)}
.aci-bal{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 11px;
  border-radius:11px;border:1px solid var(--aci-line);background:rgba(255,255,255,.03)}
.aci-bal-main{display:flex;align-items:baseline;gap:7px;color:#fff;min-width:0}
.aci-bal-num{font-size:15px;font-weight:700;letter-spacing:.2px;line-height:1.1}
.aci-bal-num.is-unset{font-size:11px;font-weight:500;color:var(--aci-dim)}
.aci-bal-actions{display:flex;align-items:center;gap:6px;flex:none}
.aci-bal-input{width:82px;height:24px;padding:0 7px;border-radius:7px;font-size:12px}
.aci-mini{flex:none;height:24px;padding:0 9px;border-radius:7px;border:1px solid var(--aci-line);
  background:transparent;color:var(--aci-dim);font:inherit;font-size:11px;cursor:pointer}
.aci-mini:hover{color:#fff;border-color:var(--aci-acc)}
.aci-hint{font-size:10px;color:var(--aci-faint);line-height:1.35;margin-top:-3px}
.aci-warn{font-size:10.5px;line-height:1.45;color:#ffb27a;background:rgba(255,150,70,.10);
  border:1px solid rgba(255,150,70,.42);border-radius:9px;padding:7px 9px}

.aci-gal{display:flex;flex-direction:column;gap:8px;padding-top:9px;border-top:1px solid var(--aci-line-soft)}
.aci-gal-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-job{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;
  background:var(--aci-bg2);border:1px solid var(--aci-line-soft)}
.aci-job-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-job-prompt{color:var(--aci-dim);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.aci-job-state{font-size:10px;color:var(--aci-acc);flex:none}
.aci-job-state.is-done{color:var(--aci-ok)}
.aci-job-state.is-failed{color:#ff8f8f}
.aci-thumbs{display:flex;gap:5px;flex-wrap:wrap}
.aci-thumb{width:52px;height:52px;border-radius:7px;object-fit:cover;border:1px solid #26314e;background:#0e1526;display:block}
.aci-thumb.slot{border-style:dashed;opacity:.5;display:flex;align-items:center;justify-content:center;
  color:var(--aci-faint);font-size:10px}
.aci-empty{color:var(--aci-faint);font-size:11px;line-height:1.6}
.aci-link{border:0;background:transparent;color:var(--aci-acc);cursor:pointer;font:inherit;font-size:10.5px;padding:0}
.aci-link:hover{text-decoration:underline}

.aci-live{position:fixed;z-index:65;display:flex;align-items:flex-end;gap:6px;padding:7px 8px;border-radius:12px;
  background:rgba(10,16,34,.92);border:1px solid #24304f;box-shadow:0 14px 30px rgba(3,7,18,.55);
  backdrop-filter:blur(10px)}
.aci-live-thumb{width:58px;height:58px;border-radius:8px;object-fit:cover;border:1px solid #2a3554;display:block}
.aci-live-meta{display:flex;flex-direction:column;gap:3px;padding-right:2px}
.aci-live-count{font-size:11px;color:#e8eefb;font-variant-numeric:tabular-nums}
.aci-live-label{font-size:9.5px;color:#8794b5;letter-spacing:.04em}
`

    const BASE = (() => {
      try {
        const url = new URL(document.baseURI || window.location.href)
        if (!url.pathname.endsWith('/')) {
          url.pathname = `${url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1) || '/'}`
        }
        url.search = ''
        url.hash = ''
        return url
      } catch {
        return new URL('/', window.location.href)
      }
    })()

    function endpoint(method) {
      try {
        return new URL(`artclaw-imagegen/api/${method}`, BASE).href
      } catch {
        return `artclaw-imagegen/api/${method}`
      }
    }

    function imageSrc(file) {
      if (typeof file !== 'string' || file === '') return ''
      if (window.__ARTCLAW_BRIDGE__) return window.__ARTCLAW_BRIDGE__.imageSrc(file)
      try {
        const url = new URL('artclaw-imagegen/api/img', BASE)
        url.searchParams.set('f', file)
        return url.href
      } catch {
        return ''
      }
    }

    async function call(method, payload) {
      if (window.__ARTCLAW_BRIDGE__) return window.__ARTCLAW_BRIDGE__.call(method, payload)
      const response = await fetch(endpoint(method), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
      })
      const envelope = await response.json().catch(() => null)
      if (!envelope || envelope.ok !== true) {
        const message = envelope && envelope.error && envelope.error.message
          ? envelope.error.message
          : `HTTP ${response.status}`
        throw new Error(message)
      }
      return envelope.value
    }

    const translator = { fb: null, dict: DICT_ZH }

    function summaryOf(state, models) {
      if (!state) return ''
      const model = models.find((entry) => entry.id === state.model)
      const parts = [model ? model.label : state.model]
      if (state.ratio !== 'auto') parts.push(state.ratio)
      if (state.resolution !== 'auto') parts.push(state.resolution.toUpperCase())
      if (state.mode === 'quality') parts.push('官方')
      if (state.count > 1) parts.push(`×${state.count}`)
      return parts.join(' · ')
    }

    function pixelDensity(resolution) {
      if (resolution === '4k') return 'd3'
      if (resolution === '2k') return 'd2'
      return 'd1'
    }

    function ArtclawBar(props) {
      const injectedT = props && typeof props.t === 'function' ? props.t : null
      // History is per conversation, so the panel must know which one it is in.
      // The hero surface has no session yet, and then there is nothing to scope.
      const sessionId = (props && (props.sessionId
        || (props.session && props.session.id)
        || (props.useSession && props.useSession.sessionId)
        || null)) || null
      const embedded = Boolean(props && props.embedded)
      const [data, setData] = useState(null)
      const [open, setOpen] = useState(Boolean(props && props.defaultOpen))
      const [modelOpen, setModelOpen] = useState(false)
      const [error, setError] = useState(null)
      const [anchor, setAnchor] = useState(null)
      const [draft, setDraft] = useState('')

      const pillRef = useRef(null)
      const panelRef = useRef(null)
      const patchQueue = useRef(Promise.resolve())
      const patchRevision = useRef(0)
      const pendingPatches = useRef(0)

      const t = useCallback((key) => {
        const bound = injectedT || translator.fb
        if (typeof bound === 'function') {
          const value = bound(key)
          if (typeof value === 'string' && value !== key) return value
        }
        return translator.dict[key] ?? key
      }, [injectedT])

      const load = useCallback(async () => {
        try {
          const value = await call('state', { session: sessionId })
          if (!pendingPatches.current) setData(value)
          setError(null)
        } catch (cause) {
          setError(String(cause && cause.message ? cause.message : cause))
        }
      }, [sessionId])


      useEffect(() => {
        let alive = true
        call('state', { session: sessionId })
          .then((value) => {
            if (!alive) return
            setData(value)
            setError(null)
          })
          .catch((cause) => {
            if (alive) setError(String(cause && cause.message ? cause.message : cause))
          })
        return () => {
          alive = false
        }
      }, [sessionId])

      useEffect(() => {
        const timer = setInterval(load, 6000)
        return () => clearInterval(timer)
      }, [load])

      const patch = useCallback(async (next) => {
        const revision = ++patchRevision.current
        pendingPatches.current += 1
        setData((prev) => (prev ? { ...prev, state: { ...prev.state, ...next } } : prev))
        const update = async () => {
          try {
            const value = await call('set', { session: sessionId, patch: next })
            if (revision === patchRevision.current) setData((prev) => (prev ? { ...prev, state: value.state } : prev))
            setError(null)
          } catch (cause) {
            setError(String(cause && cause.message ? cause.message : cause))
          } finally {
            pendingPatches.current -= 1
          }
        }
        patchQueue.current = patchQueue.current.catch(() => {}).then(update)
        await patchQueue.current
      }, [load, sessionId])

      const place = useCallback(() => {
        const node = pillRef.current
        if (!node) return
        const box = node.getBoundingClientRect()
        const width = Math.min(344, Math.max(260, window.innerWidth - 24))
        const left = Math.max(12, Math.min(box.left, window.innerWidth - width - 12))
        // A 560px panel does not fit above a pill that sits mid-screen (the hero
        // row does), so pick whichever side has room and cap the height there.
        // Otherwise the top of the panel ends up off-screen and unreachable.
        const above = Math.max(0, box.top - 12)
        const below = Math.max(0, window.innerHeight - box.bottom - 12)
        const up = above >= 300 || above >= below
        const room = Math.max(200, up ? above : below)
        setAnchor({
          left,
          width,
          up,
          bottom: Math.max(12, window.innerHeight - box.top + 8),
          topPx: box.bottom + 8,
          maxHeight: Math.min(560, room),
        })
      }, [])

      useEffect(() => {
        place()
        const onChange = () => place()
        window.addEventListener('resize', onChange)
        window.addEventListener('scroll', onChange, true)
        return () => {
          window.removeEventListener('resize', onChange)
          window.removeEventListener('scroll', onChange, true)
        }
      }, [place])

      // The pill opens the panel on hover, so there is only one thing to hit and
      // nothing to mis-click. Timers keep a quick fly-by from flashing it open.
      const openTimer = useRef(null)
      const closeTimer = useRef(null)

      const cancelClose = useCallback(() => {
        if (closeTimer.current) {
          clearTimeout(closeTimer.current)
          closeTimer.current = null
        }
      }, [])

      const openSoon = useCallback((delay = 150) => {
        cancelClose()
        if (openTimer.current) clearTimeout(openTimer.current)
        openTimer.current = setTimeout(() => {
          openTimer.current = null
          setOpen(true)
        }, delay)
      }, [cancelClose])

      const closeSoon = useCallback((delay = 260) => {
        cancelClose()
        closeTimer.current = setTimeout(() => {
          closeTimer.current = null
          const node = panelRef.current
          // Never yank the panel away while the user is typing in it.
          if (node && node.contains(document.activeElement)) return
          setOpen(false)
        }, delay)
      }, [cancelClose])

      useEffect(() => () => {
        if (openTimer.current) clearTimeout(openTimer.current)
        if (closeTimer.current) clearTimeout(closeTimer.current)
      }, [])

      useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          const target = event.target
          if (!(target instanceof Node)) return
          if (pillRef.current && pillRef.current.contains(target)) return
          if (panelRef.current && panelRef.current.contains(target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('pointerdown', onDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      const state = data ? data.state : null
      const models = data ? (data.models || []).filter((entry) => entry.available !== false) : []
      const isMori = state?.platform === 'mori'
      const ratios = isMori ? (models.find(entry=>entry.id===state.model)?.ratios||[]) : data ? data.ratios : []
      const resolutions = data ? data.resolutions.filter(value=>!isMori||value!=='auto') : []
      const policy = state ? (state.policy || 'off') : 'off'
      const locked = policy === 'auto'

      const activeModel = useMemo(
        () => models.find((entry) => entry.id === (state ? state.model : '')),
        [models, state],
      )
      const channelOptions = activeModel?.optionsByMode?.[state?.mode] ?? activeModel
      const allowedRatios = channelOptions && channelOptions.ratios ? channelOptions.ratios : ratios
      const allowedResolutions = channelOptions && channelOptions.resolutions ? channelOptions.resolutions : resolutions
      const allowedModes = activeModel && activeModel.modes ? activeModel.modes : ['speed', 'quality']

      // Per-image price for the current model × channel × resolution, mirrored from
      // artclaw's own pricing table; the panel shows it before anything is spent.
      const unitPrice = useMemo(() => {
        if (!activeModel || !activeModel.prices || !state) return null
        const row = activeModel.prices[state.mode]
        if (!row) return null
        const price = row[state.resolution]
        return typeof price === 'number' ? price : null
      }, [activeModel, state])
      const estimate = unitPrice === null || !state ? null : unitPrice * Math.max(1, state.count)
      const overBudget = estimate !== null && state ? estimate > state.maxEstimatedCost : false



      const modelLabel = activeModel ? activeModel.label : (state ? state.model : '')

      const panel = data && open
        ? h('div', {
            className: 'aci-panel' + (embedded ? ' aci-panel-embedded' : createPortal && anchor ? '' : ' aci-panel-inline') + (locked ? ' is-locked' : ''),
            ref: panelRef,
            style: !embedded && createPortal && anchor
              ? (anchor.up
                  ? { left: anchor.left, bottom: anchor.bottom, width: anchor.width, maxHeight: anchor.maxHeight }
                  : { left: anchor.left, top: anchor.topPx, width: anchor.width, maxHeight: anchor.maxHeight })
              : { width: embedded ? '100%' : 344 },
            role: 'dialog',
            'aria-label': t('panel.title'),
            onMouseEnter: () => cancelClose(),
            onMouseLeave: () => closeSoon(320),
          },
          h('div', { className: 'aci-head' },
            h('span', { className: 'aci-title' }, isMori ? 'mori 生图参数' : t('panel.title')),
            h('button', { type: 'button', className: 'aci-x', onClick: () => setOpen(false), title: t('panel.close') }, '\u00d7'),
          ),
          h('div', {className:'aci-grid two',style:{marginBottom:10}},['artclaw','mori'].map(platform=>h('button',{key:platform,type:'button',className:'aci-cell'+((state.platform||'artclaw')===platform?' is-active':''),onClick:()=>patch({platform})},platform))),
          isMori ? h('div',{className:'aci-field'},
            h('span',{className:'aci-label'},'画布名称 · 留空由本次任务命名'),
            h('input',{type:'text',defaultValue:state.canvasName||'',onBlur:event=>patch({canvasName:event.target.value}),readOnly:Boolean(state.canvasId)}),
            h('span',{className:'aci-label'},state.canvasId?'已钉住 '+state.canvasId:'新建画布；选择画布和智能工具使用悬浮面板'),
          ) : null,
          h('div', { className: 'aci-policy aci-keep' },
            h('span', { className: 'aci-label' }, t('panel.policy')),
            h('div', { className: 'aci-seg', role: 'tablist' },
              ['off', 'auto', 'manual'].map((id) => h('button', {
                key: id,
                type: 'button',
                role: 'tab',
                'aria-selected': policy === id ? 'true' : 'false',
                className: 'aci-seg-btn' + (policy === id ? ' is-active' : '') + (id === 'off' ? ' is-off' : ''),
                onClick: () => patch({ policy: id }),
              }, t(`policy.${id}`))),
            ),
            h('div', { className: 'aci-policy-hint' }, t(`policy.${policy}.hint`)),
          ),

          data && data.mcpReady === false && policy !== 'off'
            ? h('div', { className: 'aci-warn' }, isMori ? 'Mori 连接尚未验证，不会切到其他平台生成' : t('panel.noMcp'))
            : null,

          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.model')),
            h('button', {
              type: 'button',
              className: 'aci-mdl' + (modelOpen ? ' is-open' : ''),
              onClick: () => setModelOpen((prev) => !prev),
            },
              h('span', { className: 'aci-mdl-txt' }, modelLabel),
              h('span', { className: 'aci-mdl-cv' },
                h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none' },
                  h('path', { d: 'M2 4L5 7L8 4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                ),
              ),
            ),
            modelOpen
              ? h('div', { className: 'aci-mlist' },
                  models.map((entry) => h('button', {
                    key: entry.id,
                    type: 'button',
                    className: 'aci-mitem' + (entry.id === state.model ? ' is-active' : ''),
                    title: entry.hint || '',
                    onClick: () => {
                      setModelOpen(false)
                      patch({ model: entry.id })
                    },
                  },
                    h('span', { className: 'aci-mitem-name' }, entry.label),
                    entry.id === state.model
                      ? h('span', { className: 'aci-mitem-tick' },
                          h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
                            h('path', { d: 'M3 8.6l3.2 3.2L13 4.9', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                          ),
                        )
                      : null,
                  )),
                )
              : null,
          ),

          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.ratio')),
            h('div', { className: 'aci-grid' },
              ratios.map((ratio) => {
                const supported = allowedRatios.includes(ratio)
                return h('button', {
                  key: ratio,
                  type: 'button',
                  className: 'aci-cell' + (state.ratio === ratio ? ' is-active' : ''),
                  disabled: !supported,
                  title: !supported ? `${ratio} · ${t('panel.model.unavailable')}` : (ratio === 'auto' ? t('ratio.auto') : ratio),
                  onClick: () => patch({ ratio }),
                },
                  ratio === 'auto'
                    ? h('span', { className: 'aci-auto' }, 'A')
                    : h('span', { className: 'aci-shape', style: { aspectRatio: ratio.replace(':', ' / ') } }),
                  h('span', { className: 'aci-cap' }, ratio === 'auto' ? t('ratio.auto') : ratio),
                )
              }),
            ),
          ),

          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.resolution')),
            h('div', { className: 'aci-grid' },
              resolutions.map((resolution) => {
                const supported = allowedResolutions.includes(resolution)
                return h('button', {
                  key: resolution,
                  type: 'button',
                  className: 'aci-cell tall' + (state.resolution === resolution ? ' is-active' : ''),
                  disabled: !supported,
                  title: !supported ? `${resolution} · ${t('panel.model.unavailable')}` : '',
                  onClick: () => patch({ resolution }),
                },
                  resolution === 'auto'
                    ? h('span', { className: 'aci-auto' }, 'A')
                    : h('span', { className: 'aci-px ' + pixelDensity(resolution) }),
                  h('span', { className: 'aci-cap' }, resolution === 'auto' ? t('res.auto') : resolution.toUpperCase()),
                )
              }),
            ),
          ),

          h('div', { className: 'aci-field aci-lockable',style:{display:isMori?'none':undefined} },
            h('span', { className: 'aci-label' }, t('panel.channel')),
            h('div', { className: 'aci-grid two' },
              h('button', {
                type: 'button',
                disabled: !allowedModes.includes('speed'),
                className: 'aci-cell tall' + (state.mode === 'speed' ? ' is-active' : ''),
                onClick: () => patch({ mode: 'speed' }),
                title: t('mode.speed.hint'),
              }, h('span', { className: 'aci-cap' }, t('panel.channel.speed'))),
              h('button', {
                type: 'button',
                disabled: !allowedModes.includes('quality'),
                className: 'aci-cell tall' + (state.mode === 'quality' ? ' is-active' : ''),
                onClick: () => patch({ mode: 'quality' }),
                title: t('mode.quality.hint'),
              }, h('span', { className: 'aci-cap' }, t('panel.channel.quality'))),
            ),
          ),
          isMori && activeModel?.qualities?.length ? h('div',{className:'aci-field aci-lockable'},
            h('span',{className:'aci-label'},'质量 · '+state.quality),
            h('input',{type:'range',min:0,max:activeModel.qualities.length-1,step:1,value:Math.max(0,activeModel.qualities.indexOf(state.quality)),onChange:event=>patch({quality:activeModel.qualities[Number(event.target.value)]})}),
          ) : null,

          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.count')),
            h('div', { className: 'aci-grid' },
              [1, 2, 3, 4].map((count) => h('button', {
                key: count,
                type: 'button',
                disabled: count > (activeModel?.countMax ?? 4),
                className: 'aci-cell tall' + (state.count === count ? ' is-active' : ''),
                onClick: () => patch({ count }),
              }, h('span', { className: 'aci-cap' }, String(count)))),
            ),
          ),


          locked ? h('div', { className: 'aci-hint' }, t('panel.locked')) : null,

          estimate !== null && state
            ? h('div', { className: 'aci-cost' + (overBudget ? ' is-over' : '') },
                h('div', { className: 'aci-cost-main' },
                  h('span', { className: 'aci-cost-label' }, t('panel.cost')),
                  h('span', { className: 'aci-cost-num' }, String(estimate)),
                  h('span', { className: 'aci-cost-sub' }, `${state.count} × ${unitPrice}`),
                ),
                overBudget
                  ? h('button', {
                      type: 'button',
                      className: 'aci-cost-adopt',
                      title: t('panel.cost.over'),
                      onClick: () => patch({ maxEstimatedCost: estimate }),
                    }, t('panel.cost.adopt'))
                  : h('span', { className: 'aci-cost-sub' }, t('panel.cost.total')),
              )
            : null,

          h('div', { className: 'aci-field' },
            h('span', { className: 'aci-label' }, t('panel.budget')),
            h('input', {
              className: 'aci-num',
              type: 'number',
              min: 1,
              step: 10,
              value: draft !== '' ? draft : String(state.maxEstimatedCost),
              onChange: (event) => setDraft(event.target.value),
              onBlur: () => {
                const next = Number(draft)
                setDraft('')
                if (Number.isFinite(next) && next > 0 && next !== state.maxEstimatedCost) patch({ maxEstimatedCost: next })
              },
              onKeyDown: (event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              },
            }),
          ),

          error ? h('div', { className: 'aci-err' }, `${t('panel.error')}: ${error}`) : null,

        )
        : null


      return h('div', { className: 'aci-root' + (embedded ? ' aci-embedded' : '') },
        h('div', {
          ref: pillRef,
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open ? 'true' : 'false',
          className: 'aci-pill'
            + (policy !== 'off' ? ' is-on' : ''),
          onMouseEnter: () => openSoon(140),
          onMouseLeave: () => closeSoon(220),
          onFocus: () => openSoon(0),
          onClick: () => {
            if (!data) load()
            cancelClose()
            setOpen(true)
          },
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              cancelClose()
              setOpen(true)
            }
            if (event.key === 'Escape') setOpen(false)
          },
          title: t('bar.open'),
        },
          h('span', { className: 'aci-dot' }),
          h('span', null, t('bar.label')),
          h('span', { className: 'aci-sum', style: { opacity: policy === 'off' ? 1 : .8 } }, t(`policy.${policy}`)),
          policy !== 'off' && state
            ? h('span', { className: 'aci-sum' }, summaryOf(state, models))
            : null,
        ),
        panel && createPortal && !embedded ? createPortal(panel, document.body) : panel,
      )
    }

    /**
     * Hero (no-session) surface.
     *
     * `conversation.composer.dock` is a session-scoped slot, so it does not exist
     * before the first message is sent. The shell's own hero row lives in
     * `shell.overlay` territory instead, so we mount a second, identical pill
     * there and let it disappear the moment the real composer dock takes over.
     */
    function HeroMount() {
      const [host, setHost] = useState(null)
      useEffect(() => {
        let dead = false
        const ensure = () => {
          if (dead || typeof document === 'undefined') return
          const row =
            document.querySelector('[data-dsh-hero-workspace-row]')
            || document.querySelector('[data-conversation-hero]')
            || document.querySelector('[class*="heroWorkspaceRow" i]')
            || document.querySelector('[class*="hero" i][class*="workspace" i][class*="row" i]')
          if (!row) {
            setHost((prev) => (prev ? null : prev))
            return
          }
          let el = row.querySelector(':scope > .aci-hero')
          if (!el) {
            el = document.createElement('div')
            el.className = 'aci-hero'
            row.appendChild(el)
          }
          setHost((prev) => (prev === el ? prev : el))
        }
        ensure()
        const observer = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => ensure()) : null
        if (observer && document.body) observer.observe(document.body, { childList: true, subtree: true })
        const timer = setInterval(ensure, 1000)
        return () => {
          dead = true
          if (observer) observer.disconnect()
          clearInterval(timer)
          const stale = document.querySelectorAll(':scope > .aci-hero, .aci-hero')
          for (const node of stale) {
            try {
              node.remove()
            } catch {
              /* ignore */
            }
          }
        }
      }, [])
      return host && createPortal ? createPortal(h(ArtclawBar, {}), host) : null
    }

    return {
      inject: ['slots'],

      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-artclaw-imagegen', '')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'artclaw-imagegen styles')

        ctx.effect(() => {
          const locale = ctx.get('locale')
          if (!locale) return undefined
          const disposers = []
          try {
            if (typeof locale.register === 'function') {
              disposers.push(locale.register(NS, 'zh', DICT_ZH))
              disposers.push(locale.register(NS, 'en', DICT_EN))
            }
            if (typeof locale.bind === 'function') translator.fb = locale.bind(NS)
          } catch {
            translator.fb = null
          }
          return () => {
            translator.fb = null
            for (const dispose of disposers) {
              try {
                dispose?.()
              } catch {
                /* ignore */
              }
            }
          }
        }, 'artclaw-imagegen locale')

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
          { name: 'conversation.composer.dock', id: 'artclaw-imagegen', order: 3, locale: NS },
          ArtclawBar,
        ))

        // Root-scoped surface so the strip is reachable on the hero screen too,
        // before any session (and therefore any composer dock) exists.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'artclaw-imagegen-hero', order: 60, locale: NS },
          HeroMount,
        ))
      },
    }
  },
})
