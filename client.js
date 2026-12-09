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
  id: '@local/agent-imagegen',

  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useReducer, useRef, useState } = React

    /**
     * The strip draws its own artclaw palette, so it has to follow the shell's
     * light/dark preference instead of assuming the dark navy one. The theme
     * service owns the preference; when it is absent we fall back to sampling
     * the page background, which covers third-party themes we never heard of.
     */
    const tone = { light: false, listeners: new Set() }

    function setLight(on) {
      const next = Boolean(on)
      if (tone.light === next) return
      tone.light = next
      for (const listener of tone.listeners) {
        try {
          listener()
        } catch {
          /* one bad subscriber must not stop the rest */
        }
      }
    }

    function sampleBackgroundLight() {
      try {
        const raw = getComputedStyle(document.body).backgroundColor || ''
        const parts = raw.match(/\d+(\.\d+)?/g)
        if (!parts || parts.length < 3) return false
        const [r, g, b] = parts.map(Number)
        const alpha = parts.length > 3 ? Number(parts[3]) : 1
        if (alpha < 0.2) return false
        return (0.299 * r + 0.587 * g + 0.114 * b) > 150
      } catch {
        return false
      }
    }

    function useLightTone() {
      const [, bump] = useReducer((x) => x + 1, 0)
      useEffect(() => {
        tone.listeners.add(bump)
        return () => {
          tone.listeners.delete(bump)
        }
      }, [])
      return tone.light
    }

    let createPortal = null
    try {
      const reactDom = require('react-dom')
      if (reactDom && typeof reactDom.createPortal === 'function') createPortal = reactDom.createPortal
    } catch {
      createPortal = null
    }

    const NS = 'agent-imagegen'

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
      'panel.noMcp': '未检测到 artclaw MCP：控制条已开启，但这台 DSH 还接不上生图服务。需要在 MCP 设置里接入 artclaw，否则我不会生图。',
      'panel.model': '模型',
      'panel.model.unavailable': '不可用',
      'panel.ratio': '宽高比',
      'panel.resolution': '分辨率',
      'panel.channel': '渠道',
      'panel.channel.speed': '低价慢速',
      'panel.channel.quality': '官方快速',
      'panel.count': '张数',
      'panel.budget': '预算上限（积分）',
  'panel.update.available': '有新版本',
  'panel.update.apply': '更新',
  'panel.update.busy': '更新中…',
  'panel.update.done': '已替换文件，重启 DSH 生效',
  'panel.update.failed': '更新失败',
  'panel.update.checkFailed': '检查更新失败',
  'panel.update.retry': '重试',
  'panel.update.checking': '检查中…',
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
      'panel.budget.hint': '只约束 agent 自主多轮的累计花费，不影响你手选的这一轮',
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
      'panel.platform': '平台',
      'panel.platform.offline': '这个平台的 MCP 还没接上，切换后不会生图',
      'panel.platform.switch': '切换到',
      'panel.quality': '质量',
      'panel.styles': '审美风格',
      'styles.none': '不指定（平台默认观感）',
      'styles.loading': '读取风格库…',
      'styles.search': '搜索风格名或说明',
      'styles.full': '已满 1 个',
      'styles.empty': '风格库里还没有可用的风格',
      'styles.clear': '清空已选风格',
      'panel.summary': '当前参数',
      'panel.quote.pending': '按次报价',
      'panel.quote.hint': 'mori 的价格随模型与分辨率变，出图前我会先报价再扣积分',
      'panel.quote.live': '实时报价',
      'panel.noMcp.mori': '未检测到 mori MCP：控制条已开启，但这台 DSH 还接不上 morinet.chat。需要在 MCP 设置里接入 mori，否则我不会生图。',
      'bar.label.mori': 'mori 生图',
      'panel.title.mori': 'mori 生图参数',
      'panel.render': '渲染',
      'count.unit': '张',
      'plat.artclaw.hint': '低价慢速 + 官方快速双通道，按积分计费',
      'plat.mori.hint': '画布协作 + 智能工具，按点数计费',
      'panel.canvas': '画布',
      'panel.canvas.default': '账号默认画布',
      'panel.canvas.defaultTag': '默认',
      'panel.canvas.byName': '新建画布',
      'panel.canvas.nameHint': '画布名，留空就用会话名',
      'panel.canvas.willCreate': '将新建',
      'panel.canvas.autoName': '会话名',
      'panel.canvas.reuse': '复用',
      'panel.canvas.dup': '同名 {n} 张，用最新那张',
      'panel.canvas.pinned': '已指定',
      'panel.canvas.locked': '已指定画布；要改名字先切回「新建画布」',
  'panel.canvas.create': '按这个名字立刻新建一张画布',
  'panel.canvas.needSession': '先在对话里发一句话，会话建立后画布才有地方挂',
  'panel.tools': '智能工具',
  'panel.tools.back': '返回工具列表',
  'panel.tools.search': '搜索工具',
  'panel.tools.fav': '收藏',
  'panel.tools.favEmpty': '还没有收藏的工具，点右侧 ☆ 收藏',
  'panel.tools.allTools': '全部工具',
  'panel.tools.loading': '正在读取工具列表…',
  'panel.tools.empty': '没有匹配的工具',
  'panel.tools.failed': '工具列表读取失败',
  'panel.tools.needCanvas': '先选一张画布：智能工具的结果会落在画布上',
  'panel.tools.noAssets': '这张画布上还没有可选的图片',
  'panel.tools.upload': '上传图片',
  'panel.tools.uploading': '上传中…',
  'panel.tools.collapse': '收起',
  'panel.tools.uploadFail': '上传失败',
  'panel.tools.tooBig': '图片超过 8 MB，请先压缩',
  'panel.tools.prepare': '准备方案（不出图）',
  'panel.tools.preparing': '准备中…',
  'panel.tools.reprepare': '重新准备',
  'panel.tools.cost': '本次预计',
  'panel.tools.ownParams': '本工具自带参数',
  'panel.tools.more': '展开',
  'panel.tools.less': '收起',
  'panel.save.short': '存',
  'panel.save.one': '保存 4K 原图到本地',
  'panel.save.saved': '已保存',
  'panel.save.failed': '保存失败',
  'panel.save.dir': '下载目录',
  'panel.save.browse': '浏览',
  'panel.save.pick': '打开系统文件夹选择器',
  'panel.save.auto': '自动：会话工作区优先，默认工作区时用这里',
  'panel.tools.prompt': '查看将要提交的提示词',
  'panel.tools.running': '提交中…',
  'panel.tools.cancel': '停止',
  'panel.tools.result': '生成结果预览',
  'panel.tools.resultHint': '预览图已回传；原图在画布上',
  'panel.tools.noSession': '这条会话还没建好，先聊一句再回来。',
  'panel.tools.noChannel': '这个界面拿不到会话通道，改用对话里说一句「用这个工具生图」。',
  'panel.tools.handoffText': '使用「{name}」智能工具生图',
  'panel.tools.handoffHint': '点渲染会把方案交给对话里的 Agent 执行，你能看到它开始跑，也可以关掉面板去干别的。',
  'panel.tools.handingOff': '交给 Agent…',
  'panel.tools.dropHere': '松手就放进第一个图片槽',
  'panel.tools.again': '重新准备',
  'panel.tools.on': '开',
  'panel.tools.off': '关',
      'panel.canvas.newFrames': '新落 {n} 张',
      'panel.canvas.refresh': '刷新画布列表',
      'panel.canvas.hint': '图会追加到这张画布；提交时自动读它最新的版本',
      'panel.canvas.dead': '选定的画布已进回收站，先刷新换一张',
      'panel.canvas.empty': '读不到画布列表',
      'panel.canvas.failed': '画布列表读不到',
      'panel.canvas.count': '个画布可选',
      'panel.canvas.ago.now': '刚刚改过',
      'panel.canvas.ago.minutes': '{n} 分钟前改过',
      'panel.canvas.ago.hours': '{n} 小时前改过',
      'panel.canvas.ago.days': '{n} 天前改过',
      'panel.canvas.nodes': '节点',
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
  'panel.update.available': 'New version',
  'panel.update.apply': 'Update',
  'panel.update.busy': 'Updating…',
  'panel.update.done': 'Files replaced — restart DSH to load them',
  'panel.update.failed': 'Update failed',
  'panel.update.checkFailed': 'Update check failed',
  'panel.update.retry': 'Retry',
  'panel.update.checking': 'Checking…',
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
      'panel.budget.hint': 'Only limits the agent’s own multi-round spending, not the run you start by hand',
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
      'panel.platform': 'Platform',
      'panel.platform.offline': 'This platform’s MCP is not connected yet — switching will not generate',
      'panel.platform.switch': 'Switch to',
      'panel.quality': 'Quality',
      'panel.styles': 'Aesthetic style',
      'styles.none': 'None (platform default look)',
      'styles.loading': 'Reading the style library…',
      'styles.search': 'Search a style name or description',
      'styles.full': '1 is the limit',
      'styles.empty': 'The library has no saved styles yet',
      'styles.clear': 'Clear the picked styles',
      'panel.summary': 'Current',
      'panel.quote.pending': 'Quoted per run',
      'panel.quote.hint': 'mori prices vary by model and resolution; I quote before anything is charged',
      'panel.quote.live': 'live quote',
      'panel.noMcp.mori': 'No mori MCP detected: the strip is on but this DSH cannot reach morinet.chat yet. Connect mori in the MCP settings or I will not generate.',
      'bar.label.mori': 'mori image',
      'panel.title.mori': 'mori image settings',
      'panel.render': 'Render',
      'count.unit': 'imgs',
      'plat.artclaw.hint': 'Cheap + official lanes, billed in credits',
      'plat.mori.hint': 'Canvas collaboration + smart tools, billed in points',
      'panel.canvas': 'Canvas',
      'panel.canvas.default': 'Account default canvas',
      'panel.canvas.defaultTag': 'default',
      'panel.canvas.byName': 'New canvas',
      'panel.canvas.nameHint': 'Canvas name — empty uses the conversation name',
      'panel.canvas.willCreate': 'will create',
      'panel.canvas.autoName': 'session name',
      'panel.canvas.reuse': 'reuse',
      'panel.canvas.dup': '{n} canvases share this name, using the latest',
      'panel.canvas.pinned': 'pinned',
      'panel.canvas.locked': 'Canvas pinned — switch back to “New canvas” to rename it',
  'panel.canvas.create': 'Create a canvas with this name right now',
  'panel.canvas.needSession': 'Send one message first — a canvas needs a conversation to attach to',
  'panel.tools': 'Smart tools',
  'panel.tools.back': 'Back to the tool list',
  'panel.tools.search': 'Search tools',
  'panel.tools.fav': 'Favourites',
  'panel.tools.favEmpty': 'No favourites yet — tap ☆ on a tool',
  'panel.tools.allTools': 'All tools',
  'panel.tools.loading': 'Loading tools…',
  'panel.tools.empty': 'No tool matches',
  'panel.tools.failed': 'Could not read the tool list',
  'panel.tools.needCanvas': 'Pick a canvas first — tool results land on it',
  'panel.tools.noAssets': 'No images on this canvas yet',
  'panel.tools.upload': 'Upload images',
  'panel.tools.uploading': 'Uploading…',
  'panel.tools.collapse': 'Collapse',
  'panel.tools.uploadFail': 'Upload failed',
  'panel.tools.tooBig': 'Image is over 8 MB — compress it first',
  'panel.tools.prepare': 'Prepare (no images yet)',
  'panel.tools.preparing': 'Preparing…',
  'panel.tools.reprepare': 'Prepare again',
  'panel.tools.cost': 'Estimated',
  'panel.tools.ownParams': 'Fixed by tool',
  'panel.tools.more': 'Show more',
  'panel.tools.less': 'Show less',
  'panel.save.short': 'Save',
  'panel.save.one': 'Save the 4K original to disk',
  'panel.save.saved': 'Saved',
  'panel.save.failed': 'Save failed',
  'panel.save.dir': 'Download folder',
  'panel.save.browse': 'Browse',
  'panel.save.pick': 'Open the system folder picker',
  'panel.save.auto': 'Auto: the session workspace first; this folder only for the default workspace',
  'panel.tools.prompt': 'Show the prompt that will be sent',
  'panel.tools.running': 'Submitting…',
  'panel.tools.cancel': 'Stop',
  'panel.tools.result': 'Result preview',
  'panel.tools.resultHint': 'Preview pulled back here; the original stays on the canvas',
  'panel.tools.noSession': 'This conversation has no session id yet — say something first.',
  'panel.tools.noChannel': 'No conversation channel here; ask in the chat: "render with this tool".',
  'panel.tools.handoffText': 'Render with the "{name}" smart tool',
  'panel.tools.handoffHint': 'Render hands the plan to the agent in the chat. You will see it start, and you can close the panel meanwhile.',
  'panel.tools.handingOff': 'Handing over…',
  'panel.tools.dropHere': 'Drop to fill the first image slot',
  'panel.tools.again': 'Prepare again',
  'panel.tools.on': 'On',
  'panel.tools.off': 'Off',
      'panel.canvas.newFrames': '{n} new',
      'panel.canvas.refresh': 'Reload canvases',
      'panel.canvas.hint': 'Results are appended to this canvas; the latest version is read on every submit',
      'panel.canvas.dead': 'That canvas is in the trash — reload and pick another',
      'panel.canvas.empty': 'Canvas list unavailable',
      'panel.canvas.failed': 'Canvas list failed',
      'panel.canvas.count': 'canvases',
      'panel.canvas.ago.now': 'changed just now',
      'panel.canvas.ago.minutes': 'changed {n} min ago',
      'panel.canvas.ago.hours': 'changed {n} h ago',
      'panel.canvas.ago.days': 'changed {n} d ago',
      'panel.canvas.nodes': 'nodes',
    }

    const CSS = `
.aci-hero{display:inline-flex;align-items:center;margin-left:6px;flex:0 0 auto}
.aci-root,.aci-panel,.aci-live{position:relative;
  --aci-bg:#0a1022;--aci-bg2:#111a30;--aci-bg3:#18213c;--aci-line:#222e4d;--aci-line-soft:#1a2340;
  --aci-fg:#e8eefb;--aci-dim:#8794b5;--aci-faint:#5b6791;--aci-acc:#4c7dff;--aci-acc-rgb:76,125,255;--aci-acc-border:rgba(76,125,255,.55);--aci-acc-soft:rgba(76,125,255,.16);
  --aci-ok:#33cc7f;--aci-warn:#f0b45f;
  --aci-strong:#ffffff;--aci-line-hi:#2c3b61;--aci-hover:#16203a;--aci-sunken:#0b1226;
  --aci-pill-a:#0d1428;--aci-panel-a:#0c1428;--aci-panel-line:#24304f;
  --aci-dot-idle:#3d4a6b;--aci-cell-hi:#31416a;--aci-cell-hover:#141d36;
  --aci-cell-off:#0a1020;--aci-cell-off-line:#1d2743;--aci-off-a:#26314e;--aci-off-b:#1a2340;--aci-off-line:#33405f;
  --aci-thumb-bg:#0e1526;--aci-thumb-line:#26314e;--aci-live-line:#2a3554;--aci-live-bg:rgba(10,16,34,.92);
  --aci-err:#ff8f8f;--aci-alert:#ff9b9b;--aci-warn-fg:#ffb27a;--aci-stripe:rgba(255,255,255,.045);
  --aci-sheen:rgba(255,255,255,.03);--aci-shadow:0 22px 48px rgba(3,7,18,.6);
  --aci-active-bg:rgba(var(--aci-acc-rgb),.20);--aci-active-ring:rgba(var(--aci-acc-rgb),.22)}
.aci-root{display:inline-flex;align-items:center;font-size:12px;line-height:1}
.aci-root.is-light,.aci-panel.is-light,.aci-live.is-light{
  --aci-bg:#ffffff;--aci-bg2:#f5f7fc;--aci-bg3:#e8edf7;--aci-line:#d3dbeb;--aci-line-soft:#e4e9f4;
  --aci-fg:#161d2e;--aci-dim:#5a6785;--aci-faint:#8b95ab;--aci-acc:#2f6bff;--aci-acc-rgb:47,107,255;--aci-acc-border:rgba(47,107,255,.35);--aci-acc-soft:rgba(47,107,255,.10);
  --aci-ok:#0f9d58;--aci-warn:#b06a08;
  --aci-strong:#0d1220;--aci-line-hi:#b3c0d9;--aci-hover:#e9eefa;--aci-sunken:#f1f4fb;
  --aci-pill-a:#ffffff;--aci-panel-a:#ffffff;--aci-panel-line:#d8e0ef;
  --aci-dot-idle:#c2cadb;--aci-cell-hi:#9fb0cd;--aci-cell-hover:#eef2fb;
  --aci-cell-off:#f2f5fb;--aci-cell-off-line:#dbe2f0;--aci-off-a:#e4e9f4;--aci-off-b:#dbe2f0;--aci-off-line:#c2cadb;
  --aci-thumb-bg:#eef2fa;--aci-thumb-line:#d3dbeb;--aci-live-line:#d3dbeb;--aci-live-bg:rgba(255,255,255,.94);
  --aci-err:#c0392b;--aci-alert:#c0392b;--aci-warn-fg:#9a5c05;--aci-stripe:rgba(20,30,60,.05);
  --aci-sheen:rgba(20,30,60,.02);--aci-shadow:0 18px 40px rgba(20,30,60,.16);
  --aci-active-bg:rgba(var(--aci-acc-rgb),.12);--aci-active-ring:rgba(var(--aci-acc-rgb),.16)}
.aci-pill{display:inline-flex;align-items:center;gap:7px;height:26px;padding:0 9px 0 10px;border-radius:999px;
  border:1px solid var(--aci-line);background:linear-gradient(180deg,var(--aci-pill-a),var(--aci-bg));
  color:var(--aci-dim);font:inherit;cursor:pointer;transition:border-color .16s,color .16s,background .16s;
  font-variant-numeric:tabular-nums}
.aci-pill:hover{border-color:var(--aci-line-hi);color:var(--aci-fg)}
.aci-pill.is-on{color:var(--aci-fg);border-color:var(--aci-acc-border);
  background:linear-gradient(180deg,var(--aci-acc-soft),rgba(var(--aci-acc-rgb),.06))}
.aci-dot{width:6px;height:6px;border-radius:50%;background:var(--aci-dot-idle);flex:none;transition:background .16s,box-shadow .16s}
.aci-pill.is-on .aci-dot{background:var(--aci-ok);box-shadow:0 0 0 3px rgba(51,204,127,.16)}
.aci-pill.is-run .aci-dot{background:var(--aci-acc);box-shadow:0 0 0 3px rgba(var(--aci-acc-rgb),.2);animation:aci-pulse 1.4s ease-in-out infinite}
@keyframes aci-pulse{0%,100%{opacity:1}50%{opacity:.45}}
.aci-sum{color:var(--aci-dim);font-size:11.5px;letter-spacing:.01em}
.aci-badge{color:var(--aci-acc);font-size:11px;font-weight:600;padding:1px 5px;border-radius:5px;
  background:var(--aci-acc-soft);font-variant-numeric:tabular-nums}
.aci-pill:focus-visible{outline:2px solid var(--aci-acc);outline-offset:2px}

.aci-panel{position:fixed;z-index:70;box-sizing:border-box;padding:13px 13px 11px;border-radius:14px;
  border:1px solid var(--aci-panel-line);color:var(--aci-fg);font-size:12px;
  background:linear-gradient(180deg,var(--aci-panel-a) 0%,var(--aci-bg) 100%);
  box-shadow:var(--aci-shadow),0 0 0 1px var(--aci-sheen) inset;
  max-height:min(70vh,560px);overflow:auto;display:flex;flex-direction:column;gap:11px;
  font-variant-numeric:tabular-nums;
  transition:width .22s cubic-bezier(.4,0,.2,1),max-height .22s cubic-bezier(.4,0,.2,1)}
@media (prefers-reduced-motion: reduce){.aci-panel{transition:none}}
.aci-panel.is-wide{padding:14px 15px 13px}
.aci-panel.is-drop{box-shadow:0 0 0 2px var(--aci-acc) inset,0 24px 60px rgba(0,0,0,.45)}
.aci-panel.is-drop::after{content:attr(data-drop);position:absolute;inset:0;border-radius:14px;display:flex;
  align-items:center;justify-content:center;font-size:12.5px;pointer-events:none;
  color:var(--aci-acc);background:rgba(var(--aci-acc-rgb),.08)}
.aci-panel-inline{position:absolute;left:0;bottom:calc(100% + 8px)}
.aci-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-title{font-size:12.5px;font-weight:600;letter-spacing:.02em}
.aci-x{width:20px;height:20px;border:0;border-radius:6px;background:transparent;color:var(--aci-dim);
  cursor:pointer;line-height:1;font-size:13px;display:flex;align-items:center;justify-content:center}
.aci-x:hover{color:var(--aci-fg);background:var(--aci-hover)}

.aci-policy{display:flex;flex-direction:column;gap:6px}
.aci-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding:3px;border-radius:10px;
  background:var(--aci-sunken);border:1px solid var(--aci-line)}
.aci-seg-btn{position:relative;height:26px;border:0;border-radius:7px;background:transparent;color:var(--aci-dim);
  font:inherit;font-size:11.5px;cursor:pointer;transition:background .14s,color .14s,box-shadow .14s}
.aci-seg-btn:hover{color:var(--aci-fg);background:var(--aci-hover)}
.aci-seg-btn.is-active{color:var(--aci-strong);font-weight:600;
  background:linear-gradient(180deg,rgba(var(--aci-acc-rgb),.34),rgba(var(--aci-acc-rgb),.16));
  box-shadow:0 0 0 1px var(--aci-acc-border) inset,0 2px 8px rgba(var(--aci-acc-rgb),.18)}
.aci-seg-btn.is-off.is-active{background:linear-gradient(180deg,var(--aci-off-a),var(--aci-off-b));box-shadow:0 0 0 1px var(--aci-off-line) inset}
.aci-policy-hint{font-size:10.5px;line-height:1.4;color:var(--aci-dim);padding:0 2px}
.aci-panel.is-locked .aci-lockable{opacity:.42;filter:saturate(.5);pointer-events:none}

.aci-field{display:flex;flex-direction:column;gap:7px}
.aci-label{color:var(--aci-faint);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}

.aci-mdl{display:flex;align-items:center;justify-content:space-between;gap:8px;height:30px;padding:0 9px;
  border-radius:9px;border:1px solid var(--aci-line);background:var(--aci-bg2);color:var(--aci-fg);
  font:inherit;cursor:pointer;width:100%}
.aci-mdl:hover{border-color:var(--aci-line-hi)}
.aci-mdl-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-mdl-cv{color:var(--aci-dim);flex:none;display:flex}
.aci-mdl.is-open .aci-mdl-cv svg{transform:rotate(180deg)}
.aci-mlist{display:flex;flex-direction:column;gap:1px;max-height:186px;overflow:auto;padding:4px;
  border-radius:9px;border:1px solid var(--aci-line);background:var(--aci-sunken)}
.aci-mitem{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px 6px 20px;border-radius:6px;
  background:transparent;border:0;color:var(--aci-fg);font:inherit;text-align:left;cursor:pointer;width:100%}
.aci-mitem:hover{background:var(--aci-hover)}
.aci-mitem.is-active{background:rgba(var(--aci-acc-rgb),.22);color:var(--aci-strong);font-weight:600}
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
.aci-cell:hover:not(:disabled){border-color:var(--aci-cell-hi);color:var(--aci-fg);background:var(--aci-cell-hover)}
.aci-cell.is-active{border-color:var(--aci-acc);background:var(--aci-active-bg);color:var(--aci-strong);font-weight:600;
  box-shadow:0 0 0 1.5px var(--aci-acc) inset,0 0 14px var(--aci-active-ring)}
.aci-cell:disabled{opacity:.34;cursor:not-allowed;pointer-events:none;border-style:dashed;border-color:var(--aci-cell-off-line);
  background:var(--aci-cell-off);color:var(--aci-faint);
  background-image:repeating-linear-gradient(45deg,var(--aci-stripe) 0 2px,transparent 2px 3px)}
.aci-cell.tall{height:34px;flex-direction:row;gap:6px}
.aci-cap{font-size:9.5px;letter-spacing:.02em;line-height:1}
.aci-shape{display:block;height:18px;max-height:18px;max-width:30px;border-radius:2px;
  border:1.5px solid currentColor;opacity:.9}
.aci-cell.is-active .aci-shape{border-color:var(--aci-strong)}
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
.aci-err{color:var(--aci-err);font-size:11px}

.aci-cost{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 11px;
  border-radius:10px;border:1px solid var(--aci-acc-border);
  background:linear-gradient(180deg,rgba(var(--aci-acc-rgb),.17),rgba(var(--aci-acc-rgb),.07))}
.aci-cost-main{display:flex;align-items:baseline;gap:7px;color:var(--aci-strong);min-width:0}
.aci-cost-label{font-size:11px;color:var(--aci-dim);flex:none}
.aci-cost-num{font-size:17px;font-weight:700;letter-spacing:.2px;line-height:1.1}
.aci-cost-sub{font-size:10px;color:var(--aci-faint);flex:none}
.aci-cost.is-over{border-color:rgba(255,130,130,.55);
  background:linear-gradient(180deg,rgba(255,96,96,.19),rgba(255,96,96,.09))}
.aci-cost.is-over .aci-cost-num{color:var(--aci-alert)}
.aci-cost-adopt{flex:none;height:24px;padding:0 9px;border-radius:7px;border:1px solid var(--aci-line);
  background:var(--aci-bg2);color:var(--aci-dim);font:inherit;font-size:10px;cursor:pointer}
.aci-cost-adopt:hover{color:var(--aci-strong);border-color:var(--aci-acc)}
.aci-update{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 11px;
  border-radius:11px;border:1px solid color-mix(in srgb,var(--aci-acc) 45%,var(--aci-line));
  background:linear-gradient(180deg,var(--aci-acc-soft),rgba(var(--aci-acc-rgb),.05))}
.aci-update-text{font-size:10.5px;color:var(--aci-strong);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-update-btn{flex:none;height:24px;padding:0 11px;border-radius:7px;border:1px solid transparent;
  background:var(--aci-acc);color:#fff;font:inherit;font-size:10px;font-weight:600;cursor:pointer}
.aci-update-btn:hover{filter:brightness(1.08)}
.aci-update-btn:disabled{opacity:.55;cursor:default}
.aci-bal{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 11px;
  border-radius:11px;border:1px solid var(--aci-line);background:var(--aci-sheen)}
.aci-bal-main{display:flex;align-items:baseline;gap:7px;color:var(--aci-strong);min-width:0}
.aci-bal-num{font-size:15px;font-weight:700;letter-spacing:.2px;line-height:1.1}
.aci-bal-num.is-unset{font-size:11px;font-weight:500;color:var(--aci-dim)}
.aci-bal-actions{display:flex;align-items:center;gap:6px;flex:none}
.aci-bal-input{width:82px;height:24px;padding:0 7px;border-radius:7px;font-size:12px}
.aci-mini{flex:none;height:24px;padding:0 9px;border-radius:7px;border:1px solid var(--aci-line);
  background:transparent;color:var(--aci-dim);font:inherit;font-size:11px;cursor:pointer}
.aci-mini:hover{color:var(--aci-strong);border-color:var(--aci-acc)}
.aci-hint{font-size:10px;color:var(--aci-faint);line-height:1.35;margin-top:-3px}
.aci-warn{font-size:10.5px;line-height:1.45;color:var(--aci-warn-fg);background:rgba(255,150,70,.10);
  border:1px solid rgba(255,150,70,.42);border-radius:9px;padding:7px 9px}

.aci-gal{display:flex;flex-direction:column;gap:8px;padding-top:9px;border-top:1px solid var(--aci-line-soft)}
.aci-gal-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-job{display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:10px;
  background:var(--aci-bg2);border:1px solid var(--aci-line-soft)}
.aci-job-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-job-prompt{color:var(--aci-dim);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.aci-job-state{font-size:10px;color:var(--aci-acc);flex:none}
.aci-job-state.is-done{color:var(--aci-ok)}
.aci-job-state.is-failed{color:var(--aci-err)}
.aci-thumbs{display:flex;gap:5px;flex-wrap:wrap}
/* 会话内 agent 出图：一条横向带，滚而不是换行，免得十几张把面板撑长 */
.aci-shots{display:flex;gap:5px;overflow-x:auto;padding-bottom:2px;scrollbar-width:thin}
.aci-shots .aci-thumb{flex:none}
.aci-thumb{width:52px;height:52px;border-radius:7px;object-fit:cover;border:1px solid var(--aci-thumb-line);background:var(--aci-thumb-bg);display:block}
.aci-thumb.slot{border-style:dashed;opacity:.5;display:flex;align-items:center;justify-content:center;
  color:var(--aci-faint);font-size:10px}
.aci-empty{color:var(--aci-faint);font-size:11px;line-height:1.6}
.aci-link{border:0;background:transparent;color:var(--aci-acc);cursor:pointer;font:inherit;font-size:10.5px;padding:0}
.aci-link:hover{text-decoration:underline}

.aci-live{position:fixed;z-index:65;display:flex;align-items:flex-end;gap:6px;padding:7px 8px;border-radius:12px;
  background:var(--aci-live-bg);border:1px solid var(--aci-live-line);box-shadow:0 14px 30px rgba(3,7,18,.28);
  backdrop-filter:blur(10px)}
.aci-live-thumb{width:58px;height:58px;border-radius:8px;object-fit:cover;border:1px solid var(--aci-live-line);display:block}
.aci-live-meta{display:flex;flex-direction:column;gap:3px;padding-right:2px}
.aci-live-count{font-size:11px;color:var(--aci-fg);font-variant-numeric:tabular-nums}
.aci-live-label{font-size:9.5px;color:var(--aci-dim);letter-spacing:.04em}

/* ---- platform switcher ------------------------------------------------- */
.aci-plat-seg{display:grid;grid-template-columns:repeat(2,1fr);gap:4px;padding:3px;border-radius:10px;
  background:var(--aci-sunken);border:1px solid var(--aci-line)}
.aci-plat-btn{position:relative;display:flex;align-items:center;justify-content:center;gap:6px;height:27px;
  border:0;border-radius:7px;background:transparent;color:var(--aci-dim);font:inherit;font-size:11.5px;cursor:pointer;
  transition:background .14s,color .14s,box-shadow .14s}
.aci-plat-btn:hover{color:var(--aci-fg);background:var(--aci-hover)}
.aci-plat-btn.is-active{color:var(--aci-strong);font-weight:600;
  background:linear-gradient(180deg,rgba(var(--aci-acc-rgb),.36),rgba(var(--aci-acc-rgb),.14));
  box-shadow:0 0 0 1px var(--aci-acc-border) inset,0 2px 8px rgba(var(--aci-acc-rgb),.18)}
.aci-plat-btn[data-plat="artclaw"].is-active{background:linear-gradient(180deg,rgba(76,125,255,.34),rgba(76,125,255,.16));
  box-shadow:0 0 0 1px rgba(76,125,255,.55) inset,0 2px 8px rgba(76,125,255,.18)}
.aci-plat-btn.is-offline{opacity:.58}
.aci-plat-mark{width:5px;height:5px;border-radius:50%;background:var(--aci-warn);flex:none}
.aci-plat-hint{font-size:10px;line-height:1.4;color:var(--aci-faint);padding:0 2px}
/* Canvas is a destination, so it reads as a one-line address rather than a
   parameter tile: a select that fills the row plus a reload affordance. */
.aci-canvas-row{display:flex;align-items:center;gap:6px}
/* A canvas name is typed, not picked, so it gets the same shell as the budget
   field but spans the full width above the list of existing canvases. */
.aci-canvas-name{height:28px;border-radius:9px;border:1px solid var(--aci-line);
  background:var(--aci-bg2);color:var(--aci-fg);font:inherit;font-size:12px;padding:0 9px;
  width:100%;box-sizing:border-box}
.aci-canvas-name::placeholder{color:var(--aci-faint)}
.aci-dirrow{display:flex;gap:6px;align-items:center}
.aci-dirrow .aci-canvas-name{flex:1 1 auto;min-width:0}
.aci-dirpick{flex:0 0 auto;width:28px;height:28px;padding:0;display:grid;place-items:center;
  border-radius:9px;cursor:pointer;
  font:inherit;font-size:12px;border:1px solid var(--aci-line);background:var(--aci-bg2);
  color:var(--aci-dim);transition:color .14s ease,border-color .14s ease,background .14s ease}
.aci-dirpick-icon{display:block}
.aci-dirpick:hover:not(:disabled){color:var(--aci-fg);border-color:var(--aci-acc);background:var(--aci-hover)}
.aci-dirpick:focus-visible{outline:none;border-color:var(--aci-acc);box-shadow:0 0 0 2px rgba(var(--aci-acc-rgb),.20)}
.aci-dirpick.is-busy,.aci-dirpick:disabled{opacity:.6;cursor:default}
/* Pinned mode: the field shows the chosen canvas's name and cannot be edited,
   so it must read as a label rather than an input someone forgot to fill. */
.aci-canvas-name.is-locked{color:var(--aci-dim);background:var(--aci-sunken);
  border-color:var(--aci-line-soft);cursor:not-allowed}
.aci-canvas-name.is-locked::placeholder{color:var(--aci-faint)}
.aci-canvas-name:focus{outline:none;border-color:var(--aci-acc);
  box-shadow:0 0 0 2px rgba(var(--aci-acc-rgb),.20)}
.aci-sel{flex:1;min-width:0;appearance:none;-webkit-appearance:none;background:var(--aci-bg2);color:var(--aci-fg);border:1px solid var(--aci-line);border-radius:8px;padding:7px 24px 7px 9px;font-size:11.5px;line-height:1.2;font-family:inherit;cursor:pointer;background-image:linear-gradient(45deg,transparent 50%,var(--aci-dim) 50%),linear-gradient(135deg,var(--aci-dim) 50%,transparent 50%);background-position:calc(100% - 13px) 50%,calc(100% - 9px) 50%;background-size:4px 4px,4px 4px;background-repeat:no-repeat;transition:border-color .15s}
.aci-sel:hover{border-color:var(--aci-line-hi)}
.aci-sel:focus{outline:none;border-color:var(--aci-acc);box-shadow:0 0 0 3px var(--aci-active-bg)}
.aci-sel option{background:var(--aci-bg2);color:var(--aci-fg)}
.aci-refresh{flex:none;width:26px;height:28px;display:grid;place-items:center;background:var(--aci-bg2);border:1px solid var(--aci-line);border-radius:8px;color:var(--aci-dim);cursor:pointer;transition:color .15s,border-color .15s,transform .3s}
.aci-refresh:hover{color:var(--aci-acc);border-color:var(--aci-acc-border)}
.aci-refresh.is-busy{color:var(--aci-acc);animation:aci-spin .9s linear infinite}
@keyframes aci-spin{to{transform:rotate(360deg)}}
.aci-canvas-hint{font-size:10px;line-height:1.4;color:var(--aci-faint);padding:2px 2px 0}
.aci-canvas-hint.is-bad{color:#f0916a}
.aci-landed{color:var(--aci-acc);font-weight:600}

/* mori draws in violet on true black, artclaw in blue on navy: both the accent
   and the ground change, so nobody has to read a label to know which is live.
   The black ground is unconditional — mori's own panel is dark in every theme,
   and a navy-tinted card was the one thing that kept the two looking alike. */
.aci-root.is-mori,.aci-panel.is-mori,.aci-live.is-mori{--aci-acc:#8b5cf6;--aci-acc-rgb:139,92,246;--aci-acc-border:rgba(139,92,246,.55);--aci-acc-soft:rgba(139,92,246,.18);
  --aci-active-bg:rgba(var(--aci-acc-rgb),.20);--aci-active-ring:rgba(var(--aci-acc-rgb),.22);
  --aci-bg:#000000;--aci-bg2:#0b0b0d;--aci-bg3:#151517;--aci-line:#232326;--aci-line-soft:#17171a;
  --aci-line-hi:#333338;--aci-fg:#f2f2f5;--aci-dim:#9b9ba6;--aci-faint:#6c6c78;--aci-strong:#ffffff;
  --aci-hover:#101013;--aci-sunken:#060607;--aci-pill-a:#0a0a0c;--aci-panel-a:#060607;
  --aci-panel-line:#26262b;--aci-dot-idle:#3c3c46;--aci-cell-hi:#4c4d57;--aci-cell-hover:#111114;
  --aci-cell-off:#050506;--aci-cell-off-line:#1b1b20;--aci-off-a:#1d1e22;--aci-off-b:#141519;
  --aci-off-line:#2b2b31;--aci-sheen:rgba(255,255,255,.04);
  --aci-thumb-bg:#0b0b0d;--aci-thumb-line:#26262b;--aci-live-line:#26262b;--aci-live-bg:rgba(6,6,7,.94);
  --aci-ok:#34d399;--aci-warn:#e0a94a;--aci-err:#ff8f8f;--aci-alert:#ff9b9b;--aci-warn-fg:#e8b877;
  --aci-stripe:rgba(255,255,255,.04);--aci-shadow:0 24px 52px rgba(0,0,0,.85)}

/* ---- sliders (mori's resolution / quality) ----------------------------- */
.aci-slider{display:flex;flex-direction:column;gap:2px}
.aci-slider-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.aci-slider-val{font-size:11px;font-weight:600;color:var(--aci-strong)}
.aci-rail{position:relative;display:flex;align-items:center;height:20px;margin:4px 0 2px;
  --aci-star-a:transparent;--aci-star-b:transparent}
.aci-rail-bg,.aci-rail-fill{position:absolute;left:0;top:50%;height:6px;margin-top:-3px;border-radius:999px;pointer-events:none}
.aci-rail-bg{right:0;background:var(--aci-line)}
.aci-rail-fill{width:var(--aci-pct,50%);overflow:hidden;
  background:radial-gradient(circle at 2px 50%,var(--aci-star-a) 1px,transparent 1.4px) 0 0/23px 100% repeat-x,
    radial-gradient(circle at 13px 50%,var(--aci-star-b) .9px,transparent 1.3px) 0 0/31px 100% repeat-x,
    linear-gradient(90deg,var(--aci-acc),var(--aci-acc));
  animation:aci-star-drift 7s linear infinite}
/* Two star layers drifting at different speeds: the 23px tile travels 46px and
   the 31px tile 62px per loop, so both land exactly on their own grid and the
   restart is invisible. Different speeds read as depth, not as a scrolling
   pattern. Only the filled part carries dust — mori's dry side is clean. */
@keyframes aci-star-drift{
  from{background-position:0 0,0 0,0 0}
  to{background-position:46px 0,62px 0,0 0}}
@media (prefers-reduced-motion: reduce){.aci-rail-fill{animation:none}}

/* ---- smart tools: one entry row + a sheet that covers the parameter view ---- */
.aci-tools-entry{display:flex}
.aci-tools-open{display:flex;align-items:center;gap:6px;width:100%;padding:6px 9px;border-radius:9px;
  border:1px solid var(--aci-line-soft);background:var(--aci-pill-a);color:var(--aci-dim);
  font:inherit;font-size:11px;cursor:pointer;transition:border-color .15s,color .15s,background .15s}
.aci-tools-open:hover{border-color:var(--aci-line-hi);color:var(--aci-fg)}
.aci-tools-open.is-active{border-color:var(--aci-acc-border);color:var(--aci-acc);
  background:linear-gradient(180deg,var(--aci-acc-soft),rgba(var(--aci-acc-rgb),.06))}
.aci-tools-mark{font-size:11px;line-height:1;color:var(--aci-acc)}
.aci-tools-openlabel{flex:1;text-align:left}
.aci-tools-count{flex:none;min-width:16px;padding:0 5px;border-radius:999px;background:rgba(var(--aci-acc-rgb),.18);
  color:var(--aci-acc);font-size:10px;line-height:15px;text-align:center}
.aci-tools-sheet{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;gap:9px;
  padding:13px;border-radius:14px;background:var(--aci-panel-a);overflow-y:auto;overscroll-behavior:contain}
.aci-tools-head{display:flex;align-items:center;gap:7px}
.aci-tools-back{flex:none;width:22px;height:22px;border-radius:7px;border:1px solid var(--aci-line-soft);
  background:var(--aci-pill-a);color:var(--aci-dim);font-size:13px;line-height:1;cursor:pointer}
.aci-tools-back:hover{color:var(--aci-fg);border-color:var(--aci-line-hi)}
.aci-tools-title{flex:1;font-size:11.5px;font-weight:600;color:var(--aci-strong);overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.aci-tk-list{display:flex;flex-direction:column;gap:7px}
.aci-tk-input,.aci-tk-area{width:100%;box-sizing:border-box;padding:6px 8px;border-radius:8px;
  border:1px solid var(--aci-line-soft);background:var(--aci-sunken);color:var(--aci-fg);
  font:inherit;font-size:11px;outline:none}
.aci-tk-area{resize:vertical;line-height:1.45}
.aci-tk-input:focus,.aci-tk-area:focus{border-color:var(--aci-acc);
  box-shadow:0 0 0 2px rgba(var(--aci-acc-rgb),.20)}
.aci-tk-group{display:flex;flex-direction:column;gap:4px}
.aci-tk-cats{display:flex;flex-direction:column;gap:4px}
.aci-tk-cat{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;
  text-align:left;padding:9px 10px;border-radius:9px;cursor:pointer;
  border:1px solid var(--aci-line);background:var(--aci-bg2);color:var(--aci-fg);font:inherit}
.aci-tk-cat:hover{border-color:var(--aci-acc-border);background:rgba(var(--aci-acc-rgb),.06)}
.aci-tk-cattitle{font-size:11.5px;font-weight:600;color:var(--aci-strong)}
.aci-tk-catcount{font-size:10px;color:var(--aci-faint);border:1px solid var(--aci-line);
  border-radius:999px;padding:1px 7px}
.aci-tk-back{width:100%;text-align:left;padding:5px 2px;border:0;background:transparent;
  color:var(--aci-dim);font:inherit;font-size:10.5px;cursor:pointer}
.aci-tk-back:hover{color:var(--aci-acc)}
.aci-tk-rowwrap{display:flex;align-items:stretch;gap:4px}
.aci-tk-rowwrap .aci-tk-row{flex:1;min-width:0}
.aci-tk-star{flex:0 0 26px;border:1px solid var(--aci-line);border-radius:9px;background:var(--aci-bg2);
  color:var(--aci-faint);font-size:12px;line-height:1;cursor:pointer;padding:0}
.aci-tk-star:hover{color:var(--aci-acc);border-color:var(--aci-acc-border)}
.aci-tk-star.is-on{color:#ffc44d;border-color:rgba(255,196,77,.45);background:rgba(255,196,77,.10)}
.aci-tk-groupname{font-size:10px;letter-spacing:.04em;color:var(--aci-faint);padding:2px 2px 0}
.aci-tk-row{display:flex;flex-direction:column;gap:2px;text-align:left;padding:7px 9px;border-radius:9px;
  border:1px solid var(--aci-line-soft);background:var(--aci-pill-a);color:var(--aci-fg);
  font:inherit;cursor:pointer;transition:border-color .15s,background .15s}
.aci-tk-row:hover{border-color:var(--aci-acc-border);background:rgba(var(--aci-acc-rgb),.06)}
.aci-tk-rowtitle{font-size:11.5px;font-weight:600;color:var(--aci-strong)}
.aci-tk-rowdesc{font-size:10px;line-height:1.4;color:var(--aci-dim);
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.aci-tk-empty{padding:14px 4px;font-size:10.5px;line-height:1.5;color:var(--aci-faint);text-align:center}
.aci-tk-form{display:flex;flex-direction:column;gap:9px}
.aci-tk-desc{font-size:10.5px;line-height:1.5;color:var(--aci-dim);padding:0 2px}
/* Some tool descriptions are a whole prompt paragraph; three lines is enough to
   recognise the tool, and the rest stays behind one tap. */
.aci-tk-desc .aci-tk-desctext{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;
  overflow:hidden;white-space:pre-wrap}
.aci-tk-desc.is-open .aci-tk-desctext{-webkit-line-clamp:unset;max-height:220px;overflow:auto}
.aci-tk-descmore{margin-top:3px;padding:0;border:0;background:none;cursor:pointer;
  font-size:10.5px;color:var(--aci-acc)}
.aci-tk-descmore:hover{text-decoration:underline}
.aci-tk-json{display:flex;flex-direction:column;gap:7px}
.aci-tk-jsonrow{display:flex;align-items:center;gap:8px}
.aci-tk-jsonkey{width:92px;flex:0 0 92px;font-size:10.5px;color:var(--aci-dim);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-tk-jsonval{flex:1;min-width:0}
.aci-tk-jsonpicks{display:flex;flex-wrap:wrap;gap:4px}
.aci-tk-jsonrange{display:flex;align-items:center;gap:8px}
.aci-tk-jsonrange .aci-range{flex:1}
.aci-tk-jsonpct{font-size:10.5px;color:var(--aci-fg);flex:0 0 34px;text-align:right}
.aci-tk-jsongroup{display:flex;flex-direction:column;gap:5px}
.aci-tk-jsongrouptitle{font-size:10.5px;color:var(--aci-fg);opacity:.85;margin-top:2px}
.aci-tk-field{gap:5px}
.aci-tk-label{font-size:10.5px;color:var(--aci-dim)}
.aci-tk-req{color:var(--aci-acc)}
.aci-tk-hint{font-size:9.5px;line-height:1.45;color:var(--aci-faint)}
.aci-tk-fixed{display:flex;align-items:center;gap:6px;flex:1;min-width:0}
.aci-tk-fixedv{font-size:11.5px;color:var(--aci-text)}
.aci-tk-fixednote{font-size:9.5px;color:var(--aci-faint)}
.aci-tk-hint.is-bad{color:#f0916a}
.aci-tk-picks{display:flex;flex-wrap:wrap;gap:4px;position:relative}
.aci-tk-picks.is-scroll{max-height:132px;overflow:auto;gap:4px;
  padding-right:2px;scrollbar-width:thin}
.aci-tk-more{display:flex;flex-direction:column;gap:4px}
.aci-tk-pickmore{text-align:left;padding:3px 7px;border-radius:7px;border:1px dashed var(--aci-line-hi);
  background:transparent;color:var(--aci-dim);font:inherit;font-size:9.5px;cursor:pointer;
  max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-tk-pickmore:hover{color:var(--aci-fg);border-color:var(--aci-acc)}
.aci-tk-pick{padding:3px 7px;border-radius:7px;border:1px solid var(--aci-line-soft);
  background:var(--aci-sunken);color:var(--aci-dim);font:inherit;font-size:10px;cursor:pointer;
  max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-tk-pick:hover{border-color:var(--aci-line-hi);color:var(--aci-fg)}
.aci-tk-pick.is-on{border-color:var(--aci-acc);color:var(--aci-acc);
  background:rgba(var(--aci-acc-rgb),.14)}
.aci-tk-pick:disabled{opacity:.4;cursor:default}
.aci-tk-upload{padding:3px 8px;border-radius:7px;border:1px dashed var(--aci-acc);
  background:rgba(var(--aci-acc-rgb),.10);color:var(--aci-acc);font:inherit;font-size:10px;
  cursor:pointer;display:inline-flex;align-items:center;gap:4px;max-width:100%;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-tk-upload:hover{background:rgba(var(--aci-acc-rgb),.18)}
.aci-tk-upload.is-off{opacity:.4;cursor:default;border-style:solid;color:var(--aci-faint);
  border-color:var(--aci-line-soft);background:var(--aci-sunken)}
.aci-tk-preset{padding:3px 7px;border-radius:7px;border:1px dashed var(--aci-line-hi);
  background:transparent;color:var(--aci-faint);font:inherit;font-size:10px;cursor:pointer}
.aci-tk-preset:hover{color:var(--aci-acc);border-color:var(--aci-acc-border)}
.aci-tk-color{width:34px;height:26px;padding:0;border-radius:7px;border:1px solid var(--aci-line-soft);
  background:transparent;cursor:pointer}
.aci-tk-picks{position:relative}
/* Intrinsic ratio, not a square: a fixed 176px box with cover cropped wide
   screenshots and tall renders. width/height auto lets the browser use the
   image's own dimensions, and the max bounds only cap it. */
.aci-tk-hover{position:absolute;right:0;top:calc(100% + 4px);width:auto;height:auto;
  max-width:min(260px,100%);max-height:220px;object-fit:contain;border-radius:10px;
  border:1px solid var(--aci-line-hi);background:#000;pointer-events:none;z-index:60;
  box-shadow:0 12px 30px rgba(0,0,0,.75)}
/* The style thumbnail is fixed, not absolute: the picker sits inside a panel
   that scrolls, and an absolutely positioned child would be clipped by it at
   the panel edge. Coordinates come from the panel box, so the peek lands beside
   the panel and never covers the list the pointer is moving through. */
.aci-style-peek{position:fixed;z-index:80;pointer-events:none;padding:4px;border-radius:10px;
  border:1px solid var(--aci-line-hi);background:#000;box-shadow:0 14px 34px rgba(0,0,0,.7)}
.aci-style-peek img{display:block;width:auto;height:auto;max-width:min(260px,100%);
  max-height:220px;object-fit:contain;border-radius:6px}
.aci-tk-prepare,.aci-tk-run{width:100%;padding:7px 10px;border-radius:9px;font:inherit;font-size:11px;
  cursor:pointer;border:1px solid var(--aci-acc-border);color:var(--aci-acc);
  background:rgba(var(--aci-acc-rgb),.10)}
.aci-tk-prepare:hover,.aci-tk-run:hover{background:rgba(var(--aci-acc-rgb),.18)}
.aci-tk-prepare:disabled,.aci-tk-run:disabled{opacity:.45;cursor:default}
.aci-tk-run{background:var(--aci-acc);color:#fff;border-color:transparent;font-weight:600}
.aci-tk-run:hover{filter:brightness(1.08)}
.aci-tk-prep{border-top:1px solid var(--aci-line-soft);padding-top:8px;display:flex;
  flex-direction:column;gap:7px}
.aci-tk-preprow{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.aci-tk-preplabel{font-size:10px;color:var(--aci-dim)}
.aci-tk-prepval{font-size:13px;font-weight:700;color:var(--aci-strong)}
.aci-tk-ownparams{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-top:-2px}
.aci-tk-ownval{font-size:10px;color:var(--aci-dim);text-align:right;word-break:break-word}
.aci-tk-prompt summary{font-size:10px;color:var(--aci-faint);cursor:pointer}
.aci-tk-promptbody{margin-top:5px;max-height:132px;overflow:auto;padding:7px 8px;border-radius:8px;
  background:var(--aci-sunken);border:1px solid var(--aci-line-soft);
  font-size:9.5px;line-height:1.55;color:var(--aci-dim);white-space:pre-wrap;word-break:break-word}
.aci-tk-runbox{display:flex;flex-direction:column;gap:6px;padding:8px 9px;border-radius:9px;overflow:visible;
  border:1px solid var(--aci-line-soft);background:var(--aci-sunken)}
.aci-tk-runhead{display:flex;align-items:center;justify-content:space-between;gap:8px;
  font-size:10.5px;color:var(--aci-fg)}
.aci-tk-stop{padding:2px 7px;border-radius:6px;border:1px solid var(--aci-line-hi);
  background:transparent;color:var(--aci-dim);font:inherit;font-size:10px;cursor:pointer}
.aci-tk-stop:hover{color:#f0916a;border-color:#f0916a}
.aci-tk-results{display:flex;flex-wrap:wrap;gap:4px}
.aci-tk-result{padding:2px 6px;border-radius:6px;background:rgba(var(--aci-acc-rgb),.14);
  color:var(--aci-acc);font-size:9.5px}
.aci-tk-thumbs{display:flex;flex-wrap:wrap;gap:6px}
.aci-tk-thumbwrap{position:relative;display:inline-block}
.aci-tk-save{position:absolute;right:3px;bottom:3px;z-index:2;height:18px;padding:0 6px;
  font-size:10.5px;line-height:18px;border-radius:5px;cursor:pointer;font-family:inherit;
  border:1px solid rgba(0,0,0,.35);background:rgba(0,0,0,.62);color:#fff;
  opacity:0;transition:opacity .14s ease}
.aci-tk-thumbwrap:hover .aci-tk-save{opacity:1}
.aci-tk-save:hover{background:var(--aci-acc);border-color:var(--aci-acc)}


.aci-tk-thumb{width:72px;height:72px;object-fit:cover;border-radius:8px;
  border:1px solid var(--aci-line-soft);background:var(--aci-cell-off);display:block;
  transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease;
  transform-origin:bottom left;position:relative;z-index:1}
/* Hover magnify: pure CSS on an <img> the browser already decoded, so it costs
   no request and no re-render. Scale 4 on a 72px thumb reads at ~288px. */
.aci-tk-thumb:hover{transform:scale(3.2);z-index:40;border-color:var(--aci-acc);
  box-shadow:0 12px 40px rgba(0,0,0,.65)}
.aci-tk-thumbs:hover .aci-tk-thumb:not(:hover){opacity:.55}
.aci-root.is-mori .aci-rail,.aci-panel.is-mori .aci-rail{--aci-star-a:rgba(255,255,255,.62);--aci-star-b:rgba(255,255,255,.85)}
.aci-range{-webkit-appearance:none;appearance:none;width:100%;height:6px;margin:0;border-radius:999px;
  position:relative;z-index:1;background:transparent;outline:none;cursor:pointer}
.aci-range::-webkit-slider-thumb{-webkit-appearance:none;width:15px;height:15px;border-radius:50%;background:#fff;
  border:2px solid var(--aci-acc);box-shadow:0 1px 5px rgba(0,0,0,.45);cursor:pointer}
.aci-range::-moz-range-thumb{width:13px;height:13px;border-radius:50%;background:#fff;border:2px solid var(--aci-acc);cursor:pointer}
.aci-ticks{display:flex;justify-content:space-between;font-size:9.5px;color:var(--aci-faint);letter-spacing:.02em}
.aci-ticks .is-on{color:var(--aci-strong);font-weight:600}

/* ---- summary row (mori's 1K · 1:1 · 高 · 1张 bar) ---------------------- */
.aci-sumrow{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;
  border-radius:10px;border:1px solid var(--aci-line);background:var(--aci-sunken);
  font-size:11px;color:var(--aci-dim);font-variant-numeric:tabular-nums}
.aci-sumrow-val{color:var(--aci-strong);font-weight:600;letter-spacing:.02em;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.aci-sumrow-tail{flex:none;font-size:10px;color:var(--aci-faint)}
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
        return new URL(`agent-imagegen/api/${method}`, BASE).href
      } catch {
        return `agent-imagegen/api/${method}`
      }
    }

    function imageSrc(file) {
      if (typeof file !== 'string' || file === '') return ''
      try {
        const url = new URL('agent-imagegen/api/img', BASE)
        url.searchParams.set('f', file)
        return url.href
      } catch {
        return ''
      }
    }

    function previewSrc(assetId, canvasId) {
      if (typeof assetId !== 'string' || assetId === '') return ''
      if (typeof canvasId !== 'string' || canvasId === '') return ''
      try {
        const url = new URL('agent-imagegen/api/preview', BASE)
        url.searchParams.set('canvas', canvasId)
        url.searchParams.set('asset', assetId)
        return url.href
      } catch {
        return ''
      }
    }

    // A style has no asset id of its own in the catalogue, so the request names
    // the style and the Host resolves its cover. style-preview is a separate
    // route from preview: a library image belongs to no canvas.
    function stylePreviewSrc(styleId) {
      if (typeof styleId !== 'string' || styleId === '') return ''
      try {
        const url = new URL('agent-imagegen/api/style/preview', BASE)
        url.searchParams.set('style', styleId)
        return url.href
      } catch {
        return ''
      }
    }

    async function call(method, payload) {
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

    function summaryOf(state, models, qualityLabels) {
      if (!state) return ''
      const model = models.find((entry) => entry.id === state.model)
      const parts = [model ? model.label : state.model]
      if (state.ratio !== 'auto') parts.push(state.ratio)
      if (state.resolution !== 'auto') parts.push(state.resolution.toUpperCase())
      if (state.mode === 'quality') parts.push('官方')
      if (state.quality) parts.push((qualityLabels && qualityLabels[state.quality]) || state.quality)
      if (state.count > 1) parts.push(`×${state.count}`)
      return parts.join(' · ')
    }

    /**
     * A canvas row means "which board is this" — a revision number answers a
     * question nobody asks, and a node count says nothing about whether the
     * board is the one you drew on yesterday. The timestamp does, so the list
     * shows how long ago it changed, and a plain date once that stops being
     * a useful unit.
     */
    function canvasAgo(iso, now, t) {
      const at = Date.parse(String(iso || ''))
      if (!Number.isFinite(at)) return ''
      const diff = Math.max(0, now - at)
      const minutes = Math.floor(diff / 60000)
      if (minutes < 1) return t('panel.canvas.ago.now')
      if (minutes < 60) return t('panel.canvas.ago.minutes').replace('{n}', String(minutes))
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('panel.canvas.ago.hours').replace('{n}', String(hours))
      const days = Math.floor(hours / 24)
      if (days < 7) return t('panel.canvas.ago.days').replace('{n}', String(days))
      const d = new Date(at)
      const pad = (n) => String(n).padStart(2, '0')
      return d.getFullYear() === new Date(now).getFullYear()
        ? `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    }

    function pixelDensity(resolution) {
      if (resolution === '4k') return 'd3'
      if (resolution === '2k') return 'd2'
      return 'd1'
    }

    /**
     * mori's two sliders. A segmented control would be the obvious artclaw-ish
     * choice, but the other platform's own UI uses sliders here and they carry
     * more information in the same width: the track shows how far the value can
     * still go (`低 ─ 中 ─ 高 ─ 超高 ─ 极致`), which a row of buttons cannot.
     */
    /* Several mori tools bury their whole interface inside one textarea: the
     * platform's own page renders those keys as card pickers and sliders via a
     * `customInterface` the MCP contract never hands us, so we receive a raw JSON
     * string. Recognising the JSON and rebuilding the controls from the keys we
     * can see gets the card most of the way back without inventing fields.
     */
    /* One key can mean different things in different tools: inside
     * packaging-forge, `style` is cyber_tech / nordic_minimal; the capitalised
     * Minimalist / Industrial / Cyberpunk set belongs to another studio. A flat
     * key -> list map therefore had to be half wrong, which is exactly what the
     * prepare endpoint told us by rejecting half of it. Group by the tool's
     * designKind and fall back to the shared table.
     *
     * The values below were probed against the live prepare endpoint one by one,
     * not copied from the product page: an option the platform rejects is not in
     * here, and a field with a single option is the whole truth for that tool
     * today, not a choice. When the platform's data changes, probe again — do not
     * add a value because a screenshot showed it.
     */
    const ENUMS_BY_KIND = {
      'packaging-forge': {
        category: [['paper_box', '纸盒']],
        material: [['rigid_coated', '极简硬纸板']],
        structure: [['magnetic_flip', '翻盖式磁吸礼盒']],
        accessories: [['manual', '折页说明书'], ['charging_cable', '编织快充线'], ['eva_tray', 'CNC 高密内托']],
        style: [['cyber_tech', '前沿硬核科技'], ['nordic_minimal', '北欧极简美学']],
        placement: [['flat_knolling', '整齐平铺']],
        aspect: [['16:9', '16:9'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:4', '3:4'], ['9:16', '9:16']],
        model: [['gemini-nano-banana-2.1', 'Nano Banana 2.1'], ['gemini-3.0-pro-image', 'Nano Banana Pro'], ['gemini-3.1-flash-image', 'Nano Banana 2']],
      },
      'industrial-concept': {
        style: [['Minimalist', '极简主义'], ['Industrial', '工业风格'], ['Cyberpunk', '赛博朋克'],
          ['Retro', '复古怀旧'], ['Organic', '有机主义'], ['High-Tech', '硬核科技']],
        philosophy: [['harmonious', '有机融构'], ['functional', '人机工学适配'], ['surface_cmf', 'CMF 与表面肌理'], ['architectural', '清晰结构']],
        kind: [['rendering', '3D 白模 / 产品体量'], ['sketch', '手绘草图']],
        lighting: [['commercial_studio', '纯白无缝棚拍柔光'], ['soft_matte', '极柔全包围漫反射'], ['crisp_edge', '高反差轮廓侧逆光']],
      },
    }

    /* Shared table, used when a tool declares no designKind or the group above
     * does not cover the key. Unknown keys get a plain text field, which is
     * honest — better than offering options the platform will reject.
     */
    const JSON_ENUMS = {
      aspect: [['16:9', '16:9'], ['1:1', '1:1'], ['4:3', '4:3'], ['3:4', '3:4'], ['9:16', '9:16']],
      model: [['gemini-nano-banana-2.1', 'Nano Banana 2.1'], ['gemini-3.0-pro-image', 'Nano Banana Pro'], ['gemini-3.1-flash-image', 'Nano Banana 2']],
      philosophy: [['harmonious', '有机融构'], ['functional', '人机工学适配'], ['surface_cmf', 'CMF 与表面肌理'], ['architectural', '清晰结构']],
      kind: [['rendering', '3D 白模 / 产品体量'], ['sketch', '手绘草图']],
      lighting: [['commercial_studio', '纯白无缝棚拍柔光'], ['soft_matte', '极柔全包围漫反射'], ['crisp_edge', '高反差轮廓侧逆光']],
    }

    function enumsFor(designKind, key) {
      const group = designKind ? ENUMS_BY_KIND[designKind] : null
      return (group && group[key]) || JSON_ENUMS[key]
    }

    /* Keys come from the tool author, so they are English by construction. The
     * card reads Chinese: label the row, and keep the raw key only as a tooltip.
     */
    const JSON_KEY_LABELS = {
      category: '产品品类', material: '包装材质', structure: '盒型与开启', accessories: '开箱配件',
      style: '视觉风格', placement: '构图方式', aspect: '构图比例', model: '出图模型',
      notes: '补充要求', philosophy: '融合逻辑', engineering: '制造与工程约束',
      base: '基准形态', form: '曲面形态', details: '功能构件', kind: '基准图类型',
      strength: '权重', tags: '特征词', source: '来源', lighting: '摄影棚布光',
    }
    const JSON_GROUP_TITLES = {
      base: '基准形态约束', form: '曲面形态融合', material: '材质与表面工艺', details: '功能构件与接口细节',
    }

    function jsonFieldsOf(input) {
      const raw = input && typeof input.defaultValue === 'string' ? input.defaultValue : ''
      const seed = raw.trim()
      if (!seed.startsWith('{')) return null
      try {
        const parsed = JSON.parse(seed)
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        return Object.keys(parsed).length > 1 ? Object.keys(parsed) : null
      } catch (error) {
        return null
      }
    }

    function Slider(props) {
      const { options, value, labelOf, onChange, disabled } = props
      if (!options || options.length === 0) return null
      const at = Math.max(0, options.indexOf(value))
      const pct = options.length > 1 ? (at / (options.length - 1)) * 100 : 100
      return h('div', { className: 'aci-slider' },
        h('div', { className: 'aci-slider-top' },
          h('span', { className: 'aci-slider-val' }, labelOf(value) ?? ''),
        ),
        h('div', { className: 'aci-rail', style: { '--aci-pct': `${pct}%` } },
          h('span', { className: 'aci-rail-bg' }),
          h('span', { className: 'aci-rail-fill' }),
          h('input', {
            type: 'range',
            className: 'aci-range',
            min: 0,
            max: options.length - 1,
            step: 1,
            value: at,
            disabled: Boolean(disabled),
            'aria-label': props.ariaLabel || '',
            onChange: (event) => {
              const next = options[Number(event.target.value)]
              if (next !== undefined && next !== value) onChange(next)
            },
          }),
        ),
        h('div', { className: 'aci-ticks' },
          options.map((option) => h('span', {
            key: String(option),
            className: option === value ? 'is-on' : '',
          }, labelOf(option) ?? String(option))),
        ),
      )
    }

    // -----------------------------------------------------------------------
    // Smart-tool slot conditions.
    //
    // The platform publishes each slot's own `visibleWhen` (same vocabulary the
    // web client uses: equals / notEquals / includes / notEmpty / empty / gt /
    // gte / lt / lte, plus all/any groups). Evaluating it locally is the whole
    // point — the panel shows the slots that the workflow would actually ask
    // for, instead of every slot at once.
    // -----------------------------------------------------------------------
    function toolBlank(value) {
      if (value === undefined || value === null || value === '') return true
      if (Array.isArray(value)) return value.length === 0
      if (typeof value === 'string') return value.trim() === ''
      return false
    }

    function toolSame(a, b) {
      if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
        return a.every((item, index) => item === b[index])
      }
      return a === b
    }

    function matchCondition(condition, values) {
      if (!condition || typeof condition !== 'object') return true
      if (Array.isArray(condition.all)) return condition.all.every((item) => matchCondition(item, values))
      if (Array.isArray(condition.any)) return condition.any.some((item) => matchCondition(item, values))
      const fieldId = condition.fieldId
      if (typeof fieldId !== 'string' || fieldId === '') return true
      const value = values ? values[fieldId] : undefined
      switch (condition.operator) {
        case 'equals': return toolSame(value, condition.value)
        case 'notEquals': return !toolSame(value, condition.value)
        case 'includes':
          return Array.isArray(value)
            ? value.includes(condition.value)
            : typeof value === 'string' && value.includes(String(condition.value ?? ''))
        case 'empty': return toolBlank(value)
        case 'notEmpty': return !toolBlank(value)
        case 'gt': return typeof value === 'number' && value > condition.value
        case 'gte': return typeof value === 'number' && value >= condition.value
        case 'lt': return typeof value === 'number' && value < condition.value
        case 'lte': return typeof value === 'number' && value <= condition.value
        default: return false
      }
    }

    /** One creation run as the panel needs it — nothing is guessed, absent keys stay absent. */
    function toolRunView(value) {
      if (!value || typeof value !== 'object') return null
      return {
        runId: String(value.id ?? value.runId ?? ''),
        title: String(value.title ?? ''),
        status: String(value.status ?? ''),
        completed: Number(value.completed) || 0,
        count: Number(value.count) || 0,
        assetIds: Array.isArray(value.assetIds) ? value.assetIds.filter((id) => typeof id === 'string' && id !== '') : [],
        // Previews the host downloaded once the run settled; the original bytes
        // stay on the canvas.
        files: Array.isArray(value.files)
          ? value.files.filter((entry) => entry && typeof entry.file === 'string' && entry.file !== '')
          : [],
        error: String(value.error ?? ''),
      }
    }

    function ArtclawBar(props) {
      const injectedT = props && typeof props.t === 'function' ? props.t : null
      const light = useLightTone()
      // History is per conversation, so the panel must know which one it is in.
      // The hero surface has no session yet, and then there is nothing to scope.
      const sessionId = (props && (props.sessionId
        || (props.session && props.session.id)
        || (props.useSession && props.useSession.sessionId)
        || null)) || null
      // A new project usually starts as a new conversation, so the conversation
      // title is the natural default canvas name: one canvas per project,
      // created on demand the first time a run lands in it.
      const sessionTitle = String(
        (props && props.session && (props.session.title || props.session.name))
        || (props && props.title)
        || '',
      ).trim()
      const [data, setData] = useState(null)
      const [gallery, setGallery] = useState({ jobs: [], images: [] })
      const [open, setOpen] = useState(false)
      const [modelOpen, setModelOpen] = useState(false)
      const [error, setError] = useState(null)
      const [anchor, setAnchor] = useState(null)
      const [draft, setDraft] = useState('')
      const [quote, setQuote] = useState(null)
      // Smart tools live behind one slim row: a tool run is a different kind of
      // task (it slides a whole workflow in), so it gets a sheet instead of
      // growing the parameter view into a second form.
      const [toolsOpen, setToolsOpen] = useState(false)
      const [toolList, setToolList] = useState(null)
      const [toolQuery, setToolQuery] = useState('')
      // Which category (or "__fav__") the list is drilled into; '' is the
      // directory. Favourites are ids, kept in localStorage so they survive a
      // reload — the platform itself has no favourite concept.
      const [toolCat, setToolCat] = useState('')
      const [toolFav, setToolFav] = useState(() => {
        try {
          const raw = window.localStorage.getItem('agent-imagegen/fav-tools')
          const list = raw ? JSON.parse(raw) : []
          return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id !== '') : []
        } catch {
          return []
        }
      })
      const toggleFav = (id) => {
        setToolFav((current) => {
          const next = current.includes(id) ? current.filter((row) => row !== id) : current.concat(id)
          try {
            window.localStorage.setItem('agent-imagegen/fav-tools', JSON.stringify(next))
          } catch {
            /* storage is best-effort */
          }
          return next
        })
      }
      const [toolId, setToolId] = useState('')
      const [toolDetail, setToolDetail] = useState(null)
      const [toolValues, setToolValues] = useState({})
      const [toolAssets, setToolAssets] = useState([])
      // Uploaded files are not canvas nodes, so mori_list_assets will not return
      // them. They live here for the lifetime of the open tool and are still
      // valid references at prepare/run time.
      const [toolUploaded, setToolUploaded] = useState([])
      // { field, src } of the chip under the pointer. Scoped by field id: both
      // image slots render previews, and a shared value made both of them show
      // the same thumbnail at once.
      const [toolHover, setToolHover] = useState(null)
      const [toolDescOpen, setToolDescOpen] = useState(false)
      const [saveNote, setSaveNote] = useState('')
      const [saveDirHint, setSaveDirHint] = useState('')
      const [pickBusy, setPickBusy] = useState(false)
      const [updateInfo, setUpdateInfo] = useState(null)
      const [updateBusy, setUpdateBusy] = useState(false)
      const [updateNote, setUpdateNote] = useState('')
      // A silent check looks exactly like a working one: when the feed could not
      // be read the panel rendered nothing at all, which is why the update button
      // appeared to not exist. Failures now get a row and a retry button.
      const [updateFail, setUpdateFail] = useState(null)
      const [updateChecking, setUpdateChecking] = useState(true)

      const checkUpdate = useCallback(async () => {
        setUpdateChecking(true)
        let value = null
        try {
          value = await call('update/check', { fresh: true })
        } catch (error) {
          value = { ok: false, reason: 'network', detail: error && error.message ? error.message : String(error) }
        }
        if (value && value.ok === true && value.newer === true) {
          setUpdateInfo(value)
          setUpdateFail(null)
        } else if (value && value.ok === false) {
          setUpdateInfo(null)
          setUpdateFail({ reason: value.reason || 'unknown', detail: value.detail || '' })
        } else {
          setUpdateInfo(null)
          setUpdateFail(null)
        }
        setUpdateChecking(false)
      }, [])

      /* One check per page load, and `fresh`: the 6h cache made the panel before
       * and after a restart disagree about the same feed.
       */
      useEffect(() => {
        checkUpdate().catch(() => {})
      }, [checkUpdate])

      /* Saving one image: mori hands us the 4K original through the host's
       * /mcp/media route; artclaw already has the file in our own media dir.
       * Everything it touches is declared further down, but only read when the
       * button is clicked, so the ordering is safe.
       */
      const saveEntry = async (entry) => {
        if (!entry) return
        const file = String(entry.file || '').split(/[\\\\/]/).pop()
        const asMori = Boolean(entry.assetId) && isMori
        const payload = asMori
          ? { session: sessionId, canvasId: toolCanvasId, assetId: entry.assetId, name: entry.name }
          : { session: sessionId, file, name: entry.name }
        const value = await call(asMori ? 'save/media' : 'save/gallery', payload).catch(() => null)
        if (value && value.ok && value.path) {
          setSaveNote(`${t('panel.save.saved')} · ${value.path}`)
          return
        }
        setSaveNote(`${t('panel.save.failed')} · ${(value && (value.reason || value.detail)) || 'n/a'}`)
      }
      // Which image slot has its "browse every canvas asset" list open. Nothing is
      // expanded by default: a canvas with dozens of nodes must not turn the form
      // into a wall of chips.
      const [toolPickOpen, setToolPickOpen] = useState('')
      const [toolPrepared, setToolPrepared] = useState(null)
      const [toolRun, setToolRun] = useState(null)
      const [toolBusy, setToolBusy] = useState('')
      const [toolError, setToolError] = useState('')
      // The sheet used to be absolute inside the panel, which is a scroll
      // container: once you scrolled the parameter list down, inset:0 pointed at
      // the top of the *content* and the sheet rendered half off-screen (or
      // invisible). Measure the panel instead and pin the sheet to that rect, so
      // it covers what you actually see no matter where the body is scrolled.

      const pillRef = useRef(null)
      const panelRef = useRef(null)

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
          setData(value)
          setError(null)
        } catch (cause) {
          setError(String(cause && cause.message ? cause.message : cause))
        }
      }, [sessionId])

      const loadGallery = useCallback(async () => {
        try {
          const value = await call('gallery', { session: sessionId })
          setGallery(value && Array.isArray(value.jobs)
            ? { jobs: value.jobs, images: Array.isArray(value.images) ? value.images : [] }
            : { jobs: [], images: [] })
        } catch {
          /* a missing gallery is not an error worth surfacing */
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
        loadGallery()
        return () => {
          alive = false
        }
      }, [loadGallery, sessionId])

      // Poll the gallery so finished frames appear without any interaction, and
      // refresh the spend figures every third tick (a push may add a charge).
      useEffect(() => {
        let tick = 0
        const timer = setInterval(() => {
          tick += 1
          loadGallery()
          if (tick % 3 === 0) load()
        }, 2200)
        return () => clearInterval(timer)
      }, [loadGallery, load])

      const patch = useCallback(async (next) => {
        setData((prev) => (prev ? { ...prev, state: { ...prev.state, ...next } } : prev))
        try {
          const value = await call('set', { session: sessionId, patch: next })
          setData((prev) => (prev ? { ...prev, state: value.state } : prev))
          setError(null)
        } catch (cause) {
          setError(String(cause && cause.message ? cause.message : cause))
          load()
        }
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

      // A new project usually means a new conversation, so the canvas name is
      // seeded from the conversation title: the first run in that conversation
      // creates the canvas instead of dumping into a shared one.
      const seededCanvas = useRef(false)
      useEffect(() => {
        if (seededCanvas.current || !state || !sessionTitle) return
        if (String(state.canvasName || '').trim()) {
          seededCanvas.current = true
          return
        }
        seededCanvas.current = true
        patch({ canvasName: sessionTitle })
      }, [state, sessionTitle, patch])
      const policy = state ? (state.policy || 'off') : 'off'
      const locked = policy === 'auto'

      // Which platform this conversation is on. The payload always carries both
      // catalogues so the switch is instant: swapping `platform` must not wait
      // for a round trip, or the panel would flash empty numbers.
      const platformList = (data && data.platforms) || []
      const platformId = state ? (state.platform || 'artclaw') : 'artclaw'
      const platform = platformList.find((entry) => entry.id === platformId) || {
        id: platformId,
        label: platformId,
        hasChannel: platformId !== 'mori',
        hasQuality: platformId === 'mori',
        qualityLabels: {},
        budgetHint: '',
        ready: true,
      }
      const qualityLabels = platform.qualityLabels || {}
      const isMori = platformId === 'mori'

      /* Where the next save will land: the session workspace normally, the
       * configured folder only when this session lives in the default one. The
       * host resolves it because only it can read the workspace registry.
       */
      useEffect(() => {
        if (!state || policy === 'off') return undefined
        let alive = true
        call('save/dir', { session: sessionId })
          .then((value) => {
            if (alive && value && typeof value.dir === 'string') setSaveDirHint(value.dir)
          })
          .catch(() => {})
        return () => { alive = false }
      }, [state && state.saveDir, sessionId, policy])

      // Catalogues are read from the platform entry, not from the top-level
      // fields: those describe whatever was active when `/state` was last
      // fetched, and would be one switch behind right after a click.
      const models = (platform.models || (data ? data.models : []) || []).filter((entry) => entry.available !== false)
      const ratios = platform.ratios || (data ? data.ratios : []) || []
      const resolutions = platform.resolutions || (data ? data.resolutions : []) || []

      const activeModel = useMemo(
        () => models.find((entry) => entry.id === (state ? state.model : '')),
        [models, state],
      )
      const allowedRatios = activeModel && activeModel.ratios ? activeModel.ratios : ratios
      const allowedResolutions = activeModel && activeModel.resolutions ? activeModel.resolutions : resolutions
      const allowedModes = activeModel && activeModel.modes ? activeModel.modes : ['speed', 'quality']
      const allowedQualities = (activeModel && activeModel.qualities) || []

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

      // mori answers its own price, so the panel asks instead of mirroring a
      // table (it would be wrong: the same model is 0.1 at 1K and 0.5 at 4K, and
      // a quality step costs nothing). Debounced 350 ms so dragging a slider is
      // one round trip, not twenty.
      const quoteKey = state
        ? [state.platform, state.model, state.ratio, state.resolution, state.quality ?? '', state.count].join('|')
        : ''
      const quoteReady = isMori && Boolean(state) && policy !== 'off' && platform.ready !== false
      useEffect(() => {
        if (!quoteReady) {
          setQuote(null)
          return undefined
        }
        let alive = true
        const timer = setTimeout(() => {
          call('quote', {
            settings: {
              model: state.model,
              aspect: state.ratio,
              resolution: state.resolution,
              quality: state.quality,
              count: state.count,
            },
          })
            .then((value) => {
              if (alive) setQuote(value && value.ok ? value : null)
            })
            .catch(() => {
              if (alive) setQuote(null)
            })
        }, 350)
        return () => {
          alive = false
          clearTimeout(timer)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [quoteKey, quoteReady])

      const price = isMori
        ? (quote && Number.isFinite(quote.totalPoints) ? quote.totalPoints : null)
        : estimate
      const unitShown = isMori
        ? (quote && Number.isFinite(quote.unitPoints) ? quote.unitPoints : null)
        : unitPrice
      const overBudget = price !== null && state ? price > state.maxEstimatedCost : false

      // The canvas is a destination, so its list comes from the platform, not
      // from the static catalogue: canvases are created, renamed and trashed
      // outside this panel. Not gated on `platform.ready` on purpose — a stale
      // readiness probe would leave the select permanently empty, and the real
      // reason is more useful than a guess.
      const [canvases, setCanvases] = useState(null)
      const [canvasBusy, setCanvasBusy] = useState(false)
      const [canvasCreating, setCanvasCreating] = useState(false)
      const [dragOver, setDragOver] = useState(false)
      const [canvasError, setCanvasError] = useState(null)
      const [canvasTick, setCanvasTick] = useState(0)
      const canvasesReady = isMori && Boolean(state) && policy !== 'off'
      useEffect(() => {
        if (!canvasesReady) {
          setCanvases(null)
          setCanvasError(null)
          return undefined
        }
        let alive = true
        setCanvasBusy(true)
        setCanvasError(null)
        // Always fresh: the list is the one thing that changes outside this panel.
        call('canvases', { fresh: true })
          .then((value) => {
            if (!alive) return
            setCanvases(value && value.ok ? value : null)
            if (!value || !value.ok) setCanvasError(String((value && value.reason) || 'unavailable'))
          })
          .catch((error) => {
            if (!alive) return
            setCanvases(null)
            setCanvasError(String(error && error.message ? error.message : error))
          })
          .finally(() => {
            if (alive) setCanvasBusy(false)
          })
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [canvasesReady, canvasTick])

      // The aesthetic library is a read-only catalogue the platform resolves for
      // us at generate time, so the panel only needs the names. Fetched lazily,
      // once, and only for mori — artclaw has no such axis.
      const [styleOpen, setStyleOpen] = useState(false)
      const [styleList, setStyleList] = useState(null)
      const [styleQuery, setStyleQuery] = useState('')
      // Names alone do not say what a style looks like, so hovering a row shows
      // its cover. The peek is null until a hover lands, and an id whose image
      // failed is remembered so it never asks again.
      const [stylePeek, setStylePeek] = useState(null)
      const [stylePeekBad, setStylePeekBad] = useState({})
      const stylesReady = isMori && Boolean(state) && policy !== 'off'
      useEffect(() => {
        if (!stylesReady) {
          setStyleList(null)
          return undefined
        }
        let alive = true
        call('styles', {})
          .then((value) => {
            if (!alive) return
            setStyleList(value && value.ok && Array.isArray(value.styles) ? value.styles : [])
          })
          .catch(() => {
            if (alive) setStyleList([])
          })
        return () => {
          alive = false
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [stylesReady])

      // Selected styles survive on the Host, so the panel only maps ids to names
      // and lets the platform do the resolving. An id the catalogue no longer
      // lists falls back to its first 8 characters instead of disappearing — a
      // vanished chip would look like the click did nothing.
      const styleIds = state && Array.isArray(state.libraryStyleIds) ? state.libraryStyleIds : []
      const styleNames = styleIds.map((id) => {
        const hit = (styleList || []).find((row) => row.id === id)
        return hit && hit.name ? hit.name : String(id).slice(0, 8)
      })
      const toggleStyle = (id) => {
        const picked = styleIds.includes(id)
        if (!picked && styleIds.length >= 1) return
        patch({ libraryStyleIds: picked ? styleIds.filter((row) => row !== id) : styleIds.concat(id) })
      }

      // A style thumbnail is one style -> one cover -> one image, so it is
      // fetched on hover and cached on both sides after that. A style without a
      // cover, or a fetch that fails, shows nothing at all: a broken-image icon
      // inside a picker reads as a broken picker.
      const peekStyle = (id, event) => {
        if (typeof id !== 'string' || id === '' || stylePeekBad[id]) {
          setStylePeek(null)
          return
        }
        const node = event && event.currentTarget
        const panel = node && typeof node.closest === 'function' ? node.closest('.aci-panel') : null
        if (!panel) {
          setStylePeek({ id, src: stylePreviewSrc(id), left: 8, top: 8 })
          return
        }
        const box = panel.getBoundingClientRect()
        // Anchor the box's *edge* to the panel, never its left corner to a guessed
        // width. A tall cover is much narrower than the 260px cap, so corner
        // anchoring left a 260px hole between the thumbnail and the panel — that
        // was the "缩略图离得有点远" report. `right` keeps a constant gap whatever
        // the image turns out to be, and the row's own top keeps it next to the
        // line the pointer is on instead of jumping to the panel's top edge.
        const gap = 10
        const capWidth = 268
        const capHeight = 236
        const anchor = node.getBoundingClientRect()
        const top = Math.max(6, Math.min(anchor.top - 10, window.innerHeight - capHeight - 6))
        if (box.left < capWidth + gap + 6) {
          // Not enough room on the left: sit against the panel's right edge.
          const left = Math.min(window.innerWidth - capWidth - 6, box.right + gap)
          setStylePeek({ id, src: stylePreviewSrc(id), left, top })
          return
        }
        setStylePeek({
          id,
          src: stylePreviewSrc(id),
          right: Math.max(6, window.innerWidth - box.left + gap),
          top,
        })
      }

      // Creating the canvas here, not in the agent: the name the user typed is
      // the name the board must have, and a plan that says "make one called X"
      // is exactly how the wrong board got made before.
      const canvasCreate = async () => {
        if (canvasCreating) return
        const name = String((state && state.canvasName) || sessionTitle || '').trim()
        if (name === '') return
        // A conversation that has not sent anything yet has no session id, and
        // the canvas id has nowhere to be stored. Say so instead of doing
        // nothing — a silent no-op reads as a broken button.
        if (!sessionId) {
          setCanvasError(t('panel.canvas.needSession'))
          return
        }
        setCanvasCreating(true)
        setCanvasError(null)
        try {
          const value = await call('canvas/create', { session: sessionId, name })
          const payload = value && typeof value === 'object' ? value : null
          if (payload && payload.ok) {
            patch({ canvasId: String(payload.id || ''), canvasName: name })
            setCanvasTick((tick) => tick + 1)
          } else {
            setCanvasError(String((payload && (payload.detail || payload.reason)) || 'create failed'))
          }
        } catch (error) {
          setCanvasError(String(error && error.message ? error.message : error))
        } finally {
          setCanvasCreating(false)
        }
      }

      // A canvas gains nodes only when a render lands. That is the one truthful
      // signal this panel has about mori work: the panel never sees the agent's
      // tool calls, so it must not claim "generating" — it can only report what
      // actually arrived. Poll slowly and let the server's 15 s cache absorb it.
      const [landed, setLanded] = useState(null)
      const seenNodes = useRef(null)
      useEffect(() => {
        if (!canvasesReady) {
          seenNodes.current = null
          setLanded(null)
          return undefined
        }
        seenNodes.current = null
        let alive = true
        const peek = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
          // Let the host diff the canvas: it can pull the preview bytes and
          // record them, which is also what fills 最近生成 for images the agent
          // generated through MCP without passing through this panel. It is told
          // every board this panel knows about, and adds the one it handed the
          // agent — a run usually lands there, not on the pinned board.
          const pinned = (state && state.canvasId) || ''
          call('sync', {
            session: sessionId,
            canvasIds: pinned ? [pinned] : [],
          })
            .then((value) => {
              if (!alive || !value || !value.ok) return
              const fresh = Array.isArray(value.fresh) ? value.fresh : []
              if (fresh.length === 0) return
              setLanded({ delta: fresh.length, at: Date.now() })
              loadGallery()
            })
            .catch(() => {})
        }
        const timer = setInterval(peek, 9000)
        // A hidden tab does not poll, so the first look after coming back used to
        // wait up to a full interval — which reads as "the images never arrive".
        const onVisible = () => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') peek()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
        return () => {
          alive = false
          clearInterval(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [canvasesReady, state && state.canvasId])

      const canvasList = (canvases && canvases.canvases) || []
      const liveCanvases = canvasList.filter((row) => row.live !== false)
      const currentCanvas = state && state.canvasId
        ? canvasList.find((row) => row.id === state.canvasId) ?? null
        : null
      const canvasDead = Boolean(state && state.canvasId) && canvases !== null && !currentCanvas
      // Two modes only: create a canvas under this name, or pin one from the
      // list. A name never resolves to an existing canvas — mori allows
      // duplicate names, so "reuse the one that happens to share my name" would
      // be a guess that silently appends drawings to someone else's board.
      const wantedName = String((state && state.canvasName) || sessionTitle || '').trim()
      const canvasPinned = Boolean(state && state.canvasId)
      const pinnedAgo = currentCanvas ? canvasAgo(currentCanvas.updated, Date.now(), t) : ''
      const canvasStatus = canvasDead
        ? t('panel.canvas.dead')
        : canvasError
          ? `${t('panel.canvas.failed')} · ${canvasError}`
          : !state
            ? t('panel.canvas.hint')
            : canvasPinned
              ? (currentCanvas
                  ? `${t('panel.canvas.pinned')} · ${currentCanvas.name || currentCanvas.id.slice(0, 8)}`
                    + (pinnedAgo ? ` · ${pinnedAgo}` : '')
                  : t('panel.canvas.pinned'))
              : `${t('panel.canvas.willCreate')} · ${wantedName || t('panel.canvas.autoName')}`
      const canvasBad = Boolean(canvasDead || canvasError)


      const runningJob = useMemo(() => {
        const jobs = gallery.jobs || []
        return jobs.find((job) => job.status === 'running') ?? null
      }, [gallery])

      // While a batch runs the strip tracks it; once it completes the strip
      // lingers for a while so the last frames are still visible without
      // reopening the panel.
      const liveJob = useMemo(() => {
        if (runningJob) return runningJob
        const jobs = gallery.jobs || []
        const now = Date.now()
        for (const job of jobs) {
          if (job.status !== 'completed') continue
          const items = job.items || []
          const last = items.reduce((newest, item) => (item && item.at > newest ? item.at : newest), 0)
          if (last && now - last < 15000) return job
          return null
        }
        return null
      }, [gallery, runningJob])

      const modelLabel = activeModel ? activeModel.label : (state ? state.model : '')

      // ---- smart tools: catalogue, slot form, dry-run prepare, run -----------
      const toolCanvasId = (state && state.canvasId) || (canvases && canvases.defaultCanvasId) || ''
      const toolOpen = toolsOpen && isMori
      // A tool form needs room; the plain parameter view keeps the narrow width.
      const sheetOpen = toolOpen && toolId !== ''
      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280
      const sheetW = Math.min(560, Math.max(360, viewportW - 40))
      const viewportH = typeof window !== 'undefined' ? window.innerHeight : 900
      const sheetH = Math.min(Math.max(360, viewportH - 48), 640)

      const toolSheetError = (payload) => {
        if (!payload) return ''
        if (payload.reason === 'no-credential') return t('panel.noMcp.mori')
        const detail = typeof payload.detail === 'string' && payload.detail !== '' ? payload.detail : ''
        return detail || (payload.reason ? String(payload.reason) : '')
      }

      useEffect(() => {
        if (!toolOpen || toolList !== null) return undefined
        let alive = true
        setToolBusy('list')
        call('tools', {})
          .then((value) => {
            if (!alive) return
            const payload = value && typeof value === 'object' ? value : null
            if (payload && payload.ok) setToolList(payload)
            else {
              setToolList({ tools: [], categories: [] })
              setToolError(toolSheetError(payload))
            }
          })
          .catch((cause) => {
            if (!alive) return
            setToolList({ tools: [], categories: [] })
            setToolError(String(cause && cause.message ? cause.message : cause))
          })
          .finally(() => {
            if (alive) setToolBusy('')
          })
        return () => {
          alive = false
        }
      }, [toolOpen, toolList])

      useEffect(() => {
        if (toolId === '') {
          setToolDetail(null)
          setToolPrepared(null)
          setToolRun(null)
          setToolUploaded([])
          return undefined
        }
        let alive = true
        setToolBusy('detail')
        setToolError('')
        setToolPrepared(null)
        setToolRun(null)
        call('tool', { toolId })
          .then((value) => {
            if (!alive) return
            const payload = value && typeof value === 'object' ? value : null
            if (payload && payload.ok && payload.tool) {
              setToolDetail(payload.tool)
              setToolValues({ ...(payload.tool.defaults || {}) })
            } else {
              setToolError(toolSheetError(payload))
            }
          })
          .catch((cause) => {
            if (alive) setToolError(String(cause && cause.message ? cause.message : cause))
          })
          .finally(() => {
            if (alive) setToolBusy('')
          })
        return () => {
          alive = false
        }
      }, [toolId])

      useEffect(() => {
        if (!toolDetail) return undefined
        const needsImage = (toolDetail.inputs || []).some((input) => input && input.type === 'image')
        if (!needsImage) return undefined
        let alive = true
        // No canvas is required any more: the slot's default source is what this
        // conversation already generated. A canvas is only consulted when there is
        // nothing of our own to offer.
        call('assets', { canvasId: toolCanvasId, session: sessionId })
          .then((value) => {
            if (!alive) return
            const payload = value && typeof value === 'object' ? value : null
            setToolAssets(payload && payload.ok ? payload.assets : [])
          })
          .catch(() => {
            /* an empty picker is fine; the slot still says what it needs */
          })
        return () => {
          alive = false
        }
      }, [toolDetail, toolCanvasId, sessionId])

      const toolRunning = Boolean(toolRun && toolRun.runId && !['completed', 'failed', 'cancelled', 'interrupted', 'escalated'].includes(toolRun.status))

      useEffect(() => {
        if (!toolRunning || toolCanvasId === '' || !toolRun || !toolRun.runId) return undefined
        const timer = setInterval(() => {
          call('tool/status', { session: sessionId, canvasId: toolCanvasId, runId: toolRun.runId })
            .then((value) => {
              const payload = value && typeof value === 'object' ? value : null
              if (!payload || !payload.ok) return
              const next = toolRunView(payload.value)
              if (!next) return
              setToolRun((prev) => (prev ? { ...prev, ...next } : next))
              // The host registers the previews as a gallery job the first time it
              // sees a settled run, so re-read the strip once they exist.
              if (next.files.length > 0) void loadGallery()
            })
            .catch(() => {
              /* a dropped poll is not a failed run */
            })
        }, 2000)
        return () => clearInterval(timer)
      }, [toolRunning, toolCanvasId, toolRun && toolRun.runId, loadGallery])

      const toolPatch = (id, value) => {
        // Removing a chip unmounts the element under the pointer, so its
        // `mouseleave` never fires and the hover preview would stay behind after
        // the slot was cleared. Any value change retires the preview.
        setToolHover(null)
        setToolValues((prev) => ({ ...prev, [id]: value }))
      }

      /**
       * Upload a local image into the slot being edited. The file is inlined as a
       * data URL, handed to the Host, imported into the current canvas, and the
       * returned asset id is written straight into the slot — no canvas node is
       * created, so nothing appears on the board for a picture that is only a
       * reference.
       */
      const toolUpload = async (event, input, picked, max) => {
        const node = event && event.target
        const files = Array.from((node && node.files) || [])
        if (node) node.value = ''
        if (files.length === 0) return
        if (toolCanvasId === '') {
          setToolError(t('panel.tools.needCanvas'))
          return
        }
        if (typeof FileReader !== 'function') {
          setToolError(t('panel.tools.uploadFail'))
          return
        }
        setToolBusy('upload')
        setToolError('')
        const added = []
        try {
          const room = Math.max(1, max - picked.length)
          for (const file of files.slice(0, room)) {
            if (file.size > 8 * 1024 * 1024) {
              setToolError(`${t('panel.tools.tooBig')} · ${file.name}`)
              continue
            }
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result || ''))
              reader.onerror = () => reject(reader.error || new Error('read failed'))
              reader.readAsDataURL(file)
            })
            const value = await call('asset/import', {
              canvasId: toolCanvasId,
              name: file.name || 'upload.png',
              dataUrl,
            })
            const asset = value && value.ok ? value.asset : null
            if (!asset || !asset.id) {
              setToolError((value && value.detail) || t('panel.tools.uploadFail'))
              continue
            }
            // Keep the local bytes so the chip can show a hover preview — the
            // platform's own asset URL needs a browser session we do not have.
            added.push({ ...asset, preview: dataUrl })
          }
        } catch (cause) {
          setToolError(String(cause && cause.message ? cause.message : cause))
        } finally {
          setToolBusy('')
        }
        if (added.length === 0) return
        setToolUploaded((prev) => prev.concat(added.filter((asset) => !prev.some((item) => item.id === asset.id))))
        const ids = added.map((asset) => asset.id)
        toolPatch(input.id, max > 1 ? picked.concat(ids).slice(0, max) : [ids[0]])
      }

      const toolPrepare = async () => {
        if (!toolDetail || toolCanvasId === '' || toolBusy !== '') return
        setToolBusy('prepare')
        setToolError('')
        setToolPrepared(null)
        setToolRun(null)
        try {
          const value = await call('tool/prepare', { toolId: toolDetail.id, canvasId: toolCanvasId, values: toolValues })
          const payload = value && typeof value === 'object' ? value : null
          if (payload && payload.ok) setToolPrepared(payload.value)
          else setToolError(toolSheetError(payload))
        } catch (cause) {
          setToolError(String(cause && cause.message ? cause.message : cause))
        } finally {
          setToolBusy('')
        }
      }

      const toolStart = async () => {
        if (!toolPrepared || toolBusy !== '') return
        // Rendering is not a silent submit. The plan goes back to the host, the
        // panel says one short sentence in the conversation, and the agent runs
        // it — so the user sees the call happen and can close the panel while it
        // runs without losing the thread.
        if (!sessionId) {
          setToolError(t('panel.tools.noSession'))
          return
        }
        setToolBusy('handoff')
        setToolError('')
        try {
          const value = await call('tool/handoff', {
            session: sessionId,
            plan: {
              toolId: toolDetail ? toolDetail.id : '',
              title: toolDetail ? (toolDetail.title || toolDetail.id) : '',
              preparationId: toolPrepared.preparationId,
              // Which board the plan draws on: the host remembers it so the
              // gallery poll follows the run, and the prompt can name it.
              canvasId: toolCanvasId,
              totalPoints: Number.isFinite(toolPrepared.totalPoints) ? toolPrepared.totalPoints : null,
              at: Date.now(),
            },
          })
          const payload = value && typeof value === 'object' ? value : null
          if (!payload || !payload.ok) {
            setToolError(toolSheetError(payload))
            return
          }
          if (typeof props.onHandoff !== 'function') {
            setToolError(t('panel.tools.noChannel'))
            return
          }
          const label = toolDetail ? (toolDetail.title || toolDetail.id) : t('panel.tools')
          await props.onHandoff(sessionId, t('panel.tools.handoffText').replace('{name}', label))
          setToolsOpen(false)
          setToolId('')
        } catch (cause) {
          const message = String(cause && cause.message ? cause.message : cause)
          setToolError(message === 'conversation.send unavailable' ? t('panel.tools.noChannel') : message)
        } finally {
          setToolBusy('')
        }
      }

      const toolStop = async () => {
        if (!toolRun || !toolRun.runId || toolCanvasId === '') return
        try {
          const value = await call('tool/cancel', { canvasId: toolCanvasId, runId: toolRun.runId })
          const payload = value && typeof value === 'object' ? value : null
          if (payload && payload.ok) {
            const next = toolRunView(payload.value)
            if (next) setToolRun((prev) => (prev ? { ...prev, ...next } : next))
          }
        } catch {
          /* the run may already be gone */
        }
      }

      // Any single slot throwing used to take the whole strip down with it (the
      // pill disappeared too). One bad field now degrades to a hint row.
      const renderToolField = (input) => {
        try {
          return renderToolFieldSafe(input)
        } catch (cause) {
          const where = input && input.id ? input.id : '?'
          const why = String(cause && cause.message ? cause.message : cause)
          return h('div', { className: 'aci-tk-row' },
            h('div', { className: 'aci-tk-hint' }, `${where} · ${why}`),
          )
        }
      }

      /* Rebuild a buried config object as real controls. Unknown keys are carried
       * through untouched so nothing the platform set can be silently dropped.
       */
      const renderJsonValue = (fieldKey, key, value, commit) => {
        const enums = enumsFor(toolDetail && toolDetail.designKind, key)
        if (Array.isArray(value)) {
          if (!enums) {
            return h('input', {
              className: 'aci-tk-input',
              type: 'text',
              value: value.join(', '),
              onChange: (event) => {
                const parts = event.target.value.split(',').map((part) => part.trim()).filter(Boolean)
                commit({ [key]: parts })
              },
            })
          }
          return h('div', { className: 'aci-tk-jsonpicks' }, enums.map(([id, label]) => h('button', {
            key: id,
            type: 'button',
            className: 'aci-tk-pick' + (value.includes(id) ? ' is-on' : ''),
            onClick: () => {
              const next = value.includes(id) ? value.filter((one) => one !== id) : value.concat([id])
              commit({ [key]: next })
            },
          }, label)))
        }
        if (typeof value === 'boolean') {
          return h('button', {
            type: 'button',
            className: 'aci-tk-pick' + (value ? ' is-on' : ''),
            onClick: () => commit({ [key]: !value }),
          }, value ? '开' : '关')
        }
        if (typeof value === 'number') {
          const bounded = key === 'strength'
          if (!bounded) {
            return h('input', {
              className: 'aci-tk-input',
              type: 'number',
              value,
              onChange: (event) => commit({ [key]: Number(event.target.value) || 0 }),
            })
          }
          return h('div', { className: 'aci-tk-jsonrange' },
            h('input', {
              className: 'aci-range',
              type: 'range',
              min: 0,
              max: 100,
              step: 5,
              value,
              onChange: (event) => commit({ [key]: Number(event.target.value) }),
            }),
            h('span', { className: 'aci-tk-jsonpct' }, `${value}%`),
          )
        }
        if (typeof value === 'string' && enums) {
          /* A one-option field is not a choice: a dropdown with one row invents a
           * freedom the platform does not have. Print the value and say so.
           */
          if (enums.length === 1) {
            const [onlyId, onlyLabel] = enums[0]
            return h('div', { className: 'aci-tk-fixed' },
              h('span', { className: 'aci-tk-fixedv' }, value === onlyId ? onlyLabel : `${value || '未设'} → ${onlyLabel}`),
              h('span', { className: 'aci-tk-fixednote' }, '该工具当前只支持这一项'),
            )
          }
          return h('select', {
            className: 'aci-sel',
            value,
            onChange: (event) => commit({ [key]: event.target.value }),
          }, enums.map(([id, label]) => h('option', { key: id, value: id }, label)))
        }
        if (value && typeof value === 'object') {
          const inner = Object.keys(value).filter((sub) => sub !== 'candidates' && sub !== 'category')
          return h('div', { className: 'aci-tk-jsongroup' },
            h('div', { className: 'aci-tk-jsongrouptitle' }, JSON_GROUP_TITLES[key] || JSON_KEY_LABELS[key] || key),
            inner.map((sub) => h('div', {
              key: `${fieldKey}.${key}.${sub}`,
              className: 'aci-tk-jsonrow',
            },
            h('span', { className: 'aci-tk-jsonkey', title: sub }, JSON_KEY_LABELS[sub] || sub),
            h('div', { className: 'aci-tk-jsonval' },
              renderJsonValue(fieldKey, sub, value[sub], (patch) => {
                commit({ [key]: { ...value, ...patch } })
              }),
            ))))
        }
        return h('input', {
          className: 'aci-tk-input',
          type: 'text',
          value: typeof value === 'string' ? value : '',
          onChange: (event) => commit({ [key]: event.target.value }),
        })
      }

      const renderJsonConfig = (input, value) => {
        let parsed = null
        const raw = typeof value === 'string' && value.trim().startsWith('{')
          ? value
          : typeof input.defaultValue === 'string' ? input.defaultValue : ''
        try {
          parsed = JSON.parse(raw)
        } catch (error) {
          return null
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
        const keys = Object.keys(parsed).filter((key) => key !== 'version' && key !== 'analysis' && key !== 'source')
        if (keys.length < 2) return null
        const commit = (patch) => {
          toolPatch(input.id, JSON.stringify({ ...parsed, ...patch }))
        }
        return h('div', { className: 'aci-tk-json' }, keys.map((key) => h('div', {
          key: `${input.id}.${key}`,
          className: 'aci-tk-jsonrow',
        },
        h('span', { className: 'aci-tk-jsonkey', title: key }, JSON_KEY_LABELS[key] || key),
        h('div', { className: 'aci-tk-jsonval' }, renderJsonValue(input.id, key, parsed[key], commit)),
        )))
      }

      const renderToolFieldSafe = (input) => {
        if (!input || typeof input.id !== 'string') return null
        if (!matchCondition(input.visibleWhen, toolValues)) return null
        const value = toolValues[input.id]
        const label = h('span', { className: 'aci-tk-label' },
          input.label || input.id,
          input.required ? h('span', { className: 'aci-tk-req' }, ' *') : null,
        )
        const hint = input.description ? h('div', { className: 'aci-tk-hint' }, input.description) : null
        let control = null

        if (input.type === 'image') {
          const picked = Array.isArray(value) ? value : []
          const max = Number(input.maxImages) || 1
          // Canvas assets plus anything uploaded through this panel session.
          const candidates = toolAssets.concat(
            toolUploaded.filter((extra) => !toolAssets.some((asset) => asset.id === extra.id)),
          )
          control = h('div', { className: 'aci-tk-picks' },
            picked.map((assetId) => {
              const asset = candidates.find((item) => item.id === assetId)
              // Uploaded files carry a local data URL; conversation images carry
              // the host's own /img route; canvas assets carry neither and fall
              // back to /preview, which asks mori for a ≤1024 px copy.
              const shot = (asset && (asset.preview || asset.thumbnail))
                || previewSrc(assetId, toolCanvasId)
              return h('button', {
                key: assetId,
                type: 'button',
                className: 'aci-tk-pick is-on',
                title: asset && asset.name ? asset.name : assetId.slice(0, 8),
                onMouseEnter: shot ? () => setToolHover({ field: input.id, src: shot }) : undefined,
                onMouseLeave: shot ? () => setToolHover(null) : undefined,
                onClick: () => toolPatch(input.id, picked.filter((item) => item !== assetId)),
              }, (asset && asset.name ? asset.name : assetId.slice(0, 8)) + ' ×')
            }),
            h('label', {
              key: '__upload__',
              className: 'aci-tk-upload' + (picked.length >= max || toolBusy === 'upload' ? ' is-off' : ''),
              title: t('panel.tools.upload'),
            },
              toolBusy === 'upload' ? t('panel.tools.uploading') : t('panel.tools.upload'),
              h('input', {
                type: 'file',
                accept: 'image/png,image/jpeg,image/webp',
                multiple: max > 1,
                style: { display: 'none' },
                disabled: picked.length >= max || toolBusy === 'upload',
                onChange: (event) => toolUpload(event, input, picked, max),
              }),
            ),
            // Preview sits *inside* the slot row, pinned to its right end. It is
            // absolute so the chips never move (an in-flow preview shoved the chip
            // out from under the pointer and the hover strobed), and it stays
            // within the sheet instead of hanging over the conversation.
            toolHover && toolHover.field === input.id && toolHover.src
              ? h('img', { className: 'aci-tk-hover', src: toolHover.src, alt: '' })
              : null,
            candidates.length === 0
              ? h('div', { className: 'aci-tk-hint' }, t('panel.tools.noAssets'))
              : (() => {
                const rest = candidates.filter((asset) => !picked.includes(asset.id))
                if (rest.length === 0) return null
                const expanded = toolPickOpen === input.id
                // Collapsed: the three newest, nothing more — a canvas asset list can
                // run to dozens of entries and would otherwise push the form off screen.
                const shown = expanded ? rest.slice(0, 60) : rest.slice(0, 3)
                return h('div', { className: 'aci-tk-more' },
                  expanded
                    ? h('div', { className: 'aci-tk-picks is-scroll' },
                        shown.map((asset) => h('button', {
                          key: asset.id,
                          type: 'button',
                          className: 'aci-tk-pick',
                          // Title is the filename only: the asset id is noise to
                          // a human and it is what the browser showed as a tooltip.
                          title: asset.name || asset.id.slice(0, 8),
                          disabled: picked.length >= max,
                          onMouseEnter: () => setToolHover({
                            field: input.id,
                            src: asset.preview || asset.thumbnail || previewSrc(asset.id, toolCanvasId),
                          }),
                          onMouseLeave: () => setToolHover(null),
                          onClick: () => toolPatch(input.id, max > 1 ? [...picked, asset.id] : [asset.id]),
                        }, asset.name ? asset.name.slice(0, 10) : asset.id.slice(0, 8))))
                    : null,
                  expanded
                    ? h('button', {
                        type: 'button',
                        className: 'aci-tk-pickmore',
                        onClick: () => setToolPickOpen(''),
                      }, t('panel.tools.collapse'))
                    : h('button', {
                        type: 'button',
                        className: 'aci-tk-pickmore',
                        onClick: () => setToolPickOpen(input.id),
                      }, `${shown.map((asset) => asset.name || asset.id.slice(0, 8)).join(' · ')}${rest.length > 3 ? ` ＋${rest.length - 3}` : ''}`),
                )
              })(),
          )
        } else if (input.type === 'textarea' || jsonFieldsOf(input)) {
          const shaped = renderJsonConfig(input, value)
          control = shaped || h('textarea', {
            className: 'aci-tk-area',
            rows: 3,
            value: typeof value === 'string' ? value : '',
            placeholder: input.placeholder || '',
            onChange: (event) => toolPatch(input.id, event.target.value),
          })
        } else if (input.type === 'text') {
          control = h('input', {
            className: 'aci-tk-input',
            type: 'text',
            value: typeof value === 'string' ? value : '',
            placeholder: input.placeholder || '',
            onChange: (event) => toolPatch(input.id, event.target.value),
          })
        } else if (input.type === 'select') {
          const options = Array.isArray(input.options) ? input.options : []
          control = h('select', {
            className: 'aci-sel',
            value: typeof value === 'string' || typeof value === 'number' ? String(value) : '',
            onChange: (event) => toolPatch(input.id, event.target.value),
          }, options.map((option) => h('option', { key: String(option), value: String(option) }, String(option))))
        } else if (input.type === 'multiselect') {
          const options = Array.isArray(input.options) ? input.options : []
          const picked = Array.isArray(value) ? value : []
          const presets = Array.isArray(input.presets) ? input.presets : []
          control = h('div', { className: 'aci-tk-picks' },
            options.map((option) => h('button', {
              key: String(option),
              type: 'button',
              className: 'aci-tk-pick' + (picked.includes(option) ? ' is-on' : ''),
              onClick: () => toolPatch(input.id, picked.includes(option)
                ? picked.filter((item) => item !== option)
                : [...picked, option]),
            }, String(option))),
            presets.map((preset) => h('button', {
              key: 'p-' + String(preset.label),
              type: 'button',
              className: 'aci-tk-preset',
              onClick: () => toolPatch(input.id, Array.isArray(preset.values) ? [...preset.values] : []),
            }, String(preset.label))),
          )
        } else if (input.type === 'number' || input.type === 'range') {
          const numeric = typeof value === 'number' ? value : Number(value)
          if (input.type === 'range') {
            // Slider is options-based elsewhere in this panel, so the range is
            // materialised from the slot's own min/max/step. A runaway step
            // count is capped rather than rendered as a thousand ticks.
            const lo = Number.isFinite(Number(input.min)) ? Number(input.min) : 0
            const hi = Number.isFinite(Number(input.max)) ? Number(input.max) : lo + 10
            const step = Number(input.step) > 0 ? Number(input.step) : 1
            const options = []
            for (let at = lo; at <= hi + step / 1000 && options.length < 64; at += step) options.push(at)
            control = Slider({
              options,
              value: Number.isFinite(numeric) ? numeric : lo,
              labelOf: (item) => String(item),
              onChange: (next) => toolPatch(input.id, Number(next)),
            })
          } else {
            control = h('input', {
              className: 'aci-tk-input',
              type: 'number',
              min: Number.isFinite(Number(input.min)) ? Number(input.min) : undefined,
              max: Number.isFinite(Number(input.max)) ? Number(input.max) : undefined,
              step: Number(input.step) || 1,
              value: Number.isFinite(numeric) ? String(numeric) : '',
              onChange: (event) => toolPatch(input.id, Number(event.target.value)),
            })
          }
        } else if (input.type === 'boolean') {
          control = h('button', {
            type: 'button',
            className: 'aci-tk-pick' + (value === true ? ' is-on' : ''),
            onClick: () => toolPatch(input.id, value !== true),
          }, value === true ? t('panel.tools.on') : t('panel.tools.off'))
        } else if (input.type === 'color') {
          control = h('input', {
            className: 'aci-tk-color',
            type: 'color',
            value: typeof value === 'string' && value !== '' ? value : '#000000',
            onChange: (event) => toolPatch(input.id, event.target.value),
          })
        } else {
          // Unknown slot types are shown as plain text rather than hidden: a
          // silently missing slot would submit an incomplete workflow.
          control = h('input', {
            className: 'aci-tk-input',
            type: 'text',
            value: typeof value === 'string' ? value : '',
            placeholder: String(input.type || ''),
            onChange: (event) => toolPatch(input.id, event.target.value),
          })
        }

        return h('div', { className: 'aci-field aci-tk-field', key: input.id }, label, control, hint)
      }

      // The shell installs `dragenter`/`dragover` on `document` (bubble) and, on
      // the first `dragenter`, paints a full-window "drop here" overlay. That
      // overlay then sits on top of this panel, so the drop lands on it and the
      // file slot never sees the file — which is why drag-and-drop "kept getting
      // hijacked". A capture-phase listener on `window` runs before the shell's
      // bubble-phase one, so stopping it here keeps the overlay away while the
      // pointer is over this panel.
      useEffect(() => {
        const guard = (event) => {
          const panel = panelRef.current
          if (!panel || !sheetOpen) return
          const target = event.target
          if (!(target instanceof Node) || !panel.contains(target)) return
          const data = event.dataTransfer
          if (!data || !data.types || Array.prototype.indexOf.call(data.types, 'Files') === -1) return
          event.preventDefault()
          event.stopPropagation()
          if (data.dropEffect !== 'copy') data.dropEffect = 'copy'
          if (!dragOver) setDragOver(true)
        }
        window.addEventListener('dragenter', guard, true)
        window.addEventListener('dragover', guard, true)
        return () => {
          window.removeEventListener('dragenter', guard, true)
          window.removeEventListener('dragover', guard, true)
        }
      }, [sheetOpen, dragOver])

      const renderToolList = () => {
        const tools = (toolList && toolList.tools) || []
        const needle = toolQuery.trim().toLowerCase()
        const visible = needle === ''
          ? tools
          : tools.filter((row) => `${row.title} ${row.description} ${row.category}`.toLowerCase().includes(needle))
        const groups = []
        for (const row of visible) {
          const key = row.category || '—'
          let group = groups.find((item) => item.key === key)
          if (!group) {
            group = { key, rows: [] }
            groups.push(group)
          }
          group.rows.push(row)
        }
        if (toolBusy === 'list' && tools.length === 0) {
          return h('div', { className: 'aci-tk-empty' }, t('panel.tools.loading'))
        }
        // Searching flattens the two levels: a query that matches across
        // categories is useless if it still hides behind a directory.
        const searching = needle !== ''
        const favorites = groups.length === 0 ? [] : tools.filter((row) => toolFav.includes(row.id))
        const inCategory = searching || toolCat === ''
          ? null
          : toolCat === '__fav__'
            ? { key: t('panel.tools.fav'), rows: favorites }
            : groups.find((group) => group.key === toolCat) || null
        const rowButton = (row) => h('div', { className: 'aci-tk-rowwrap', key: row.id },
          h('button', {
            type: 'button',
            className: 'aci-tk-row',
            onClick: () => setToolId(row.id),
          },
            h('span', { className: 'aci-tk-rowtitle' }, row.title || row.id),
            h('span', { className: 'aci-tk-rowdesc' }, row.description || ''),
          ),
          h('button', {
            type: 'button',
            className: 'aci-tk-star' + (toolFav.includes(row.id) ? ' is-on' : ''),
            title: t('panel.tools.fav'),
            onClick: (event) => {
              event.stopPropagation()
              toggleFav(row.id)
            },
          }, toolFav.includes(row.id) ? '★' : '☆'),
        )
        const categoryCard = (key, label, count) => h('button', {
          key,
          type: 'button',
          className: 'aci-tk-cat',
          onClick: () => setToolCat(key),
        },
          h('span', { className: 'aci-tk-cattitle' }, label),
          h('span', { className: 'aci-tk-catcount' }, String(count)),
        )
        const head = [
          h('input', {
            key: '__search__',
            className: 'aci-tk-input',
            type: 'search',
            value: toolQuery,
            placeholder: t('panel.tools.search'),
            onChange: (event) => setToolQuery(event.target.value),
          }),
        ]
        if (!searching && toolCat !== '') {
          head.push(h('button', {
            key: '__back__',
            type: 'button',
            className: 'aci-tk-back',
            onClick: () => setToolCat(''),
          }, `‹ ${t('panel.tools.allTools')}`))
        }
        if (visible.length === 0) {
          return h('div', { className: 'aci-tk-list' }, ...head,
            h('div', { className: 'aci-tk-empty' }, t('panel.tools.empty')))
        }
        // Level 1: one line per category instead of every tool at once. 22 cards
        // in a single column was the complaint; this is the cheapest fix that
        // keeps every tool one tap away.
        if (!inCategory) {
          return h('div', { className: 'aci-tk-list' }, ...head,
            h('div', { className: 'aci-tk-cats' },
              categoryCard('__fav__', `★ ${t('panel.tools.fav')}`, favorites.length),
              groups.map((group) => categoryCard(group.key, group.key, group.rows.length)),
            ),
            needle !== ''
              ? h('div', { className: 'aci-tk-group' },
                  groups.map((group) => group.rows.map(rowButton)))
              : null,
          )
        }
        return h('div', { className: 'aci-tk-list' }, ...head,
          inCategory.rows.length === 0
            ? h('div', { className: 'aci-tk-empty' }, t('panel.tools.favEmpty'))
            : inCategory.rows.map(rowButton),
        )
      }

      const renderToolForm = () => {
        const inputs = (toolDetail && toolDetail.inputs) || []
        const quotePoints = toolPrepared && toolPrepared.quote && Number.isFinite(Number(toolPrepared.quote.totalPoints))
          ? Number(toolPrepared.quote.totalPoints)
          : null
        const run = toolRun
        // What the published workflow decided for this run. `count` is forced to
        // 1 by the platform for product-appearance, so this line is the honest
        // answer to "did my panel settings apply?" — they did not.
        const chain = []
        if (toolPrepared && toolPrepared.settings && typeof toolPrepared.settings === 'object') {
          const own = toolPrepared.settings
          if (own.model) chain.push(String(own.model))
          if (own.aspect) chain.push(String(own.aspect))
          if (own.resolution) chain.push(String(own.resolution).toUpperCase())
          if (own.quality) chain.push(qualityLabels[own.quality] || String(own.quality))
          if (Number.isFinite(Number(own.count)) && Number(own.count) > 0) chain.push(`${Number(own.count)}${t('count.unit')}`)
        }
        const toolChain = () => (chain.length > 0 ? chain.join(' · ') : '—')
        return h('div', { className: 'aci-tk-form' },
          toolDetail && toolDetail.description
            ? h('div', { className: 'aci-tk-desc' + (toolDescOpen ? ' is-open' : '') },
                h('div', { className: 'aci-tk-desctext' }, toolDetail.description),
                String(toolDetail.description).length > 180
                  ? h('button', {
                      type: 'button',
                      className: 'aci-tk-descmore',
                      onClick: () => setToolDescOpen(!toolDescOpen),
                    }, t(toolDescOpen ? 'panel.tools.less' : 'panel.tools.more'))
                  : null,
              )
            : null,
          toolCanvasId === ''
            ? h('div', { className: 'aci-warn' }, t('panel.tools.needCanvas'))
            : null,
          inputs.map(renderToolField),
          toolPrepared
            ? h('div', { className: 'aci-tk-prep' },
                h('div', { className: 'aci-tk-preprow' },
                  h('span', { className: 'aci-tk-preplabel' }, t('panel.tools.cost')),
                  h('span', { className: 'aci-tk-prepval' }, quotePoints === null ? '—' : String(quotePoints)),
                ),
                // The tool owns these numbers: a published workflow binds
                // model/aspect/resolution/quality/count itself, and the built-in
                // ones reject any override. Showing them stops the panel from
                // looking like the place those choices are made.
                h('div', { className: 'aci-tk-ownparams' },
                  h('span', { className: 'aci-tk-preplabel' }, t('panel.tools.ownParams')),
                  h('span', { className: 'aci-tk-ownval' }, toolChain()),
                ),
                toolPrepared.prompt
                  ? h('details', { className: 'aci-tk-prompt' },
                      h('summary', null, t('panel.tools.prompt')),
                      h('div', { className: 'aci-tk-promptbody' }, String(toolPrepared.prompt)),
                    )
                  : null,
                h('button', {
                  type: 'button',
                  className: 'aci-tk-run',
                  disabled: toolBusy !== '' || !sessionId,
                  onClick: toolStart,
                }, toolBusy === 'handoff' ? t('panel.tools.handingOff') : (isMori ? t('panel.render') : t('panel.generate'))),
                h('div', { className: 'aci-tk-hint' }, t('panel.tools.handoffHint')),
              )
            : null,
          run
            ? h('div', { className: 'aci-tk-runbox' },
                h('div', { className: 'aci-tk-runhead' },
                  h('span', null, `${run.status || '—'}${run.count > 0 ? ` · ${run.completed}/${run.count}` : ''}`),
                  toolRunning
                    ? h('button', { type: 'button', className: 'aci-tk-stop', onClick: toolStop }, t('panel.tools.cancel'))
                    : null,
                ),
                run.error ? h('div', { className: 'aci-tk-hint is-bad' }, run.error) : null,
                run.files.length > 0
                  ? h('div', { className: 'aci-tk-thumbs' },
                      run.files.map((entry) => h('div', { key: entry.assetId || entry.file, className: 'aci-tk-thumbwrap' },
                        h('img', {
                          className: 'aci-tk-thumb',
                          src: imageSrc(entry.file),
                          alt: t('panel.tools.result'),
                          title: entry.saved || t('panel.tools.resultHint'),
                        }),
                        h('button', {
                          type: 'button',
                          className: 'aci-tk-save',
                          title: entry.saved ? `${t('panel.save.saved')}: ${entry.saved}` : t('panel.save.one'),
                          onClick: () => saveEntry(entry),
                        }, t('panel.save.short')),
                      )))
                  : null,
                saveNote ? h('div', { className: 'aci-tk-hint' }, saveNote) : null,
                run.assetIds.length > 0
                  ? h('div', { className: 'aci-tk-results' },
                      run.assetIds.map((assetId) => h('span', {
                        key: assetId,
                        className: 'aci-tk-result',
                        title: assetId,
                      }, assetId.slice(0, 8))))
                  : null,
                run.status === 'failed' || run.status === 'interrupted'
                  ? h('button', { type: 'button', className: 'aci-tk-pick', onClick: toolPrepare }, t('panel.tools.again'))
                  : null,
              )
            : null,
          h('button', {
            type: 'button',
            className: 'aci-tk-prepare',
            disabled: toolBusy !== '' || toolCanvasId === '',
            onClick: toolPrepare,
          }, toolBusy === 'prepare' ? t('panel.tools.preparing') : (toolPrepared ? t('panel.tools.reprepare') : t('panel.tools.prepare'))),
        )
      }

      const toolSheet = toolOpen
        ? h('div', {
            className: 'aci-tools-sheet' + (isMori ? ' is-mori' : ''),
            // Fills the panel's padding box. The panel stops scrolling while a tool
            // is open (see the is-wide style), so no offset can creep in.
            style: { position: 'absolute', inset: 0 },
          },
            h('div', { className: 'aci-tools-head' },
              h('button', {
                type: 'button',
                className: 'aci-tools-back',
                title: toolId === '' ? t('panel.close') : t('panel.tools.back'),
                onClick: () => {
                  if (toolId !== '') {
                    setToolId('')
                    return
                  }
                  setToolsOpen(false)
                },
              }, toolId === '' ? '\u00d7' : '\u2039'),
              h('span', { className: 'aci-tools-title' },
                toolDetail ? (toolDetail.title || toolDetail.id) : t('panel.tools')),
              toolId === ''
                ? h('button', {
                    type: 'button',
                    className: 'aci-refresh' + (toolBusy === 'list' ? ' is-busy' : ''),
                    title: t('panel.canvas.refresh'),
                    onClick: () => {
                      setToolList(null)
                      setToolError('')
                    },
                  }, '\u21bb')
                : null,
            ),
            toolError !== '' ? h('div', { className: 'aci-warn' }, toolError) : null,
            toolId === '' ? renderToolList() : renderToolForm(),
          )
        : null

      const imageInputs = (toolDetail && Array.isArray(toolDetail.inputs) ? toolDetail.inputs : [])
        .filter((input) => input && input.type === 'image')
      const toolPickedFor = (input) => {
        const value = toolValues ? toolValues[input.id] : undefined
        return Array.isArray(value) ? value : []
      }

      const panel = data && open
        ? h('div', {
            className: 'aci-panel' + (createPortal && anchor ? '' : ' aci-panel-inline') + (locked ? ' is-locked' : '') + (light ? ' is-light' : '') + (isMori ? ' is-mori' : '') + (sheetOpen ? ' is-wide' : '') + (dragOver ? ' is-drop' : ''),
            ref: panelRef,
            style: createPortal && anchor
              ? Object.assign(
                  anchor.up
                    ? { left: sheetOpen ? Math.max(12, Math.min(anchor.left, viewportW - sheetW - 12)) : anchor.left, bottom: anchor.bottom, width: sheetOpen ? sheetW : anchor.width }
                    : { left: sheetOpen ? Math.max(12, Math.min(anchor.left, viewportW - sheetW - 12)) : anchor.left, top: anchor.topPx, width: sheetOpen ? sheetW : anchor.width },
                  // An open tool owns the whole panel: no scroller underneath, so the
                  // sheet can simply fill the padding box instead of being pinned to
                  // a viewport rectangle measured before the panel widened.
                  sheetOpen ? { maxHeight: sheetH, height: sheetH, overflow: 'hidden' } : { maxHeight: anchor.maxHeight },
                )
              : (sheetOpen ? { width: sheetW, maxHeight: sheetH, height: sheetH, overflow: 'hidden' } : { width: 344 }),
            role: 'dialog',
            'aria-label': t('panel.title'),
            'data-drop': sheetOpen ? t('panel.tools.dropHere') : '',
            onMouseEnter: () => cancelClose(),
            // A tool form needs the mouse to travel out of the panel (file picker,
            // drag-drop). Leaving the panel only collapses the plain parameter
            // view; an open tool keeps the sheet on screen.
            onMouseLeave: () => { if (!sheetOpen) closeSoon(320) },
            // Dropping a file on the composer is the app's business; dropping one
            // on this panel is ours. Stopping propagation here is the only way to
            // keep the shell from swallowing the drop before the slot sees it.
            onDragOver: (event) => {
              if (!sheetOpen || !event.dataTransfer) return
              const types = event.dataTransfer.types
              const hasFile = types && Array.prototype.indexOf.call(types, 'Files') !== -1
              if (!hasFile) return
              event.preventDefault()
              event.stopPropagation()
              event.dataTransfer.dropEffect = 'copy'
              if (!dragOver) setDragOver(true)
            },
            onDragLeave: (event) => {
              if (!dragOver) return
              if (event.currentTarget && event.currentTarget.contains(event.relatedTarget)) return
              setDragOver(false)
            },
            onDrop: (event) => {
              if (!sheetOpen) return
              const files = event.dataTransfer ? Array.prototype.slice.call(event.dataTransfer.files || []) : []
              const target = imageInputs[0]
              if (files.length === 0 || !target) return
              event.preventDefault()
              event.stopPropagation()
              setDragOver(false)
              const picked = toolPickedFor(target)
              for (const file of files) {
                if (picked.length >= target.maxImages) break
                void toolUpload({ target: { files: [file] } }, target, picked, target.maxImages)
              }
            },
          },
          h('div', { className: 'aci-head' },
            h('span', { className: 'aci-title' }, t(isMori ? 'panel.title.mori' : 'panel.title')),
            h('button', { type: 'button', className: 'aci-x', onClick: () => setOpen(false), title: t('panel.close') }, '\u00d7'),
          ),

          // The tool sheet covers the parameter view instead of replacing it, so
          // closing it returns to exactly the settings that were already there.
          toolSheet,

          // Platform switch sits directly under the title: it is the one control
          // that changes what every control below it means.
          h('div', { className: 'aci-field' },
            h('div', { className: 'aci-plat-seg', role: 'tablist', 'aria-label': t('panel.platform') },
              (platformList.length ? platformList : [platform]).map((entry) => h('button', {
                key: entry.id,
                type: 'button',
                role: 'tab',
                'data-plat': entry.id,
                'aria-selected': entry.id === platformId ? 'true' : 'false',
                className: 'aci-plat-btn'
                  + (entry.id === platformId ? ' is-active' : '')
                  + (entry.ready === false ? ' is-offline' : ''),
                title: entry.ready === false
                  ? t('panel.platform.offline')
                  : `${t('panel.platform.switch')} ${entry.label}`,
                onClick: () => {
                  if (entry.id === platformId) return
                  setModelOpen(false)
                  patch({ platform: entry.id })
                },
              },
                h('span', null, entry.label),
                entry.ready === false ? h('span', { className: 'aci-plat-mark' }) : null,
              )),
            ),
            h('div', { className: 'aci-plat-hint' },
              platformList.find((entry) => entry.id === platformId)?.ready === false
                ? t('panel.platform.offline')
                : (isMori ? t('plat.mori.hint') : t('plat.artclaw.hint'))),
          ),

          // mori writes into a canvas, so the destination is a real parameter.
          // A name is the default ("this project's canvas"): the run creates it
          // when it does not exist yet, which is what a fresh conversation
          // expects. Picking from the list pins an id and survives a rename.
          isMori
            ? h('div', { className: 'aci-field' },
                h('span', { className: 'aci-label' }, t('panel.canvas')),
                h('input', {
                  className: 'aci-input aci-canvas-name' + (canvasPinned ? ' is-locked' : ''),
                  type: 'text',
                  // While pinned the field shows the pinned canvas's name, but the
                  // draft in state is left alone — switching back to "new canvas"
                  // must restore what the user had typed, not the canvas they peeked at.
                  value: canvasPinned
                    ? (currentCanvas ? (currentCanvas.name || currentCanvas.id.slice(0, 8)) : '')
                    : (state ? (state.canvasName || '') : ''),
                  placeholder: canvasPinned
                    ? t('panel.canvas.locked')
                    : (sessionTitle || t('panel.canvas.nameHint')),
                  spellCheck: false,
                  maxLength: 120,
                  // Pinned to a real canvas: the name is that canvas's name, not
                  // an instruction, so it stays read-only until the mode changes.
                  disabled: canvasPinned,
                  // Typing a name means "create under this name", so any previous
                  // pin is dropped; an empty name falls back to the conversation.
                  onChange: (event) => patch({ canvasId: '', canvasName: event.target.value }),
                  onBlur: () => {
                    const typed = String((state && state.canvasName) || '').trim()
                    if (!typed) patch({ canvasName: sessionTitle || '' })
                  },
                  title: canvasPinned ? t('panel.canvas.locked') : t('panel.canvas.nameHint'),
                }),
                h('div', { className: 'aci-canvas-row' },
                  h('select', {
                    className: 'aci-sel',
                    value: state ? (state.canvasId || '') : '',
                    onChange: (event) => {
                      const id = event.target.value
                      // Only the id moves. `canvasName` is the user's own draft for
                      // the next new canvas, so pinning must not overwrite it.
                      patch({ canvasId: id })
                    },
                    title: t('panel.canvas.hint'),
                  },
                    h('option', { value: '' }, t('panel.canvas.byName')),
                    liveCanvases.map((row) => {
                      // "Which board is this" is answered by when it last changed,
                      // not by its revision or node count.
                      const ago = canvasAgo(row.updated, Date.now(), t)
                      return h('option', { key: row.id, value: row.id },
                        (row.name || row.id.slice(0, 8))
                          + (ago ? ` · ${ago}` : '')
                          + (row.id === (canvases && canvases.defaultCanvasId) ? ` · ${t('panel.canvas.defaultTag')}` : ''),
                      )
                    }),
                    canvasDead
                      ? h('option', { value: state.canvasId }, `${state.canvasId.slice(0, 8)} · ${t('panel.canvas.dead')}`)
                      : null,
                  ),
                  h('button', {
                    type: 'button',
                    className: 'aci-refresh' + (canvasCreating ? ' is-busy' : ''),
                    title: t('panel.canvas.create'),
                    disabled: canvasPinned || canvasCreating || !sessionId,
                    onClick: canvasCreate,
                  },
                    h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
                      h('path', {
                        d: 'M8 3v10M3 8h10',
                        stroke: 'currentColor',
                        strokeWidth: 1.6,
                        strokeLinecap: 'round',
                      }),
                    ),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'aci-refresh' + (canvasBusy ? ' is-busy' : ''),
                    title: t('panel.canvas.refresh'),
                    onClick: () => {
                      setCanvases(null)
                      setCanvasTick((tick) => tick + 1)
                    },
                  },
                    h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
                      h('path', {
                        d: 'M13 8a5 5 0 1 1-1.6-3.7M13 3v3.2h-3.2',
                        stroke: 'currentColor',
                        strokeWidth: 1.5,
                        strokeLinecap: 'round',
                        strokeLinejoin: 'round',
                      }),
                    ),
                  ),
                ),
                h('div', { className: 'aci-canvas-hint' + (canvasBad ? ' is-bad' : '') },
                  canvasStatus,
                  landed && Date.now() - landed.at < 120000
                    ? h('span', { className: 'aci-landed' }, ` · ${t('panel.canvas.newFrames').replace('{n}', String(landed.delta))}`)
                    : null,
                ),
              )
            : null,

          // Smart tools are a different kind of task — a whole workflow with its
          // own slots — so they get one slim entry row and a sheet, never a
          // second form stacked under the parameters.
          isMori
            ? h('div', { className: 'aci-tools-entry' },
                h('button', {
                  type: 'button',
                  className: 'aci-tools-open' + (toolsOpen ? ' is-active' : ''),
                  onClick: () => {
                    setToolsOpen((value) => !value)
                    setToolError('')
                  },
                },
                  h('span', { className: 'aci-tools-mark' }, '\u26a1'),
                  h('span', { className: 'aci-tools-openlabel' }, t('panel.tools')),
                  toolList && toolList.tools.length > 0
                    ? h('span', { className: 'aci-tools-count' }, String(toolList.tools.length))
                    : null,
                ),
              )
            : null,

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
            ? h('div', { className: 'aci-warn' }, t(isMori ? 'panel.noMcp.mori' : 'panel.noMcp'))
            : null,

          // Aesthetic styles are catalogued by the platform, so this is a picker
          // over ids, not a text field: three at most, and the description is
          // what tells two similar-looking styles apart. The name still does not
          // say what a style looks like, so hovering a row shows its cover.
          isMori
            ? h('div', { className: 'aci-field aci-lockable' },
                h('span', { className: 'aci-label' }, t('panel.styles')),
                h('button', {
                  type: 'button',
                  className: 'aci-mdl' + (styleOpen ? ' is-open' : ''),
                  onClick: () => {
                    setStylePeek(null)
                    setStyleOpen((prev) => !prev)
                  },
                  onMouseEnter: styleIds.length ? (event) => peekStyle(styleIds[0], event) : undefined,
                  onMouseLeave: styleIds.length ? () => setStylePeek(null) : undefined,
                },
                  h('span', { className: 'aci-mdl-txt' },
                    styleIds.length
                      ? `${styleNames.join(' · ')}`
                      : (styleList === null ? t('styles.loading') : t('styles.none'))),
                  h('span', { className: 'aci-mdl-cv' },
                    h('svg', { width: 10, height: 10, viewBox: '0 0 10 10', fill: 'none' },
                      h('path', { d: 'M2 4L5 7L8 4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                    ),
                  ),
                ),
                styleOpen
                  ? h('div', { className: 'aci-mlist' },
                      h('input', {
                        className: 'aci-tk-input',
                        type: 'text',
                        placeholder: t('styles.search'),
                        value: styleQuery,
                        onChange: (event) => setStyleQuery(event.target.value),
                      }),
                      (styleList || [])
                        .filter((row) => (styleQuery.trim() === ''
                          ? true
                          : `${row.name} ${row.description}`.toLowerCase().includes(styleQuery.trim().toLowerCase())))
                        .slice(0, 60)
                        .map((row) => {
                          const picked = styleIds.includes(row.id)
                          return h('button', {
                            key: row.id,
                            type: 'button',
                            className: 'aci-mitem' + (picked ? ' is-active' : ''),
                            disabled: !picked && styleIds.length >= 1,
                            title: row.description || row.name,
                            onClick: () => toggleStyle(row.id),
                            onMouseEnter: (event) => peekStyle(row.id, event),
                            onMouseLeave: () => setStylePeek(null),
                          },
                            h('span', { className: 'aci-mitem-name' }, row.name || String(row.id).slice(0, 8)),
                            picked
                              ? h('span', { className: 'aci-mitem-tick' },
                                  h('svg', { width: 13, height: 13, viewBox: '0 0 16 16', fill: 'none' },
                                    h('path', { d: 'M3 8.6l3.2 3.2L13 4.9', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
                                  ),
                                )
                              : (styleIds.length >= 1
                                  ? h('span', { className: 'aci-mitem-tag' }, t('styles.full'))
                                  : null),
                          )
                        }),
                      styleList && styleList.length === 0
                        ? h('div', { className: 'aci-mitem-tag' }, t('styles.empty'))
                        : null,
                      styleIds.length
                        ? h('button', {
                            type: 'button',
                            className: 'aci-mitem',
                            onClick: () => patch({ libraryStyleIds: [] }),
                          }, h('span', { className: 'aci-mitem-name' }, t('styles.clear')))
                        : null,
                    )
                  : null,
                stylePeek && stylePeek.src
                  ? h('div', {
                      className: 'aci-style-peek',
                      style: stylePeek.right === undefined
                        ? { left: `${stylePeek.left}px`, top: `${stylePeek.top}px` }
                        : { right: `${stylePeek.right}px`, top: `${stylePeek.top}px` },
                    },
                      h('img', {
                        src: stylePeek.src,
                        alt: '',
                        draggable: false,
                        onError: () => {
                          const failed = stylePeek.id
                          setStylePeek(null)
                          setStylePeekBad((prev) => ({ ...prev, [failed]: true }))
                        },
                      }),
                    )
                  : null,
              )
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

          // mori has no `auto` resolution and its own UI uses a slider; artclaw
          // keeps the grid because it also offers `auto`.
          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.resolution')),
            isMori
              ? h(Slider, {
                  ariaLabel: t('panel.resolution'),
                  options: allowedResolutions,
                  value: state.resolution,
                  labelOf: (value) => String(value).toUpperCase(),
                  onChange: (resolution) => patch({ resolution }),
                })
              : h('div', { className: 'aci-grid' },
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

          // Quality exists only on mori, and only for the models that declare
          // any: the banana models reject nothing but ignore it, gpt-image-2 has
          // three steps while flare/sunburst have five, so the scale follows the
          // model instead of being drawn at a fixed width.
          isMori && allowedQualities.length
            ? h('div', { className: 'aci-field aci-lockable' },
                h('span', { className: 'aci-label' }, t('panel.quality')),
                h(Slider, {
                  ariaLabel: t('panel.quality'),
                  options: allowedQualities,
                  value: state.quality,
                  labelOf: (value) => qualityLabels[value] || value,
                  onChange: (quality) => patch({ quality }),
                }),
              )
            : null,


          platform.hasChannel
            ? h('div', { className: 'aci-field aci-lockable' },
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
              )
            : null,

          h('div', { className: 'aci-field aci-lockable' },
            h('span', { className: 'aci-label' }, t('panel.count')),
            h('div', { className: 'aci-grid' },
              [1, 2, 3, 4].map((count) => h('button', {
                key: count,
                type: 'button',
                className: 'aci-cell tall' + (state.count === count ? ' is-active' : ''),
                onClick: () => patch({ count }),
              }, h('span', { className: 'aci-cap' }, isMori ? `${count}${t('count.unit')}` : String(count)))),
            ),
          ),

          // mori's own panel ends on a one-line summary (1K · 1:1 · 高 · 1张);
          // mirroring it makes the switch legible even from a glance.
          state
            ? h('div', { className: 'aci-sumrow' },
                h('span', { className: 'aci-label', style: { letterSpacing: '.08em' } }, t('panel.summary')),
                h('span', { className: 'aci-sumrow-val' }, summaryOf(state, models, qualityLabels)),
              )
            : null,

          locked ? h('div', { className: 'aci-hint' }, t('panel.locked')) : null,

          // mori prices by model × resolution and cannot be mirrored locally, so
          // the panel asks the platform (POST /quote) and shows what it answers.
          // Only a failed or pending quote falls back to the explanation.
          isMori && price === null && quoteReady
            ? h('div', { className: 'aci-hint' }, `${t('panel.quote.pending')} · ${t('panel.quote.hint')}`)
            : null,

          price !== null && state
            ? h('div', { className: 'aci-cost' + (overBudget ? ' is-over' : '') },
                h('div', { className: 'aci-cost-main' },
                  h('span', { className: 'aci-cost-label' }, t('panel.cost')),
                  h('span', { className: 'aci-cost-num' }, String(price)),
                  unitShown !== null
                    ? h('span', { className: 'aci-cost-sub' }, `${state.count} × ${unitShown}`)
                    : h('span', { className: 'aci-cost-sub' }, t('panel.quote.live')),
                ),
                overBudget
                  ? h('button', {
                      type: 'button',
                      className: 'aci-cost-adopt',
                      title: t('panel.cost.over'),
                      onClick: () => patch({ maxEstimatedCost: price }),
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

          h('div', { className: 'aci-field' },
            h('span', { className: 'aci-label' }, t('panel.save.dir')),
            h('div', { className: 'aci-dirrow' },
              h('input', {
                className: 'aci-canvas-name',
                type: 'text',
                spellCheck: false,
                placeholder: t('panel.save.auto'),
                title: saveDirHint || t('panel.save.auto'),
                value: state.saveDir || '',
                onChange: (event) => patch({ saveDir: event.target.value }),
                onBlur: (event) => {
                  const next = event.target.value.trim()
                  if (next !== (state.saveDir || '')) patch({ saveDir: next })
                },
                onKeyDown: (event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                },
              }),
              h('button', {
                type: 'button',
                className: 'aci-dirpick' + (pickBusy ? ' is-busy' : ''),
                disabled: pickBusy,
                title: t('panel.save.pick'),
                onClick: async () => {
                  if (pickBusy) return
                  setPickBusy(true)
                  try {
                    const picked = await call('save/pick', { initial: state.saveDir || '' }).catch(() => null)
                    if (picked && picked.ok && picked.dir) patch({ saveDir: picked.dir })
                  } finally {
                    setPickBusy(false)
                  }
                },
              }, h('svg', {
                className: 'aci-dirpick-icon',
                viewBox: '0 0 16 16',
                width: 14,
                height: 14,
                fill: 'none',
                stroke: 'currentColor',
                strokeWidth: 1.3,
                strokeLinejoin: 'round',
                strokeLinecap: 'round',
                'aria-hidden': 'true',
              },
                h('path', { d: 'M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.7h5A1.5 1.5 0 0 1 14 6.2v5.3A1.5 1.5 0 0 1 12.5 13h-9A1.5 1.5 0 0 1 2 11.5z' }),
              )),
            ),
          ),

          updateInfo
            ? h('div', { className: 'aci-update' },
                h('span', { className: 'aci-update-text' },
                  updateNote || `${t('panel.update.available')} · v${updateInfo.latest}${updateInfo.notes ? ` · ${updateInfo.notes}` : ''}`),
                h('button', {
                  type: 'button',
                  className: 'aci-update-btn',
                  disabled: updateBusy,
                  onClick: async () => {
                    if (updateBusy) return
                    setUpdateBusy(true)
                    setUpdateNote(t('panel.update.busy'))
                    try {
                      const result = await call('update/apply', { fresh: true })
                      if (result && result.ok === true) {
                        setUpdateNote(`${t('panel.update.done')} (v${result.from} → v${result.to})`)
                        setUpdateInfo(null)
                      } else {
                        // A failed install is the one case where the user needs the
                        // per-mirror reasons: three hosts, one of them blocked. Show
                        // the same row a failed check uses, with the retry button,
                        // and put the mirror list in its tooltip.
                        setUpdateFail({
                          reason: (result && result.reason) || 'unknown',
                          detail: (result && result.detail) || '',
                          label: t('panel.update.failed'),
                        })
                        setUpdateInfo(null)
                      }
                    } catch (error) {
                      setUpdateNote(`${t('panel.update.failed')} · ${error && error.message ? error.message : error}`)
                    } finally {
                      setUpdateBusy(false)
                    }
                  },
                }, t('panel.update.apply')),
              )
            : updateFail
              ? h('div', { className: 'aci-update' },
                  h('span', {
                    className: 'aci-update-text',
                    // One line per mirror lives here: hovering shows which host
                    // said what, without pushing the panel wider.
                    title: updateFail.detail || '',
                  }, `${updateFail.label || t('panel.update.checkFailed')} · ${updateFail.reason}`),
                  h('button', {
                    type: 'button',
                    className: 'aci-update-btn',
                    disabled: updateChecking,
                    onClick: () => { checkUpdate().catch(() => {}) },
                  }, updateChecking ? t('panel.update.checking') : t('panel.update.retry')),
                )
              : updateNote
                ? h('div', { className: 'aci-update-text' }, updateNote)
                : null,

          error ? h('div', { className: 'aci-err' }, `${t('panel.error')}: ${error}`) : null,

          h('div', { className: 'aci-gal' },
            h('div', { className: 'aci-gal-head' },
              h('span', { className: 'aci-label', style: { letterSpacing: '.08em' } }, t('panel.gallery')),
              (gallery.jobs && gallery.jobs.length) || (gallery.images && gallery.images.length)
                ? h('button', {
                    type: 'button',
                    className: 'aci-link',
                    onClick: async () => {
                      try {
                        const value = await call('clear', { session: sessionId })
                        setGallery({ jobs: value.jobs || [], images: [] })
                      } catch {
                        /* ignore */
                      }
                    },
                  }, t('panel.gallery.clear'))
                : null,
            ),
            /* 这个会话里 agent 自己产出的图。一条横带，最新的在最前面 —— 不需要
               往上翻聊天记录。它和下面的 job 列表是两回事：那些是插件驱动的运行。 */
            (gallery.images && gallery.images.length)
              ? h('div', { className: 'aci-shots' },
                  gallery.images.slice(0, 16).map((image, index) => h('img', {
                    key: `${image.attachmentId}:${index}`,
                    className: 'aci-thumb',
                    src: imageSrc(image.file),
                    // The tool name belongs in the tooltip, not in the tile: as the
                    // alt text it painted "mori_read_image" across a broken image.
                    alt: `#${index + 1}`,
                    title: image.tool || '',
                    loading: 'lazy',
                  })))
              : null,
            (gallery.jobs && gallery.jobs.length)
              /* Every run the store keeps is listed; the panel scrolls. A cap here
                 hid the newest batch whenever an older one was still on record. */
              ? gallery.jobs.map((job) => {
                  const items = job.items || []
                  const slots = []
                  const total = Math.min(4, Math.max(job.count || items.length || 1, items.length))
                  for (let index = 0; index < total; index += 1) {
                    const item = items.find((entry) => entry.index === index)
                    slots.push(item
                      ? h('img', { key: index, className: 'aci-thumb', src: imageSrc(item.file), alt: `#${index + 1}`, loading: 'lazy' })
                      : h('div', { key: index, className: 'aci-thumb slot' }, `${index + 1}`))
                  }
                  const stateLabel = job.status === 'running'
                    ? t('panel.gallery.running')
                    : job.status === 'failed' ? t('panel.gallery.failed') : t('panel.gallery.done')
                  return h('div', { key: job.jobId, className: 'aci-job' },
                    h('div', { className: 'aci-job-top' },
                      h('span', { className: 'aci-job-prompt', title: job.prompt || '' }, job.prompt || job.jobId),
                      h('span', {
                        className: 'aci-job-state'
                          + (job.status === 'running' ? '' : job.status === 'failed' ? ' is-failed' : ' is-done'),
                      }, `${stateLabel} ${items.length}/${job.count || total}`),
                    ),
                    h('div', { className: 'aci-thumbs' }, slots),
                  )
                })
              : ((gallery.images && gallery.images.length)
                  ? null
                  : h('span', { className: 'aci-empty' }, t('panel.gallery.empty'))),
          ),
        )
        : null

      const live = liveJob && !open && anchor
        ? h('div', {
            className: 'aci-live' + (light ? ' is-light' : '') + (isMori ? ' is-mori' : ''),
            style: { left: anchor.left, bottom: anchor.bottom, maxWidth: 'calc(100vw - 24px)' },
          },
            h('div', { className: 'aci-live-meta' },
              h('span', { className: 'aci-live-count' }, `${(liveJob.items || []).length}/${liveJob.count || (liveJob.items || []).length}`),
              h('span', { className: 'aci-live-label' }, t(liveJob.status === 'running' ? 'bar.running' : 'bar.done')),
            ),
            (liveJob.items || []).slice(-4).map((item) => h('img', {
              key: item.index,
              className: 'aci-live-thumb',
              src: imageSrc(item.file),
              alt: `#${item.index + 1}`,
            })),
          )
        : null

      return h('div', { className: 'aci-root' + (light ? ' is-light' : '') + (isMori ? ' is-mori' : '') },
        h('div', {
          ref: pillRef,
          role: 'button',
          tabIndex: 0,
          'aria-expanded': open ? 'true' : 'false',
          className: 'aci-pill'
            + (policy !== 'off' ? ' is-on' : '')
            + (runningJob ? ' is-run' : ''),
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
          h('span', null, t(isMori ? 'bar.label.mori' : 'bar.label')),
          h('span', { className: 'aci-sum', style: { opacity: policy === 'off' ? 1 : .8 } }, t(`policy.${policy}`)),
          policy !== 'off' && state
            ? h('span', { className: 'aci-sum' }, summaryOf(state, models, qualityLabels))
            : null,
          runningJob
            ? h('span', { className: 'aci-badge' }, `${(runningJob.items || []).length}/${runningJob.count || '?'}`)
            : null,
        ),
        panel && createPortal ? createPortal(panel, document.body) : panel,
        live && createPortal ? createPortal(live, document.body) : live,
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
      // Both are needed to address a conversation: `sessions` to get the scoped
      // ctx, `conversation` to read the property off it (cordis refuses that
      // read without a declaration). Neither is used at startup.
      // Only `slots`: `sessions`/`conversation` are pulled in at runtime with
      // `ctx.inject`, so a host that lacks either still starts the panel.
      inject: ['slots'],

      apply(ctx) {
        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-agent-imagegen', '')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'agent-imagegen styles')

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
        }, 'agent-imagegen locale')

        ctx.effect(() => {
          const theme = ctx.get('theme')
          const read = () => {
            if (!theme || typeof theme.getTheme !== 'function') {
              setLight(sampleBackgroundLight())
              return
            }
            try {
              const snapshot = theme.getTheme()
              const scheme = snapshot && snapshot.active ? snapshot.active.colorScheme : null
              setLight(scheme === 'light' || (scheme !== 'dark' && sampleBackgroundLight()))
            } catch {
              setLight(sampleBackgroundLight())
            }
          }
          read()
          let off = null
          if (typeof ctx.on === 'function') {
            off = ctx.on('theme/change', () => read())
          }
          return () => {
            try {
              if (typeof off === 'function') off()
            } catch {
              /* ignore */
            }
          }
        }, 'agent-imagegen theme')

        // Hand one composed sentence to the shell; the wording is the panel's
        // business (i18n lives here), the transport is the host's.
        //
        // Two rules learned the hard way:
        //   * a plugin-level `inject` of `sessions`/`conversation` would hold the
        //     whole panel hostage at startup, so they are waited for at runtime;
        //   * a bare `conversation` service has no session and refuses to send —
        //     the message must go through that session's own scope, and reading
        //     `.conversation` off the scoped ctx only works because it was
        //     requested in this same `inject` call.
        let convHost = null
        try {
          if (typeof ctx.inject === 'function') {
            ctx.inject(['sessions', 'conversation'], (host) => {
              convHost = host || ctx
            })
          }
        } catch {
          /* older host: fall back to a lazy read of ctx */
        }
        const convFace = () => {
          const host = convHost || ctx
          try {
            if (host.conversation) return host.conversation
          } catch {
            /* not readable on this ctx yet */
          }
          try {
            return (typeof host.get === 'function' && host.get('conversation')) || null
          } catch {
            return null
          }
        }
        const handoff = async (sessionId, text) => {
          const body = String(text || '')
          const id = String(sessionId || '')
          const host = convHost || ctx
          const strict = (target, name) => {
            if (!target) return null
            try {
              if (typeof target.get === 'function') {
                const got = target.get(name)
                if (got) return got
              }
            } catch {
              /* strict ctx.get threw: fall through to property access */
            }
            try {
              return target[name] || null
            } catch {
              return null
            }
          }
          const sessions = strict(host, 'sessions')
          let scoped = null
          if (sessions && id && typeof sessions.scope === 'function') {
            try {
              scoped = sessions.scope(id)
            } catch (error) {
              scoped = null
            }
          }
          // The conversation service resolves the caller's session from the ctx it
          // was built on (`sessions.scopeOf(ctx)`). A face read off the root ctx
          // therefore always throws "requires a session scope", so the scoped ctx
          // is the only legal caller — no root fallback.
          const target = scoped || host
          const conversation = strict(target, 'conversation')
          if (!conversation || typeof conversation.send !== 'function') {
            throw new Error('conversation service not reachable from this scope')
          }
          await conversation.send(body)
        }

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
          { name: 'conversation.composer.dock', id: 'agent-imagegen', order: 3, locale: NS },
          (slotProps) => h(ArtclawBar, { ...(slotProps || {}), onHandoff: handoff }),
        ))

        // Root-scoped surface so the strip is reachable on the hero screen too,
        // before any session (and therefore any composer dock) exists.
        ctx.slots.inject('shell.overlay', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'agent-imagegen-hero', order: 60, locale: NS },
          HeroMount,
        ))
      },
    }
  },
})
