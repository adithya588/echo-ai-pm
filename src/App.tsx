import { useState, useEffect, useMemo, useCallback } from 'react'
import {
  useLiveRecords,
  useUpdateRecord,
  useCreateRecord,
  useCurrentUser,
  useWorkflowStart,
  useWorkflowRuns,
  useWorkflowResume,
  useWorkflowRun,
} from 'lemma-sdk/react'
import { lemmaClient } from './lemma-client'

// ─── Types ────────────────────────────────────────────────────────────────────

interface Task {
  id: string
  title: string
  owner?: string
  deadline?: string
  status: 'pending_approval' | 'approved' | 'in_progress' | 'done' | 'rejected'
  confidence?: number
  created_at?: string
  [key: string]: unknown
}
interface Risk {
  id: string
  description: string
  severity: 'low' | 'medium' | 'high'
  task_id?: string
  resolved: boolean
  created_at?: string
  [key: string]: unknown
}

interface ExtractedTask {
  title: string
  owner: string | null
  deadline: string | null
  sprint: string | null
  confidence: number
  status: string
}

interface ExtractedRisk {
  description: string
  severity: string
  task_index: number | null
}

interface ExtractResult {
  tasks: ExtractedTask[]
  risks: ExtractedRisk[]
}

interface PendingRun {
  runId: string
  meetingTitle: string
  parsed: ExtractResult | null
  loadError: string | null
}

