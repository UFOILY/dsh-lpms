/* DSH-LPMS right-sidebar page (client half).
 *
 * Registers one right-sidebar tab type with a guide entry and a body that talks
 * to the host plugin through /lpms/api/*:
 *   GET  /lpms/api/state             → TSt, Note.txt, Note_WaitingHITL.txt, settings, schedules
 *   POST /lpms/api/submit            → { sessionID, note } — save an edited Note.txt and
 *                                      run Dispatcher(note_human_submit)
 *   POST /lpms/api/config            → { sessionID, maxChars?, injectionPrompt?,
 *                                      memoryTaskPrompt? } — edit the global config fields
 *   POST /lpms/api/schedules         → { sessionID, time } — add a daily LPMS task
 *   POST /lpms/api/schedules/delete  → { sessionID, id } — delete an LPMS task
 *
 * The page polls the state endpoint every 2 seconds. Note.txt is editable only
 * at TSt = 100; otherwise it is read-only with a live view.
 */
window.__ModuleLoader__.load({
  id: 'dsh-lpms',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'lpms'
    const TYPE_ID = 'dsh-lpms/tab'
    const KIND = 'lpms'
    const POLL_MS = 2000
    const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

    const zh = {
      'tab.title': 'LPMS 记忆',
      'guide.title': 'LPMS 核心记忆',
      'guide.description': '查看或人工合并本会话的 Note.txt',
      'state.0': '空闲',
      'state.1': '已提交预览',
      'state.2': '校验通过',
      'state.3': '合并完成',
      'state.4': '归档完成',
      'state.5': '记录完成',
      'state.100': '等待人工处理',
      'state.101': '人工修改通过校验',
      'state.102': 'HITL 已归档',
      'loading': '读取中…',
      'button.refresh': '刷新',
      'button.save': '保存并提交',
      'button.saving': '提交中…',
      'chars': '{used} / {max} 字',
      'banner.hitl': '需要人工合并：Note.txt 现在可编辑，保存后会重新校验并继续。',
      'banner.reason': '原因：{reason}',
      'reason.overwrite': '覆盖请求',
      'reason.retry_limit': '重试超限',
      'reason.hash_mismatch': '哈希不一致',
      'hint.readonly': '只读：只有进入人工处理（TSt 100）后才可编辑。',
      'hint.save': '保存即视为人工提交；格式不合法会自动从备份恢复并继续等待。',
      'notice.saved': '已提交。',
      'error.state': '读取状态失败：{message}',
      'error.network': '无法连接 LPMS 服务：{message}（请确认插件已加载）。',
      'error.save': '提交失败：{message}',
      'error.action': '操作失败：{message}',
      'error.noSession': '没有可用的会话。',
      'error.maxCharsTooSmall': '最大字数必须大于当前 Note.txt 字数 + 1（当前 {used} 字）。',
      'error.invalidMaxChars': '最大字数必须是正整数；留空则使用 1500。',
      'error.injectionPromptInvalid': '注入提示词不能为空，并且必须包含 {text}。',
      'error.taskPromptInvalid': '定时任务提示词不能为空。',
      'error.scheduleUnavailable': '当前宿主没有可用的定时服务。',
      'error.invalidTime': '时间格式应为 HH:MM。',
      'error.scheduleNotFound': '任务不存在或不属于本插件。',
      'waiting.label': 'Note_WaitingHITL.txt',
      'empty': '（空）',
      'settings.toggle': '设置',
      'settings.hide': '收起设置',
      'settings.title': '设置',
      'settings.globalHint': '以下设置保存在全局 custom_config.json 中，对所有会话生效。',
      'settings.maxChars': '最大字数',
      'settings.maxCharsHint': '留空则使用 1500；必须大于当前 Note.txt 字数 + 1。',
      'settings.injectionPrompt': 'Note.txt 注入提示词',
      'settings.injectionPromptHint': '把 Note.txt 注入系统提示词时使用的模板，必须包含 {text}。',
      'settings.taskPrompt': '定时任务提示词',
      'settings.taskPromptHint': '定时任务到点时注入本会话的提示词。',
      'settings.save': '保存设置',
      'settings.saving': '保存中…',
      'settings.saved': '设置已保存。',
      'schedules.title': '定时任务（每日）',
      'schedules.empty': '还没有定时任务。',
      'schedules.add': '添加',
      'schedules.delete': '删除',
      'schedules.hint': '每天在设定时间向本会话注入上面的「定时任务提示词」。只显示与删除本插件创建的任务。',
      'schedules.unavailable': '当前宿主没有可用的定时服务。'
    }

    const en = {
      'tab.title': 'LPMS memory',
      'guide.title': 'LPMS core memory',
      'guide.description': "View or manually merge this session's Note.txt",
      'state.0': 'Idle',
      'state.1': 'Preview submitted',
      'state.2': 'Check done',
      'state.3': 'Merge done',
      'state.4': 'Archive done',
      'state.5': 'Record done',
      'state.100': 'Waiting for human intervention',
      'state.101': 'Human modification validated',
      'state.102': 'HITL archived',
      'loading': 'Loading…',
      'button.refresh': 'Refresh',
      'button.save': 'Save and submit',
      'button.saving': 'Submitting…',
      'chars': '{used} / {max} characters',
      'banner.hitl': 'Human merge needed: Note.txt is editable now; saving re-validates and continues.',
      'banner.reason': 'Reason: {reason}',
      'reason.overwrite': 'overwrite request',
      'reason.retry_limit': 'retry limit reached',
      'reason.hash_mismatch': 'hash mismatch',
      'hint.readonly': 'Read-only. Editing is available only while waiting for human intervention (TSt 100).',
      'hint.save': 'Saving counts as the human submission; an invalid format is restored from the backup and waits again.',
      'notice.saved': 'Submitted.',
      'error.state': 'Failed to read state: {message}',
      'error.network': 'Cannot reach the LPMS service: {message} (check that the plugin is loaded).',
      'error.save': 'Submit failed: {message}',
      'error.action': 'Action failed: {message}',
      'error.noSession': 'No session available.',
      'error.maxCharsTooSmall': 'Maximum characters must be greater than the current Note.txt length + 1 (currently {used} characters).',
      'error.invalidMaxChars': 'Maximum characters must be a positive integer; leave blank to use 1500.',
      'error.injectionPromptInvalid': 'The injection prompt must not be empty and must contain {text}.',
      'error.taskPromptInvalid': 'The scheduled task prompt must not be empty.',
      'error.scheduleUnavailable': 'The current host has no schedule service.',
      'error.invalidTime': 'Time must be HH:MM.',
      'error.scheduleNotFound': 'The task does not exist or is not owned by this plugin.',
      'waiting.label': 'Note_WaitingHITL.txt',
      'empty': '(empty)',
      'settings.toggle': 'Settings',
      'settings.hide': 'Hide settings',
      'settings.title': 'Settings',
      'settings.globalHint': 'These settings live in the global custom_config.json and apply to every session.',
      'settings.maxChars': 'Maximum characters',
      'settings.maxCharsHint': 'Leave blank to use 1500; must be greater than the current Note.txt length + 1.',
      'settings.injectionPrompt': 'Note.txt injection prompt',
      'settings.injectionPromptHint': 'Template used when Note.txt is injected into the system prompt; must contain {text}.',
      'settings.taskPrompt': 'Scheduled task prompt',
      'settings.taskPromptHint': 'Prompt injected into this session when a scheduled task fires.',
      'settings.save': 'Save settings',
      'settings.saving': 'Saving…',
      'settings.saved': 'Settings saved.',
      'schedules.title': 'Scheduled tasks (daily)',
      'schedules.empty': 'No scheduled tasks yet.',
      'schedules.add': 'Add',
      'schedules.delete': 'Delete',
      'schedules.hint': 'Each day at the set time, the scheduled task prompt above is injected into this session. Only tasks created by this plugin are shown and deletable.',
      'schedules.unavailable': 'The current host has no schedule service.'
    }

    function LpmsIcon(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true
      },
        h('rect', { x: 4.5, y: 3.5, width: 15, height: 17, rx: 3, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M8.5 15v-3.5M12 15V8M15.5 15v-5', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' })
      )
    }

    function configErrorText(t, data) {
      switch (data && data.error) {
        case 'invalid_max_chars': return t('error.invalidMaxChars')
        case 'max_chars_too_small': return t('error.maxCharsTooSmall', { used: data.used == null ? 0 : data.used })
        case 'invalid_injection_prompt': return t('error.injectionPromptInvalid')
        case 'invalid_task_prompt': return t('error.taskPromptInvalid')
        case 'schedule_unavailable': return t('error.scheduleUnavailable')
        case 'invalid_time': return t('error.invalidTime')
        case 'schedule_not_found': return t('error.scheduleNotFound')
        default: return t('error.action', { message: (data && data.error) || '' })
      }
    }

    function errorDetail(error) {
      if (error && typeof error.message === 'string' && error.message !== '') return error.message
      return String(error)
    }

    /** fetch + JSON with a timeout; rejects with a readable message on HTTP or network failure. */
    async function fetchJson(url, options, timeoutMs) {
      const controller = typeof window.AbortController === 'function' ? new window.AbortController() : null
      let timer = null
      if (controller !== null) timer = window.setTimeout(() => controller.abort(), timeoutMs || 15000)
      try {
        const init = Object.assign({}, options || {}, controller !== null ? { signal: controller.signal } : {})
        const res = await window.fetch(url, init)
        try {
          return await res.json()
        } catch (parseError) {
          throw new Error('HTTP ' + res.status)
        }
      } finally {
        if (timer !== null) window.clearTimeout(timer)
      }
    }

    const S = {
      wrap: {
        display: 'flex', flexDirection: 'column', gap: '10px', padding: '12px',
        height: '100%', overflow: 'auto', boxSizing: 'border-box',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        fontSize: '13px', lineHeight: 1.5
      },
      header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      headerActions: { display: 'flex', alignItems: 'center', gap: '6px' },
      title: { display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600, fontSize: '14px' },
      button: {
        font: 'inherit', cursor: 'pointer', padding: '4px 10px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'var(--dsw-alias-label-primary)'
      },
      primaryButton: {
        font: 'inherit', cursor: 'pointer', padding: '5px 12px', borderRadius: '8px',
        border: '1px solid var(--dsw-alias-brand-primary)', background: 'var(--dsw-alias-brand-primary)',
        color: 'var(--dsw-alias-bg-base)', fontWeight: 600
      },
      badgeRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      badge: (warn) => ({
        fontSize: '12px', padding: '2px 8px', borderRadius: '999px',
        border: '1px solid ' + (warn ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-border-l2)'),
        color: warn ? 'var(--dsw-alias-state-warn-primary)' : 'var(--dsw-alias-label-secondary)'
      }),
      chars: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      banner: {
        padding: '8px 10px', borderRadius: '8px', fontSize: '12px',
        borderLeft: '3px solid var(--dsw-alias-state-warn-primary)',
        background: 'var(--dsw-alias-bg-layer-2)'
      },
      error: {
        padding: '8px 10px', borderRadius: '8px', fontSize: '12px',
        borderLeft: '3px solid var(--dsw-alias-state-error-primary)',
        background: 'var(--dsw-alias-bg-layer-2)', whiteSpace: 'pre-wrap'
      },
      success: {
        padding: '8px 10px', borderRadius: '8px', fontSize: '12px',
        borderLeft: '3px solid var(--dsw-alias-state-success-primary)',
        background: 'var(--dsw-alias-bg-layer-2)'
      },
      card: {
        display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px',
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: '10px',
        background: 'var(--dsw-alias-bg-layer-1)'
      },
      label: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' },
      textarea: (editable) => ({
        width: '100%', minHeight: '220px', resize: 'vertical', boxSizing: 'border-box',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px', lineHeight: 1.55, padding: '8px', borderRadius: '8px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid ' + (editable ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l1)'),
        outline: 'none'
      }),
      smallTextarea: {
        width: '100%', minHeight: '96px', resize: 'vertical', boxSizing: 'border-box',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px', lineHeight: 1.55, padding: '8px', borderRadius: '8px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l1)', outline: 'none'
      },
      input: {
        font: 'inherit', width: '110px', padding: '4px 8px', borderRadius: '8px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none'
      },
      pre: {
        margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: '12px', maxHeight: '220px', overflow: 'auto',
        color: 'var(--dsw-alias-label-primary)'
      },
      row: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      taskRow: {
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px',
        padding: '4px 8px', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-2)'
      },
      hint: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)' }
    }

    function LpmsPanel(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => key
      const sessionId = props.sessionId
      const [view, setView] = React.useState(null)
      const [draft, setDraft] = React.useState('')
      const [notice, setNotice] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [loading, setLoading] = React.useState(true)
      const dirtyRef = React.useRef(false)
      const inFlightRef = React.useRef(false)
      const tRef = React.useRef(t)
      tRef.current = t

      // Settings drafts (global config fields).
      const [showSettings, setShowSettings] = React.useState(false)
      const [maxDraft, setMaxDraft] = React.useState('')
      const [injectionDraft, setInjectionDraft] = React.useState('')
      const [taskPromptDraft, setTaskPromptDraft] = React.useState('')
      const [savingSettings, setSavingSettings] = React.useState(false)
      const settingsDirtyRef = React.useRef(false)

      // Schedule controls.
      const [newTime, setNewTime] = React.useState('01:00')
      const [scheduleBusy, setScheduleBusy] = React.useState(false)

      const refresh = React.useCallback(async () => {
        if (!sessionId || inFlightRef.current) return
        inFlightRef.current = true
        let failure = null
        try {
          // Two attempts: a dropped connection (port forward, sleep/wake, host hiccup)
          // is retried before the page reports a failure.
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const data = await fetchJson(
                '/lpms/api/state?sessionID=' + encodeURIComponent(sessionId),
                { cache: 'no-store' },
                8000
              )
              if (!data || typeof data !== 'object') throw new Error('invalid response')
              if (!data.ok) {
                setNotice({
                  kind: 'error',
                  source: 'load',
                  text: tRef.current('error.state', { message: data.error || '' })
                })
                return
              }
              setView(data)
              if (!dirtyRef.current) setDraft(data.note || '')
              if (!settingsDirtyRef.current) {
                setMaxDraft(data.max == null ? '' : String(data.max))
                setInjectionDraft(typeof data.injectionPrompt === 'string' ? data.injectionPrompt : '')
                setTaskPromptDraft(typeof data.memoryTaskPrompt === 'string' ? data.memoryTaskPrompt : '')
              }
              // A successful poll clears an earlier connection error; action errors stay visible.
              setNotice((current) =>
                current !== null && current.kind === 'error' && current.source === 'load' ? null : current
              )
              failure = null
              break
            } catch (error) {
              failure = error
              if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 400))
            }
          }
          if (failure !== null) {
            setNotice({
              kind: 'error',
              source: 'load',
              text: tRef.current('error.network', { message: errorDetail(failure) })
            })
          }
        } finally {
          inFlightRef.current = false
          setLoading(false)
        }
      }, [sessionId])

      React.useEffect(() => {
        dirtyRef.current = false
        settingsDirtyRef.current = false
        setView(null)
        setDraft('')
        setNotice(null)
        setLoading(true)
        setShowSettings(false)
        setMaxDraft('')
        setInjectionDraft('')
        setTaskPromptDraft('')
        setNewTime('01:00')
        const onVisibility = () => { if (!document.hidden) void refresh() }
        document.addEventListener('visibilitychange', onVisibility)
        void refresh()
        // Background tabs do not poll; returning to the tab refreshes immediately.
        const timer = window.setInterval(() => {
          if (!document.hidden) void refresh()
        }, POLL_MS)
        return () => {
          window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisibility)
        }
      }, [refresh])

      async function save() {
        if (busy || !sessionId) return
        setBusy(true)
        try {
          const data = await fetchJson('/lpms/api/submit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionID: sessionId, note: draft })
          })
          if (data.ok) {
            setNotice({ kind: 'success', text: t('notice.saved') })
          } else {
            setNotice({ kind: 'error', text: t('error.save', { message: data.error || '' }) })
          }
          dirtyRef.current = false
          if (data.state) {
            setView(data.state)
            if (!dirtyRef.current) setDraft(data.state.note || '')
            if (!settingsDirtyRef.current) {
              setMaxDraft(data.state.max == null ? '' : String(data.state.max))
              setInjectionDraft(typeof data.state.injectionPrompt === 'string' ? data.state.injectionPrompt : '')
              setTaskPromptDraft(typeof data.state.memoryTaskPrompt === 'string' ? data.state.memoryTaskPrompt : '')
            }
          } else {
            await refresh()
          }
        } catch (error) {
          setNotice({ kind: 'error', text: t('error.network', { message: errorDetail(error) }) })
        } finally {
          setBusy(false)
        }
      }

      async function saveSettings() {
        if (savingSettings || !sessionId) return
        setSavingSettings(true)
        try {
          const body = {
            sessionID: sessionId,
            injectionPrompt: injectionDraft,
            memoryTaskPrompt: taskPromptDraft
          }
          const currentMax = view && view.max != null ? String(view.max) : ''
          if (maxDraft.trim() !== currentMax) body.maxChars = maxDraft.trim()
          const data = await fetchJson('/lpms/api/config', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
          })
          if (!data.ok) {
            setNotice({ kind: 'error', text: configErrorText(t, data) })
            return
          }
          setNotice({ kind: 'success', text: t('settings.saved') })
          settingsDirtyRef.current = false
          if (data.state) {
            setView(data.state)
            setMaxDraft(data.state.max == null ? '' : String(data.state.max))
            setInjectionDraft(data.state.injectionPrompt || '')
            setTaskPromptDraft(data.state.memoryTaskPrompt || '')
            if (!dirtyRef.current) setDraft(data.state.note || '')
          } else {
            await refresh()
          }
        } catch (error) {
          setNotice({ kind: 'error', text: t('error.network', { message: errorDetail(error) }) })
        } finally {
          setSavingSettings(false)
        }
      }

      async function addSchedule() {
        if (scheduleBusy || !sessionId) return
        if (!TIME_RE.test(newTime)) {
          setNotice({ kind: 'error', text: t('error.invalidTime') })
          return
        }
        setScheduleBusy(true)
        try {
          const data = await fetchJson('/lpms/api/schedules', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionID: sessionId, time: newTime })
          })
          if (!data.ok) {
            setNotice({ kind: 'error', text: configErrorText(t, data) })
            return
          }
          setNotice(null)
          if (Array.isArray(data.schedules)) {
            setView((current) => (current === null ? current : Object.assign({}, current, { schedules: data.schedules })))
          } else {
            await refresh()
          }
        } catch (error) {
          setNotice({ kind: 'error', text: t('error.network', { message: errorDetail(error) }) })
        } finally {
          setScheduleBusy(false)
        }
      }

      async function removeSchedule(id) {
        if (scheduleBusy || !sessionId) return
        setScheduleBusy(true)
        try {
          const data = await fetchJson('/lpms/api/schedules/delete', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionID: sessionId, id: id })
          })
          if (!data.ok) {
            setNotice({ kind: 'error', text: configErrorText(t, data) })
            return
          }
          setNotice(null)
          if (Array.isArray(data.schedules)) {
            setView((current) => (current === null ? current : Object.assign({}, current, { schedules: data.schedules })))
          } else {
            await refresh()
          }
        } catch (error) {
          setNotice({ kind: 'error', text: t('error.network', { message: errorDetail(error) }) })
        } finally {
          setScheduleBusy(false)
        }
      }

      if (!sessionId) {
        return h('div', { style: S.wrap }, h('div', { style: S.error }, t('error.noSession')))
      }

      const tst = view ? view.TSt : 0
      const editable = !!(view && view.editable)
      const reasonCode = view && typeof view.hitlReason === 'string' ? view.hitlReason : ''
      const reason =
        reasonCode === 'overwrite' || reasonCode === 'retry_limit' || reasonCode === 'hash_mismatch'
          ? t('reason.' + reasonCode)
          : ''

      return h('div', { style: S.wrap },
        h('div', { style: S.header },
          h('div', { style: S.title }, h(LpmsIcon, { size: 16 }), h('span', null, t('tab.title'))),
          h('div', { style: S.headerActions },
            h('button', {
              type: 'button', style: S.button,
              onClick: () => setShowSettings((value) => !value)
            }, showSettings ? t('settings.hide') : t('settings.toggle')),
            h('button', { type: 'button', style: S.button, onClick: () => { void refresh() } }, t('button.refresh'))
          )
        ),
        h('div', { style: S.badgeRow },
          h('span', { style: S.badge(editable) }, 'TSt ' + tst + ' · ' + t('state.' + tst)),
          view ? h('span', { style: S.chars }, t('chars', { used: view.used, max: view.max })) : null
        ),
        notice
          ? h('div', { style: notice.kind === 'error' ? S.error : S.success }, notice.text)
          : null,
        editable
          ? h('div', { style: S.banner },
              t('banner.hitl') + (reason !== '' ? ' ' + t('banner.reason', { reason: reason }) : ''))
          : null,
        h('div', { style: S.card },
          h('div', { style: S.label }, 'Note.txt'),
          h('textarea', {
            value: draft,
            readOnly: !editable,
            spellCheck: false,
            'aria-label': 'Note.txt',
            onChange: (event) => {
              dirtyRef.current = true
              setDraft(event.target.value)
            },
            style: S.textarea(editable)
          }),
          editable
            ? h('div', { style: S.row },
                h('button', {
                  type: 'button', style: S.primaryButton, disabled: busy,
                  onClick: () => { void save() }
                }, busy ? t('button.saving') : t('button.save')),
                h('span', { style: S.hint }, t('hint.save'))
              )
            : h('div', { style: S.hint }, loading ? t('loading') : t('hint.readonly'))
        ),
        editable
          ? h('div', { style: S.card },
              h('div', { style: S.label }, t('waiting.label')),
              h('pre', { style: S.pre }, (view && view.waitingHitl) || t('empty'))
            )
          : null,
        h('div', { style: S.card },
          h('div', { style: S.label }, t('schedules.title')),
          view === null
            ? h('div', { style: S.hint }, t('loading'))
            : !view.scheduleAvailable
              ? h('div', { style: S.hint }, t('schedules.unavailable'))
              : h(React.Fragment, null,
                  view.schedules && view.schedules.length > 0
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                        view.schedules.map((task) => h('div', { key: task.id, style: S.taskRow },
                          h('span', null, task.time || task.title),
                          h('button', {
                            type: 'button', style: S.button, disabled: scheduleBusy,
                            onClick: () => { void removeSchedule(task.id) }
                          }, t('schedules.delete'))
                        ))
                      )
                    : h('div', { style: S.hint }, t('schedules.empty')),
                  h('div', { style: S.row },
                    h('input', {
                      type: 'time', value: newTime, style: S.input,
                      'aria-label': t('schedules.title'),
                      onChange: (event) => setNewTime(event.target.value)
                    }),
                    h('button', {
                      type: 'button', style: S.button, disabled: scheduleBusy,
                      onClick: () => { void addSchedule() }
                    }, t('schedules.add'))
                  ),
                  h('div', { style: S.hint }, t('schedules.hint'))
                )
        ),
        showSettings
          ? h('div', { style: S.card },
              h('div', { style: S.label }, t('settings.title')),
              h('div', { style: S.hint }, t('settings.globalHint')),
              h('div', { style: S.label }, t('settings.maxChars')),
              h('input', {
                type: 'text', inputMode: 'numeric', value: maxDraft,
                placeholder: '1500', style: S.input,
                'aria-label': t('settings.maxChars'),
                onChange: (event) => {
                  settingsDirtyRef.current = true
                  setMaxDraft(event.target.value)
                }
              }),
              h('div', { style: S.hint }, t('settings.maxCharsHint')),
              h('div', { style: S.label }, t('settings.injectionPrompt')),
              h('textarea', {
                value: injectionDraft, style: S.smallTextarea, spellCheck: false,
                'aria-label': t('settings.injectionPrompt'),
                onChange: (event) => {
                  settingsDirtyRef.current = true
                  setInjectionDraft(event.target.value)
                }
              }),
              h('div', { style: S.hint }, t('settings.injectionPromptHint')),
              h('div', { style: S.label }, t('settings.taskPrompt')),
              h('textarea', {
                value: taskPromptDraft, style: S.smallTextarea, spellCheck: false,
                'aria-label': t('settings.taskPrompt'),
                onChange: (event) => {
                  settingsDirtyRef.current = true
                  setTaskPromptDraft(event.target.value)
                }
              }),
              h('div', { style: S.hint }, t('settings.taskPromptHint')),
              h('div', { style: S.row },
                h('button', {
                  type: 'button', style: S.primaryButton, disabled: savingSettings,
                  onClick: () => { void saveSettings() }
                }, savingSettings ? t('settings.saving') : t('settings.save'))
              )
            )
          : null
      )
    }

    return {
      inject: ['slots', 'locale', 'sidebarRightTabs'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(
          () => ctx.locale.register(NS, { zh, en }),
          'dsh-lpms: locale dictionaries'
        )
        ctx.effect(
          () => ctx.sidebarRightTabs.register({
            id: TYPE_ID,
            kind: KIND,
            priority: 'extension',
            title: () => t('tab.title'),
            guide: [{
              id: 'lpms',
              order: 100,
              title: () => t('guide.title'),
              description: () => t('guide.description'),
              icon: LpmsIcon
            }]
          }),
          'dsh-lpms: right sidebar tab type'
        )
        ctx.effect(
          () => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: TYPE_ID,
            locale: NS
          }, LpmsPanel)),
          'dsh-lpms: right sidebar tab body'
        )
      }
    }
  }
})
