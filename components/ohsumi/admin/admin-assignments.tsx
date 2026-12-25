'use client'

import { isClosedStatus } from '@/lib/ohsumi/types'
import { useState } from 'react'
import { useOhsumi } from '@/lib/ohsumi/store'
import { Avatar, Tag, ProjectTag, DifficultyBadge } from '@/components/ohsumi/primitives'
import { matchSkills, formatDeadline, isActiveMember } from '@/lib/ohsumi/utils'
import { CANDIDATE_KINDS, classifyCandidates, type AssignCandidate, type CandidateKind } from '@/lib/ohsumi/assign-candidates'
import { useToast } from '@/components/ohsumi/toast'
import { Button } from '@/components/ui/button'
import { ChevronDown, Sparkles, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Task, Member } from '@/lib/ohsumi/types'
import type { TranslationKey } from '@/lib/ohsumi/i18n'
import { useI18n } from '@/lib/ohsumi/i18n'
import { localDate } from '@/lib/ohsumi/multi-org'

export function AdminAssignments() {
  const { adminTasks: tasks, members, getProject, assignTask } = useOhsumi()
  const { t: tr } = useI18n()
  const unassigned = tasks.filter((t) => t.assigneeIds.length === 0 && !isClosedStatus(t.status))
  const [selectedId, setSelectedId] = useState<string | null>(unassigned[0]?.id ?? null)

  const selected = tasks.find((t) => t.id === selectedId) ?? null

  return (
    <div>
      <p className="text-sm text-muted-foreground">
        {tr('admin.assignments.subtitle')}
      </p>

      {unassigned.length === 0 ? (
        <div className="mt-8 rounded-lg border border-dashed border-border bg-card p-10 text-center">
          <p className="text-sm font-medium">{tr('admin.assignments.empty.title')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{tr('admin.assignments.empty.desc')}</p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[320px_1fr]">
          {/* Task list */}
          <div className="rounded-lg border border-border bg-card lg:sticky lg:top-[4.5rem] lg:self-start">
            <div className="border-b border-border px-4 py-3 text-xs font-medium text-muted-foreground">
              {tr('admin.assignments.unassignedCount', { count: unassigned.length })}
            </div>
            <ul className="max-h-[calc(100vh-14rem)] divide-y divide-border overflow-y-auto ohsumi-scroll">
              {unassigned.map((t) => (
                <li key={t.id}>
                  <button
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full px-4 py-3 text-left transition-colors ${
                      t.id === selectedId ? 'bg-accent' : 'hover:bg-accent/60'
                    }`}
                  >
                    <div className="text-sm font-medium">{t.name}</div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <ProjectTag name={getProject(t.projectId)?.name ?? ''} />
                      <span className="text-xs text-muted-foreground">{formatDeadline(t.deadline)}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          {/* Detail + candidates */}
          {selected && (
            <MatchPanel
              key={selected.id}
              task={selected}
              members={members}
              allTasks={tasks}
              assignTask={assignTask}
              projectName={getProject(selected.projectId)?.name ?? ''}
            />
          )}
        </div>
      )}
    </div>
  )
}

function MatchPanel({
  task,
  members,
  allTasks,
  assignTask,
  projectName,
}: {
  task: Task
  members: Member[]
  allTasks: Task[]
  assignTask: (id: string, memberIds: string[]) => void
  projectName: string
}) {
  const toast = useToast()
  const { t } = useI18n()
  const { workloadRules, assignCandidateRules } = useOhsumi()
  // 休止中メンバーはおすすめ候補から除外する(INPUT画面の担当者選択と同じ扱い)。
  // 手動選択用の「その他」一覧は引き続き全メンバーを対象にする(意図的に
  // 休止中メンバーへ手動アサインし直したいケースもあるため)
  const activeMembers = members.filter(isActiveMember)
  // 即戦力・成長・支援・メンターに分けた候補(lib/ohsumi/assign-candidates.ts)
  const ranked = classifyCandidates(task, activeMembers, allTasks, assignCandidateRules, workloadRules)
  const rankedIds = new Set(ranked.map((r) => r.member.id))
  const nameOf = (id: string) => {
    const m = members.find((x) => x.id === id)
    return m ? m.displayName || m.name : ''
  }
  // 退会したメンバーは手動の一覧にも出さない(休止中は手動で選べるよう残す)
  const others = members.filter((m) => !rankedIds.has(m.id) && !m.withdrawnAt)
  const [showOthers, setShowOthers] = useState(false)

  function handleAssign(m: Member) {
    assignTask(task.id, [...task.assigneeIds, m.id])
    toast(t('admin.assignments.assignedToast', { name: m.displayName || m.name }))
  }

  // TSK-027: 公募タスクへの応募者(openBidApplicantIds)。既存のassignTask
  // をそのまま呼ぶだけで正式な担当者にできる(応募≠即アサイン)
  const applicants = (task.openBidApplicantIds ?? [])
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => !!m)

  return (
    <div>
      {/* Task header */}
      <div className="rounded-lg border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold">{task.name}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <ProjectTag name={projectName} />
              <span className="text-xs text-muted-foreground">{t('admin.assignments.deadlineLabel', { date: formatDeadline(task.deadline) })}</span>
              <DifficultyBadge difficulty={task.difficulty} />
            </div>
          </div>
        </div>
        <div className="mt-4">
          <div className="text-xs font-medium text-muted-foreground">{t('admin.assignments.requiredSkills')}</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {task.skills.map((s) => (
              <Tag key={s}>{s}</Tag>
            ))}
          </div>
        </div>
      </div>

      {/* TSK-027: 公募への応募者 */}
      {applicants.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-semibold">{t('admin.assignments.applicants.title', { count: applicants.length })}</h3>
          <p className="mt-1 text-xs text-muted-foreground">{t('admin.assignments.applicants.desc')}</p>
          <div className="mt-3 space-y-3">
            {applicants.map((member) => (
              <CandidateCard
                key={member.id}
                member={member}
                matches={matchSkills(task, member)}
                onAssign={() => handleAssign(member)}
                weeklyHours={weeklyWorkload(member.id, allTasks)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Recommended candidates */}
      <div className="mt-5 flex items-center gap-2">
        <Sparkles className="size-4 text-primary" />
        <h3 className="text-sm font-semibold">{t('admin.assignments.recommended.title')}</h3>
      </div>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Info className="size-3.5" />
        {t('admin.assignments.recommended.desc')}
      </p>

      <div className="mt-3 space-y-5">
        {ranked.length === 0 && (
          <div className="rounded-lg border border-dashed border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            {t('admin.assignments.noMatches')}
          </div>
        )}
        {CANDIDATE_KINDS.map((kind) => {
          const group = ranked.filter((c) => c.kind === kind)
          if (group.length === 0) return null
          return (
            <div key={kind} data-candidate-kind={kind}>
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${KIND_STYLE[kind]}`}>{t(KIND_LABEL[kind])}</span>
                <span className="text-[11px] text-muted-foreground">{t(KIND_DESC[kind], { level: assignCandidateRules.mentor_min_level })}</span>
              </div>
              <div className="mt-2 space-y-3">
                {group.map((c) => (
                  <CandidateCard
                    key={c.member.id}
                    member={c.member}
                    matches={c.matches}
                    onAssign={() => handleAssign(c.member)}
                    recommended
                    weeklyHours={weeklyWorkload(c.member.id, allTasks)}
                    note={candidateNote(c, t, nameOf)}
                  />
                ))}
              </div>
            </div>
          )
        })}
      </div>

      {/* Other members */}
      {others.length > 0 && (
        <div className="mt-5">
          <button
            onClick={() => setShowOthers((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronDown className={`size-3.5 transition-transform ${showOthers ? 'rotate-180' : ''}`} />
            {t('admin.assignments.otherMembers', { count: others.length })}
          </button>
          {showOthers && (
            <div className="mt-3 space-y-3">
              {others.map((member) => (
                <CandidateCard
                  key={member.id}
                  member={member}
                  matches={matchSkills(task, member)}
                  onAssign={() => handleAssign(member)}
                  weeklyHours={weeklyWorkload(member.id, allTasks)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// item 6: 工数・キャパシティ表示 — sum of estimatedHours for a member's
// active (non-done) tasks due within the current calendar week (Mon-Sun),
// so an admin can see who's already loaded up before assigning more
function currentWeekRange(): [string, string] {
  const now = new Date()
  const diffToMonday = (now.getDay() + 6) % 7
  const monday = new Date(now)
  monday.setDate(now.getDate() - diffToMonday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  // 端末の日付で(toISOString は UTC なので、日本の朝9時前は前の日になる)
  const fmt = localDate
  return [fmt(monday), fmt(sunday)]
}

function weeklyWorkload(memberId: string, tasks: Task[]): number {
  const [start, end] = currentWeekRange()
  return tasks
    .filter(
      (t) =>
        !isClosedStatus(t.status) &&
        t.assigneeIds.includes(memberId) &&
        t.deadline &&
        t.deadline >= start &&
        t.deadline <= end,
    )
    .reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0)
}

const KIND_LABEL: Record<CandidateKind, TranslationKey> = {
  ready: 'admin.assignments.kind.ready',
  growth: 'admin.assignments.kind.growth',
  support: 'admin.assignments.kind.support',
  mentor: 'admin.assignments.kind.mentor',
}
const KIND_DESC: Record<CandidateKind, TranslationKey> = {
  ready: 'admin.assignments.kind.ready.desc',
  growth: 'admin.assignments.kind.growth.desc',
  support: 'admin.assignments.kind.support.desc',
  mentor: 'admin.assignments.kind.mentor.desc',
}
const KIND_STYLE: Record<CandidateKind, string> = {
  ready: 'bg-primary/10 text-primary',
  growth: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  support: 'bg-secondary text-foreground/80',
  mentor: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300',
}

// 種類ごとの補足(成長: 伸ばせるスキル・メンター: 教えられるスキルと、メンターになっている成長の候補の人)
function candidateNote(
  c: AssignCandidate,
  t: ReturnType<typeof useI18n>['t'],
  nameOf: (id: string) => string,
): ReactNode {
  const sep = t('admin.assignments.namesSeparator')
  if (c.kind === 'growth') return t('admin.assignments.growthSkills', { skills: c.growthSkills.join(sep) })
  if (c.kind === 'mentor') {
    const names = c.menteeIds.map(nameOf).filter(Boolean)
    return (
      <>
        {t('admin.assignments.mentorSkills', { skills: c.mentorSkills.join(sep) })}
        {names.length > 0 && <span className="ml-2 font-medium text-foreground/80" data-mentor-of>{t('admin.assignments.mentorOf', { names: names.join(sep) })}</span>}
      </>
    )
  }
  return null
}

function CandidateCard({
  member,
  matches,
  onAssign,
  recommended,
  weeklyHours,
  note,
}: {
  member: Member
  matches: string[]
  onAssign: () => void
  recommended?: boolean
  weeklyHours?: number
  note?: ReactNode
}) {
  const { t } = useI18n()
  const { isAdminRef } = useOhsumi()
  return (
    <div
      className={`rounded-lg border bg-card p-4 ${
        recommended ? 'border-border' : 'border-border/60'
      }`}
    >
      <div className="flex items-start gap-3">
        <Avatar member={member} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{member.displayName || member.name}</span>
            {!isAdminRef(member.role) && (
              <span className="text-xs text-muted-foreground">{member.affiliation}</span>
            )}
            {!!weeklyHours && (
              <span
                className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                title={t('admin.assignments.weeklyHoursTitle')}
              >
                {t('admin.assignments.weeklyHoursLabel', { hours: weeklyHours })}
              </span>
            )}
          </div>

          {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}

          {/* Matched skills */}
          {matches.length > 0 ? (
            <div className="mt-2">
              <div className="text-[11px] font-medium text-muted-foreground">
                {t('admin.assignments.matchedSkills', { count: matches.length })}
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {matches.map((s) => (
                  <Tag
                    key={s}
                    className="border-primary/30 bg-primary/10 text-primary"
                  >
                    {s}
                  </Tag>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-2 text-[11px] text-muted-foreground">{t('admin.assignments.noMatchedSkills')}</div>
          )}

          {/* Will */}
          {member.will.length > 0 && (
            <div className="mt-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/70">{t('admin.assignments.willLabel')}</span>
              {member.will.join(' / ')}
            </div>
          )}

          {/* Fact */}
          {member.facts.length > 0 && (
            <div className="mt-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground/70">{t('admin.assignments.factLabel')}</span>
              {member.facts.slice(0, 2).map((f) => t('admin.assignments.factItem', { label: f.label, count: f.count })).join(' / ')}
            </div>
          )}
        </div>
        <Button size="sm" onClick={onAssign} className="shrink-0">
          {t('admin.assignments.assign')}
        </Button>
      </div>
    </div>
  )
}
