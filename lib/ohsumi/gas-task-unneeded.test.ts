// タスクの「不要」(gas/src/45-task-unneeded.gs)
//   - 不要にできるのは、作成者・確認者・プロジェクトの責任者・全権管理者だけ(担当者だけではできない)
//   - 理由は必ず書く。不要にした理由・日・人を残し、完了の日は空にする
//   - updateTaskStatus では不要にできない(理由が要るため)。不要から戻せるのも同じ人だけ
//   - 取り込み(createTasks の status)では、不要にできない
import { describe, expect, it } from 'vitest'
import { guardHarness } from './gas-guard-harness'
import { canMarkTaskUnneeded } from './permissions'

type H = ReturnType<typeof guardHarness>
let seq = 0
const post = (h: H, token: string, body: Record<string, unknown>) => h.post({ sessionToken: token, requestId: 'un-' + ++seq, ...body })
const taskRow = (h: H, id: string) => {
  const rows = h.sheets.Tasks.rows
  const headers = rows[0].map(String)
  const r = rows.find((x) => String(x[0]) === id)!
  return Object.fromEntries(headers.map((k, i) => [k, r[i]])) as Record<string, unknown>
}
const isUnneeded = (v: unknown) => v === 'cancelled' || v === '不要'

describe('タスクを不要にする', () => {
  it('作成者は、理由を書いて不要にできる。理由・日・人を残し、完了の日は空にする', () => {
    const h = guardHarness()
    const res = post(h, 'm-lead', { action: 'markTaskUnneeded', taskId: 't1', reason: '  企画が中止になった  ' })
    expect(res.ok).toBe(true)
    const t = taskRow(h, 't1')
    expect(isUnneeded(t.status)).toBe(true)
    expect(t.cancel_reason_note).toBe('企画が中止になった')
    expect(String(t.cancel_reason_since)).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(t.cancelled_by).toBe('m-lead')
    expect(t.completed_date ?? '').toBe('')
  })

  it('理由が無い・長すぎる時は断る', () => {
    const h = guardHarness()
    expect(post(h, 'm-lead', { action: 'markTaskUnneeded', taskId: 't1', reason: '   ' })).toMatchObject({ ok: false })
    expect(post(h, 'm-lead', { action: 'markTaskUnneeded', taskId: 't1', reason: 'あ'.repeat(1001) })).toMatchObject({ ok: false })
    expect(isUnneeded(taskRow(h, 't1').status)).toBe(false)
  })

  it('担当者だけ・関係のない人は不要にできない', () => {
    const h = guardHarness()
    expect(post(h, 'm-base', { action: 'markTaskUnneeded', taskId: 't1', reason: 'やめたい' })).toMatchObject({ ok: false })
    expect(post(h, 'm-other', { action: 'markTaskUnneeded', taskId: 't1', reason: 'やめたい' })).toMatchObject({ ok: false })
    expect(isUnneeded(taskRow(h, 't1').status)).toBe(false)
  })

  it('確認者・プロジェクトの責任者・代表は不要にできる', () => {
    const reviewer = guardHarness()
    const rows = reviewer.sheets.Tasks.rows
    rows.find((r) => r[0] === 't1')![rows[0].indexOf('reviewer_ids')] = 'm-other'
    expect(post(reviewer, 'm-other', { action: 'markTaskUnneeded', taskId: 't1', reason: '確認者として判断' }).ok).toBe(true)

    const owner = guardHarness()
    const projects = owner.sheets.Projects.rows
    projects[0].push('owner_id')
    projects[1].push('m-other')
    expect(post(owner, 'm-other', { action: 'markTaskUnneeded', taskId: 't1', reason: '責任者として判断' }).ok).toBe(true)

    const top = guardHarness()
    expect(post(top, 'm-top', { action: 'markTaskUnneeded', taskId: 't1', reason: '代表として判断' }).ok).toBe(true)
  })

  it('updateTaskStatus では不要にできない(古い画面・手で送った操作も)', () => {
    const h = guardHarness()
    expect(post(h, 'm-top', { action: 'updateTaskStatus', taskId: 't1', status: 'cancelled' })).toMatchObject({ ok: false })
    expect(isUnneeded(taskRow(h, 't1').status)).toBe(false)
  })

  it('不要から戻せるのは、不要にできる人だけ。担当者でなくても戻せる。戻しても理由は残す', () => {
    const h = guardHarness()
    expect(post(h, 'm-lead', { action: 'markTaskUnneeded', taskId: 't1', reason: '中止' }).ok).toBe(true)
    // 担当者だけでは戻せない
    expect(post(h, 'm-base', { action: 'updateTaskStatus', taskId: 't1', status: 'progress' })).toMatchObject({ ok: false })
    expect(isUnneeded(taskRow(h, 't1').status)).toBe(true)
    // 作成者は(担当者でなくても)戻せる
    expect(post(h, 'm-lead', { action: 'updateTaskStatus', taskId: 't1', status: 'progress' }).ok).toBe(true)
    const t = taskRow(h, 't1')
    expect(t.status === 'progress' || t.status === '進行中').toBe(true)
    expect(t.cancel_reason_note).toBe('中止')
  })

  it('取り込みでは、不要の状態で登録できない', () => {
    const h = guardHarness()
    const res = post(h, 'm-top', {
      action: 'createTasks',
      tasks: [{ tempId: 'tmp-x', title: '取り込むタスク', projectId: 'p1', department: '', category: '', skills: [], difficulty: 'beginner',
        priority: 'medium', deadline: '2026-10-20', assigneeIds: [], status: 'cancelled', import: true }],
    })
    expect(res.ok).toBe(false)
    expect(JSON.stringify(res)).toContain('不要の状態では取り込めません')
  })
})

describe('canMarkTaskUnneeded(画面)', () => {
  const task = { createdById: 'm-c', reviewerIds: ['m-r'], projectId: 'p1' }
  const projects = [{ id: 'p1', ownerId: 'm-o' }]
  it('GAS と同じく、作成者・確認者・プロジェクトの責任者・全権管理者だけ', () => {
    expect(canMarkTaskUnneeded(task, 'm-c', false, projects)).toBe(true)
    expect(canMarkTaskUnneeded(task, 'm-r', false, projects)).toBe(true)
    expect(canMarkTaskUnneeded(task, 'm-o', false, projects)).toBe(true)
    expect(canMarkTaskUnneeded(task, 'm-x', true, projects)).toBe(true)
    expect(canMarkTaskUnneeded(task, 'm-x', false, projects)).toBe(false)
    expect(canMarkTaskUnneeded(task, null, false, projects)).toBe(false)
    expect(canMarkTaskUnneeded({ createdById: 'm-c', reviewerId: 'm-r2', projectId: 'p1' }, 'm-r2', false, [])).toBe(true)
  })
})
