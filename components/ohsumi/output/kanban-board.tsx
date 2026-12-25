'use client'

import { useState } from 'react'
import type { Task, TaskStatus } from '@/lib/ohsumi/types'
import { STATUS_COLOR, STATUS_ORDER } from '@/lib/ohsumi/types'
import { useOhsumi } from '@/lib/ohsumi/store'
import { useToast } from '../toast'
import { KanbanCard, KANBAN_CARD_FIELDS, type KanbanCardField } from './kanban-card'
import { incompletePrerequisites } from '@/lib/ohsumi/utils'
import { canMarkTaskUnneeded, doneTransition } from '@/lib/ohsumi/permissions'
import { cn } from '@/lib/utils'
import { useI18n, STATUS_KEY } from '@/lib/ohsumi/i18n'

export function KanbanBoard({
  tasks,
  onOpenTask,
  fields = new Set(KANBAN_CARD_FIELDS),
}: {
  tasks: Task[]
  onOpenTask: (id: string) => void
  fields?: Set<KanbanCardField>
}) {
  const { updateTaskStatus, currentUser, visibleTasks, members, roles, isFullAdmin, projects } = useOhsumi()
  const toast = useToast()
  const { t } = useI18n()
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [overColumn, setOverColumn] = useState<TaskStatus | null>(null)

  const handleDrop = (status: TaskStatus) => {
    if (draggingId) {
      const draggingTask = visibleTasks.find((t) => t.id === draggingId)
      const fromUnneeded = draggingTask?.status === 'cancelled'
      if (status === draggingTask?.status) {
        // 同じ列に落とした時は何もしない
      } else if (status === 'cancelled') {
        // 不要は理由が要るので、タスクを開いて「不要にする」から入れる
        toast(t('kanban.board.unneededNeedsReasonToast'))
        onOpenTask(draggingId)
      } else if (fromUnneeded && draggingTask && !canMarkTaskUnneeded(draggingTask, currentUser?.id, isFullAdmin, projects)) {
        toast(t('kanban.board.unneededRevertNotAllowedToast'))
      } else
      // 「完了」へ動かせるのは担当者・確認する人・全権管理者。担当者が動かすと確認待ちになる(doneTransition)
      if (status === 'done' && draggingTask && !doneTransition(draggingTask, currentUser?.id, isFullAdmin, members, roles)) {
        toast(t('kanban.board.doneAdminOnlyToast'))
      } else if (status === 'done' && draggingTask) {
        const blockers = incompletePrerequisites(draggingTask, visibleTasks)
        if (blockers.length > 0) {
          toast(t('kanban.board.blockedByDepsToast', { names: blockers.map((b) => b.name).join(t('kanban.listSeparator')) }))
        } else if (updateTaskStatus(draggingId, status) === 'review') {
          toast(t('taskDrawer.doneBecameReviewToast'))
        }
      } else {
        updateTaskStatus(draggingId, status)
      }
    }
    setDraggingId(null)
    setOverColumn(null)
  }

  return (
    // 6 columns of a fixed 276px each never fit the page (max-w-[1360px]),
    // so 完了 (the last column) was always cut off and needed a horizontal
    // scroll to reach. auto-cols shrinks every column to fit the available
    // width down to a 180px floor, and only falls back to horizontal
    // scroll below that (narrow/mobile viewports).
    <div className="grid auto-cols-[minmax(180px,1fr)] grid-flow-col gap-3 overflow-x-auto ohsumi-scroll pb-4">
      {STATUS_ORDER.map((status) => {
        const columnTasks = tasks.filter((t) => t.status === status)
        return (
          <div
            key={status}
            onDragOver={(e) => {
              e.preventDefault()
              setOverColumn(status)
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setOverColumn(null)
            }}
            onDrop={() => handleDrop(status)}
            className={cn(
              'flex flex-col rounded-xl border transition-colors',
              overColumn === status
                ? 'border-primary/40 bg-primary-muted/40'
                : 'border-border bg-secondary/50',
            )}
          >
            <div className="flex items-center justify-between px-3 py-2.5">
              <span className="inline-flex items-center gap-2 text-sm font-medium">
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: STATUS_COLOR[status] }}
                />
                {t(STATUS_KEY[status])}
              </span>
              <span className="rounded-md bg-card px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                {columnTasks.length}
              </span>
            </div>
            <div className="ohsumi-scroll flex min-h-[120px] max-h-[65vh] flex-col gap-2 overflow-y-auto px-2 pb-2">
              {columnTasks.map((task) => (
                <KanbanCard
                  key={task.id}
                  task={task}
                  fields={fields}
                  dragging={draggingId === task.id}
                  onDragStart={(e) => {
                    setDraggingId(task.id)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onClick={() => onOpenTask(task.id)}
                />
              ))}
              {columnTasks.length === 0 && (
                <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
                  {t('kanban.board.dropHere')}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