// AI Analysis types
interface AIAnalysis {
  health_score: number
  health_label: string
  summary: string
  team_workload: { member: string; total: number; done: number; active: number; overloaded: boolean }[]
  bottlenecks: { type: string; description: string; task_title: string }[]
  recommendations: { priority: string; action: string; reason: string }[]
  auto_risks: { description: string; severity: string }[]
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseJSON(raw: string): any | null {
  const cleaned = raw.replace(/```json/g, '').replace(/```/g, '').trim()
  try { return JSON.parse(cleaned) } catch { return null }
}

function isOverdue(deadline?: string, status?: string): boolean {
  if (!deadline || status === 'done' || status === 'rejected') return false
  return new Date(deadline) < new Date()
}

function deadlineLabel(deadline?: string): string | null {
  if (!deadline) return null
  const d = new Date(deadline)
  const today = new Date()
  const diff = Math.ceil((d.getTime() - today.getTime()) / (1000 * 60 * 60 * 24))
  if (diff < 0) return `${Math.abs(diff)}d overdue`
  if (diff === 0) return 'Due today'
  if (diff === 1) return 'Due tomorrow'
  return `${diff}d left`
}

function healthColor(score: number): string {
  if (score >= 80) return '#10b981'
  if (score >= 60) return '#f59e0b'
  return '#ef4444'
}

// ─── AI Insights Panel ───────────────────────────────────────────────────────

function AIInsightsPanel({ tasks, risks }: { tasks: Task[]; risks: Risk[] }) {
  const [analysis, setAnalysis] = useState<AIAnalysis | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [agentLog, setAgentLog] = useState<string[]>([])
  const [activeRunId, setActiveRunId] = useState<string | null>(null)

  const { start, isStarting } = useWorkflowStart({
    client: lemmaClient,
    workflowName: 'sprint-analysis',
  })

  const { run: activeRun } = useWorkflowRun({
    client: lemmaClient,
    runId: activeRunId ?? '',
    enabled: !!activeRunId,
  })

  const addLog = (msg: string) => {
    setAgentLog(prev => [...prev.slice(-4), `${new Date().toLocaleTimeString()} · ${msg}`])
  }

  useEffect(() => {
    if (!activeRun) return
    const st = String(activeRun.status || '').toUpperCase()
    if (st === 'COMPLETED') {
      const answer = (activeRun as any)?.execution_context?.analyze?.answer
      if (answer) {
        const parsed = parseJSON(answer)
        if (parsed) {
          setAnalysis(parsed)
          addLog(`✅ Analysis complete — Health Score: ${parsed.health_score}/100`)
        } else {
          setError('Could not parse agent response')
          addLog('❌ Parse failed')
        }
      } else {
        setError('Agent returned no analysis')
      }
      setAnalyzing(false)
      setActiveRunId(null)
    } else if (st === 'FAILED' || st === 'CANCELLED') {
      setError(`Agent execution ${st.toLowerCase()}`)
      addLog('❌ Analysis failed')
      setAnalyzing(false)
      setActiveRunId(null)
    }
  }, [activeRun])

  const runAnalysis = async () => {
    if (tasks.length === 0) return
    setAnalyzing(true)
    setError(null)
    setAgentLog([])
    addLog('🤖 Sprint Analyst Agent activated')
    addLog('📊 Scanning board state...')

    try {
      const boardData = JSON.stringify({
        tasks: tasks.map(t => ({
          id: t.id, title: t.title, owner: t.owner || null,
          deadline: t.deadline || null, status: t.status,
          confidence: t.confidence,
        })),
        risks: risks.map(r => ({
          id: r.id, description: r.description, severity: r.severity,
          resolved: r.resolved, task_id: r.task_id || null,
        })),
      })

      addLog('🧠 Sending to AI for analysis...')
      const run = await start({ board_data: boardData })
      if (!run?.id) throw new Error('No run ID returned')
      setActiveRunId(run.id)
      addLog('⚙️ Agent is thinking...')
    } catch (e: any) {
      setError(e?.message || String(e))
      addLog('❌ Failed to start analysis')
      setAnalyzing(false)
    }
  }

  return (
    <div className="ai-insights">
      <div className="ai-header">
        <div className="ai-title-row">
          <span className="ai-icon">🤖</span>
          <h2>AI Sprint Analyst</h2>
        </div>
        <div className="ai-header-actions" style={{ display: 'flex', gap: '8px' }}>
          {analysis && (
            <button className="btn-dismiss" onClick={() => { setAnalysis(null); setAgentLog([]) }}>
              Dismiss
            </button>
          )}
          <button
            className="btn-analyze"
            onClick={runAnalysis}
            disabled={analyzing || isStarting || tasks.length === 0}
          >
            {analyzing ? <><span className="spinner" /> Analyzing...</> : '⚡ Analyze Sprint'}
          </button>
        </div>
      </div>

      {agentLog.length > 0 && (
        <div className="agent-log">
          {agentLog.map((log, i) => (
            <div key={i} className="log-line">{log}</div>
          ))}
        </div>
      )}

      {error && <div className="msg-error">❌ {error}</div>}

      {analysis && (
        <div className="analysis-grid">
          <div className="insight-card health-card">
            <div className="health-ring" style={{ '--health-color': healthColor(analysis.health_score), '--health-pct': `${analysis.health_score}%` } as any}>
              <div className="health-score">{analysis.health_score}</div>
              <div className="health-label">{analysis.health_label}</div>
            </div>
            <p className="health-summary">{analysis.summary}</p>
          </div>

          <div className="insight-card">
            <h4>👥 Team Workload</h4>
            <div className="workload-list">
              {analysis.team_workload.map((m, i) => (
                <div key={i} className={`workload-row ${m.overloaded ? 'overloaded' : ''}`}>
                  <span className="wl-name">{m.member}</span>
                  <div className="wl-bar-wrap">
                    <div className="wl-bar wl-done" style={{ width: `${m.total > 0 ? (m.done / m.total) * 100 : 0}%` }} />
                    <div className="wl-bar wl-active" style={{ width: `${m.total > 0 ? (m.active / m.total) * 100 : 0}%` }} />
                  </div>
                  <span className="wl-count">{m.done}/{m.total}</span>
                  {m.overloaded && <span className="wl-flag">⚠️</span>}
                </div>
              ))}
            </div>
          </div>

          <div className="insight-card recommendations-card">
            <h4>💡 AI Recommendations</h4>
            <div className="rec-list">
              {analysis.recommendations.map((r, i) => (
                <div key={i} className={`rec-item pri-${r.priority}`}>
                  <span className="rec-priority">{r.priority.toUpperCase()}</span>
                  <div className="rec-content">
                    <div className="rec-action">{r.action}</div>
                    <div className="rec-reason">{r.reason}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="insight-card bottlenecks-card">
            <h4>🚧 Bottlenecks & Auto-Detected Risks</h4>
            {analysis.bottlenecks.length > 0 && (
              <div className="bottleneck-list">
                {analysis.bottlenecks.map((b, i) => (
                  <div key={i} className="bottleneck-item">
                    <span className="bn-type">{b.type}</span>
                    <span className="bn-desc">{b.description}</span>
                  </div>
                ))}
              </div>
            )}
            {analysis.auto_risks.length > 0 && (
              <div className="auto-risk-list">
                {analysis.auto_risks.map((r, i) => (
                  <div key={i} className={`auto-risk-item sev-${r.severity}`}>
                    <span className={`sev-badge sev-${r.severity}`}>{r.severity.toUpperCase()}</span>
                    <span>{r.description}</span>
                  </div>
                ))}
              </div>
            )}
            {analysis.bottlenecks.length === 0 && analysis.auto_risks.length === 0 && (
              <div className="panel-empty">No bottlenecks detected 🎉</div>
            )}
          </div>
        </div>
      )}

      {!analysis && !analyzing && (
        <div className="ai-empty">
          <p>Click <strong>⚡ Analyze Sprint</strong> to have the AI agent scan your board, detect risks, and generate actionable recommendations.</p>
        </div>
      )}
    </div>
  )
}

// ─── Stats Bar ────────────────────────────────────────────────────────────────

function StatsBar({ tasks, risks }: { tasks: Task[]; risks: Risk[] }) {
  const total = tasks.length
  const done = tasks.filter(t => t.status === 'done').length
  const overdue = tasks.filter(t => isOverdue(t.deadline, t.status)).length
  const activeRisks = risks.filter(r => !r.resolved).length
  const pct = total > 0 ? Math.round((done / total) * 100) : 0

  return (
    <div className="stats-bar">
      <div className="stat-item">
        <span className="stat-value">{total}</span>
        <span className="stat-label">Tasks</span>
      </div>
      <div className="stat-divider" />
      <div className="stat-item">
        <span className="stat-value accent-green">{pct}%</span>
        <span className="stat-label">Done</span>
        <div className="stat-progress"><div className="stat-progress-fill" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="stat-divider" />
      <div className="stat-item">
        <span className={`stat-value ${overdue > 0 ? 'accent-red' : 'accent-muted'}`}>{overdue}</span>
        <span className="stat-label">Overdue</span>
      </div>
      <div className="stat-divider" />
      <div className="stat-item">
        <span className={`stat-value ${activeRisks > 0 ? 'accent-amber' : 'accent-muted'}`}>{activeRisks}</span>
        <span className="stat-label">Risks</span>
      </div>
    </div>
  )
}

// ─── Task Card ────────────────────────────────────────────────────────────────

function TaskCard({ task }: { task: Task }) {
  const { update, isSubmitting } = useUpdateRecord<Task>({
    client: lemmaClient, tableName: 'tasks', recordId: task.id,
  })

  const overdue = isOverdue(task.deadline, task.status)
  const dlLabel = deadlineLabel(task.deadline)
  const conf = typeof task.confidence === 'number' ? Math.round(task.confidence * 100) : null

  return (
    <div className={`task-card ${overdue ? 'task-overdue' : ''}`}>
      <div className="task-title">{task.title}</div>
      <div className="task-pills">
        {task.owner && <span className="pill pill-owner">👤 {task.owner}</span>}
        {dlLabel && <span className={`pill ${overdue ? 'pill-danger' : 'pill-date'}`}>📅 {dlLabel}</span>}
        {conf !== null && <span className={`pill ${conf >= 80 ? 'pill-success' : 'pill-warn'}`}>⚡ {conf}%</span>}
      </div>
      <div className="task-actions">
        {task.status === 'pending_approval' && <>
          <button className="act-btn act-approve" disabled={isSubmitting} onClick={() => update({ status: 'approved' })}>✓ Approve</button>
          <button className="act-btn act-reject" disabled={isSubmitting} onClick={() => update({ status: 'rejected' })}>✗</button>
        </>}
        {task.status === 'approved' && (
          <button className="act-btn act-start" disabled={isSubmitting} onClick={() => update({ status: 'in_progress' })}>▶ Start</button>
        )}
        {task.status === 'in_progress' && (
          <button className="act-btn act-done" disabled={isSubmitting} onClick={() => update({ status: 'done' })}>✓ Done</button>
        )}
      </div>
    </div>
  )
}

// ─── Sprint Board ─────────────────────────────────────────────────────────────

const BOARD_COLS: { keys: Task['status'][]; label: string; accent: string }[] = [
  { keys: ['pending_approval'], label: 'Pending Review', accent: '#f59e0b' },
  { keys: ['approved'], label: 'To Do', accent: '#3b82f6' },
  { keys: ['in_progress'], label: 'In Progress', accent: '#8b5cf6' },
  { keys: ['done'], label: 'Done', accent: '#10b981' },
  { keys: ['rejected'], label: 'Rejected', accent: '#6b7280' },
]

function SprintBoard({ tasks }: { tasks: Task[] }) {
  return (
    <div className="board">
      {BOARD_COLS.map(col => {
        const items = tasks.filter(t => (col.keys as string[]).includes(t.status))
        return (
          <div className="board-col" key={col.label}>
            <div className="col-header" style={{ borderTopColor: col.accent }}>
              <span className="col-title">{col.label}</span>
              <span className="col-badge" style={{ background: col.accent + '22', color: col.accent }}>{items.length}</span>
            </div>
            <div className="col-body">
              {items.length === 0
                ? <div className="col-empty">No tasks</div>
                : items.map(t => <TaskCard key={t.id} task={t} />)
              }
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ─── New Meeting Form ─────────────────────────────────────────────────────────

function NewMeetingForm({ onStarted }: { onStarted: () => void }) {
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const { start, isStarting, error } = useWorkflowStart({
    client: lemmaClient, workflowName: 'task-approval',
  })

  const { create: createMeeting } = useCreateRecord({
    client: lemmaClient,
    tableName: 'meetings',
  })

  const handleSubmit = async () => {
    if (!title.trim() || !transcript.trim()) return
    setErr(null)
    setMsg('🤖 Extractor Agent is reading your transcript…')
    try {
      await createMeeting({
        title: title.trim(),
        transcript: transcript.trim(),
        status: 'processing',
        created_at: new Date().toISOString(),
      })
      await start({ meeting_title: title, transcript })
      setMsg('✅ AI extraction started! Approval card will appear in ~30s.')
      setTitle('')
      setTranscript('')
      onStarted()
    } catch (e: any) {
      setErr(e?.message || String(e))
      setMsg(null)
    }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-icon">📋</span>
        <h3>New Meeting</h3>
      </div>
      <input className="field" placeholder="Meeting title" value={title} onChange={e => setTitle(e.target.value)} />
      <textarea className="field" rows={5} placeholder={"Paste meeting notes here…\n\nExample: John will finish the login page by Friday.\nSarah needs to review the API docs."} value={transcript} onChange={e => setTranscript(e.target.value)} />
      <button className="btn-extract" disabled={isStarting || !title.trim() || !transcript.trim()} onClick={handleSubmit}>
        {isStarting ? <><span className="spinner" /> Sending to AI…</> : '🚀 Extract Tasks'}
      </button>
      {msg && <div className="msg-info">{msg}</div>}
      {(err || error) && <div className="msg-error">❌ {err || String(error?.message || error)}</div>}
    </div>
  )
}

// ─── Pending Approvals ────────────────────────────────────────────────────────

function ApprovalCard({ pending, onResolved }: { pending: PendingRun; onResolved: () => void }) {
  const { create: createTask } = useCreateRecord<Task>({ client: lemmaClient, tableName: 'tasks' })
  const { create: createRisk } = useCreateRecord<Risk>({ client: lemmaClient, tableName: 'risks' })
  const { resume, isResuming, error: resumeErr } = useWorkflowResume({ client: lemmaClient })
  const [actionErr, setActionErr] = useState<string | null>(null)

  const handleApprove = async () => {
    if (!pending.parsed) return
    setActionErr(null)
    try {
      await resume({ approved: true }, { runId: pending.runId, nodeId: 'approval' })

      const ids: string[] = []
      for (const t of pending.parsed.tasks) {
        const r = await createTask({
          title: t.title,
          owner: t.owner ?? undefined,
          deadline: t.deadline ?? undefined,
          sprint: t.sprint ?? undefined,
          confidence: typeof t.confidence === 'number' && t.confidence <= 1
            ? t.confidence
            : (t.confidence ?? 0) / 100,
          status: t.status,
        })
        ids.push(r?.id ?? '')
      }
      for (const r of pending.parsed.risks) {
        const taskId = r.task_index !== null && ids[r.task_index]
          ? ids[r.task_index]
          : undefined
        await createRisk({
          description: r.description,
          severity: r.severity,
          task_id: taskId,
          resolved: false,
        })
      }
      onResolved()
    } catch (e: any) {
      setActionErr(e?.message || String(e))
    }
  }

  const handleReject = async () => {
    setActionErr(null)
    try {
      await resume({ approved: false }, { runId: pending.runId, nodeId: 'approval' })
      onResolved()
    } catch (e: any) { setActionErr(e?.message || String(e)) }
  }

  return (
    <div className="approval-card">
      <div className="approval-top">
        <div>
          <div className="approval-title">{pending.meetingTitle || 'Untitled Meeting'}</div>
          <div className="approval-run">run · {pending.runId.slice(0, 8)}</div>
        </div>
        <span className="approval-badge">AI Extracted</span>
      </div>

      {pending.loadError && <div className="msg-error">⚠️ {pending.loadError}</div>}

      {pending.parsed && (
        <div className="approval-tasks">
          <div className="approval-meta">
            📝 {pending.parsed.tasks.length} tasks · ⚠️ {pending.parsed.risks.length} risks detected by AI
          </div>
          <ul className="task-preview-list">
            {pending.parsed.tasks.map((t, i) => (
              <li key={i} className={`task-preview-item ${t.confidence >= 0.8 ? 'conf-high' : 'conf-med'}`}>
                <span className="preview-dot" />
                <span className="preview-title">{t.title}</span>
                <span className="preview-owner">{t.owner ?? '—'}</span>
                <span className="preview-conf">{Math.round(t.confidence * 100)}%</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="approval-actions">
        <button className="btn-approve-full" disabled={isResuming || !pending.parsed} onClick={handleApprove}>
          {isResuming ? <><span className="spinner" /> Importing…</> : '✓ Approve & Import'}
        </button>
        <button className="btn-reject-sm" disabled={isResuming} onClick={handleReject}>✗</button>
      </div>
      {(actionErr || resumeErr) && <div className="msg-error">❌ {actionErr || String(resumeErr?.message || resumeErr)}</div>}
    </div>
  )
}

function PendingApprovals({ refreshKey }: { refreshKey: number }) {
  const { runs, isLoading, refresh } = useWorkflowRuns({ client: lemmaClient, workflowName: 'task-approval', autoLoad: true })
  const [pendingRuns, setPendingRuns] = useState<PendingRun[]>([])
  const [detailsLoading, setDetailsLoading] = useState(false)

  const processingCount = runs.filter(r => String(r.status || '').toUpperCase() === 'RUNNING').length

  const loadDetails = useCallback(async () => {
    setDetailsLoading(true)
    const waitingRuns = runs.filter(r => {
      const st = String(r.status || '').toUpperCase()
      return st === 'WAITING' && r.current_node_id === 'approval'
    })
    const loaded: PendingRun[] = []
    for (const r of waitingRuns) {
      try {
        const full: any = await lemmaClient.workflows.runs.get(r.id)
        const rawAnswer = full?.execution_context?.extract?.answer ?? null
        const parsed = rawAnswer ? parseJSON(rawAnswer) : null
        loaded.push({ runId: r.id, meetingTitle: full?.execution_context?.intake?.meeting_title ?? '', parsed, loadError: rawAnswer && !parsed ? 'Could not parse AI output' : null })
      } catch (e: any) {
        loaded.push({ runId: r.id, meetingTitle: '', parsed: null, loadError: e?.message || String(e) })
      }
    }
    setPendingRuns(loaded)
    setDetailsLoading(false)
  }, [runs])

  useEffect(() => { if (!isLoading) loadDetails() }, [isLoading, runs.length, refreshKey, loadDetails])

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-icon">🔍</span>
        <h3>Pending Approvals</h3>
        {pendingRuns.length > 0 && <span className="badge-count">{pendingRuns.length}</span>}
      </div>

      {processingCount > 0 && (
        <div className="agent-status">
          <span className="agent-pulse" />
          <span>🤖 Extractor Agent processing {processingCount} meeting{processingCount > 1 ? 's' : ''}…</span>
        </div>
      )}

      {(isLoading || detailsLoading) && pendingRuns.length === 0
        ? <div className="panel-empty">Checking for pending reviews…</div>
        : pendingRuns.length === 0
          ? <div className="panel-empty">No meetings awaiting review.</div>
          : <div className="approvals-list">{pendingRuns.map(p => <ApprovalCard key={p.runId} pending={p} onResolved={async () => { await refresh(); await loadDetails() }} />)}</div>
      }
    </div>
  )
}

// ─── Risk Panel ──────────────────────────────────────────────────────────────

function RiskCard({ risk, tasks }: { risk: Risk; tasks: Task[] }) {
  const { update, isSubmitting } = useUpdateRecord<Risk>({ client: lemmaClient, tableName: 'risks', recordId: risk.id })
  const linked = risk.task_id ? tasks.find(t => t.id === risk.task_id) : null
  const time = risk.created_at ? new Date(risk.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null

  return (
    <div className={`risk-card sev-${risk.severity}`}>
      <div className="risk-top">
        <span className={`sev-badge sev-${risk.severity}`}>{risk.severity.toUpperCase()}</span>
        <button className="resolve-btn" disabled={isSubmitting} onClick={() => update({ resolved: true })}>Resolve ✓</button>
      </div>
      <div className="risk-desc">{risk.description}</div>
      {linked && <div className="risk-task-link">🔗 {linked.title}</div>}
      {time && <div className="risk-time">⏳ {time}</div>}
    </div>
  )
}

function RisksPanel({ tasks }: { tasks: Task[] }) {
  const { records: risks } = useLiveRecords<Risk>({ client: lemmaClient, tableName: 'risks' })
  const active = risks.filter(r => !r.resolved)

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-icon">⚠️</span>
        <h3>Active Risks</h3>
        {active.length > 0 && <span className="badge-count danger">{active.length}</span>}
      </div>
      {active.length === 0
        ? <div className="panel-empty">🌟 No active risks</div>
        : <div className="risks-list">{active.map(r => <RiskCard key={r.id} risk={r} tasks={tasks} />)}</div>
      }
    </div>
  )
}

// ─── Reminders Panel ─────────────────────────────────────────────────────────

function RemindersPanel({ tasks }: { tasks: Task[] }) {
  const { start, isStarting } = useWorkflowStart({
    client: lemmaClient,
    workflowName: 'reminder-check',
  })
  const [msg, setMsg] = useState<string | null>(null)

  const overdueTasks = tasks.filter(t => isOverdue(t.deadline, t.status))

  const runReminders = async () => {
    if (overdueTasks.length === 0) return
    try {
      await start({
        overdue_tasks: JSON.stringify(overdueTasks.map(t => ({
          id: t.id, title: t.title, owner: t.owner, deadline: t.deadline,
        }))),
      })
      setMsg(`✅ Reminder Agent notified for ${overdueTasks.length} overdue task${overdueTasks.length > 1 ? 's' : ''}`)
    } catch (e: any) {
      setMsg(`❌ ${e?.message}`)
    }
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <span className="panel-icon">🔔</span>
        <h3>Reminders</h3>
        {overdueTasks.length > 0 && <span className="badge-count danger">{overdueTasks.length}</span>}
      </div>
      <div className="panel-empty">
        {overdueTasks.length === 0
          ? '🌟 No overdue tasks'
          : `${overdueTasks.length} task${overdueTasks.length > 1 ? 's' : ''} overdue`}
      </div>
      <button
        className="btn-extract"
        disabled={isStarting || overdueTasks.length === 0}
        onClick={runReminders}
      >
        {isStarting ? <><span className="spinner" /> Sending reminders…</> : '🔔 Send Reminders'}
      </button>
      {msg && <div className="msg-info">{msg}</div>}
    </div>
  )
}

// ─── Root App ────────────────────────────────────────────────────────────────

export default function App() {
  const { user } = useCurrentUser({ client: lemmaClient })
  const [refreshKey, setRefreshKey] = useState(0)

  const { records: tasks, isLoading: tasksLoading, liveStatus } = useLiveRecords<Task>({ client: lemmaClient, tableName: 'tasks' })
  const { records: risks } = useLiveRecords<Risk>({ client: lemmaClient, tableName: 'risks' })
  const isLive = liveStatus === 'open'

  return (
    <div className="shell">
      {/* Header */}
      <header className="header">
        <div className="header-left">
          <span className="logo-glyph">✦</span>
          <span className="logo-name">Echo</span>
          <span className="logo-tag">AI Project Manager</span>
        </div>
        <StatsBar tasks={tasks} risks={risks} />
        <div className="header-right">
          <span className={`live-dot ${isLive ? 'live-on' : ''}`} />
          {user && <span className="user-chip">{user.email}</span>}
        </div>
      </header>

      {/* Body */}
      <div className="body">
        {/* Left sidebar */}
        <aside className="sidebar">
          <NewMeetingForm onStarted={() => setRefreshKey(k => k + 1)} />
          <PendingApprovals refreshKey={refreshKey} />
          <RemindersPanel tasks={tasks} />
          <RisksPanel tasks={tasks} />
        </aside>

        {/* Main content */}
        <main className="main">
          {/* AI Insights */}
          <AIInsightsPanel tasks={tasks} risks={risks} />

          {/* Board */}
          <div className="board-section">
            <div className="board-header">
              <h2>Sprint Board</h2>
              <span className={`ws-pill ${isLive ? 'ws-live' : ''}`}>{isLive ? '● Live' : '○ Connecting'}</span>
            </div>
            {tasksLoading
              ? <div className="board-loading">Loading board…</div>
              : <SprintBoard tasks={tasks} />
            }
          </div>
        </main>
      </div>
    </div>
  )
}