'use client'

import { serializeFieldAudiences } from './field-audiences'
import { applyPointDelta, assessmentPointDelta, DEFAULT_EVALUATION_SKILL_RULES, evaluationApprovals, serializeEvaluationSkillRules, type EvaluationSkillRules } from './evaluation-skills'
import { DEFAULT_ASSIGN_CANDIDATE_RULES, parseAssignCandidateRules, type AssignCandidateRules } from './assign-candidates'
import { migrateAdminSections, sectionsForSave } from './admin-sections'
import { revertTaskChange } from './optimistic'
import { currentTaskId, swapTaskIds } from './temp-ids'
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useSyncExternalStore,
} from 'react'
import { NO_CONTRACT, getContract, subscribeContract } from './contract'
import { clearUnsentTexts, extractUnsavedTexts, guardStoreWrites, hasUserActivation, isReadOnlyContract, keepUnsentTexts, takeUnsentTexts } from './read-only'
import type {
  AdminSection,
  ApprovalRecord,
  ApprovalStep,
  Candidate,
  CareerHistoryEntry,
  Competency,
  CustomFormDef,
  CustomFormSubmission,
  CustomMemberColumn,
  DailyReportEntry,
  Department,
  DepartmentTreeNode,
  DevelopmentPlanEntry,
  EvaluationRecord,
  ExpenseApplication,
  ExpenseCategory,
  LearningContent,
  LearningCourse,
  Member,
  OneOnOneRecord,
  Project,
  ProjectTemplateTask,
  RecurringTaskRule,
  Qualification,
  QuizDefinition,
  RadarAxis,
  Role,
  FormAnswerValue,
  FormFieldDef,
  ScheduleCandidate,
  ScheduleResponseValue,
  SkillLevel,
  SkillLevelThresholds,
  SkillLevelValue,
  SkillPoints,
  SurveyQuestion,
  SurveyResponse,
  Task,
  TaskComment,
  TaskDeliverable,
  TaskForm,
  TaskHistoryEntry,
  TaskRetrospective,
  TaskSchedule,
  TaskSetTemplate,
  TaskSetTemplateItem,
  TaskStatus,
  TrainingProgram,
  TrainingRecord,
  TransferRecord,
  Priority,
  Difficulty,
  TaskImportance,
  TaskInput,
  ParsedTask,
  ProgressEntry,
  NotifyKind,
  NotifySettings,
  NotifyFrequency,
  PermissionOverride,
} from './types'
import { UNCATEGORIZED_DEPARTMENT, isClosedStatus, type TaskVisibility } from './types'
import {
  UNCATEGORIZED_NAME,
  defaultDepartments,
  departmentNameOf as departmentNameOfList,
  newDepartmentId,
  parseDepartmentsSetting,
  type DepartmentDef,
} from './departments'
import {
  DEFAULT_BASE_ROLE_NAME,
  isAdminRoleRef,
  isTopRoleRef,
  newRoleId,
  rolesFromLegacy,
  rolesToLegacySettings,
  sameRole,
  resolveMemberCapabilities,
  roleCapabilities,
  type RoleDef,
} from './roles'
import { normalizeCapabilities, type Capability } from './capabilities'
import {
  approvalStepNeeded,
  currentReviewApprovals,
  doneTransition,
  isFullAdminRole,
  resolveVisibleAdminSections,
  reviewApprovalsNeeded,
  stepApproverIds,
} from './permissions'
import { MEMBERS, PROJECTS, SEED_TASKS, SEED_INPUTS } from './seed'
import {
  colorForId,
  fetchInitialData,
  exchangeIdToken,
  CellTooLongError,
  ConflictError,
  ContractRestrictedError,
  ReloadRequiredError,
  FORBIDDEN_EVENT,
  SESSION_ENDED_EVENT,
  type BackgroundData,
  type InitialData,
  type RemoteSettings,
  initialsForName,
  isDriveConfigured,
  isRemoteConfigured,
  isSettingsConfigured,
  remoteApi,
  toCreatePayload,
  type CreateTaskPayload,
  type WebhookStatus,
} from './remote'
import { selectProjectHealthReports } from './project-health-report'
import { isGoogleCalendarReadEnabled } from './features'
import { computeProjectAutoHealth, daysSince, deadlineLevel, incompletePrerequisites, isLowWorkloadMember, isStaleProgress, isStaleReview, parseMentions, STALE_PROGRESS_DAYS, STALE_REVIEW_DAYS, todayStr } from './utils'
import { commentNotifications, inviteNotifications } from './comment-notifications'
import { filterByBellSettings } from './bell-kinds'
import { DEFAULT_WORKLOAD_RULES, isDefaultWorkloadRules, normalizeWorkloadRules, type WorkloadRules } from './workload-rules'
import { doneTaskCountsOf, levelPointsFor, skillLevelOf, type SkillEvidence, type SkillLevelRules } from './skill-levels'
import { useI18n } from './i18n'
import { cacheTimezone, DEFAULT_TIMEZONE } from './timezone'
import { setCalendarToken } from './google-sheet-sync'
import { ORG_CHANGED_EVENT, ORG_SCOPED_STORAGE_PREFIXES, getActiveOrg, rememberOrgName, setLoginNotice, type LoginNotice } from './org-directory'
import {
  activateSession,
  clearSession,
  getSessionToken,
  googleSignInInitializedThisPage,
  loadCachedLoginConfig,
  loadSession,
  reloadPage,
  saveSession,
} from './session'
import { clearFileCache, primeFiles } from './files'
import {
  EMPTY_HISTORY, NOTIFICATION_HISTORY_KEY, markAllNotificationsRead as markAllReadIn, markNotificationRead as markReadIn,
  mergeNotifications, migrateDismissed, parseNotificationHistory, unreadNotifications, type NotificationHistory, type NotificationRecord,
} from './notification-history'
import { clearTranslateCache } from './translate'

type Mode = 'input' | 'output'
type RemoteStatus = 'idle' | 'loading' | 'ready' | 'error'

// A member auto-certifies a skill after this many completed tasks in the
// same category.
const SKILL_CERT_THRESHOLD = 3

// A 完了 task older than this (by completedDate) is treated as archived —
// hidden from the normal workspace, visible only under the Archive tab.
const ARCHIVE_AFTER_DAYS = 14

// FSIF側で配布する「共通スキル」の固定リスト。団体は自由に追加(addSkillOption)
// できるが、この基本リストは団体側で削除・改名できない前提とする。
// lib/ohsumi/portable-record.ts の実績エクスポート/インポートで、他団体でも
// 通用するスキルかどうかの判定にそのまま使う(このリストに載っているスキル
// のポイントだけを持ち出し・持ち込みの対象にする)
export const DEFAULT_SKILL_OPTIONS = [
  'デザイン', 'Canva', 'PowerPoint', 'ライティング', 'リサーチ', 'SNS', '広報', 'コミュニケーション',
  'イベント運営', 'メール', 'UI/UX', '実装', '企画', '要件定義', 'プロダクト設計', '校閲', 'Claude', 'V0',
]
const DEFAULT_CATEGORY_OPTIONS = [
  '未分類', 'デザイン', '渉外', 'イベント', '広報', 'ライティング', '企画', 'リサーチ', '開発', '物品調達',
]

// 要求分野（デザイン/営業/AI活用など）は要求スキル（Canva/PowerPoint/Claude/V0など）
// の上位グルーピング。メンバーに直接割り当てるのはスキルのみで、分野は
// 「その分野のスキルをどれだけ保有しているか」から自動的に導出される
// （見出し取得の判定に使う割合— see utils.ts の memberAcquiredFields）
const DEFAULT_SKILL_FIELD_OPTIONS = ['デザイン', '営業', 'AI活用']
const DEFAULT_SKILL_FIELD_SKILLS: Record<string, string[]> = {
  デザイン: ['Canva', 'UI/UX'],
  営業: ['コミュニケーション'],
  AI活用: ['Claude', 'V0'],
}
// 数字は仮 — Admin → Tagsから変更可能
const DEFAULT_SKILL_FIELD_THRESHOLD = 0.8


function splitTagsLocal(value: string): string[] {
  return value.split(',').map((s) => s.trim()).filter(Boolean)
}

function isArchived(t: Task): boolean {
  if (t.status !== 'done' || !t.completedDate) return false
  const d = daysSince(t.completedDate)
  return d !== null && d >= ARCHIVE_AFTER_DAYS
}

interface OhsumiState {
  currentUserId: string | null
  // 自分自身の登録メール(カンマ区切り、無ければ''）。他メンバーのメールは
  // Membersの公開CSVから分離済みで、どこからも取得できない(意図的)
  myEmail: string
  tasks: Task[]
  members: Member[]
  projects: Project[]
  inputs: TaskInput[]
  mode: Mode
}

interface OhsumiContextValue extends OhsumiState {
  currentUser: Member | null
  // tasks with pendingApproval and archived tasks stripped out — what the
  // normal workspace (kanban/list/calendar/people/project views) renders
  visibleTasks: Task[]
  // the admin's approval queue
  pendingTasks: Task[]
  // 完了 tasks old enough to be archived — see Archive tab
  archivedTasks: Task[]
  // 稼働の目安(memberWorkloadCapacity)に使うタスク(表示中 + アーカイブ)。どの画面もこれで数える
  workloadTasks: Task[]
  // whether the app is backed by the live spreadsheet (via GAS) or the
  // local mock data — surfaced so the UI can show sync state.
  remoteEnabled: boolean
  // whether image uploads are usable (remote configured; the Drive folder
  // is managed by GAS) — see gas/README.md's upload folder setup
  driveEnabled: boolean
  remoteStatus: RemoteStatus
  remoteError: string | null
  // 保存に失敗したため、画面の変更を元に戻した
  remoteReverted: boolean
  // 機能停止中(読み取り専用)のため、保存を断られた(R1-e)
  remoteRestricted: boolean
  // 機能停止中(読み取り専用)か。作成・編集の関数は、画面を変える前に止まる(lib/ohsumi/read-only.ts)
  readOnly: boolean
  // 「読み取り専用のため、保存できません」の知らせ(送ろうとした文章をコピーできるように持つ)
  // 保存できなかった時の知らせ(送ろうとした文章をコピーできる)。kind: 機能停止中・ログインが切れた・提供停止・画面が古い
  readOnlyNotice: { texts: string[]; at: number; kind?: import('./read-only').UnsavedNoticeKind } | null
  closeReadOnlyNotice: () => void
  // 書きかけ(INPUT の下書き)を残したまま、ログインし直す(ログインの期限が近い時)
  restartLogin: () => void
  // true once every configured remote source (spreadsheet + optional
  // Settings sheet) has resolved or given up — see store.tsx's dataReady
  dataReady: boolean
  // manual re-fetch for the header's 情報更新 button — see refreshAll
  refreshing: boolean
  refreshAll: () => void
  // 読み込み(初期データ・経費・候補者など)が再試行しても失敗した時のメッセージ。
  // 画面に「読み込みに失敗しました。もう一度試す」を出す(書き込みの失敗は remoteError)
  loadError: string | null
  // 「もう一度試す」: 保存したセッションでの再開に失敗していれば再開をやり直し、
  // そうでなければ読み込みをやり直す
  retryLoad: () => void
  skillOptions: string[]
  categoryOptions: string[]
  addSkillOption: (name: string) => void
  removeSkillOption: (name: string) => void
  addCategoryOption: (name: string) => void
  removeCategoryOption: (name: string) => void
  // 役職の一覧(上下関係の順: 一般 → … → 最上位)。判定は roles.ts の関数で行う
  roles: RoleDef[]
  // Settings の roles を使っているか。使っていない間(移行前)は ID = 役職名で、
  // 名前の変更と代表以外の最上位の役職はできない
  rolesFromSetting: boolean
  // 一般の役職の ID
  baseRoleId: string
  // 一般より上の役職の ID(上下関係の順)
  roleLevels: string[]
  // 役職を足す(既定は制限なしの管理者)。最上位でない人は、制限・できる操作を自分の範囲にして足す(admin-tags.tsx)
  addRoleLevel: (name: string, opts?: { restricted?: boolean; capabilities?: Capability[] }) => void
  // 役職を削除する。使っているメンバーは moveToRoleId の役職に移す
  removeRoleLevel: (roleId: string, moveToRoleId?: string) => void
  reorderRoleLevel: (roleId: string, direction: 'up' | 'down') => void
  renameRole: (roleId: string, name: string) => void
  setRoleTier: (roleId: string, tier: 'top' | 'admin') => void
  // 制限付きの管理者の役職の ID — それ以外の管理者は全権管理者
  restrictedRoles: string[]
  toggleRestrictedRole: (roleId: string) => void
  // 制限付きの管理者が見られる管理画面のセクション(役職の ID → セクション)
  rolePermissions: Record<string, AdminSection[]>
  setRolePermissions: (roleId: string, sections: AdminSection[]) => void
  // 役職のできる操作(capabilities.ts。書いていなければ既定)。変えられるのは最上位の役職の人だけ
  roleCapabilitiesOf: (roleId: string) => Capability[]
  setRoleCapabilities: (roleId: string, capabilities: Capability[]) => void
  // ログインした人のできる操作。GAS が起動時のデータで渡した一覧(画面だけで動く時は同じ計算)。
  // 「代表だけ」「全権管理者だけ」だった操作の部品は、これだけを見て出す
  capabilities: Capability[]
  can: (capability: Capability) => boolean
  // 団体のスプレッドシート・Apps Script の編集画面の URL(最上位の役職の人だけ。古い GAS では null)
  adminLinks: import('./remote').OrgAdminLinks | null
  // コメント・1on1 などの記録の持ち方(古い GAS では null)
  recordRows: import('./remote').RecordRowsState | null
  // 役職の判定(ID・名前のどちらでも)
  isAdminRef: (ref: string | null | undefined) => boolean
  isTopRef: (ref: string | null | undefined) => boolean
  // 部門の一覧(アーカイブした部門も含む。並び順は表示順)
  departments: DepartmentDef[]
  // 新しいタスクで選べる部門の ID(アーカイブしていないもの)。未分類は含まない
  activeDepartmentIds: string[]
  // 絞り込みなどで使う部門の ID(アーカイブした部門も含む)。未分類は含まない
  allDepartmentIds: string[]
  // 部門の選択肢(ID。最後が未分類の空)。current を渡すと、それがアーカイブした部門でも含める。
  // all を true にすると、アーカイブした部門もすべて含める(絞り込み用)
  departmentOptions: (current?: string, all?: boolean) => string[]
  // 団体での部門名(翻訳しない。部署ツリーとの照合・カレンダーの説明文など)
  departmentNameOf: (ref: string | null | undefined) => string
  addDepartment: (name: string) => void
  // 名前の変更は内部コードへの移行の後だけ(移行前はタスクの部門を部門名で持つため)
  renameDepartment: (id: string, name: string) => void
  reorderDepartment: (id: string, direction: 'up' | 'down') => void
  // 削除する。使われていればアーカイブになる(GAS の deleteDepartment)
  removeDepartment: (id: string) => void
  restoreDepartment: (id: string) => void
  // ある部門のタスクを別の部門(空は未分類)へ移す
  moveDepartmentTasks: (fromId: string, toId: string) => void
  // 内部コードへの移行の後か(役職の設定 roles がある。部門の名前の変更などに使う)
  afterMigration: boolean
  // admin-screen sections currentUser's role is allowed to see
  visibleAdminSections: AdminSection[]
  projectTemplates: Record<string, ProjectTemplateTask[]>
  projectTypes: string[]
  setProjectTemplateTasks: (type: string, tasks: ProjectTemplateTask[]) => void
  removeProjectType: (type: string) => void
  taskSetTemplates: TaskSetTemplate[]
  addTaskSetTemplate: (name: string, description: string) => void
  updateTaskSetTemplateItems: (templateId: string, items: TaskSetTemplateItem[]) => void
  removeTaskSetTemplate: (templateId: string) => void
  applyTaskSetTemplate: (templateId: string, projectId: string) => void
  importTasksFromProject: (sourceProjectId: string, targetProjectId: string, taskIds: string[]) => void
  recurringRules: RecurringTaskRule[]
  // item 17: ポジション要件 — 役職の ID -> required skills
  jobRequirements: Record<string, string[]>
  setJobRequirements: (roleId: string, skills: string[]) => void
  // 要求分野 — a field (デザイン/営業/AI活用...) groups several 要求スキル;
  // members are only ever assigned individual skills, and a field counts as
  // "acquired" once skillFieldThreshold's share of its skills is held
  // (see utils.ts's memberAcquiredFields)
  skillFieldOptions: string[]
  addSkillFieldOption: (name: string) => void
  removeSkillFieldOption: (name: string) => void
  skillFieldSkills: Record<string, string[]>
  setSkillFieldSkills: (field: string, skills: string[]) => void
  skillFieldThreshold: number
  setSkillFieldThreshold: (threshold: number) => void
  departmentTreeConfig: DepartmentTreeNode[]
  updateDepartmentTreeConfig: (nodes: DepartmentTreeNode[]) => void
  orgNotificationEmails: string[]
  addOrgNotificationEmail: (email: string) => void
  removeOrgNotificationEmail: (email: string) => void
  surveyInvitedIds: string[]
  updateSurveyInvitedIds: (ids: string[]) => void
  orgName: string
  // 個人を特定しない集計値を FSIF に送っているか(画面の下に出す)
  metricsSharingNotice: boolean
  setOrgName: (name: string) => void
  orgLogoUrl: string
  setOrgLogoUrl: (url: string) => void
  themeColor: string
  setThemeColor: (color: string) => void
  // 保存だけでなく実際にテストメッセージを送って接続確認する
  // (「保存しました」表示だけでは本当に届くかは分からないため)
  setDiscordWebhookUrl: (url: string) => Promise<{ ok: boolean; error?: string }>
  addRecurringRule: (rule: Omit<RecurringTaskRule, 'id' | 'active' | 'lastGeneratedDate'>) => void
  removeRecurringRule: (ruleId: string) => void
  toggleRecurringRule: (ruleId: string) => void
  updateRecurringRule: (
    ruleId: string,
    fields: Omit<RecurringTaskRule, 'id' | 'active' | 'lastGeneratedDate'>,
  ) => void
  needsOnboarding: boolean
  completeOnboarding: (will: string[]) => void
  skipOnboarding: () => void
  skillCertifiedEvent: { memberName: string; skill: string } | null
  clearSkillCertifiedEvent: () => void
  markMentionSeen: (commentId: string) => void
  // 通知を既読にする(「未読」から外し、履歴に残す。lib/ohsumi/notification-history.ts)
  markNotificationRead: (notificationId: string) => void
  markAllNotificationsRead: () => void
  setSlackWebhookUrl: (url: string) => Promise<{ ok: boolean; error?: string }>
  // Discord / Slack の連携状態(null = 未取得、または取得する権限が無い)
  webhookStatus: WebhookStatus | null
  refreshWebhookStatus: () => Promise<void>
  // 保存済みの Webhook にテストメッセージを送る(結果・日時は GAS 側に保存される)
  testWebhook: (kind: 'discord' | 'slack') => Promise<{ ok: boolean; error?: string }>
  toggleMemberInactive: (memberId: string) => void
  updateMemberDepartmentPaths: (memberId: string, departmentPaths: string[]) => void
  updateAbsentDates: (memberId: string, dates: string[]) => void
  // item 20: 1on1ワークシート質問項目
  oneOnOneQuestions: string[]
  setOneOnOneQuestions: (questions: string[]) => void
  login: (userId: string) => void
  logout: () => void
  // ログイン画面から呼ばれる: Google の IDトークンをセッショントークンに
  // 交換し、初期データを読み込む。未登録のアカウントなら notRegistered と本人のメール
  signInWithGoogle: (
    idToken: string,
    nonceSecret: string,
    remember: boolean,
    orgId: string,
    // 初期設定コード(最初の代表が団体に入る時だけ)
    setupCode?: string,
  ) => Promise<{ status: 'ok' | 'notRegistered'; email?: string; orgName?: string }>
  // 保存したセッションで自動的にログインし直している途中(読み込み中の画面を出す)
  sessionResuming: boolean
  // 全端末でログアウト(自分)。この端末もログアウトする
  revokeAllMySessions: () => Promise<void>
  // 全端末でログアウト(代表・全権管理者が他のメンバーに対して)
  revokeMemberSessions: (memberId: string) => Promise<void>
  setMode: (m: Mode) => void
  // Register approved parsed tasks as a single natural-language input.
  addTasksFromInput: (text: string, parsed: ParsedTask[], kind?: 'text' | 'form') => void
  // 実際に入った状態を返す(担当者が「完了」を選ぶと確認待ち。doneTransition)。変えられなかった時は null
  updateTaskStatus: (id: string, status: TaskStatus) => TaskStatus | null
  updatePriority: (id: string, priority: Priority) => void
  updateDifficulty: (id: string, difficulty: Difficulty) => void
  updateTaskDetails: (
    id: string,
    details: {
      name: string
      description: string
      projectId: string
      department: Department
      category: string
      skills: string[]
      difficulty: Difficulty
      priority: Priority
      visibility: TaskVisibility
      importance: TaskImportance
      requiredSkillLevels?: Partial<Record<string, SkillLevelValue>>
    },
  ) => void
  updateProgress: (id: string, text: string) => void
  updateProgressPercent: (id: string, percent: number) => void
  assignTask: (id: string, memberIds: string[]) => void
  applyToOpenBid: (taskId: string) => void
  withdrawOpenBidApplication: (taskId: string) => void
  updateWill: (memberId: string, will: string[]) => void
  updateJudgment: (memberId: string, judgment: string[]) => void
  approveTask: (id: string) => void
  // ゴミ箱に入れる(30日後に GAS が完全に消す)
  removeTask: (id: string) => void
  // ゴミ箱のタスク(代表・全権管理者だけに届く)。元に戻す・すぐに完全に消す
  trashedTasks: Task[]
  restoreTask: (id: string) => void
  purgeTask: (id: string) => void
  rejectTask: (id: string, reason?: string) => void
  addProject: (name: string, description: string, type?: string, parentId?: string) => void
  updateProjectParent: (projectId: string, parentId: string | null) => void
  removeProject: (projectId: string) => void
  updateProjectMembers: (projectId: string, memberIds: string[]) => void
  updateProjectOwner: (projectId: string, ownerId: string | null) => void
  updateProjectDetails: (
    projectId: string,
    fields: { name: string; description: string; type?: string; goal?: string; startDate?: string | null; endDate?: string | null },
  ) => void
  activeProjects: Project[]
  setProjectArchived: (projectId: string, archived: boolean) => void
  setProjectOrder: (orderedIds: string[]) => void
  updateProjectHealth: (projectId: string, override: import('./types').ProjectHealthLevel | null) => void
  addMember: (name: string, email: string, affiliation: string, role: string, sendInvite?: boolean) => Promise<import('./remote').MemberInviteResult | undefined>
  removeMember: (memberId: string) => void
  updateNotify: (memberId: string, notify: boolean) => void
  updateNotifySettings: (memberId: string, settings: NotifySettings) => void
  updateEmail: (memberId: string, email: string) => void
  updateMemberProjects: (memberId: string, projectIds: string[]) => void
  // true when currentUser holds the highest-ranked role level (unscoped
  // admin access); false for a lower admin level, scoped to projectIds
  isFullAdmin: boolean
  // Dashboard/Approvals/Assignments/Projects data, filtered to the current
  // user's own projectIds when they're a scoped (non-full) admin
  adminProjects: Project[]
  adminTasks: Task[]
  adminPendingTasks: Task[]
  updateRole: (memberId: string, role: Role) => void
  updateReportsTo: (memberId: string, reportsToId: string | null) => void
  updatePermissionOverrides: (memberId: string, overrides: PermissionOverride[]) => void
  // スキルポイント・検定・レーダーチャート
  skillLevelThresholds: SkillLevelThresholds
  updateSkillLevelThresholds: (thresholds: SkillLevelThresholds) => void
  // スキルのレベルの決め方(Settings の skill_level_rules。代表・全権管理者が設定の画面で変える)
  skillLevelRules: SkillLevelRules
  updateSkillLevelRules: (rules: SkillLevelRules) => void
  // 稼働の目安の決め方(Settings の workload_rules)。書いていなければ既定
  workloadRules: WorkloadRules
  updateWorkloadRules: (rules: WorkloadRules) => void
  // 担当の候補の決め方(Settings の assign_candidate_rules)。書いていなければ既定(メンターはレベル3以上)
  assignCandidateRules: AssignCandidateRules
  updateAssignCandidateRules: (rules: AssignCandidateRules) => void
  // 項目ごとの公開範囲(Settings の member_field_visibility。lib/ohsumi/field-audiences.ts)と、GAS が対応しているか(v1.2〜)
  memberFieldVisibility: import('./field-audiences').FieldAudienceSetting
  updateMemberFieldVisibility: (setting: import('./field-audiences').FieldAudienceSetting) => void
  fieldAudiencesSupported: boolean
  // 評価に付けるスキルの見立ての上限(Settings の evaluation_skill_rules)と、それを変える操作(団体のルールを持つ人)
  evaluationSkillRules: EvaluationSkillRules
  updateEvaluationSkillRules: (rules: EvaluationSkillRules) => void
  // 評価にスキルの見立てを付けられる GAS か(v1.2〜)
  evaluationSkillsSupported: boolean
  quizDefinitions: QuizDefinition[]
  radarAxes: RadarAxis[]
  awardSkillPoints: (taskId: string, memberId: string, points: SkillPoints) => void
  // 他団体での実績(共通スキルのポイント・資格)の持ち込み。本人が自分の
  // ページから実行する想定(lib/ohsumi/portable-record.tsのエクスポート/
  // インポートとセットで使う) — awardSkillPointsと違いタスクには紐付かない
  importPortableRecord: (
    memberId: string,
    skillPoints: SkillPoints,
    qualifications: Qualification[],
  ) => void
  updateQuizDefinitions: (quizzes: QuizDefinition[]) => void
  updateRadarAxes: (axes: RadarAxis[]) => void
  // LRN-001: 学習コンテンツ
  learningContents: LearningContent[]
  updateLearningContents: (contents: LearningContent[]) => void
  // LRN-002: 学習コース
  learningCourses: LearningCourse[]
  updateLearningCourses: (courses: LearningCourse[]) => void
  // LRN-006: 研修プログラム
  trainingPrograms: TrainingProgram[]
  updateTrainingPrograms: (programs: TrainingProgram[]) => void
  // FRM-006: アンケート設問（未設定なら固定6問にフォールバック）
  surveyQuestions: SurveyQuestion[]
  updateSurveyQuestions: (questions: SurveyQuestion[]) => void
  submitQuizResult: (quizId: string, memberId: string, answers: number[]) => Promise<{ passed: boolean; score: number }>
  // 人材DBのカスタム列（団体ごとに追加可能）
  customMemberColumns: import('./types').CustomMemberColumn[]
  updateCustomMemberColumns: (columns: import('./types').CustomMemberColumn[]) => void
  updateCustomField: (memberId: string, key: string, value: string) => void
  updateMentor: (memberId: string, mentorId: string | null) => void
  // ---- タレントマネジメント ----
  updateSearchProfile: (
    memberId: string,
    profile: {
      hasManagementExperience: boolean
      desiredAreas: string[]
      desiredSkills: string[]
    },
  ) => void
  updateCareerHistory: (memberId: string, entries: CareerHistoryEntry[]) => void
  updateQualifications: (memberId: string, entries: Qualification[]) => void
  updateEvaluationHistory: (memberId: string, entries: EvaluationRecord[]) => void
  updateTransferHistory: (memberId: string, entries: TransferRecord[]) => void
  updateSkillLevels: (memberId: string, levels: SkillLevel[]) => void
  updateCompetencies: (memberId: string, competencies: Competency[]) => void
  updateCareerGoals: (
    memberId: string,
    goals: { careerAspiration: string; desiredFutureRole: string; careerPlan: string },
  ) => void
  updateTrainingHistory: (memberId: string, entries: TrainingRecord[]) => void
  notifyTrainingRequest: (memberId: string, trainingId: string) => void
  triggerOverdueReminders: () => Promise<void>
  notifyTrainingDecision: (memberId: string, trainingId: string) => void
  updateDevelopmentPlan: (memberId: string, entries: DevelopmentPlanEntry[]) => void
  updateOneOnOnes: (memberId: string, entries: OneOnOneRecord[]) => void
  updateDisplayName: (memberId: string, displayName: string) => void
  updateJoinedAt: (memberId: string, joinedAt: string | null) => void
  setMemberTimezone: (memberId: string, timezone: string) => void
  setMemberLocale: (memberId: string, locale: string) => void
  toggleUnavailableDate: (memberId: string, date: string) => void
  updateAvailableHours: (memberId: string, hours: { start: string; end: string } | null) => void
  updateSchedule: (id: string, startDate: string | null, deadline: string | null) => void
  updateDependsOn: (id: string, dependsOnIds: string[]) => void
  updateReviewer: (id: string, reviewerId: string | null) => void
  setBlocker: (id: string, note: string | null) => void
  setHoldReason: (id: string, note: string | null) => void
  // タスクを「不要」にする(理由は必須。作成者・確認者・プロジェクトの責任者・全権管理者だけ。gas/src/45-task-unneeded.gs)
  markTaskUnneeded: (id: string, reason: string) => void
  // ナレッジのページをつなぐ(見られないページのリンクは GAS が残す。答えの並びで置き換える)
  setTaskWikiPages: (taskId: string, pageIds: string[]) => void
  // スキルの引き継ぎの結果(GAS が計算し直した点数・レベル・資格・引き継いだ分)を、画面のメンバーに入れる
  applySkillTransferState: (memberId: string, state: import('./remote').SkillTransferMemberState) => void
  setProjectWikiPages: (projectId: string, pageIds: string[]) => void
  updateEstimatedHours: (id: string, hours: number | null) => void
  updateActualHours: (id: string, hours: number | null) => void
  updateRetrospective: (id: string, retrospective: TaskRetrospective | null) => void
  setTaskSchedule: (id: string, candidates: ScheduleCandidate[], invitedIds: string[]) => void
  createScheduleTask: (
    projectId: string,
    name: string,
    candidates: ScheduleCandidate[],
    invitedIds: string[],
  ) => void
  respondToSchedule: (id: string, memberId: string, responses: Record<string, ScheduleResponseValue>) => void
  setTaskForm: (id: string, fields: FormFieldDef[], invitedIds: string[]) => void
  createFormTask: (
    projectId: string,
    name: string,
    fields: FormFieldDef[],
    invitedIds: string[],
  ) => void
  respondToForm: (id: string, memberId: string, responses: Record<string, FormAnswerValue>) => void
  addDeliverable: (id: string, label: string, url: string) => void
  removeDeliverable: (id: string, deliverableId: string) => void
  // replyToId: 返信の時の元のコメント
  addComment: (id: string, text: string, replyToId?: string) => void
  removeComment: (id: string, commentId: string) => void
  updateAvatar: (memberId: string, avatarColor: string, initials: string) => void
  uploadAvatarImage: (memberId: string, dataUrl: string, filename: string) => Promise<void>
  uploadOrgLogo: (dataUrl: string, filename: string) => Promise<void>
  // 今の通知のうち、まだ読んでいないもの(ベルの数・「未読」の一覧)
  notifications: import('./types').NotificationItem[]
  // 通知の履歴(新しい順。既読・対応済みを含む。「すべて(履歴)」の一覧)
  notificationHistory: NotificationRecord[]
  getMember: (id: string | null) => Member | undefined
  getProject: (id: string) => Project | undefined
  getInput: (id: string | undefined) => TaskInput | undefined
  // union of explicitly-assigned members (Project.memberIds) and whoever's
  // actually assigned to one of the project's tasks — the same "who's on
  // this project" definition admin-projects.tsx uses, so the workspace
  // (project-view/project-detail) shows the same assignments as Admin does
  getProjectMembers: (projectId: string) => Member[]
  // ---- Phase 5: 経費申請・カスタムフォーム --------------------------------
  expenseCategories: import('./types').ExpenseCategory[]
  expenseApplications: import('./types').ExpenseApplication[]
  customFormDefs: import('./types').CustomFormDef[]
  customFormSubmissions: import('./types').CustomFormSubmission[]
  updateExpenseCategories: (categories: import('./types').ExpenseCategory[]) => void
  submitExpenseApplication: (
    application: Omit<import('./types').ExpenseApplication, 'id' | 'approvals' | 'currentStepIndex' | 'status' | 'createdAt'>,
  ) => void
  approveExpenseStep: (applicationId: string, stepId: string, comment?: string) => void
  rejectExpense: (applicationId: string, reason: string) => void
  withdrawExpense: (applicationId: string) => void
  // EXP-008: 差し戻し(修正して再提出できる却下)と、その再提出
  returnExpense: (applicationId: string, reason: string) => void
  resubmitExpense: (
    applicationId: string,
    fields: {
      amount: number
      categoryId: string
      receiptUrl?: string
      justification?: string
      purpose?: string
      customFieldAnswers?: Record<string, string>
    },
  ) => void
  // EXP-003: 経費領収書のDriveアップロード
  uploadExpenseReceipt: (dataUrl: string, filename: string) => Promise<string>
  // FRM-007: アンケート設問画像のDriveアップロード
  uploadSurveyImage: (dataUrl: string, filename: string) => Promise<string>
  // ナレッジの管理(提案の承認・却下・ページを消す。capability: knowledge)
  decideWikiProposal: (proposalId: string, approve: boolean, reason: string) => Promise<{ approved: boolean; pageId?: string }>
  deleteWikiPage: (pageId: string) => Promise<void>
  updateCustomFormDefs: (forms: import('./types').CustomFormDef[]) => void
  submitCustomForm: (
    formId: string,
    answers: Record<string, string | number>,
  ) => void
  approveFormStep: (submissionId: string, stepId: string, comment?: string) => void
  rejectFormSubmission: (submissionId: string, reason: string) => void
  // REP-004/REP-005: 日報・週報
  submitDailyReport: (report: DailyReportEntry) => void
  fetchDailyReports: () => Promise<DailyReportEntry[]>
  // タスク確認ターゲット更新
  updateReviewers: (id: string, reviewerIds: string[], requiredApprovals?: number | 'all') => void
  approveTaskReview: (taskId: string, comment?: string) => void
  // Phase 6: スキル一括更新
  bulkUpdateSkills: (updates: { memberId: string; skill: string; level: number }[]) => void
  // ---- 採用支援（候補者） --------------------------------------------------
  candidates: import('./types').Candidate[]
  addCandidate: (candidate: Omit<import('./types').Candidate, 'id' | 'status' | 'createdAt' | 'updatedAt'>) => void
  updateCandidate: (
    candidateId: string,
    fields: Partial<Pick<import('./types').Candidate, 'name' | 'email' | 'phone' | 'resumeText' | 'interviewNotes' | 'status'>>,
  ) => void
  removeCandidate: (candidateId: string) => void
  convertCandidateToMember: (candidateId: string, role?: string, sendInvite?: boolean) => Promise<import('./remote').MemberInviteResult | undefined>
  // ---- アンケート（item 22/30） -------------------------------------------
  surveyResponses: import('./types').SurveyResponse[]
  submitSurveyResponse: (answers: Record<string, number | string>) => void
  // ---- 学歴情報 --------------------------------------------------------
  updateEducationInfo: (
    memberId: string,
    info: { university: string; faculty: string; departmentName: string; gradeYear: string },
  ) => void
}

const OhsumiContext = createContext<OhsumiContextValue | null>(null)

const STORAGE_KEY = 'ohsumi-state-v2'
const TAGS_STORAGE_KEY = 'ohsumi-tag-options'
// 部門の一覧 — Settings の departments のローカルフォールバック
const DEPARTMENTS_STORAGE_KEY = 'ohsumi-departments'
const ONBOARDED_STORAGE_KEY = 'ohsumi-onboarded-ids'
const TEMPLATES_STORAGE_KEY = 'ohsumi-project-templates'
const ROLE_PERMS_STORAGE_KEY = 'ohsumi-role-permissions'
const TASK_SET_TEMPLATES_STORAGE_KEY = 'ohsumi-task-set-templates'
const RECURRING_RULES_STORAGE_KEY = 'ohsumi-recurring-rules'
// item 17: ポジション要件 — localStorage fallback for when the optional
// Settings sheet isn't configured, same as the other option pools below
const JOB_REQUIREMENTS_STORAGE_KEY = 'ohsumi-job-requirements'
// 要求分野 — the field name pool lives alongside skill/category in
// TAGS_STORAGE_KEY; the field->skills mapping and threshold get their own
// keys, same pattern as jobRequirements
const SKILL_FIELD_SKILLS_STORAGE_KEY = 'ohsumi-skill-field-skills'
const SKILL_FIELD_THRESHOLD_STORAGE_KEY = 'ohsumi-skill-field-threshold'
// 団体メール — org_notification_emails のローカルフォールバック
const ORG_NOTIFICATION_EMAILS_STORAGE_KEY = 'ohsumi-org-notification-emails'
// アンケート回答対象者の限定 — survey_invited_ids のローカルフォールバック（空=全員可）
const SURVEY_INVITED_IDS_STORAGE_KEY = 'ohsumi-survey-invited-ids'
// プロジェクトの表示順 — project_order のローカルフォールバック
const PROJECT_ORDER_STORAGE_KEY = 'ohsumi-project-order'
// 制限付きロール — restricted_roles のローカルフォールバック
const RESTRICTED_ROLES_STORAGE_KEY = 'ohsumi-restricted-roles'
// メンション通知の既読管理 — 端末ローカルのみ（サーバーには保存しない）。
// currentUserId -> 既読にしたコメントID配列、で複数メンバーを同一端末で
// 切り替えて使う場合にも既読状態が混ざらないようにする
const SEEN_MENTIONS_STORAGE_KEY = 'ohsumi-seen-mention-ids'
// 以前の「消す」の記録(この端末)。通知の履歴に移した後は消す
const DISMISSED_NOTIFICATIONS_STORAGE_KEY = 'ohsumi-dismissed-notifications'
// GAS に繋いでいない時(デモ)の通知の履歴。userId -> 履歴
const NOTIFICATION_HISTORY_STORAGE_KEY = 'ohsumi-notification-history'
const ORG_NAME_STORAGE_KEY = 'ohsumi-org-name'
const ORG_LOGO_URL_STORAGE_KEY = 'ohsumi-org-logo-url'
const THEME_COLOR_STORAGE_KEY = 'ohsumi-theme-color'

// ログアウト時: 共用PCで次の人に見られないよう、利用者ごとの内容が残る
// ブラウザ保存データを消す(表示言語・テーマ、初期タスク付与済み/オンボー
// ディング済みの記録などは残す)
// INPUT の書きかけ(components/ohsumi/input/input-screen.tsx)
const INPUT_DRAFT_PREFIX = 'ohsumi-input-draft-'
// 作業時間の計測(components/ohsumi/output/task-detail-drawer.tsx)。書きかけと同じく、ログインし直す時は残す
const TIMER_PREFIX = 'ohsumi-timer-'
const PER_USER_STORAGE_PREFIXES = [
  // 以前の「〇〇さんとして続行」に表示していた名前(残っているブラウザから消す)
  'ohsumi-last-user-name',
  // 団体ごと・人ごとの保存(書きかけ・計測・表示の設定・個人のシート。org-directory.ts)
  ...ORG_SCOPED_STORAGE_PREFIXES,
  'ohsumi-daily-reports',
  'ohsumi-avatar-url-',
  'ohsumi-org-notification-emails',
]
// keepDrafts: 書きかけ(INPUT の下書き)は残す(ログインが切れた・ログインし直す時)
function clearPerUserBrowserData(keepDrafts = false) {
  try {
    const keys: string[] = []
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (!key || (keepDrafts && (key.startsWith(INPUT_DRAFT_PREFIX) || key.startsWith(TIMER_PREFIX)))) continue
      if (PER_USER_STORAGE_PREFIXES.some((p) => key.startsWith(p))) keys.push(key)
    }
    keys.forEach((k) => window.localStorage.removeItem(k))
  } catch {
    /* ignore */
  }
}

function loadState(): Partial<OhsumiState> | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Partial<OhsumiState>) : null
  } catch {
    return null
  }
}

function loadTagOptions(): {
  skills: string[]
  categories: string[]
  roleLevels?: string[]
  skillFieldOptions?: string[]
} | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(TAGS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function loadOnboardedIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(ONBOARDED_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadSeenMentionIds(): Record<string, string[]> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SEEN_MENTIONS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadProjectTemplates(): Record<string, ProjectTemplateTask[]> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadRolePermissions(): Record<string, AdminSection[]> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(ROLE_PERMS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadRestrictedRoles(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(RESTRICTED_ROLES_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadTaskSetTemplates(): TaskSetTemplate[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(TASK_SET_TEMPLATES_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadRecurringRules(): RecurringTaskRule[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(RECURRING_RULES_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadJobRequirements(): Record<string, string[]> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(JOB_REQUIREMENTS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadSkillFieldSkills(): Record<string, string[]> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SKILL_FIELD_SKILLS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function loadSkillFieldThreshold(): number | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(SKILL_FIELD_THRESHOLD_STORAGE_KEY)
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

function loadOrgNotificationEmails(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(ORG_NOTIFICATION_EMAILS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadSurveyInvitedIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(SURVEY_INVITED_IDS_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function loadProjectOrder(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(PROJECT_ORDER_STORAGE_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

// order に載っているIDを先にその順序で、載っていないものは元の並びのまま
// 末尾に追加する（新規プロジェクトが並び替え未設定でも自然に一覧に出るように）
function sortByOrder<T extends { id: string }>(list: T[], order: string[]): T[] {
  if (order.length === 0) return list
  const byId = new Map(list.map((item) => [item.id, item]))
  const ordered: T[] = []
  order.forEach((id) => {
    const item = byId.get(id)
    if (item) {
      ordered.push(item)
      byId.delete(id)
    }
  })
  return [...ordered, ...byId.values()]
}

function uniq(list: string[]): string[] {
  return Array.from(new Set(list.map((s) => s.trim()).filter(Boolean)))
}

export function OhsumiProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n()
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  // when a remote spreadsheet is configured, the local seed data is never
  // actually correct (wrong ids, wrong org) — starting from it anyway just
  // means every reload briefly shows the wrong members/tasks/projects (and
  // can resolve currentUserId, a real remote id, to nobody) until the fetch
  // below replaces it. Start empty instead and let the loading gates in
  // ohsumi-app.tsx / admin-screen.tsx cover the wait.
  const [tasks, setTasks] = useState<Task[]>(isRemoteConfigured ? [] : SEED_TASKS)
  // ゴミ箱のタスク(tasks には入れない。画面の一覧・検索・集計・通知から外すため)
  const [trashedTasks, setTrashedTasks] = useState<Task[]>([])
  // GAS書き込み直後は公開CSV(fetchRemoteData)側の反映に数分ラグがあるため
  // (下のavatarUrlフォールバックと同種の問題)、承認/却下した直後に情報更新
  // すると古いCSVスナップショットでtasksが丸ごと上書きされ、「承認したのに
  // 一覧に残り続ける／却下したのに復活する」ように見えてしまう。このセッ
  // ション内で承認・却下したタスクIDを覚えておき、以後の再取得でも結果を
  // 上書きされないようにする
  const locallyApprovedTaskIdsRef = useRef<Set<string>>(new Set())
  const locallyRejectedTaskIdsRef = useRef<Set<string>>(new Set())
  const applyLocalApprovalOverrides = useCallback((remoteTasks: Task[]) => {
    if (
      locallyApprovedTaskIdsRef.current.size === 0 &&
      locallyRejectedTaskIdsRef.current.size === 0
    ) {
      return remoteTasks
    }
    return remoteTasks
      .filter((t) => !locallyRejectedTaskIdsRef.current.has(t.id))
      .map((t) =>
        t.pendingApproval && locallyApprovedTaskIdsRef.current.has(t.id)
          ? { ...t, pendingApproval: false }
          : t,
      )
  }, [])
  const [members, setMembers] = useState<Member[]>(isRemoteConfigured ? [] : MEMBERS)
  const [projects, setProjects] = useState<Project[]>(isRemoteConfigured ? [] : PROJECTS)
  // 自分自身の登録メール(カンマ区切り)。セキュリティ対応でMembers(公開CSV)
  // からemailを分離したため、members[].emailはもう誰にも入っていない —
  // 自分の分だけこれで別管理する(下のuseEffectで認証済みGAS経由で取得)
  const [myEmail, setMyEmail] = useState<string>('')
  const [inputs, setInputs] = useState<TaskInput[]>(SEED_INPUTS)
  const [mode, setModeState] = useState<Mode>('output')
  const [hydrated, setHydrated] = useState(false)
  const [remoteStatus, setRemoteStatus] = useState<RemoteStatus>('idle')
  const [remoteError, setRemoteError] = useState<string | null>(null)
  // 保存に失敗したため、画面の変更を元に戻した(次の保存が成功したら消す)
  const [remoteReverted, setRemoteReverted] = useState(false)
  const [remoteRestricted, setRemoteRestricted] = useState(false)
  const [readOnlyNotice, setReadOnlyNotice] = useState<{ texts: string[]; at: number; kind?: import('./read-only').UnsavedNoticeKind } | null>(null)
  const closeReadOnlyNotice = useCallback(() => {
    setReadOnlyNotice(null)
    clearUnsentTexts()
  }, [])
  // ログインが切れた・提供停止で読み込み直す前に残した文章を、読み込み直した画面で出す
  useEffect(() => {
    const kept = takeUnsentTexts()
    if (kept) setReadOnlyNotice({ texts: kept.texts, at: Date.now(), kind: kept.kind })
  }, [])
  const contract = useSyncExternalStore(subscribeContract, getContract, () => NO_CONTRACT)
  const readOnly = isReadOnlyContract(contract)
  const [loadError, setLoadError] = useState<string | null>(null)
  // mirrors remoteStatus but for the separate, optional Settings-sheet
  // fetch (role levels/permissions/pools) — true immediately when that
  // sheet isn't configured, so dataReady below doesn't wait on it forever
  const [settingsReady, setSettingsReady] = useState(!isSettingsConfigured)
  const [skillOptions, setSkillOptions] = useState<string[]>(DEFAULT_SKILL_OPTIONS)
  const [categoryOptions, setCategoryOptions] = useState<string[]>(DEFAULT_CATEGORY_OPTIONS)
  // 役職の一覧(Settings の roles、無ければ今までの設定から組み立てたもの)
  const [storedRoles, setStoredRoles] = useState<RoleDef[]>(() => rolesFromLegacy({}))
  const [rolesFromSetting, setRolesFromSetting] = useState(false)
  // 画面で使う役職の一覧。メンバーの役職が一覧に無い時(書き間違いなど)は、GAS と同じく一般として扱う
  // (以前は一覧に足して管理者扱いにしていたが、権限が広がりすぎるのでやめた)
  const roles = storedRoles
  const baseRoleId = useMemo(() => roles.find((r) => r.tier === 'base')?.id ?? DEFAULT_BASE_ROLE_NAME, [roles])
  const roleLevels = useMemo(() => roles.filter((r) => r.tier !== 'base').map((r) => r.id), [roles])
  const restrictedRoles = useMemo(() => roles.filter((r) => r.tier === 'admin' && r.restricted).map((r) => r.id), [roles])
  const rolePermissions = useMemo(
    // 以前のタブのキーで保存されていても、今のタブに読み替える(lib/ohsumi/admin-sections.ts)
    () => Object.fromEntries(roles.filter((r) => r.sections).map((r) => [r.id, migrateAdminSections(r.sections as string[])])),
    [roles],
  )
  const jobRequirements = useMemo(
    () => Object.fromEntries(roles.filter((r) => r.requiredSkills).map((r) => [r.id, r.requiredSkills as string[]])),
    [roles],
  )
  const isAdminRef = useCallback((ref: string | null | undefined) => isAdminRoleRef(roles, ref), [roles])
  const [departments, setDepartments] = useState<DepartmentDef[]>(defaultDepartments)
  const activeDepartmentIds = useMemo(() => departments.filter((d) => !d.archived).map((d) => d.id), [departments])
  const allDepartmentIds = useMemo(() => departments.map((d) => d.id), [departments])
  const departmentNameOf = useCallback((ref: string | null | undefined) => departmentNameOfList(departments, ref), [departments])
  const departmentOptions = useCallback(
    (current?: string, all?: boolean) => {
      const ids = departments.filter((d) => all || !d.archived || d.id === current).map((d) => d.id)
      if (current && !ids.includes(current)) ids.push(current)
      return [...ids, UNCATEGORIZED_DEPARTMENT]
    },
    [departments],
  )
  const isTopRef = useCallback((ref: string | null | undefined) => isTopRoleRef(roles, ref), [roles])
  const [projectTemplates, setProjectTemplates] = useState<Record<string, ProjectTemplateTask[]>>({})
  const [taskSetTemplates, setTaskSetTemplates] = useState<TaskSetTemplate[]>([])
  const [recurringRules, setRecurringRules] = useState<RecurringTaskRule[]>([])
  // 要求分野: field name pool + field -> constituent skills + acquisition threshold
  const [skillFieldOptions, setSkillFieldOptions] = useState<string[]>(DEFAULT_SKILL_FIELD_OPTIONS)
  const [skillFieldSkills, setSkillFieldSkillsState] =
    useState<Record<string, string[]>>(DEFAULT_SKILL_FIELD_SKILLS)
  const [skillFieldThreshold, setSkillFieldThresholdState] = useState<number>(
    DEFAULT_SKILL_FIELD_THRESHOLD,
  )
  // ORG-002: 部署ツリー構成。空配列(=未設定)ならMembers.departmentPathsから
  // 動的導出するフォールバックのまま(admin-org-tree.tsx側で判定)
  const [departmentTreeConfig, setDepartmentTreeConfigState] = useState<DepartmentTreeNode[]>([])
  // 団体メール — 幹部/事業責任者(=full admin)がAdmin > Tagsから登録する共有
  // 配信先。個々のメンバーのnotify_new_task設定に関わらず常に通知される
  // （gas/Code.gsのnotifyAdmins()参照）
  const [orgNotificationEmails, setOrgNotificationEmails] = useState<string[]>([])
  // アンケート回答対象者の限定。空配列=全員回答可
  const [surveyInvitedIds, setSurveyInvitedIds] = useState<string[]>([])
  // 団体名・ロゴ — SettingsCSV + localStorageキャッシュで復元
  const [metricsSharingNotice, setMetricsSharingNotice] = useState(false)
  const [orgName, setOrgNameState] = useState<string>(() => {
    try { return typeof window !== 'undefined' ? (window.localStorage.getItem(ORG_NAME_STORAGE_KEY) ?? '') : '' } catch { return '' }
  })
  const [orgLogoUrl, setOrgLogoUrlState] = useState<string>(() => {
    try { return typeof window !== 'undefined' ? (window.localStorage.getItem(ORG_LOGO_URL_STORAGE_KEY) ?? '') : '' } catch { return '' }
  })
  // テーマカラー（プライマリカラー、16進コード）— 未設定時はデフォルトのまま
  const [themeColor, setThemeColorState] = useState<string>(() => {
    try { return typeof window !== 'undefined' ? (window.localStorage.getItem(THEME_COLOR_STORAGE_KEY) ?? '') : '' } catch { return '' }
  })
  // プロジェクトの表示順（プロジェクトIDの配列）— Admin > Projectsのドラッグ
  // 並び替えで設定する、org全体で共有の表示順
  const [projectOrder, setProjectOrderState] = useState<string[]>([])
  const [onboardedIds, setOnboardedIds] = useState<Set<string>>(new Set())
  const [seenMentionIds, setSeenMentionIds] = useState<Record<string, string[]>>({})
  // 以前の通知の「消す」— userId -> 消した通知IDの配列(この端末)。通知の履歴を読み込むまでの表示と、
  // 履歴が無い人の初めての読み込みで既読に移すためだけに読む(書き込まない)
  const [dismissedNotificationIds] = useState<Record<string, string[]>>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem(DISMISSED_NOTIFICATIONS_STORAGE_KEY) : null
      return raw ? JSON.parse(raw) : {}
    } catch { return {} }
  })
  // 通知の履歴(読み込んだメンバーの分。読み込むまでは null)
  const [notifHistory, setNotifHistory] = useState<{ userId: string; history: NotificationHistory } | null>(null)
  // 履歴が無かった時に、以前の「消す」を既読にするための ID(初めての1回だけ)
  const pendingDismissedRef = useRef<string[] | null>(null)
  // 裏での読み込み(経費など)が済んだか。済む前に通知を履歴に入れると、経費の通知を「対応済み」にしてしまう
  const [recordsLoaded, setRecordsLoaded] = useState(false)
  const [skillCertifiedEvent, setSkillCertifiedEvent] = useState<{
    memberName: string
    skill: string
  } | null>(null)
  const [quizDefinitions, setQuizDefinitions] = useState<QuizDefinition[]>([])
  const [learningContents, setLearningContents] = useState<LearningContent[]>([])
  const [learningCourses, setLearningCourses] = useState<LearningCourse[]>([])
  const [trainingPrograms, setTrainingPrograms] = useState<TrainingProgram[]>([])
  // FRM-006: アンケート設問リスト — 空ならsurvey-screen.tsxが固定6問にフォールバックする
  const [surveyQuestions, setSurveyQuestions] = useState<SurveyQuestion[]>([])
  const [radarAxes, setRadarAxes] = useState<RadarAxis[]>([])
  const [customMemberColumns, setCustomMemberColumns] = useState<CustomMemberColumn[]>([])
  // Slack Incoming Webhook URL — 書き込み専用（Discordと同様、GAS PropertiesServiceに保存）
  const [slackWebhookUrl, setSlackWebhookUrlState] = useState<string>('')
  // Settingsシートから取得した初期タスク定義（initial_tasks_json）
  const [initialTasksFromSettings, setInitialTasksFromSettings] = useState<{ name: string; description: string }[]>([])

  // item 20: 1on1ワークシート質問項目 — org管理者が設定できる質問のリスト
  // localStorageに保存、Settingsシート設定時はGAS同期あり
  const [oneOnOneQuestions, setOneOnOneQuestionsState] = useState<string[]>(() => {
    try {
      const raw = typeof window !== 'undefined' ? window.localStorage.getItem('ohsumi-1on1-questions') : null
      return raw ? JSON.parse(raw) : ['今月の良かったことは？', '困っていることや課題は？', '次回までのアクションは？']
    } catch {
      return ['今月の良かったことは？', '困っていることや課題は？', '次回までのアクションは？']
    }
  })
  const [skillLevelThresholds, setSkillLevelThresholds] = useState<SkillLevelThresholds>({})
  const [skillLevelRules, setSkillLevelRules] = useState<SkillLevelRules>({})
  const [workloadRules, setWorkloadRules] = useState<WorkloadRules>(DEFAULT_WORKLOAD_RULES)
  const [assignCandidateRules, setAssignCandidateRules] = useState<AssignCandidateRules>(DEFAULT_ASSIGN_CANDIDATE_RULES)
  const [memberFieldVisibility, setMemberFieldVisibility] = useState<import('./field-audiences').FieldAudienceSetting>({})
  const [fieldAudiencesSupported, setFieldAudiencesSupported] = useState(false)
  const [evaluationSkillRules, setEvaluationSkillRules] = useState<EvaluationSkillRules>(DEFAULT_EVALUATION_SKILL_RULES)
  const [evaluationSkillsSupported, setEvaluationSkillsSupported] = useState(false)
  const [expenseCategories, setExpenseCategories] = useState<ExpenseCategory[]>([])
  const [expenseApplications, setExpenseApplications] = useState<ExpenseApplication[]>([])
  const [customFormDefs, setCustomFormDefs] = useState<CustomFormDef[]>([])
  const [customFormSubmissions, setCustomFormSubmissions] = useState<CustomFormSubmission[]>([])
  // 採用支援（候補者）— Expenses/FormSubmissionsと同じくローカルstateのみで
  // 管理し、書き込みはGASへfire-and-forget。読み取り専用の一覧取得APIは無い。
  const [candidates, setCandidates] = useState<Candidate[]>([])

  const reportRemoteError = useCallback((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error('[ohsumi] リモートとの同期に失敗しました', err)
    setRemoteError(err instanceof Error ? err.message : String(err))
  }, [])

  // 読み込みの失敗(再試行しても失敗したもの)。「もう一度試す」で読み込み直せるよう、
  // 書き込みの失敗とは分けて持つ
  const reportLoadError = useCallback((err: unknown) => {
    // eslint-disable-next-line no-console
    console.error('[ohsumi] 読み込みに失敗しました', err)
    setLoadError(err instanceof Error ? err.message : String(err))
  }, [])

  // runRemote から、画面のデータを読み直す(refreshAll は後で作るので、作った後に入れる)
  const refreshAllRef = useRef<() => void>(() => {})

  // fire a remote write; clears a stale error banner on success, reports on failure.
  // onFailure を渡した時は、失敗した時に画面の変更を元に戻し(楽観的な更新の取り消し)、戻したことも知らせる
  // unsavedTexts: 保存できなかった時にコピーできるように出す文章(GAS の断りが文章を返さない時・通信の失敗の時)
  const runRemote = useCallback(
    (promise: Promise<unknown>, onFailure?: () => void, unsavedTexts?: string[]) => {
      promise
        .then(() => {
          setRemoteError(null)
          setRemoteReverted(false)
          setRemoteRestricted(false)
        })
        .catch((err) => {
          if (onFailure) {
            onFailure()
            setRemoteReverted(true)
          }
          // 機能停止中に断られた(画面で止める前に機能停止になった時など): 読み込み直さずに知らせ、
          // 送ろうとした文章をコピーできるように出す
          if (err instanceof ContractRestrictedError) {
            setRemoteRestricted(true)
            if (err.texts.length) setReadOnlyNotice({ texts: err.texts, at: Date.now() })
          }
          // 画面が古い: 書いた文章をコピーできるように出し、読み込み直すよう案内する
          if (err instanceof ReloadRequiredError) setReadOnlyNotice({ texts: err.texts, at: Date.now(), kind: 'reloadRequired' })
          // 1つの記録が長くなりすぎて断られた: 書いた文章をコピーできるように出し、画面を保存されている内容に戻す
          if (err instanceof CellTooLongError) {
            setReadOnlyNotice({ texts: err.texts, at: Date.now(), kind: 'cellTooLong' })
            refreshAllRef.current()
          }
          // ほかの人が先に変えていた: 書いた文章をコピーできるように出し、最新の内容に読み直す
          if (err instanceof ConflictError) {
            setReadOnlyNotice({ texts: err.texts, at: Date.now(), kind: 'conflict' })
            refreshAllRef.current()
          }
          // それ以外の失敗(通信の失敗など)で、書いた文章を画面から戻した時は、コピーできるように出す
          const noticed = err instanceof ContractRestrictedError || err instanceof ReloadRequiredError || err instanceof CellTooLongError || err instanceof ConflictError
          const texts = [...new Set((unsavedTexts ?? []).map((x) => x.trim()).filter(Boolean))]
          if (!noticed && texts.length && getSessionToken()) setReadOnlyNotice({ texts, at: Date.now(), kind: 'saveFailed' })
          reportRemoteError(err)
        })
    },
    [reportRemoteError],
  )

  // タスクの項目を楽観的に変え(すぐに表示し)、保存に失敗したら、その項目と足した変更の記録を元に戻す。
  // change は、変える前のタスクから変えた後のタスクを作る(setTasks の中で呼ぶ)。
  // 保存を待っている間に同じ項目をさらに変えていたら戻さない(lib/ohsumi/optimistic.ts)
  const changeTaskOptimistically = useCallback(
    <K extends keyof Task>(givenId: string, fields: readonly K[], change: (t: Task) => Task, save: () => Promise<unknown>) => {
      // 画面が仮の ID のままでも、本当の ID に差し替わっていれば、そのタスクを変える
      const id = currentTaskId(givenId)
      let before: Task | undefined
      let after: Task | undefined
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          before = t
          after = change(t)
          return after
        }),
      )
      if (isRemoteConfigured) {
        // 作ったばかりのタスク(仮の ID)は、保存を待つ間に本当の ID に差し替わっていることがある。戻す時は今の ID で探す
        runRemote(save(), () => setTasks((prev) => revertTaskChange(prev, currentTaskId(id), before, after, fields)))
      }
    },
    [runRemote],
  )

  // タスクを GAS に作る。画面には仮の ID('t-…')ですぐに出し、GAS が付けた ID に差し替える
  // (ほかのタスクの dependsOnIds も)。作れなかった時は、仮のタスクを画面から除き(onFailed で、ほかの
  // 変更も戻す)、書いた文章をコピーできるように出す(unsavedTexts)。onCreated は差し替えた後の処理
  const createTasksRemote = useCallback(
    (
      payloads: CreateTaskPayload[],
      opts: { onCreated?: (realId: Map<string, string>) => void; onFailed?: () => void; unsavedTexts?: string[] } = {},
    ) => {
      const tempIds = new Set(payloads.map((p) => p.tempId))
      const created = remoteApi.createTasks(payloads).then((mapping) => {
        const realId = new Map(mapping.map((m) => [m.tempId, m.id]))
        setTasks((prev) => swapTaskIds(prev, realId))
        opts.onCreated?.(realId)
      })
      runRemote(
        created,
        () => {
          setTasks((prev) =>
            prev
              .filter((t) => !tempIds.has(t.id))
              .map((t) => (t.dependsOnIds?.some((d) => tempIds.has(d)) ? { ...t, dependsOnIds: t.dependsOnIds.filter((d) => !tempIds.has(d)) } : t)),
          )
          opts.onFailed?.()
        },
        opts.unsavedTexts,
      )
    },
    [runRemote],
  )

  // 役職の一覧を保存する(GAS の updateRoles。移行前は今までの設定に、移行後は roles に書かれる)
  const saveRoles = useCallback(
    (next: RoleDef[]) => {
      setStoredRoles(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateRoles(next))
    },
    [runRemote],
  )
  const updateRoleDef = useCallback(
    (roleId: string, patch: Partial<RoleDef>) => {
      saveRoles(
        roles.map((r) => {
          if (r.id !== roleId) return r
          const merged: RoleDef = { ...r, ...patch }
          if (merged.restricted === undefined) delete merged.restricted
          return merged
        }),
      )
    },
    [roles, saveRoles],
  )

  // currentUserIdが変わるたび(ログイン・ログアウト・localStorageからの復元)、
  // 自分自身の登録メールを取得し直す。members配列自体の更新(定期的な公開CSV
  // 再取得)には反応させない — membersにはもうemailが載っていないので、
  // 依存すると無関係な再取得ループになるだけ
  useEffect(() => {
    if (!currentUserId) {
      setMyEmail('')
      return
    }
    if (!isRemoteConfigured) {
      setMyEmail(MEMBERS.find((m) => m.id === currentUserId)?.email ?? '')
      return
    }
    // GAS を使う時は、初期データの応答(withBackground)か getBackgroundData で受け取る(applyOrLoadRecords)
  }, [currentUserId])

  // hydrate from localStorage once (only meaningful without a remote DB —
  // when the spreadsheet is configured it's fetched fresh below and wins)
  useEffect(() => {
    const saved = loadState()
    if (saved) {
      if (saved.currentUserId) setCurrentUserId(saved.currentUserId)
      if (!isRemoteConfigured) {
        if (saved.tasks) setTasks(saved.tasks)
        if (saved.members) setMembers(saved.members)
        if (saved.projects) setProjects(saved.projects)
      }
      if (saved.inputs) setInputs(saved.inputs)
      if (saved.mode) setModeState(saved.mode)
    }
    if (!isSettingsConfigured) {
      const tags = loadTagOptions()
      if (tags) {
        if (tags.skills?.length) setSkillOptions(uniq([...DEFAULT_SKILL_OPTIONS, ...tags.skills]))
        if (tags.categories?.length)
          setCategoryOptions(uniq([...DEFAULT_CATEGORY_OPTIONS, ...tags.categories]))
        if (tags.skillFieldOptions?.length)
          setSkillFieldOptions(uniq([...DEFAULT_SKILL_FIELD_OPTIONS, ...tags.skillFieldOptions]))
      }
      setProjectTemplates(loadProjectTemplates())
      try {
        const savedDepts = parseDepartmentsSetting(window.localStorage.getItem(DEPARTMENTS_STORAGE_KEY) ?? '')
        if (savedDepts) setDepartments(savedDepts)
      } catch {
        /* ignore */
      }
      setStoredRoles(
        rolesFromLegacy({
          role_levels: (tags?.roleLevels ?? []).join(','),
          restricted_roles: loadRestrictedRoles().join(','),
          role_permissions: JSON.stringify(loadRolePermissions()),
          job_requirements: JSON.stringify(loadJobRequirements()),
        }),
      )
      setTaskSetTemplates(loadTaskSetTemplates())
      setRecurringRules(loadRecurringRules())
      const savedFieldSkills = loadSkillFieldSkills()
      if (Object.keys(savedFieldSkills).length) setSkillFieldSkillsState(savedFieldSkills)
      const savedThreshold = loadSkillFieldThreshold()
      if (savedThreshold !== null) setSkillFieldThresholdState(savedThreshold)
      const savedOrgEmails = loadOrgNotificationEmails()
      if (savedOrgEmails.length) setOrgNotificationEmails(savedOrgEmails)
      const savedSurveyInvitedIds = loadSurveyInvitedIds()
      if (savedSurveyInvitedIds.length) setSurveyInvitedIds(savedSurveyInvitedIds)
      const savedProjectOrder = loadProjectOrder()
      if (savedProjectOrder.length) setProjectOrderState(savedProjectOrder)
    }
    setOnboardedIds(new Set(loadOnboardedIds()))
    setSeenMentionIds(loadSeenMentionIds())
    setHydrated(true)
  }, [])

  // Settings シートの内容を反映する(初回の読み込みと「情報更新」で共通)
  const applySettings = useCallback((s: RemoteSettings) => {
    setSkillOptions(s.skillOptions.length ? uniq(s.skillOptions) : DEFAULT_SKILL_OPTIONS)
    setCategoryOptions(
      s.categoryOptions.length ? uniq(s.categoryOptions) : DEFAULT_CATEGORY_OPTIONS,
    )
    setStoredRoles(s.roles)
    setRolesFromSetting(s.rolesFromSetting)
    setDepartments(s.departments)
    setProjectTemplates(s.projectTemplates)
    setTaskSetTemplates(s.taskSetTemplates)
    setRecurringRules(s.recurringRules)
    setSkillFieldOptions(
      s.skillFieldOptions.length ? uniq(s.skillFieldOptions) : DEFAULT_SKILL_FIELD_OPTIONS,
    )
    setSkillFieldSkillsState(s.skillFieldSkills)
    setSkillFieldThresholdState(s.skillFieldThreshold ?? DEFAULT_SKILL_FIELD_THRESHOLD)
    setOrgNotificationEmails(s.orgNotificationEmails)
    setMetricsSharingNotice(s.metricsSharingNotice === true)
    setSurveyInvitedIds(s.surveyInvitedIds)
    if (s.orgName) {
      setOrgNameState(s.orgName)
      try { localStorage.setItem(ORG_NAME_STORAGE_KEY, s.orgName) } catch {}
      // ログイン画面の団体の一覧に出す名前
      const active = getActiveOrg().orgId
      if (active) rememberOrgName(active, s.orgName)
    }
    if (s.orgLogoUrl) { setOrgLogoUrlState(s.orgLogoUrl); try { localStorage.setItem(ORG_LOGO_URL_STORAGE_KEY, s.orgLogoUrl) } catch {} }
    if (s.themeColor) { setThemeColorState(s.themeColor); try { localStorage.setItem(THEME_COLOR_STORAGE_KEY, s.themeColor) } catch {} }
    setProjectOrderState(s.projectOrder)
    if (s.skillLevelThresholds) setSkillLevelThresholds(s.skillLevelThresholds)
    if (s.skillLevelRules) setSkillLevelRules(s.skillLevelRules)
    if (s.workloadRules) setWorkloadRules(s.workloadRules)
    if (s.assignCandidateRules) setAssignCandidateRules(s.assignCandidateRules)
    if (s.memberFieldVisibility) setMemberFieldVisibility(s.memberFieldVisibility)
    if (s.evaluationSkillRules) setEvaluationSkillRules(s.evaluationSkillRules)
    if (s.quizDefinitions) setQuizDefinitions(s.quizDefinitions)
    if (s.radarAxes) setRadarAxes(s.radarAxes)
    if (s.customMemberColumns) setCustomMemberColumns(s.customMemberColumns)
    if (s.expenseCategories) setExpenseCategories(s.expenseCategories)
    if (s.customFormDefs) setCustomFormDefs(s.customFormDefs)
    if (s.oneOnOneQuestions.length) setOneOnOneQuestionsState(s.oneOnOneQuestions)
    if (s.initialTasks.length) setInitialTasksFromSettings(s.initialTasks)
    if (s.departmentTreeConfig.length) setDepartmentTreeConfigState(s.departmentTreeConfig)
    if (s.learningContents.length) setLearningContents(s.learningContents)
    if (s.learningCourses.length) setLearningCourses(s.learningCourses)
    if (s.trainingPrograms.length) setTrainingPrograms(s.trainingPrograms)
    if (s.surveyQuestions.length) setSurveyQuestions(s.surveyQuestions)
  }, [])

  // 最後に読み込んだデータの版(getInitialData の knownVersion に使う)
  const dataVersionRef = useRef<string | undefined>(undefined)
  // GAS が渡した、ログインした人のできる操作(版が同じで中身を省いた応答では来ないので、前の一覧を使い続ける)
  const [serverCapabilities, setServerCapabilities] = useState<Capability[] | null>(null)
  // 団体のスプレッドシート・Apps Script の URL(最上位の役職の人にだけ GAS が渡す。受け取ったら消さない)
  const [adminLinks, setAdminLinks] = useState<import('./remote').OrgAdminLinks | null>(null)
  const [recordRows, setRecordRows] = useState<import('./remote').RecordRowsState | null>(null)
  const applyInitialData = useCallback(
    (res: InitialData) => {
      if (res.data) {
        setMembers(res.data.members)
        setProjects(res.data.projects)
        const all = applyLocalApprovalOverrides(res.data.tasks)
        setTasks(all.filter((t) => !t.deletedAt))
        setTrashedTasks(all.filter((t) => t.deletedAt))
      }
      if (res.settings) applySettings(res.settings)
      if (res.capabilities) setServerCapabilities(res.capabilities)
      if (res.adminLinks) setAdminLinks(res.adminLinks)
      if (res.recordRows) setRecordRows(res.recordRows)
      if (res.fieldAudiences) setFieldAudiencesSupported(true)
      if (res.evaluationSkills) setEvaluationSkillsSupported(true)
      if (res.version) dataVersionRef.current = res.version
    },
    [applyLocalApprovalOverrides, applySettings],
  )

  // 経費申請(閲覧できるものだけ — gas/Code.gs の getExpenses)。初期表示を
  // 待たせないよう、初期データとは別に後から読み込む
  // シートに直接保存している記録(経費・フォームの回答・採用の候補者)を読み込む。
  // どれも GAS 側で、閲覧できる行だけに絞って返る
  // (GAS へは1本ずつ順番に、画面の操作より後に送られる — gas-transport.ts)
  // 1回のリクエスト(getBackgroundData)で受け取る。往復が減るほど、結果の受け渡し(echo)で
  // 失敗する機会が減る。GAS が古い(この操作を知らない)場合は、以前のように別々に読む
  // ログイン・再読み込みを始めた時刻(performance.now())。すべてのデータがそろったらコンソールに出す
  const loadStartedRef = useRef<{ at: number; label: string } | null>(null)
  const reportLoadTime = useCallback(() => {
    const started = loadStartedRef.current
    if (!started || typeof performance === 'undefined') return
    loadStartedRef.current = null
    // eslint-disable-next-line no-console
    console.info(`[ohsumi] ${started.label}からすべてのデータがそろうまで ${Math.round(performance.now() - started.at)}ms`)
  }, [])
  const loadRecordsSeparately = useCallback(
    () =>
      Promise.allSettled([
        remoteApi.getExpenses().then((apps) => setExpenseApplications(apps)).catch(reportLoadError),
        remoteApi.getFormSubmissions().then((subs) => setCustomFormSubmissions(subs)).catch(reportLoadError),
        remoteApi.getCandidates().then((list) => setCandidates(list)).catch(reportLoadError),
        remoteApi.getMyEmails().then((res) => setMyEmail(res.email ?? '')).catch(() => {}),
      ]).then(() => undefined),
    [reportLoadError],
  )
  const applyBackgroundData = useCallback(
    (data: BackgroundData) => {
      if (data.expenses) setExpenseApplications(data.expenses)
      if (data.formSubmissions) setCustomFormSubmissions(data.formSubmissions)
      if (data.candidates) setCandidates(data.candidates)
      if (typeof data.myEmail === 'string') setMyEmail(data.myEmail)
      primeFiles(data.files)
      setRecordsLoaded(true)
      const failed = Object.entries(data.errors ?? {}).filter(([key]) => key !== 'myEmail')
      if (failed.length) reportLoadError(new Error(failed.map(([key, msg]) => `${key}: ${msg}`).join(' / ')))
    },
    [reportLoadError],
  )
  const loadRecords = useCallback(() => {
    if (!isRemoteConfigured) return
    remoteApi
      .getBackgroundData()
      .then(applyBackgroundData)
      .catch((err: unknown) => {
        if (err instanceof Error && /Unknown action/.test(err.message)) return loadRecordsSeparately()
        reportLoadError(err)
      })
      .finally(() => {
        setRecordsLoaded(true)
        reportLoadTime()
      })
  }, [reportLoadError, loadRecordsSeparately, reportLoadTime, applyBackgroundData])
  // 初期データ(ログイン・再読み込み・情報更新)の応答に裏での読み込みが入っていれば、それを使う
  // (通信は1回で済む)。GAS が古い・裏での読み込みだけ失敗した時は、別に getBackgroundData を送る
  const applyOrLoadRecords = useCallback(
    (res: { background?: BackgroundData; backgroundError?: string }) => {
      if (!isRemoteConfigured) return
      if (res.background) {
        applyBackgroundData(res.background)
        reportLoadTime()
        return
      }
      loadRecords()
    },
    [applyBackgroundData, loadRecords, reportLoadTime],
  )

  // ログインの後、データが反映されてから login() の処理(最終ログイン日時の更新・
  // 初期タスクの付与)を行うメンバー
  const [pendingLoginId, setPendingLoginId] = useState<string | null>(null)
  // GAS がログイン(exchangeIdToken)の中で最終ログイン日時を記録したか(記録していれば送らない)
  const lastLoginRecordedRef = useRef(false)

  // ログイン: Google の IDトークンを団体の GAS でセッショントークンに交換する
  const signInWithGoogle = useCallback(
    async (idToken: string, nonceSecret: string, remember: boolean, orgId: string, setupCode?: string) => {
      // 読み込み中の表示はログイン画面側で行う(失敗したらログイン画面にそのまま
      // エラーを出すため、ここでは remoteStatus を loading にしない)
      setRemoteError(null)
      setLoadError(null)
      if (typeof performance !== 'undefined') loadStartedRef.current = { at: performance.now(), label: 'ログイン' }
      try {
        const res = await exchangeIdToken(idToken, nonceSecret, remember, setupCode)
        if (!res.memberId || !res.session) {
          return { status: 'notRegistered' as const, email: res.email, orgName: res.orgName }
        }
        saveSession(orgId, res.session)
        lastLoginRecordedRef.current = res.lastLoginRecorded === true
        applyInitialData(res)
        setSettingsReady(true)
        setRemoteStatus('ready')
        setPendingLoginId(res.memberId)
        applyOrLoadRecords(res)
        return { status: 'ok' as const }
      } catch (err) {
        throw err
      }
    },
    [applyInitialData, applyOrLoadRecords],
  )

  // 再読み込み後: この端末に保存したセッションがあれば、そのままログインし直す
  const [sessionResuming, setSessionResuming] = useState(false)
  const resumeTriedRef = useRef(false)
  const resumeSession = useCallback(() => {
    const config = loadCachedLoginConfig()
    const saved = config ? loadSession(config.orgId) : null
    if (!config || !saved) return false
    activateSession(config.orgId, saved)
    setSessionResuming(true)
    setRemoteStatus('loading')
    setLoadError(null)
    if (typeof performance !== 'undefined') loadStartedRef.current = { at: performance.now(), label: '再読み込み' }
    fetchInitialData()
      .then((res) => {
        if (!res.memberId) throw new Error('メンバー登録が見つかりません')
        applyInitialData(res)
        setSettingsReady(true)
        setRemoteStatus('ready')
        setCurrentUserId(res.memberId)
        applyOrLoadRecords(res)
      })
      .catch((err) => {
        if (!getSessionToken()) {
          // セッションが無効(期限切れ・全端末でログアウトなど。remote.ts が保存したトークンを
          // 消している)なら、ログイン画面に戻す
          clearSession(config.orgId)
          setRemoteStatus('idle')
        } else {
          // 通信エラーなど(再試行しても失敗した): 保存したセッションは残し、
          // 「読み込みに失敗しました。もう一度試す」の画面を出す
          reportLoadError(err)
          setRemoteStatus('error')
        }
      })
      .finally(() => setSessionResuming(false))
    return true
  }, [applyInitialData, applyOrLoadRecords, reportLoadError])
  useEffect(() => {
    if (!hydrated || !isRemoteConfigured || resumeTriedRef.current) return
    resumeTriedRef.current = true
    resumeSession()
  }, [hydrated, resumeSession])

  // manual refresh for the header's 情報更新 button. Deliberately doesn't
  // touch remoteStatus/settingsReady (those flipping to non-ready is what
  // gates the Router/AdminScreen loading screens) — a refresh the user asks
  // for while already looking at data should update in place, not bounce
  // them to a loading screen or off the page they're on.
  const [refreshing, setRefreshing] = useState(false)
  const refreshAll = useCallback(() => {
    if (!isRemoteConfigured) return
    setRefreshing(true)
    // 前回読み込んだ版を送り、変わっていなければ中身を受け取らない
    setLoadError(null)
    // 裏での読み込みも同じ応答で受け取る(1回の通信)
    fetchInitialData(dataVersionRef.current)
      .then((res) => {
        if (res.memberId && !res.unchanged) applyInitialData(res)
        setRemoteError(null)
        if (res.memberId) applyOrLoadRecords(res)
      })
      .catch(reportLoadError)
      .finally(() => setRefreshing(false))
  }, [reportLoadError, applyInitialData, applyOrLoadRecords])

  refreshAllRef.current = refreshAll

  // 権限が足りないと断られた: 役職・担当が変わったかもしれないので、画面のデータを読み直す(30秒に1回まで)
  const forbiddenRefreshAtRef = useRef(0)
  useEffect(() => {
    const onForbidden = () => {
      const now = Date.now()
      if (now - forbiddenRefreshAtRef.current < 30000) return
      forbiddenRefreshAtRef.current = now
      refreshAll()
    }
    window.addEventListener(FORBIDDEN_EVENT, onForbidden)
    return () => window.removeEventListener(FORBIDDEN_EVENT, onForbidden)
  }, [refreshAll])

  // 機能停止中(読み取り専用)は、作成・編集をしないので GAS への書き込みが無い。解除がすぐ画面に伝わるよう、
  // 3分ごとに読み込み直す(変わっていなければ中身は受け取らない)
  useEffect(() => {
    if (!readOnly || !isRemoteConfigured) return
    const timer = setInterval(refreshAll, 3 * 60 * 1000)
    return () => clearInterval(timer)
  }, [readOnly, refreshAll])

  // 「もう一度試す」
  const retryLoad = useCallback(() => {
    if (remoteStatus === 'error') {
      if (!resumeSession()) setRemoteStatus('idle')
      return
    }
    refreshAll()
  }, [remoteStatus, resumeSession, refreshAll])

  // 定期タスク generation check (item 2/TSK-051の修正) — 生成の要否判定・
  // 実際の生成はGAS側のLockService付き関数(generateRecurringTasksLocked)
  // に一本化した。以前はここで独自に同じ判定・生成をクライアント側でも
  // 行っており、サーバー側の日次トリガー(dailyMaintenance)と競合して
  // 同じルールから同日中に2件生成されることがあった(公開CSVのキャッシュ
  // 反映には数分のラグがあり、クライアントがlastGeneratedDateを更新した
  // 直後にサーバー側トリガーが古い値を読んでしまうため)。さらに期限計算が
  // toISOString()(UTC基準)である一方、曜日/日付の判定(dow/dom)はブラウザの
  // ローカルタイムゾーン基準だったため、深夜0時〜9時台(日本時間)に実行
  // されると期限が1日早くズレる問題もあった。
  //
  // recurringRulesがGASのSettingsシートへ同期されるのはisSettingsConfigured
  // の時だけ(addRecurringRule等参照)なので、その場合のみサーバー側の関数を
  // 呼ぶ。Settings CSVが未設定の環境(isRemoteConfigured のみでrecurring_rules
  // はローカルにしか無い場合や、GASそのものを使わないローカルデモ環境)では
  // サーバーに読める値が無いため、以前と同様クライアント側で生成する
  // (この経路はブラウザが1つしか無いことが前提の簡易フォールバックなので
  // 二重生成の心配は無いが、期限計算は曜日/日付判定と同じローカル
  // タイムゾーン基準に統一した)。isRemoteConfiguredがtrueならMembers/
  // Projects/Tasks自体は連携済みなので、ルール定義はローカルのままでも
  // 生成したタスクはremoteApi.createTasksで実際のTasksシートへ書き込む
  // (isRemoteConfiguredがfalseの完全ローカルデモ環境ではローカルstateのみ)。
  // GAS を使う時は、定期タスクの生成は GAS の時間主導トリガー(dailyMaintenance、毎日6時台)に任せる
  // (画面からは確認しない。往復を減らすため)。以下は GAS を使わない環境(ローカルのデモ)だけの生成
  useEffect(() => {
    if (!hydrated || recurringRules.length === 0) return
    if (isSettingsConfigured) return

    const toLocalDateStr = (date: Date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const now = new Date()
    const todayStr = toLocalDateStr(now)
    const dow = now.getDay()
    const dom = now.getDate()

    recurringRules.forEach((rule) => {
      if (!rule.active || rule.lastGeneratedDate === todayStr) return
      const due = rule.frequency === 'weekly' ? rule.dayOfWeek === dow : rule.dayOfMonth === dom
      if (!due) return

      const deadline =
        rule.dueInDays != null
          ? toLocalDateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + rule.dueInDays))
          : null
      const newTask: Task = {
        id: `t-${Math.random().toString(36).slice(2, 9)}`,
        name: rule.name,
        description: '',
        projectId: rule.projectId,
        department: rule.department,
        assigneeIds: [],
        deadline,
        category: rule.category,
        skills: rule.skills,
        difficulty: rule.difficulty,
        priority: rule.priority,
        status: 'todo',
        lastActivity: todayStr,
        createdAt: now.toISOString(),
        progressHistory: [],
        pendingApproval: false,
      }
      setTasks((prev) => [newTask, ...prev])
      setRecurringRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, lastGeneratedDate: todayStr } : r)))
      // isSettingsConfiguredがfalseでもisRemoteConfigured(Tasksシート自体は
      // 連携済み)はtrueということがあり得る(Settingsシートは任意の追加設定
      // のため)。その場合、ルール定義はローカルのままで構わないが、生成した
      // タスクは実際のTasksシートへ書き込む必要がある。これが無いと生成物が
      // Reactのローカルstateにしか残らず、リロードで消え他メンバーにも
      // 共有されない。
      if (isRemoteConfigured) {
        createTasksRemote(
          [
            {
              tempId: newTask.id,
              title: newTask.name,
              projectId: rule.projectId,
              department: rule.department,
              category: rule.category,
              skills: rule.skills,
              difficulty: rule.difficulty,
              priority: rule.priority,
              deadline,
              pendingApproval: false,
            },
          ],
        )
      }
    })
  }, [hydrated, recurringRules, createTasksRemote, refreshAll])

  // keep the skill/category pools growing with whatever actually shows up
  // on tasks (from the sheet or elsewhere), not just manually-added ones
  useEffect(() => {
    const seenSkills = uniq(tasks.flatMap((t) => t.skills))
    const seenCategories = uniq(tasks.map((t) => t.category))
    setSkillOptions((prev) => uniq([...prev, ...seenSkills]))
    setCategoryOptions((prev) => uniq([...prev, ...seenCategories]))
  }, [tasks])


  // persist (local-only state: current user, input history, UI mode — the
  // task/member/project lists themselves are never the source of truth
  // once a remote DB is configured, so they're skipped from the cache then)
  useEffect(() => {
    if (!hydrated) return
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          currentUserId,
          inputs,
          mode,
          ...(isRemoteConfigured ? {} : { tasks, members, projects }),
        }),
      )
    } catch {
      /* ignore */
    }
  }, [currentUserId, tasks, members, projects, inputs, mode, hydrated])

  // persist skill/category/role-level option pools (device-local — see
  // gas/README.md; skipped once the Settings sheet is the source of truth)
  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(
        TAGS_STORAGE_KEY,
        JSON.stringify({
          skills: skillOptions,
          categories: categoryOptions,
          roleLevels: splitTagsLocal(rolesToLegacySettings(storedRoles).role_levels),
          skillFieldOptions,
        }),
      )
    } catch {
      /* ignore */
    }
  }, [skillOptions, categoryOptions, storedRoles, skillFieldOptions, hydrated])

  // persist project-type templates (device-local, same caveat as tags)
  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(projectTemplates))
    } catch {
      /* ignore */
    }
  }, [projectTemplates, hydrated])

  // persist departments (device-local, same caveat)
  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(DEPARTMENTS_STORAGE_KEY, JSON.stringify(departments))
    } catch {
      /* ignore */
    }
  }, [departments, hydrated])

  // persist roles (device-local, same caveat) — 今までの設定と同じ形で保存する
  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      const legacy = rolesToLegacySettings(storedRoles)
      window.localStorage.setItem(ROLE_PERMS_STORAGE_KEY, legacy.role_permissions)
      window.localStorage.setItem(RESTRICTED_ROLES_STORAGE_KEY, JSON.stringify(splitTagsLocal(legacy.restricted_roles)))
      window.localStorage.setItem(JOB_REQUIREMENTS_STORAGE_KEY, legacy.job_requirements)
    } catch {
      /* ignore */
    }
  }, [storedRoles, hydrated])

  // persist task-set templates and recurring-task rules (device-local, same caveat)
  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(TASK_SET_TEMPLATES_STORAGE_KEY, JSON.stringify(taskSetTemplates))
    } catch {
      /* ignore */
    }
  }, [taskSetTemplates, hydrated])

  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(RECURRING_RULES_STORAGE_KEY, JSON.stringify(recurringRules))
    } catch {
      /* ignore */
    }
  }, [recurringRules, hydrated])


  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(SKILL_FIELD_SKILLS_STORAGE_KEY, JSON.stringify(skillFieldSkills))
    } catch {
      /* ignore */
    }
  }, [skillFieldSkills, hydrated])

  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(SKILL_FIELD_THRESHOLD_STORAGE_KEY, String(skillFieldThreshold))
    } catch {
      /* ignore */
    }
  }, [skillFieldThreshold, hydrated])

  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(
        ORG_NOTIFICATION_EMAILS_STORAGE_KEY,
        JSON.stringify(orgNotificationEmails),
      )
    } catch {
      /* ignore */
    }
  }, [orgNotificationEmails, hydrated])

  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(
        SURVEY_INVITED_IDS_STORAGE_KEY,
        JSON.stringify(surveyInvitedIds),
      )
    } catch {
      /* ignore */
    }
  }, [surveyInvitedIds, hydrated])

  useEffect(() => {
    if (!hydrated || isSettingsConfigured) return
    try {
      window.localStorage.setItem(PROJECT_ORDER_STORAGE_KEY, JSON.stringify(projectOrder))
    } catch {
      /* ignore */
    }
  }, [projectOrder, hydrated])

  // item 17: ポジション要件 — synced via the optional Settings sheet
  // (job_requirements key), same pattern as role_permissions/project_templates
  const setJobRequirements = useCallback(
    (roleId: string, skills: string[]) => updateRoleDef(roleId, { requiredSkills: skills }),
    [updateRoleDef],
  )

  // 要求分野 — the field name pool (skill_field_options) and its per-field
  // skill composition (skill_field_skills), same pattern as roleLevels/
  // rolePermissions
  const addSkillFieldOption = useCallback(
    (name: string) => {
      const v = name.trim()
      if (!v || skillFieldOptions.includes(v)) return
      const next = [...skillFieldOptions, v]
      setSkillFieldOptions(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('skill_field_options', next.join(',')))
    },
    [skillFieldOptions, runRemote],
  )
  const removeSkillFieldOption = useCallback(
    (name: string) => {
      const next = skillFieldOptions.filter((f) => f !== name)
      setSkillFieldOptions(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('skill_field_options', next.join(',')))
      setSkillFieldSkillsState((prev) => {
        if (!(name in prev)) return prev
        const nextSkills = { ...prev }
        delete nextSkills[name]
        if (isSettingsConfigured)
          runRemote(remoteApi.updateSetting('skill_field_skills', JSON.stringify(nextSkills)))
        return nextSkills
      })
    },
    [skillFieldOptions, runRemote],
  )
  const setSkillFieldSkills = useCallback(
    (field: string, skills: string[]) => {
      setSkillFieldSkillsState((prev) => {
        const next = { ...prev, [field]: skills }
        if (isSettingsConfigured)
          runRemote(remoteApi.updateSetting('skill_field_skills', JSON.stringify(next)))
        return next
      })
    },
    [runRemote],
  )
  // 数字は仮 — 分野取得の判定に使う保有率のしきい値（0〜1）
  const setSkillFieldThreshold = useCallback(
    (threshold: number) => {
      const v = Math.min(1, Math.max(0, threshold))
      setSkillFieldThresholdState(v)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('skill_field_threshold', String(v)))
    },
    [runRemote],
  )

  // ORG-002: 部署ツリー構成の保存。空配列を渡すと明示的に「動的導出に戻す」
  // ことになる(admin-org-tree.tsx側でconfigが空ならフォールバックする)
  const updateDepartmentTreeConfig = useCallback(
    (nodes: DepartmentTreeNode[]) => {
      setDepartmentTreeConfigState(nodes)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('department_tree_config', JSON.stringify(nodes)))
    },
    [runRemote],
  )

  // 団体メール — 個々のメンバーの通知設定に関わらず常に通知先へ含める共有
  // 配信先アドレス。Admin > Tagsで幹部/事業責任者(=full admin)が管理する
  const addOrgNotificationEmail = useCallback(
    (email: string) => {
      const v = email.trim()
      if (!v || orgNotificationEmails.includes(v)) return
      const next = [...orgNotificationEmails, v]
      setOrgNotificationEmails(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('org_notification_emails', next.join(',')))
    },
    [orgNotificationEmails, runRemote],
  )
  const removeOrgNotificationEmail = useCallback(
    (email: string) => {
      const next = orgNotificationEmails.filter((e) => e !== email)
      setOrgNotificationEmails(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('org_notification_emails', next.join(',')))
    },
    [orgNotificationEmails, runRemote],
  )
  const updateSurveyInvitedIds = useCallback(
    (ids: string[]) => {
      setSurveyInvitedIds(ids)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('survey_invited_ids', ids.join(',')))
    },
    [runRemote],
  )

  const setOrgName = useCallback(
    (name: string) => {
      setOrgNameState(name)
      try { localStorage.setItem(ORG_NAME_STORAGE_KEY, name) } catch {}
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('org_name', name))
    },
    [runRemote],
  )
  const setOrgLogoUrl = useCallback(
    (url: string) => {
      setOrgLogoUrlState(url)
      try {
        if (url) localStorage.setItem(ORG_LOGO_URL_STORAGE_KEY, url)
        else localStorage.removeItem(ORG_LOGO_URL_STORAGE_KEY)
      } catch {}
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('org_logo_url', url))
    },
    [runRemote],
  )
  // テーマカラー — 有効な16進カラーコード（#rgb/#rrggbb）以外は無視する
  const setThemeColor = useCallback(
    (color: string) => {
      const trimmed = color.trim()
      if (trimmed && !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) return
      setThemeColorState(trimmed)
      try {
        if (trimmed) localStorage.setItem(THEME_COLOR_STORAGE_KEY, trimmed)
        else localStorage.removeItem(THEME_COLOR_STORAGE_KEY)
      } catch {}
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('theme_color', trimmed))
    },
    [runRemote],
  )
  const uploadOrgLogo = useCallback(
    (dataUrl: string, filename: string): Promise<void> => {
      if (!isDriveConfigured) return Promise.resolve()
      return remoteApi
        .uploadOrgLogo(dataUrl, filename)
        .then(({ url }) => {
          setOrgLogoUrlState(url)
          try { localStorage.setItem(ORG_LOGO_URL_STORAGE_KEY, url) } catch {}
          setRemoteError(null)
        })
        .catch((err) => {
          reportRemoteError(err)
          throw err
        })
    },
    [reportRemoteError, runRemote],
  )

  // EXP-003: 経費領収書をDriveにアップロードし、URLを返す。アバター/ロゴと
  // 違って特定のメンバー/設定フィールドを直接更新するわけではないので、
  // 呼び出し側(expense-application-modal.tsx)がreceiptUrlに反映する。
  const uploadExpenseReceipt = useCallback(
    (dataUrl: string, filename: string): Promise<string> => {
      if (!isDriveConfigured) return Promise.reject(new Error('Drive is not configured'))
      return remoteApi
        .uploadExpenseReceipt(dataUrl, filename)
        .then(({ url }) => {
          setRemoteError(null)
          return url
        })
        .catch((err) => {
          reportRemoteError(err)
          throw err
        })
    },
    [reportRemoteError],
  )

  // プロジェクトの表示順 — Admin > Projectsのドラッグ並び替えから呼ばれる
  const setProjectOrder = useCallback(
    (orderedIds: string[]) => {
      setProjectOrderState(orderedIds)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('project_order', orderedIds.join(',')))
    },
    [runRemote],
  )

  // Discord Webhook 連携 — 確認待ち/期限超過タスクの通知先。書き込み専用:
  // Webhook URLはApps ScriptのPropertiesService（非公開）に保存され、
  // Settingsシート（ログイン済みの全員に返る）には一切乗らないので、クライアント側で読み
  // 返す手段は意図的に用意していない（gas/README.md §4.7）。
  // 保存しただけでは本当にDiscordに届くか分からない(URLの入力ミス等が
  // 「保存しました」表示のまま気づかれない)ため、保存直後に実際にテスト
  // メッセージを送信し、成否をUI側に返す(org-settings-screen.tsxでトースト表示)
  const setDiscordWebhookUrl = useCallback(
    async (url: string): Promise<{ ok: boolean; error?: string }> => {
      if (!isRemoteConfigured) return { ok: false, error: 'GASが未接続です' }
      try {
        await remoteApi.updateDiscordWebhookUrl(url)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        reportRemoteError(err)
        return { ok: false, error: message }
      }
      if (!url) return { ok: true }
      try {
        await remoteApi.testDiscordWebhook()
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    [reportRemoteError],
  )

  // SKL-010: スキルレベルアップ閾値の設定（Admin > Tags）。awardSkillPoints・
  // submitQuizResultの両方でこの閾値を使ってレベルを計算するため、ここで
  // 変更すれば以降のポイント付与・検定合格のレベル計算に反映される。
  const updateSkillLevelThresholds = useCallback(
    (thresholds: SkillLevelThresholds) => {
      setSkillLevelThresholds(thresholds)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('skill_level_thresholds', JSON.stringify(thresholds)))
    },
    [runRemote],
  )

  // スキルのレベルの決め方を変える(代表・全権管理者)。以降のポイント付与・持ち込みのレベル計算に使う
  const updateSkillLevelRules = useCallback(
    (rules: SkillLevelRules) => {
      setSkillLevelRules(rules)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('skill_level_rules', JSON.stringify(rules)))
    },
    [runRemote],
  )
  // 稼働の目安の決め方を変える(団体のルールを持つ人)。既定と同じなら設定を消す(空 = 既定)
  const updateWorkloadRules = useCallback(
    (rules: WorkloadRules) => {
      const next = normalizeWorkloadRules(rules)
      setWorkloadRules(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('workload_rules', isDefaultWorkloadRules(next) ? '' : JSON.stringify(next)))
    },
    [runRemote],
  )
  // 項目ごとの公開範囲を変える(団体のルールを持つ人)。空なら設定を消す(= 今までどおりの範囲)
  const updateMemberFieldVisibility = useCallback(
    (setting: import('./field-audiences').FieldAudienceSetting) => {
      setMemberFieldVisibility(setting)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('member_field_visibility', serializeFieldAudiences(setting)))
    },
    [runRemote],
  )
  // 評価に付けるスキルの見立ての上限を変える(団体のルールを持つ人)。既定と同じなら設定を消す
  const updateEvaluationSkillRules = useCallback(
    (rules: EvaluationSkillRules) => {
      setEvaluationSkillRules(rules)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('evaluation_skill_rules', serializeEvaluationSkillRules(rules)))
    },
    [runRemote],
  )
  // 担当の候補の決め方を変える(団体のルールを持つ人)。既定と同じなら設定を消す(空 = 既定)
  const updateAssignCandidateRules = useCallback(
    (rules: AssignCandidateRules) => {
      const next = parseAssignCandidateRules(JSON.stringify(rules))
      setAssignCandidateRules(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('assign_candidate_rules', next.mentor_min_level === DEFAULT_ASSIGN_CANDIDATE_RULES.mentor_min_level ? '' : JSON.stringify(next)))
    },
    [runRemote],
  )
  // レベルの計算に使う、最新の決め方と、完了したタスク(条件「完了したタスクの数」)
  const levelInputsRef = useRef<{ rules: SkillLevelRules; tasks: Task[] }>({ rules: {}, tasks: [] })
  levelInputsRef.current = { rules: skillLevelRules, tasks }
  const evidenceOf = (m: Member, qualifications = m.qualifications ?? [], evaluations = m.evaluationHistory): SkillEvidence => ({
    qualifications,
    quizPasses: m.quizPasses ?? [],
    doneTaskCounts: doneTaskCountsOf(m.id, levelInputsRef.current.tasks),
    // スキルのレベルの承認と、評価に付けたスキルの見立て(lib/ohsumi/evaluation-skills.ts)
    approvals: [...(m.skillApprovals ?? []), ...evaluationApprovals(evaluations)],
  })

  // スキルポイント付与 — タスク完了後に管理者が各スキルに対してポイントを付与。
  // 累計ポイントと、レベルの条件(既定: Lv.4・5 は資格)で、スキルレベルが自動で繰り上がる
  // (lib/ohsumi/skill-levels.ts。GAS の計算と同じ。レベルは下げない)
  const awardSkillPoints = useCallback(
    (taskId: string, memberId: string, points: SkillPoints) => {
      setMembers((prev) =>
        prev.map((m) => {
          if (m.id !== memberId) return m
          const current = { ...m.skillPoints }
          Object.entries(points).forEach(([skill, pts]) => {
            current[skill] = (current[skill] ?? 0) + pts
          })
          const evidence = evidenceOf(m)
          const existingLevels = [...(m.skillLevels ?? [])]
          Object.entries(current).forEach(([skill, pts]) => {
            const earnedLevel = skillLevelOf(pts, skill, evidence, levelInputsRef.current.rules)
            if (earnedLevel == null) return
            const idx = existingLevels.findIndex((sl) => sl.skill === skill)
            if (idx < 0) {
              existingLevels.push({ skill, level: earnedLevel })
            } else if (earnedLevel > existingLevels[idx].level) {
              existingLevels[idx] = { ...existingLevels[idx], level: earnedLevel }
            }
          })
          return { ...m, skillPoints: current, skillLevels: existingLevels }
        }),
      )
      setTasks((prev) => prev.map((t) => (t.id !== taskId ? t : { ...t, awardedPoints: points })))
      if (isRemoteConfigured) runRemote(remoteApi.awardSkillPoints(taskId, memberId, points))
    },
    [runRemote],
  )

  // 他団体での実績の持ち込み — awardSkillPointsと同じ「累計加算→レベル
  // 再計算」ロジックだが、タスクには紐付けない。加えて資格も重複を避けて
  // 追記する。共通スキル(DEFAULT_SKILL_OPTIONS)以外のキーは念のため無視する
  // (エクスポート側で既に絞り込み済みだが、手編集されたファイル対策)
  const importPortableRecord = useCallback(
    (memberId: string, skillPoints: SkillPoints, qualifications: Qualification[]) => {
      const commonSkills = new Set(DEFAULT_SKILL_OPTIONS)
      // 本人が自分の分を持ち込む時は、点数を足さない(GAS の importPortableRecord_ と同じ。代表は除く)
      const me = members.find((m) => m.id === currentUserId)
      const selfImport = memberId === currentUserId && !isTopRoleRef(roles, me?.role)
      const filteredPoints = selfImport ? {} : Object.fromEntries(
        Object.entries(skillPoints).filter(([skill]) => commonSkills.has(skill)),
      )
      setMembers((prev) =>
        prev.map((m) => {
          if (m.id !== memberId) return m
          const current = { ...m.skillPoints }
          Object.entries(filteredPoints).forEach(([skill, pts]) => {
            current[skill] = (current[skill] ?? 0) + pts
          })
          const existingQualifications = m.qualifications ?? []
          const existingKeys = new Set(
            existingQualifications.map((q) => `${q.name}|${q.acquiredDate ?? ''}`),
          )
          const newQualifications = qualifications.filter(
            (q) => !existingKeys.has(`${q.name}|${q.acquiredDate ?? ''}`),
          )
          const mergedQualifications = [...existingQualifications, ...newQualifications]
          const existingLevels = [...(m.skillLevels ?? [])]
          Object.entries(current).forEach(([skill, pts]) => {
            const earnedLevel = skillLevelOf(pts, skill, evidenceOf(m, mergedQualifications), levelInputsRef.current.rules)
            if (earnedLevel == null) return
            const idx = existingLevels.findIndex((sl) => sl.skill === skill)
            if (idx < 0) {
              existingLevels.push({ skill, level: earnedLevel })
            } else if (earnedLevel > existingLevels[idx].level) {
              existingLevels[idx] = { ...existingLevels[idx], level: earnedLevel }
            }
          })
          return {
            ...m,
            skillPoints: current,
            skillLevels: existingLevels,
            qualifications: mergedQualifications,
          }
        }),
      )
      if (isRemoteConfigured)
        runRemote(remoteApi.importPortableRecord(memberId, filteredPoints, qualifications))
    },
    [runRemote, members, currentUserId, roles],
  )

  // 検定定義の更新（Admin）
  const updateQuizDefinitions = useCallback(
    (quizzes: QuizDefinition[]) => {
      setQuizDefinitions(quizzes)
      if (isSettingsConfigured) runRemote(remoteApi.updateQuizDefinitions(quizzes))
    },
    [runRemote],
  )

  // LRN-001: 学習コンテンツ定義の更新（Admin）
  const updateLearningContents = useCallback(
    (contents: LearningContent[]) => {
      setLearningContents(contents)
      if (isSettingsConfigured) runRemote(remoteApi.updateLearningContents(contents))
    },
    [runRemote],
  )

  // LRN-002: 学習コース定義の更新（Admin）
  const updateLearningCourses = useCallback(
    (courses: LearningCourse[]) => {
      setLearningCourses(courses)
      if (isSettingsConfigured) runRemote(remoteApi.updateLearningCourses(courses))
    },
    [runRemote],
  )

  // LRN-006: 研修プログラム定義の更新（Admin）
  const updateTrainingPrograms = useCallback(
    (programs: TrainingProgram[]) => {
      setTrainingPrograms(programs)
      if (isSettingsConfigured) runRemote(remoteApi.updateTrainingPrograms(programs))
    },
    [runRemote],
  )

  // FRM-006: アンケート設問の更新（Admin）
  const updateSurveyQuestions = useCallback(
    (questions: SurveyQuestion[]) => {
      setSurveyQuestions(questions)
      if (isSettingsConfigured) runRemote(remoteApi.updateSurveyQuestions(questions))
    },
    [runRemote],
  )

  // レーダーチャート軸の更新（Admin）
  const updateRadarAxes = useCallback(
    (axes: RadarAxis[]) => {
      setRadarAxes(axes)
      if (isSettingsConfigured) runRemote(remoteApi.updateRadarAxes(axes))
    },
    [runRemote],
  )

  // 人材DBのカスタム列定義の更新（Admin > Tags）
  const updateCustomMemberColumns = useCallback(
    (columns: CustomMemberColumn[]) => {
      setCustomMemberColumns(columns)
      if (isSettingsConfigured) runRemote(remoteApi.updateCustomMemberColumns(columns))
    },
    [runRemote],
  )

  // 人材DBのカスタム列の値を1件更新する。既存のcustomFieldsとマージした
  // 完全なオブジェクトを送る（updateCareerGoals等と同じ「まとめて送る」方式）
  const updateCustomField = useCallback(
    (memberId: string, key: string, value: string) => {
      const member = members.find((m) => m.id === memberId)
      const merged = { ...(member?.customFields ?? {}), [key]: value }
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, customFields: merged } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateCustomFields(memberId, merged))
    },
    [members, runRemote],
  )

  // 検定を受験する（メンバー）— remote がある場合はサーバーで採点、なければ
  // クライアント側でスコアを計算してスキルレベルを楽観的更新する。
  const submitQuizResult = useCallback(
    async (quizId: string, memberId: string, answers: number[]): Promise<{ passed: boolean; score: number }> => {
      const quiz = quizDefinitions.find((q) => q.id === quizId)
      if (!quiz) return { passed: false, score: 0 }

      const localScore = () => {
        const correct = answers.filter((ans, i) => ans === quiz.questions[i]?.correctIndex).length
        return Math.round((correct / Math.max(1, quiz.questions.length)) * 100)
      }

      if (isRemoteConfigured) {
        try {
          const result = await remoteApi.submitQuizResult(quizId, memberId, answers)
          if (result.passed) {
            setMembers((prev) =>
              prev.map((m) => {
                if (m.id !== memberId) return m
                // 合格を記録する(レベルの条件「検定の合格」。GAS も同じように quiz_passes_json に残す)
                const quizPasses = [...(m.quizPasses ?? []).filter((p) => p.quizId !== quiz.id), { quizId: quiz.id, skill: quiz.targetSkill, level: quiz.targetLevel, at: new Date().toISOString() }]
                if (result.newLevel == null) return { ...m, quizPasses }
                const existing = [...(m.skillLevels ?? [])]
                const idx = existing.findIndex((sl) => sl.skill === quiz.targetSkill)
                const nl = result.newLevel as SkillLevelValue
                if (idx < 0) {
                  existing.push({ skill: quiz.targetSkill, level: nl })
                } else if (nl > existing[idx].level) {
                  existing[idx] = { ...existing[idx], level: nl }
                }
                return { ...m, skillLevels: existing, quizPasses }
              }),
            )
          }
          return result
        } catch (err) {
          // 正解番号は全権管理者以外には届かない(サーバー側で採点する)ため、
          // 手元での採点に切り替えず、エラーとして扱う
          reportRemoteError(err)
          throw err
        }
      } else {
        const score = localScore()
        const passed = score >= quiz.passRate
        if (passed) {
          setMembers((prev) =>
            prev.map((m) => {
              if (m.id !== memberId) return m
              const quizPasses = [...(m.quizPasses ?? []).filter((p) => p.quizId !== quiz.id), { quizId: quiz.id, skill: quiz.targetSkill, level: quiz.targetLevel, at: new Date().toISOString() }]
              const existing = [...(m.skillLevels ?? [])]
              const idx = existing.findIndex((sl) => sl.skill === quiz.targetSkill)
              if (idx >= 0 && quiz.targetLevel <= existing[idx].level) return { ...m, quizPasses }
              if (idx < 0) {
                existing.push({ skill: quiz.targetSkill, level: quiz.targetLevel })
              } else {
                existing[idx] = { ...existing[idx], level: quiz.targetLevel }
              }
              // SKL-009: skill_points_jsonもレベルと整合させる。検定合格を
              // 「認定」の根拠として扱い、そのスキルの点数の一覧の targetLevel 分まで
              // ポイントを底上げする(検定の合格で、そのレベルになる。GAS と同じ)
              const minPointsForLevel = levelPointsFor(levelInputsRef.current.rules, quiz.targetSkill)[quiz.targetLevel - 1]
              const currentPoints = { ...m.skillPoints }
              if ((currentPoints[quiz.targetSkill] ?? 0) < minPointsForLevel) {
                currentPoints[quiz.targetSkill] = minPointsForLevel
              }
              return { ...m, skillLevels: existing, skillPoints: currentPoints, quizPasses }
            }),
          )
        }
        return { passed, score }
      }
    },
    [quizDefinitions, reportRemoteError],
  )

  // ---- Phase 5: 経費申請・カスタムフォーム コールバック --------------------

  const updateExpenseCategories = useCallback(
    (categories: ExpenseCategory[]) => {
      setExpenseCategories(categories)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('expense_categories', JSON.stringify(categories)))
    },
    [runRemote],
  )

  const submitExpenseApplication = useCallback(
    (application: Omit<ExpenseApplication, 'id' | 'approvals' | 'currentStepIndex' | 'status' | 'createdAt'>) => {
      const newApp: ExpenseApplication = {
        ...application,
        id: crypto.randomUUID(),
        approvals: [],
        currentStepIndex: 0,
        status: 'pending',
        createdAt: new Date().toISOString(),
      }
      setExpenseApplications((prev) => [newApp, ...prev])
      // GAS が決めた ID に差し替える(申請者・作った日時・承認の段も GAS が決める)
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.submitExpenseApplication(newApp).then((res) => {
            if (res?.id) setExpenseApplications((prev) => prev.map((a) => (a.id === newApp.id ? { ...a, id: res.id } : a)))
          }),
        )
      }
    },
    [runRemote],
  )

  const approveExpenseStep = useCallback(
    (applicationId: string, stepId: string, comment?: string) => {
      const actorId = currentUserId ?? ''
      setExpenseApplications((prev) =>
        prev.map((app) => {
          if (app.id !== applicationId) return app
          // GAS と同じ決まり: 承認待ちの申請だけ。同じ人の2回目の承認は数えない(processExpenseStep_)
          if (app.status !== 'pending') return app
          const step = app.approvalSteps[app.currentStepIndex]
          if (stepApproverIds(app.approvals, step?.id).includes(actorId)) return app
          const record: ApprovalRecord = {
            stepId,
            memberId: actorId,
            at: new Date().toISOString(),
            action: 'approved',
            comment,
          }
          const approvals = [...app.approvals, record]
          const needed = approvalStepNeeded(step, members, roles)
          const nextStepIndex = stepApproverIds(approvals, step?.id).length >= needed ? app.currentStepIndex + 1 : app.currentStepIndex
          const status = nextStepIndex >= app.approvalSteps.length ? 'approved' : 'pending'
          return { ...app, approvals, currentStepIndex: nextStepIndex, status }
        }),
      )
      if (isRemoteConfigured) runRemote(remoteApi.approveExpenseStep(applicationId, stepId, actorId, comment))
    },
    [currentUserId, members, roles, runRemote],
  )

  const rejectExpense = useCallback(
    (applicationId: string, reason: string) => {
      setExpenseApplications((prev) =>
        prev.map((app) =>
          app.id === applicationId ? { ...app, status: 'rejected', rejectionReason: reason } : app,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.rejectExpense(applicationId, reason))
    },
    [runRemote],
  )

  const withdrawExpense = useCallback(
    (applicationId: string) => {
      setExpenseApplications((prev) =>
        prev.map((app) =>
          app.id === applicationId ? { ...app, status: 'withdrawn' } : app,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.withdrawExpense(applicationId))
    },
    [runRemote],
  )

  // EXP-008: 却下と別の「差し戻し」— 申請者が修正して再提出できる
  const returnExpense = useCallback(
    (applicationId: string, reason: string) => {
      setExpenseApplications((prev) =>
        prev.map((app) =>
          app.id === applicationId ? { ...app, status: 'returned', rejectionReason: reason } : app,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.returnExpense(applicationId, reason))
    },
    [runRemote],
  )

  // EXP-008: 差し戻された申請を、IDを変えずに更新して再提出する（新規作成ではない）
  const resubmitExpense = useCallback(
    (
      applicationId: string,
      fields: {
        amount: number
        categoryId: string
        receiptUrl?: string
        justification?: string
        purpose?: string
        customFieldAnswers?: Record<string, string>
      },
    ) => {
      setExpenseApplications((prev) =>
        prev.map((app) => {
          if (app.id !== applicationId) return app
          const category = expenseCategories.find((c) => c.id === fields.categoryId)
          const approvalSteps = category?.approvalSteps ?? app.approvalSteps
          return {
            ...app,
            ...fields,
            approvalSteps,
            approvals: [],
            currentStepIndex: 0,
            status: 'pending',
            rejectionReason: '',
          }
        }),
      )
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.resubmitExpense(applicationId, fields),
        )
      }
    },
    [runRemote, expenseCategories],
  )

  // アンケート回答（item 22/30）— Membersシートのsurvey_responses_json列
  // (メンバーごとの回答履歴)からderiveする。新規シートを増やさず、既存の
  // 公開CSV(Members)だけで完結させるため、独立したstate/fetchは持たない。
  const surveyResponses = useMemo<SurveyResponse[]>(
    () =>
      members.flatMap((m) =>
        (m.surveyResponses ?? []).map((r) => ({
          id: r.id,
          memberId: m.id,
          submittedAt: r.submittedAt,
          answers: r.answers,
        })),
      ),
    [members],
  )

  // アンケート回答（item 22/30）— 新規シートを増やさず、Membersシートの
  // survey_responses_json列(そのメンバー自身の回答履歴の配列)に保存する。
  // submitExpenseApplicationと同じく、クライアント側で仮生成したidを
  // そのままローカルstateで使い続ける（GAS側は別途idを採番するが、次回の
  // 公開CSV再取得までは一致させる必要がない）
  const submitSurveyResponse = useCallback(
    (answers: Record<string, number | string>) => {
      if (!currentUserId) return
      const newEntry = { id: crypto.randomUUID(), submittedAt: new Date().toISOString(), answers }
      setMembers((prev) =>
        prev.map((m) =>
          m.id === currentUserId
            ? { ...m, surveyResponses: [...(m.surveyResponses ?? []), newEntry] }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.submitSurveyResponse(answers))
    },
    [currentUserId, runRemote],
  )

  const updateCustomFormDefs = useCallback(
    (forms: CustomFormDef[]) => {
      setCustomFormDefs(forms)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('custom_form_defs', JSON.stringify(forms)))
    },
    [runRemote],
  )

  const submitCustomForm = useCallback(
    (formId: string, answers: Record<string, string | number>) => {
      const form = customFormDefs.find((f) => f.id === formId)
      if (!form || !currentUserId) return
      const submission: CustomFormSubmission = {
        id: crypto.randomUUID(),
        formId,
        submitterId: currentUserId,
        answers,
        approvals: [],
        currentStepIndex: 0,
        status: 'pending',
        createdAt: new Date().toISOString(),
      }
      setCustomFormSubmissions((prev) => [submission, ...prev])
      // GAS が決めた ID に差し替える(提出者・作った日時も GAS が決める)
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.submitCustomForm(submission).then((res) => {
            if (res?.id) setCustomFormSubmissions((prev) => prev.map((x) => (x.id === submission.id ? { ...x, id: res.id } : x)))
          }),
        )
      }
    },
    [customFormDefs, currentUserId, runRemote],
  )

  // REP-004: 日報・週報をGASへ送信する。永続化はDailyReportsシート側で
  // 行うため、ここではグローバルstateを持たない(daily-report-screen.tsx
  // 自身がlocalStorageでper-member履歴を管理している)。
  const submitDailyReport = useCallback(
    (report: DailyReportEntry) => {
      if (isRemoteConfigured) runRemote(remoteApi.submitDailyReport(report))
    },
    [runRemote],
  )

  // REP-005: 管理者の日報・週報閲覧画面が開いたタイミングで明示的に呼ぶ
  // 読み取り専用フェッチ。経費申請のように「書き込みはGASにあるが読み取りは
  // ローカルstateのみ」という状態を繰り返さないよう、グローバルstateに
  // キャッシュせず呼び出しのたびに最新を取得する設計にしている。
  const fetchDailyReports = useCallback((): Promise<DailyReportEntry[]> => {
    if (!isRemoteConfigured) return Promise.resolve([])
    return remoteApi.fetchDailyReports().catch((err) => {
      reportRemoteError(err)
      throw err
    })
  }, [reportRemoteError])

  const approveFormStep = useCallback(
    (submissionId: string, stepId: string, comment?: string) => {
      const actorId = currentUserId ?? ''
      setCustomFormSubmissions((prev) =>
        prev.map((sub) => {
          if (sub.id !== submissionId) return sub
          // GAS と同じ決まり: 承認待ちの申請だけ。同じ人の2回目の承認は数えない(processFormStep_)
          if (sub.status !== 'pending') return sub
          const form = customFormDefs.find((f) => f.id === sub.formId)
          const step = form?.approvalSteps[sub.currentStepIndex]
          if (stepApproverIds(sub.approvals, step?.id).includes(actorId)) return sub
          const record: ApprovalRecord = {
            stepId,
            memberId: actorId,
            at: new Date().toISOString(),
            action: 'approved',
            comment,
          }
          const approvals = [...sub.approvals, record]
          const needed = approvalStepNeeded(step, members, roles)
          const nextStepIndex = stepApproverIds(approvals, step?.id).length >= needed ? sub.currentStepIndex + 1 : sub.currentStepIndex
          const totalSteps = form?.approvalSteps.length ?? 0
          const status = nextStepIndex >= totalSteps ? 'approved' : 'pending'
          return { ...sub, approvals, currentStepIndex: nextStepIndex, status }
        }),
      )
      if (isRemoteConfigured) runRemote(remoteApi.approveFormStep(submissionId, stepId, actorId, comment))
    },
    [currentUserId, customFormDefs, members, roles, runRemote],
  )

  const rejectFormSubmission = useCallback(
    (submissionId: string, reason: string) => {
      setCustomFormSubmissions((prev) =>
        prev.map((sub) =>
          sub.id === submissionId ? { ...sub, status: 'rejected', rejectionReason: reason } : sub,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.rejectFormSubmission(submissionId, reason))
    },
    [runRemote],
  )

  // ---- 採用支援（候補者） ---------------------------------------------------

  const addCandidate = useCallback(
    (candidate: Omit<Candidate, 'id' | 'status' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString()
      const newCandidate: Candidate = {
        ...candidate,
        id: crypto.randomUUID(),
        status: 'candidate',
        createdAt: now,
        updatedAt: now,
      }
      setCandidates((prev) => [newCandidate, ...prev])
      if (isRemoteConfigured) runRemote(remoteApi.addCandidate(candidate))
    },
    [runRemote],
  )

  const updateCandidate = useCallback(
    (
      candidateId: string,
      fields: Partial<Pick<Candidate, 'name' | 'email' | 'phone' | 'resumeText' | 'interviewNotes' | 'status'>>,
    ) => {
      setCandidates((prev) =>
        prev.map((c) => (c.id === candidateId ? { ...c, ...fields, updatedAt: new Date().toISOString() } : c)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateCandidate(candidateId, fields))
    },
    [runRemote],
  )

  const removeCandidate = useCallback(
    (candidateId: string) => {
      setCandidates((prev) => prev.filter((c) => c.id !== candidateId))
      if (isRemoteConfigured) runRemote(remoteApi.removeCandidate(candidateId))
    },
    [runRemote],
  )

  // 候補者を正式なMemberとして登録する。Candidatesシートの行は自動削除しない
  // （手動でremoveCandidateするまで残る）ため、ローカルstateもここでは消さず
  // statusを'hired'にするだけに留める。
  const convertCandidateToMember = useCallback(
    (candidateId: string, role?: string, sendInvite = false): Promise<import('./remote').MemberInviteResult | undefined> => {
      setCandidates((prev) =>
        prev.map((c) => (c.id === candidateId ? { ...c, status: 'hired', updatedAt: new Date().toISOString() } : c)),
      )
      if (!isRemoteConfigured) return Promise.resolve(undefined)
      const saving = remoteApi.convertCandidateToMember(candidateId, role, sendInvite)
      runRemote(saving)
      return saving.then((r) => r?.invite, () => undefined)
    },
    [runRemote],
  )

  // item 1: 初ログイン時（既存タスクが0件）に初期タスクセットを自動付与。
  // Settingsシートの initial_tasks_json キーで上書き可能。未設定時はハードコードの3件。
  const INITIAL_TASKS_KEY = 'ohsumi-initial-tasks-given'
  const HARDCODED_INITIAL_TASKS = [
    { name: 'Ohsumiの使い方を確認する', description: 'まずINPUT画面で「今日やること」を入力し、承認を受けてみましょう。' },
    { name: 'プロフィールを設定する', description: 'ヘッダーのアカウントメニュー →「プロフィール」でやりたいこととスキルを登録しましょう。' },
    { name: 'チームメンバーのタスクを確認する', description: 'OUTPUT →「一覧」タブで組織のタスク全体を把握しましょう。' },
  ]
  const login = useCallback(
    (userId: string) => {
      setCurrentUserId(userId)
      setModeState('output')

      // lastLogin を現在時刻で更新
      const nowIso = new Date().toISOString()
      setMembers((prev) => prev.map((m) => m.id === userId ? { ...m, lastLogin: nowIso } : m))
      // GAS がログインの中で記録していなければ送る(以前の GAS・ロックを取れなかった時)
      if (isRemoteConfigured && !lastLoginRecordedRef.current) runRemote(remoteApi.updateLastLogin(userId))
      lastLoginRecordedRef.current = false

      // GAS につながっている時は、画面だけで初期タスクを作らない。画面だけのタスクは GAS に
      // 保存されず(完了にしても保存できない)、端末ごとに何度も付くため。初期タスクは、メンバーを足した時に GAS が作る
      // (gas/src/19-projects-members.gs の createInitialTasksForMember_)
      if (isRemoteConfigured) return

      // 既に初期タスクを付与済みか、タスクが存在する場合はスキップ
      try {
        const given = window.localStorage.getItem(INITIAL_TASKS_KEY)
        const givenIds: string[] = given ? JSON.parse(given) : []
        if (givenIds.includes(userId)) return
      } catch { /* ignore */ }

      setTasks((prevTasks) => {
        // REC-006: 「組織にタスクが1件もない場合のみ」ではなく「このメンバーに
        // まだ初期タスクを付与していない場合」で発火を制御する（上のgivenIds
        // チェックが本来の判定）。他のタスクが既にあっても2人目以降の新規
        // メンバーに初期タスクを付与できるよう、組織全体のタスク有無は見ない。
        const now = new Date().toISOString()
        const base = { assigneeIds: [userId], status: 'todo' as const, progressHistory: [] as import('./types').ProgressEntry[], department: UNCATEGORIZED_DEPARTMENT, category: '未分類', skills: [], priority: 'medium' as const, difficulty: 'beginner' as const, deadline: null, createdAt: now, lastActivity: todayStr() }
        const taskDefs = initialTasksFromSettings.length ? initialTasksFromSettings : HARDCODED_INITIAL_TASKS
        const newTasks: import('./types').Task[] = taskDefs.map((t, i) => ({
          ...base,
          id: `init-${userId}-${i + 1}`,
          name: t.name,
          description: t.description,
          projectId: projects[0]?.id ?? 'default',
        }))
        try {
          const given = window.localStorage.getItem(INITIAL_TASKS_KEY)
          const givenIds: string[] = given ? JSON.parse(given) : []
          window.localStorage.setItem(INITIAL_TASKS_KEY, JSON.stringify([...givenIds, userId]))
        } catch { /* ignore */ }
        return [...prevTasks, ...newTasks]
      })
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projects, runRemote, initialTasksFromSettings],
  )

  // keepDrafts: ログインが切れた・ログインし直す時は、書きかけ(INPUT の下書き)と送れなかった文章を消さない。
  // 自分でログアウトした時は消す(共有の端末に残さない)
  const endSession = useCallback((keepDrafts: boolean) => {
    setCurrentUserId(null)
    setCalendarToken(null)
    setLoadError(null)
    // 保存したセッショントークンを消し、Google の自動ログインも止める
    clearSession()
    if (isRemoteConfigured) {
      // 読み込んだデータはメモリにだけ持っているので、ここで破棄する
      setMembers([])
      setProjects([])
      setTasks([])
      setExpenseApplications([])
      // 採用の候補者(個人情報)とフォームの回答も、メモリから消す
      setCandidates([])
      setCustomFormSubmissions([])
      setInputs(SEED_INPUTS)
      dataVersionRef.current = undefined
      setServerCapabilities(null)
      setAdminLinks(null)
      setRemoteStatus('idle')
      setSettingsReady(false)
    }
    clearFileCache()
    clearTranslateCache()
    clearPerUserBrowserData(keepDrafts)
    if (!keepDrafts) clearUnsentTexts()
    // このページで Google のログインを準備済み(initialize を呼んだ)なら、ページを読み込み直して
    // ログイン画面を出す。同じページで initialize を2回呼ぶと、GIS が警告を出し、表示中の
    // 自動ログインが中断されるため(新しい nonce は、読み込み直した後の1回目の initialize で渡す)
    if (isRemoteConfigured && googleSignInInitializedThisPage()) reloadPage()
  }, [])
  const logout = useCallback(() => endSession(false), [endSession])
  const restartLogin = useCallback(() => endSession(true), [endSession])

  // セッションが無効になった(期限切れ・全端末でログアウト・鍵の変更など)ら、ログイン画面に戻す。
  // 書きかけは消さず、送れなかった文章は読み込み直した画面でコピーできるように残す
  useEffect(() => {
    const onEnded = (e: Event) => {
      const texts = ((e as CustomEvent<{ texts?: string[] }>).detail?.texts ?? []).filter(Boolean)
      if (texts.length) {
        keepUnsentTexts('sessionEnded', texts)
        setReadOnlyNotice({ texts, at: Date.now(), kind: 'sessionEnded' })
      }
      endSession(true)
    }
    window.addEventListener(SESSION_ENDED_EVENT, onEnded)
    return () => window.removeEventListener(SESSION_ENDED_EVENT, onEnded)
  }, [endSession])

  // 今の団体の接続先が変わった・停止した・見つからなくなった(レジストリに裏で確かめ直した結果。
  // org-directory.ts): その団体のログインを終え、知らせを出すログイン画面に読み込み直す
  useEffect(() => {
    const onChanged = (e: Event) => {
      const { orgId, notice, texts } = (e as CustomEvent<{ orgId: string; notice: LoginNotice; texts?: string[] }>).detail
      if (orgId !== getActiveOrg().orgId) return
      // 提供停止で断られた時に送ろうとした文章は、読み込み直した画面でコピーできるように残す
      if (texts?.length) keepUnsentTexts('orgSuspended', texts)
      setLoginNotice(notice)
      clearSession(orgId)
      reloadPage()
    }
    window.addEventListener(ORG_CHANGED_EVENT, onChanged)
    return () => window.removeEventListener(ORG_CHANGED_EVENT, onChanged)
  }, [])

  const revokeAllMySessions = useCallback(async () => {
    await remoteApi.revokeMySessions()
    logout()
  }, [logout])

  const revokeMemberSessions = useCallback(async (memberId: string) => {
    await remoteApi.revokeMemberSessions(memberId)
  }, [])

  // 新規ログイン: データが反映された後で login() を呼ぶ(login() は読み込んだ
  // プロジェクトや初期タスクの設定を使うため)
  useEffect(() => {
    if (!pendingLoginId || remoteStatus !== 'ready') return
    login(pendingLoginId)
    setPendingLoginId(null)
  }, [pendingLoginId, remoteStatus, login])

  const setMode = useCallback((m: Mode) => setModeState(m), [])

  // these option pools sync to the Settings sheet when configured (see
  // gas/README.md) — each mutator computes the full next list explicitly
  // (rather than an opaque setState updater) so it can push that same
  // value to remoteApi.updateSetting right alongside the local update
  const addSkillOption = useCallback(
    (name: string) => {
      const v = name.trim()
      if (!v || skillOptions.includes(v)) return
      const next = [...skillOptions, v]
      setSkillOptions(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('skill_options', next.join(',')))
    },
    [skillOptions, runRemote],
  )
  const removeSkillOption = useCallback(
    (name: string) => {
      const next = skillOptions.filter((s) => s !== name)
      setSkillOptions(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('skill_options', next.join(',')))
    },
    [skillOptions, runRemote],
  )
  const addCategoryOption = useCallback(
    (name: string) => {
      const v = name.trim()
      if (!v || categoryOptions.includes(v)) return
      const next = [...categoryOptions, v]
      setCategoryOptions(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('category_options', next.join(',')))
    },
    [categoryOptions, runRemote],
  )
  const removeCategoryOption = useCallback(
    (name: string) => {
      const next = categoryOptions.filter((c) => c !== name)
      setCategoryOptions(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('category_options', next.join(',')))
    },
    [categoryOptions, runRemote],
  )

  const addRoleLevel = useCallback(
    (name: string, opts?: { restricted?: boolean; capabilities?: Capability[] }) => {
      const v = name.trim()
      if (!v || roles.some((r) => r.name === v || r.id === v)) return
      // 移行前は役職名が ID を兼ねる
      const role: RoleDef = { id: rolesFromSetting ? newRoleId() : v, name: v, tier: 'admin', restricted: opts?.restricted ?? false }
      if (opts?.capabilities) role.capabilities = normalizeCapabilities(opts.capabilities)
      saveRoles([...roles, role])
    },
    [roles, rolesFromSetting, saveRoles],
  )
  // 役職を削除する。使っているメンバーは moveToRoleId の役職に移す(GAS の deleteRole)
  const removeRoleLevel = useCallback(
    (roleId: string, moveToRoleId?: string) => {
      const next = roles.filter((r) => r.id !== roleId)
      setStoredRoles(next.filter((r) => storedRoles.some((sr) => sr.id === r.id)))
      if (moveToRoleId) {
        setMembers((prev) => prev.map((m) => (sameRole(roles, m.role, roleId) ? { ...m, role: moveToRoleId } : m)))
      }
      if (isSettingsConfigured) runRemote(remoteApi.deleteRole(roleId, moveToRoleId))
    },
    [roles, storedRoles, runRemote],
  )

  const reorderRoleLevel = useCallback(
    (roleId: string, direction: 'up' | 'down') => {
      const idx = roles.findIndex((r) => r.id === roleId)
      const swap = direction === 'up' ? idx - 1 : idx + 1
      // 一般の役職はいつも先頭
      if (idx <= 0 || swap <= 0 || swap >= roles.length) return
      const next = [...roles]
      ;[next[idx], next[swap]] = [next[swap], next[idx]]
      saveRoles(next)
    },
    [roles, saveRoles],
  )

  const renameRole = useCallback(
    (roleId: string, name: string) => {
      const v = name.trim()
      if (!v || roles.some((r) => r.id !== roleId && r.name === v)) return
      updateRoleDef(roleId, { name: v })
    },
    [roles, updateRoleDef],
  )

  const setRoleTier = useCallback(
    (roleId: string, tier: 'top' | 'admin') => updateRoleDef(roleId, tier === 'top' ? { tier, restricted: undefined } : { tier, restricted: false }),
    [updateRoleDef],
  )

  const toggleRestrictedRole = useCallback(
    (roleId: string) => {
      const role = roles.find((r) => r.id === roleId)
      if (!role || role.tier !== 'admin') return
      updateRoleDef(roleId, { restricted: !role.restricted })
    },
    [roles, updateRoleDef],
  )

  const setRolePermissions = useCallback(
    // 新しい形の印を付けて保存する(次に読む時に、以前のキーとして読み替えないように)
    (roleId: string, sections: AdminSection[]) => updateRoleDef(roleId, { sections: sectionsForSave(sections) as AdminSection[] }),
    [updateRoleDef],
  )
  const roleCapabilitiesOf = useCallback((roleId: string) => roleCapabilities(roles, roleId), [roles])
  const setRoleCapabilities = useCallback(
    // 管理者の役職だけ(最上位はいつもすべて、一般には渡さない)。GAS は最上位の役職の人の保存だけ受け付ける
    (roleId: string, capabilities: Capability[]) => {
      const role = roles.find((r) => r.id === roleId)
      if (!role || role.tier !== 'admin') return
      updateRoleDef(roleId, { capabilities: normalizeCapabilities(capabilities) })
    },
    [roles, updateRoleDef],
  )

  // ---- 部門 ----
  const saveDepartments = useCallback(
    (next: DepartmentDef[]) => {
      setDepartments(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateDepartments(next))
    },
    [runRemote],
  )
  const addDepartment = useCallback(
    (name: string) => {
      const v = name.trim()
      if (!v || v === UNCATEGORIZED_NAME || departments.some((d) => d.name === v)) return
      saveDepartments([...departments, { id: newDepartmentId(), name: v }])
    },
    [departments, saveDepartments],
  )
  const renameDepartment = useCallback(
    (id: string, name: string) => {
      const v = name.trim()
      if (!v || v === UNCATEGORIZED_NAME || departments.some((d) => d.id !== id && d.name === v)) return
      saveDepartments(departments.map((d) => (d.id === id ? { ...d, name: v } : d)))
    },
    [departments, saveDepartments],
  )
  const reorderDepartment = useCallback(
    (id: string, direction: 'up' | 'down') => {
      const idx = departments.findIndex((d) => d.id === id)
      const swap = direction === 'up' ? idx - 1 : idx + 1
      if (idx < 0 || swap < 0 || swap >= departments.length) return
      const next = [...departments]
      ;[next[idx], next[swap]] = [next[swap], next[idx]]
      saveDepartments(next)
    },
    [departments, saveDepartments],
  )
  const restoreDepartment = useCallback(
    (id: string) => {
      saveDepartments(departments.map((d) => (d.id === id ? { id: d.id, name: d.name } : d)))
    },
    [departments, saveDepartments],
  )
  const removeDepartment = useCallback(
    (id: string) => {
      // 画面の上での判断(GAS も同じ基準で、シート全体を見て決める)
      const used =
        tasks.some((t) => t.department === id) ||
        Object.values(projectTemplates).some((items) => items.some((it) => it.department === id)) ||
        taskSetTemplates.some((tpl) => tpl.items.some((it) => it.department === id)) ||
        recurringRules.some((r) => r.department === id) ||
        members.some((m) => (m.permissionOverrides ?? []).some((ov) => ov.targetType === 'department' && ov.targetId === id))
      setDepartments((prev) =>
        used ? prev.map((d) => (d.id === id ? { ...d, archived: true } : d)) : prev.filter((d) => d.id !== id),
      )
      if (isSettingsConfigured) {
        remoteApi
          .deleteDepartment(id)
          .then((res) => {
            setDepartments(res.departments)
            setRemoteError(null)
          })
          .catch(reportRemoteError)
      }
    },
    [tasks, projectTemplates, taskSetTemplates, recurringRules, members, reportRemoteError],
  )
  const moveDepartmentTasks = useCallback(
    (fromId: string, toId: string) => {
      setTasks((prev) => prev.map((t) => (t.department === fromId ? { ...t, department: toId } : t)))
      if (isRemoteConfigured) runRemote(remoteApi.moveDepartmentTasks(fromId, toId))
    },
    [runRemote],
  )

  const setProjectTemplateTasks = useCallback(
    (type: string, tasksForType: ProjectTemplateTask[]) => {
      const next = { ...projectTemplates, [type]: tasksForType }
      setProjectTemplates(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('project_templates', JSON.stringify(next)))
    },
    [projectTemplates, runRemote],
  )
  const removeProjectType = useCallback(
    (type: string) => {
      const next = { ...projectTemplates }
      delete next[type]
      setProjectTemplates(next)
      if (isSettingsConfigured)
        runRemote(remoteApi.updateSetting('project_templates', JSON.stringify(next)))
    },
    [projectTemplates, runRemote],
  )

  // 業務テンプレート (item 1) — reusable, on-demand task-set templates
  // (distinct from projectTemplates above, which only auto-apply once at
  // project creation, keyed by project type)
  const addTaskSetTemplate = useCallback(
    (name: string, description: string) => {
      const trimmed = name.trim()
      if (!trimmed) return
      const entry: TaskSetTemplate = {
        id: `tst-${Math.random().toString(36).slice(2, 9)}`,
        name: trimmed,
        description: description.trim() || undefined,
        items: [],
      }
      setTaskSetTemplates((prev) => {
        const next = [...prev, entry]
        if (isSettingsConfigured)
          runRemote(remoteApi.updateSetting('task_set_templates', JSON.stringify(next)))
        return next
      })
    },
    [runRemote],
  )
  const updateTaskSetTemplateItems = useCallback(
    (templateId: string, items: TaskSetTemplateItem[]) => {
      setTaskSetTemplates((prev) => {
        const next = prev.map((t) => (t.id === templateId ? { ...t, items } : t))
        if (isSettingsConfigured)
          runRemote(remoteApi.updateSetting('task_set_templates', JSON.stringify(next)))
        return next
      })
    },
    [runRemote],
  )
  const removeTaskSetTemplate = useCallback(
    (templateId: string) => {
      setTaskSetTemplates((prev) => {
        const next = prev.filter((t) => t.id !== templateId)
        if (isSettingsConfigured)
          runRemote(remoteApi.updateSetting('task_set_templates', JSON.stringify(next)))
        return next
      })
    },
    [runRemote],
  )

  // Generates real tasks (in the given project) from a template's items,
  // resolving each item's template-local dependsOn ids into real task ids
  // once the remote createTasks call (when configured) returns them.
  const applyTaskSetTemplate = useCallback(
    (templateId: string, projectId: string) => {
      const template = taskSetTemplates.find((t) => t.id === templateId)
      if (!template || template.items.length === 0) return

      const today = todayStr()
      const tempIdByItemId = new Map(
        template.items.map((item) => [item.id, `t-${Math.random().toString(36).slice(2, 9)}`]),
      )

      const newTasks: Task[] = template.items.map((item) => ({
        id: tempIdByItemId.get(item.id)!,
        name: item.name,
        description: '',
        projectId,
        department: item.department,
        assigneeIds: [],
        deadline: null,
        category: item.category,
        skills: item.skills,
        difficulty: item.difficulty,
        priority: item.priority,
        wikiPageIds: item.wikiPageIds?.length ? item.wikiPageIds : undefined,
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        // 業務テンプレート適用も通常のタスク登録と同様、承認フローを経由させる
        pendingApproval: true,
        dependsOnIds: (item.dependsOn ?? [])
          .map((localId) => tempIdByItemId.get(localId))
          .filter((id): id is string => !!id),
      }))

      setTasks((prev) => [...newTasks, ...prev])

      if (isRemoteConfigured) {
        const payloads = newTasks.map((t) => ({
          tempId: t.id,
          title: t.name,
          projectId,
          department: t.department,
          category: t.category,
          skills: t.skills,
          difficulty: t.difficulty,
          priority: t.priority,
          deadline: null,
          creatorId: currentUserId ?? undefined,
          pendingApproval: true,
          wikiPageIds: t.wikiPageIds,
        }))
        createTasksRemote(payloads, {
          onCreated: (realId) => {
            newTasks.forEach((t) => {
              if (!t.dependsOnIds || t.dependsOnIds.length === 0) return
              const resolvedId = realId.get(t.id)
              if (!resolvedId) return
              const resolvedDeps = t.dependsOnIds.map((depId) => realId.get(depId) ?? depId)
              runRemote(remoteApi.updateDependsOn(resolvedId, resolvedDeps))
            })
          },
        })
      }
    },
    [taskSetTemplates, currentUserId, createTasksRemote, runRemote],
  )

  // PRJ-016/017: 過去の実プロジェクトのタスクをコピーして現在のプロジェクトに
  // 取り込む。applyTaskSetTemplateと同じパターン(一括createTasks→id差し替え)
  // だが、テンプレート項目ではなく既存タスクをソースにする点が異なる。
  // 実績系フィールド(status/assigneeIds/deadline/startDate等)は新規タスクと
  // して扱うためリセットし、分類系フィールド(name/department/category/
  // skills/difficulty/priority/estimatedHours)のみ引き継ぐ。
  const importTasksFromProject = useCallback(
    (sourceProjectId: string, targetProjectId: string, taskIds: string[]) => {
      const sourceTasks = tasks.filter((t) => t.projectId === sourceProjectId && taskIds.includes(t.id))
      if (sourceTasks.length === 0) return

      const today = todayStr()
      const tempIdBySourceId = new Map(
        sourceTasks.map((t) => [t.id, `t-${Math.random().toString(36).slice(2, 9)}`]),
      )

      const newTasks: Task[] = sourceTasks.map((src) => ({
        id: tempIdBySourceId.get(src.id)!,
        name: src.name,
        description: '',
        projectId: targetProjectId,
        department: src.department,
        assigneeIds: [],
        deadline: null,
        startDate: null,
        category: src.category,
        skills: src.skills,
        difficulty: src.difficulty,
        priority: src.priority,
        estimatedHours: src.estimatedHours,
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        pendingApproval: false,
      }))

      setTasks((prev) => [...newTasks, ...prev])

      if (isRemoteConfigured) {
        const payloads = newTasks.map((t) => ({
          tempId: t.id,
          title: t.name,
          projectId: targetProjectId,
          department: t.department,
          category: t.category,
          skills: t.skills,
          difficulty: t.difficulty,
          priority: t.priority,
          deadline: null,
          startDate: null,
          estimatedHours: t.estimatedHours,
          creatorId: currentUserId ?? undefined,
          pendingApproval: false,
        }))
        createTasksRemote(payloads)
      }
    },
    [tasks, currentUserId, createTasksRemote],
  )

  // 定期タスク (item 2) — admin-defined recurring generation rules
  // 次の一覧を作ってから、画面に入れて1回だけ送る(setRecurringRules の中では送らない)
  const saveRecurringRules = useCallback(
    (next: RecurringTaskRule[]) => {
      setRecurringRules(next)
      if (isSettingsConfigured) runRemote(remoteApi.updateSetting('recurring_rules', JSON.stringify(next)))
    },
    [runRemote],
  )
  const addRecurringRule = useCallback(
    (rule: Omit<RecurringTaskRule, 'id' | 'active' | 'lastGeneratedDate'>) => {
      const entry: RecurringTaskRule = {
        ...rule,
        id: `rr-${Math.random().toString(36).slice(2, 9)}`,
        active: true,
      }
      saveRecurringRules([...recurringRules, entry])
    },
    [recurringRules, saveRecurringRules],
  )
  const removeRecurringRule = useCallback(
    (ruleId: string) => {
      saveRecurringRules(recurringRules.filter((r) => r.id !== ruleId))
    },
    [recurringRules, saveRecurringRules],
  )
  const toggleRecurringRule = useCallback(
    (ruleId: string) => {
      saveRecurringRules(recurringRules.map((r) => (r.id === ruleId ? { ...r, active: !r.active } : r)))
    },
    [recurringRules, saveRecurringRules],
  )
  const updateRecurringRule = useCallback(
    (ruleId: string, fields: Omit<RecurringTaskRule, 'id' | 'active' | 'lastGeneratedDate'>) => {
      saveRecurringRules(recurringRules.map((r) => (r.id === ruleId ? { ...r, ...fields } : r)))
    },
    [recurringRules, saveRecurringRules],
  )

  const addTasksFromInput = useCallback(
    (text: string, parsed: ParsedTask[], kind: 'text' | 'form' = 'text') => {
      const inputId = `in-${Math.random().toString(36).slice(2, 9)}`
      const now = new Date().toISOString()
      // 最終の活動日は、団体のタイムゾーンの今日(UTC の日付にすると、日本の朝9時前は前の日になる)
      const today = todayStr()
      const createdById = currentUserId ?? undefined

      const newTasks: Task[] = parsed.map((p) => ({
        id: `t-${Math.random().toString(36).slice(2, 9)}`,
        name: p.name,
        description: p.description ?? '',
        projectId: p.projectId,
        department: p.department,
        assigneeIds: p.assigneeIds ?? [],
        startDate: p.startDate ?? null,
        deadline: p.deadline,
        dueTime: p.dueTime ?? null,
        category: p.category,
        skills: p.skills,
        difficulty: p.difficulty,
        priority: p.priority,
        status: 'todo',
        lastActivity: today,
        originalInputId: inputId,
        createdById,
        createdAt: now,
        progressHistory: [],
        pendingApproval: true,
        visibility: p.visibility ?? 'all',
        estimatedHours: p.estimatedHours,
        importance: p.importance,
      }))

      const input: TaskInput = {
        id: inputId,
        text,
        createdById: createdById ?? '',
        createdAt: now,
        generatedTaskIds: newTasks.map((t) => t.id),
        kind,
      }

      setTasks((prev) => [...newTasks, ...prev])
      setInputs((prev) => [input, ...prev])

      if (isRemoteConfigured) {
        const payloads = newTasks.map((t, i) =>
          toCreatePayload(t.id, parsed[i], createdById, inputId),
        )
        createTasksRemote(payloads, {
          onCreated: (realId) =>
            setInputs((prev) =>
              prev.map((inp) =>
                inp.id === inputId
                  ? {
                      ...inp,
                      generatedTaskIds: inp.generatedTaskIds.map(
                        (tid) => realId.get(tid) ?? tid,
                      ),
                    }
                  : inp,
              ),
            ),
          // 登録できなかった時は、入力の履歴からも除き、書いた文章(INPUT の欄は消している)をコピーできるように出す
          onFailed: () => setInputs((prev) => prev.filter((inp) => inp.id !== inputId)),
          unsavedTexts: [text, ...parsed.flatMap((p) => [p.name, p.description ?? ''])],
        })
      }
    },
    [currentUserId, createTasksRemote],
  )

  // records a field change onto a task's audit trail (Admin → task detail
  // "変更履歴") — a no-op when the value didn't actually change. Capped so
  // a churny task doesn't grow the row without bound.
  // 記録を1件1行のシートに持つ GAS(recordRows が done)では500件、セルに持つ間は50件(gas/src/39-record-rows.gs と同じ)
  const HISTORY_CAP = recordRows === 'done' ? 500 : 50
  // 足した変更の記録(画面に反映された後に送る)
  const pendingHistoryRef = useRef<{ taskId: string; entryId: string }[]>([])
  const appendHistory = useCallback(
    (t: Task, field: TaskHistoryEntry['field'], from: string, to: string): Task => {
      if (from === to) return t
      const entry: TaskHistoryEntry = {
        id: `h-${Math.random().toString(36).slice(2, 9)}`,
        at: new Date().toISOString(),
        byId: currentUserId ?? '',
        field,
        from,
        to,
      }
      const history = [entry, ...(t.history ?? [])].slice(0, HISTORY_CAP)
      // setTasks の中で呼ばれるので、ここでは送らない。画面に反映された後に送る(下の useEffect)
      if (isRemoteConfigured) pendingHistoryRef.current.push({ taskId: t.id, entryId: entry.id })
      return { ...t, history }
    },
    [currentUserId, HISTORY_CAP],
  )
  // 足した変更の記録を、画面に反映された後に送る。反映されなかった記録(取り消した変更・
  // 開発時に2回呼ばれた setTasks の片方など)は送らない。同じタスクの記録は1回にまとめて送る
  useEffect(() => {
    const pending = pendingHistoryRef.current
    if (pending.length === 0) return
    pendingHistoryRef.current = []
    const toSend = new Map<string, Task>()
    for (const p of pending) {
      const id = currentTaskId(p.taskId)
      const t = tasks.find((x) => x.id === id)
      if (t && (t.history ?? []).some((h) => h.id === p.entryId)) toSend.set(id, t)
    }
    for (const [id, t] of toSend) runRemote(remoteApi.updateHistory(id, t.history ?? []))
  }, [tasks, runRemote])

  const updatePriority = useCallback(
    (id: string, priority: Priority) => {
      changeTaskOptimistically(
        id,
        ['priority'],
        (t) => appendHistory({ ...t, priority }, 'priority', t.priority, priority),
        () => remoteApi.updatePriority(id, priority),
      )
    },
    [appendHistory, changeTaskOptimistically],
  )

  const updateDifficulty = useCallback(
    (id: string, difficulty: Difficulty) => {
      changeTaskOptimistically(id, ['difficulty'], (t) => ({ ...t, difficulty }), () => remoteApi.updateDifficulty(id, difficulty))
    },
    [changeTaskOptimistically],
  )

  // 管理者向けの一括編集（タイトル・詳細・プロジェクト・部門・カテゴリ・
  // 要求スキル・難易度・優先度・公開範囲・重要度）— タスク登録後にこれらを
  // 変更する手段がなかった分の対応。updateSchedule と同様、変更のあった
  // フィールドごとに履歴へ記録する。
  const updateTaskDetails = useCallback(
    (
      id: string,
      details: {
        name: string
        description: string
        projectId: string
        department: Department
        category: string
        skills: string[]
        difficulty: Difficulty
        priority: Priority
        visibility: TaskVisibility
        importance: TaskImportance
        requiredSkillLevels?: Partial<Record<string, SkillLevelValue>>
      },
    ) => {
      changeTaskOptimistically(
        id,
        ['name', 'description', 'projectId', 'department', 'category', 'skills', 'difficulty', 'priority', 'visibility', 'importance', 'requiredSkillLevels'],
        (t) => {
          let next: Task = {
            ...t,
            name: details.name,
            description: details.description || undefined,
            projectId: details.projectId,
            department: details.department,
            category: details.category,
            skills: details.skills,
            difficulty: details.difficulty,
            priority: details.priority,
            visibility: details.visibility,
            importance: details.importance,
            requiredSkillLevels: details.requiredSkillLevels,
          }
          next = appendHistory(next, 'title', t.name, details.name)
          next = appendHistory(next, 'project', t.projectId, details.projectId)
          next = appendHistory(next, 'department', t.department, details.department)
          next = appendHistory(next, 'category', t.category, details.category)
          next = appendHistory(next, 'skills', t.skills.join(','), details.skills.join(','))
          next = appendHistory(next, 'difficulty', t.difficulty, details.difficulty)
          next = appendHistory(next, 'priority', t.priority, details.priority)
          next = appendHistory(next, 'visibility', t.visibility ?? 'all', details.visibility)
          next = appendHistory(next, 'importance', t.importance ?? 'normal', details.importance)
          return next
        },
        () => remoteApi.updateTaskDetails(id, details),
      )
    },
    [appendHistory, changeTaskOptimistically],
  )

  const updateProgress = useCallback(
    (id: string, text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const entry: ProgressEntry = {
        id: `pg-${Math.random().toString(36).slice(2, 9)}`,
        text: trimmed,
        at: new Date().toISOString(),
        byId: currentUserId ?? '',
      }
      const today = todayStr()
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          const nextHistory = [entry, ...(t.progressHistory ?? [])]
          if (isRemoteConfigured) runRemote(remoteApi.updateProgress(id, trimmed, nextHistory))
          return { ...t, progress: trimmed, progressHistory: nextHistory, lastActivity: today }
        }),
      )
    },
    [currentUserId, runRemote],
  )

  // TSK-010: 0-100の数値進捗率。自由記述メモ(updateProgress)とは独立して、
  // スライダー操作のたびに即座に保存する
  const updateProgressPercent = useCallback(
    (id: string, percent: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)))
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, progressPercent: clamped } : t)))
      if (isRemoteConfigured) runRemote(remoteApi.updateProgressPercent(id, clamped))
    },
    [runRemote],
  )

  // Auto-certify: once a member has SKILL_CERT_THRESHOLD completed tasks in
  // the same category, that category is added to their Judgment tags.
  const maybeCertifySkill = useCallback(
    (allTasks: Task[], changedTaskId: string) => {
      const changed = allTasks.find((t) => t.id === changedTaskId)
      if (!changed || changed.assigneeIds.length === 0 || !changed.category) return

      changed.assigneeIds.forEach((assigneeId) => {
        const doneCount = allTasks.filter(
          (t) =>
            t.assigneeIds.includes(assigneeId) &&
            t.status === 'done' &&
            t.category === changed.category,
        ).length
        if (doneCount !== SKILL_CERT_THRESHOLD) return

        const member = members.find((m) => m.id === assigneeId)
        if (!member || member.judgment.includes(changed.category)) return
        const nextJudgment = [...member.judgment, changed.category]
        setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, judgment: nextJudgment } : m)))
        if (isRemoteConfigured) runRemote(remoteApi.updateJudgment(member.id, nextJudgment))
        setSkillCertifiedEvent({ memberName: member.name, skill: changed.category })
      })
    },
    [members, runRemote],
  )

  // タスクを完了すると、そのタスクの要求スキルが担当者のスキルレベルに
  // Lv.1（＝「やり始めたばかり」— 何もできないという意味ではない）として
  // 自動登録される。すでに登録済みのスキルは上書きしない（本人が後から
  // レベルを上げていける）。要求分野の認定は、この登録済みスキルの保有率
  // （memberSkillFieldProgress）で判定される
  const registerSkillsFromTask = useCallback(
    (allTasks: Task[], changedTaskId: string) => {
      const changed = allTasks.find((t) => t.id === changedTaskId)
      if (!changed || changed.assigneeIds.length === 0 || changed.skills.length === 0) return

      changed.assigneeIds.forEach((assigneeId) => {
        const member = members.find((m) => m.id === assigneeId)
        if (!member) return
        const existing = member.skillLevels ?? []
        const newSkills = changed.skills.filter((s) => !existing.some((sl) => sl.skill === s))
        if (newSkills.length === 0) return
        const nextLevels: SkillLevel[] = [
          ...existing,
          ...newSkills.map((skill) => ({ skill, level: 1 as SkillLevelValue })),
        ]
        setMembers((prev) => prev.map((m) => (m.id === member.id ? { ...m, skillLevels: nextLevels } : m)))
        if (isRemoteConfigured) runRemote(remoteApi.updateSkillLevels(member.id, nextLevels))
      })
    },
    [members, runRemote],
  )

  // APR-007: 確認待ちになったタスクについて、確認者を担当者とする軽量な
  // 「確認タスク」を自動生成する。applyTaskSetTemplate等と同じパターン
  // (ローカルに仮IDで追加 → isRemoteConfigured ならcreateTasksで本登録し、
  // 返ってきた本物のidに差し替える)
  const createReviewConfirmTask = useCallback(
    (original: Task, reviewerIds: string[]) => {
      const today = todayStr()
      const tempId = `t-${Math.random().toString(36).slice(2, 9)}`
      const confirmTask: Task = {
        id: tempId,
        name: `確認: ${original.name}`,
        description: '',
        projectId: original.projectId,
        department: original.department,
        assigneeIds: reviewerIds,
        deadline: null,
        category: '確認',
        skills: [],
        difficulty: 'anyone',
        priority: 'medium',
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        pendingApproval: false,
        relatedReviewTaskId: original.id,
      }
      setTasks((prev) => [confirmTask, ...prev])
      if (isRemoteConfigured) {
        createTasksRemote([
          {
            tempId,
            title: confirmTask.name,
            projectId: confirmTask.projectId,
            department: confirmTask.department,
            category: confirmTask.category,
            skills: [],
            difficulty: confirmTask.difficulty,
            priority: confirmTask.priority,
            deadline: null,
            assigneeIds: reviewerIds,
            creatorId: currentUserId ?? undefined,
            pendingApproval: false,
            relatedReviewTaskId: original.id,
          },
        ])
      }
    },
    [currentUserId, createTasksRemote],
  )

  const updateTaskStatus = useCallback(
    (id: string, requested: TaskStatus): TaskStatus | null => {
      // 前提タスクが完了していない限り、このタスクは完了にできない — UI側
      // (task-detail-drawer/kanban-board) でも事前に防いでいるが、ここでも
      // 最終防衛としてブロックする
      let status = requested
      if (requested === 'done') {
        const task = tasks.find((t) => t.id === id)
        if (task && incompletePrerequisites(task, tasks).length > 0) return null
        // 担当者(確認する人でない人)が「完了」を選んだら確認待ちにする。GAS も同じ決まりで変える(doneStatusFor_)
        if (task) {
          const me = members.find((m) => m.id === currentUserId)
          const next = doneTransition(task, currentUserId, isFullAdminRole(roles, me?.role), members, roles)
          if (!next) return null
          status = next
        }
      }
      const today = todayStr()
      const updated = tasks.map((t) =>
        t.id === id
          ? appendHistory(
              {
                ...t,
                status,
                lastActivity: today,
                completedDate: status === 'done' ? today : null,
                // 確認待ち・完了以外に戻したら、確認者の承認の記録を消す(GAS の updateTaskStatus と同じ)
                ...(status !== 'review' && status !== 'done' && t.reviewApprovals?.length ? { reviewApprovals: [] } : {}),
              },
              'status',
              t.status,
              status,
            )
          : t,
      )
      setTasks(updated)
      if (status === 'done') {
        maybeCertifySkill(updated, id)
        registerSkillsFromTask(updated, id)
      }
      // APR-007: 確認者が設定されているタスクが確認待ちに入ったら、確認者を
      // 担当者とする確認タスクを自動生成する
      if (status === 'review') {
        const original = tasks.find((t) => t.id === id)
        const reviewerIds = original ? original.reviewerIds ?? (original.reviewerId ? [original.reviewerId] : []) : []
        // 同じ元タスクに紐づく未完了の確認タスクが既にあれば、新規生成しない
        // (確認待ち→修正中→再び確認待ち、のような行き来で重複生成されるのを防ぐ)
        const hasOpenConfirmTask = tasks.some(
          (t) => t.relatedReviewTaskId === id && !isClosedStatus(t.status),
        )
        if (original && reviewerIds.length > 0 && !hasOpenConfirmTask) {
          createReviewConfirmTask(original, reviewerIds)
        }
      }
      // entering 確認待ち is the assignee's "I'm done, please confirm" signal
      // — the admin gets emailed (gas/Code.gs) and already sees it surface
      // in the Admin dashboard's 確認待ち panel automatically.
      // 確認待ちに変わった時は 'review' を送る(確認タスクの作成と一緒に送るため。12-batch.gs)。
      // 'done' が届いても、GAS が同じ決まりで確認待ちに変えて、確認する人に知らせる
      if (isRemoteConfigured) runRemote(remoteApi.updateTaskStatus(id, status))
      return status
    },
    [tasks, members, roles, currentUserId, maybeCertifySkill, registerSkillsFromTask, appendHistory, runRemote, createReviewConfirmTask],
  )

  // タスクを「不要」にする。不要は updateTaskStatus では送らない(古い GAS は進行中として書いてしまうため。markTaskUnneeded は
  // 古い GAS では知らない操作として断られる)
  const markTaskUnneeded = useCallback(
    (id: string, reason: string) => {
      const note = reason.trim()
      if (!note) return
      const today = todayStr()
      setTasks((prev) =>
        prev.map((t) =>
          t.id === id
            ? appendHistory(
                {
                  ...t,
                  status: 'cancelled',
                  lastActivity: today,
                  completedDate: null,
                  ...(t.reviewApprovals?.length ? { reviewApprovals: [] } : {}),
                  cancelReason: { note, since: today, byId: currentUserId ?? '' },
                },
                'status',
                t.status,
                'cancelled',
              )
            : t,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.markTaskUnneeded(id, note))
    },
    [appendHistory, currentUserId, runRemote],
  )

  const assignTask = useCallback(
    (id: string, memberIds: string[]) => {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === id
            ? appendHistory(
                { ...t, assigneeIds: memberIds },
                'assignee',
                t.assigneeIds.join(','),
                memberIds.join(','),
              )
            : t,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.assignTask(id, memberIds))

      // a newly assigned member who isn't already on the task's project
      // gets added there too (item: プロジェクトの担当者を決めれるように)
      const task = tasks.find((t) => t.id === id)
      if (task) {
        setProjects((prev) =>
          prev.map((p) => {
            if (p.id !== task.projectId) return p
            const existing = new Set(p.memberIds ?? [])
            const additions = memberIds.filter((mid) => !existing.has(mid))
            if (additions.length === 0) return p
            const nextMemberIds = [...(p.memberIds ?? []), ...additions]
            if (isRemoteConfigured) runRemote(remoteApi.updateProjectMembers(p.id, nextMemberIds))
            return { ...p, memberIds: nextMemberIds }
          }),
        )
      }
    },
    [tasks, appendHistory, runRemote],
  )

  // TSK-027: 公募タスクへの応募(承認制)。即座にassigneeIdsへは追加せず、
  // openBidApplicantIdsに自分のIDを積むだけ(重複追加は防ぐ)。実際に
  // 担当者にするのは管理者がadmin-assignments.tsx等から既存のassignTaskを
  // 呼ぶ操作。
  const applyToOpenBid = useCallback(
    (taskId: string) => {
      if (!currentUserId) return
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t
          if ((t.openBidApplicantIds ?? []).includes(currentUserId)) return t
          const next = [...(t.openBidApplicantIds ?? []), currentUserId]
          if (isRemoteConfigured) runRemote(remoteApi.applyToOpenBid(taskId, next))
          return { ...t, openBidApplicantIds: next }
        }),
      )
    },
    [currentUserId, runRemote],
  )

  // 応募の取り下げ。管理者権限は不要で本人のみ(呼び出し元のUIで本人にしか
  // ボタンを出さない)
  const withdrawOpenBidApplication = useCallback(
    (taskId: string) => {
      if (!currentUserId) return
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== taskId) return t
          const next = (t.openBidApplicantIds ?? []).filter((id) => id !== currentUserId)
          if (isRemoteConfigured) runRemote(remoteApi.applyToOpenBid(taskId, next))
          return { ...t, openBidApplicantIds: next }
        }),
      )
    },
    [currentUserId, runRemote],
  )

  const updateWill = useCallback(
    (memberId: string, will: string[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, will } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateWill(memberId, will))
    },
    [runRemote],
  )

  const updateJudgment = useCallback(
    (memberId: string, judgment: string[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, judgment } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateJudgment(memberId, judgment))
    },
    [runRemote],
  )

  const approveTask = useCallback(
    (id: string) => {
      locallyApprovedTaskIdsRef.current.add(id)
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, pendingApproval: false } : t)))
      if (isRemoteConfigured) runRemote(remoteApi.approveTask(id))
    },
    [runRemote],
  )

  // 削除はゴミ箱に入れる(自動のアーカイブとは別)。30日後に GAS が完全に消す。
  // 前提タスクの一覧からは、完全に消す時(purgeTask・GAS の毎日の処理)に外す
  const removeTask = useCallback(
    (id: string) => {
      const target = tasks.find((t) => t.id === id)
      setTasks((prev) => prev.filter((t) => t.id !== id))
      if (target) {
        setTrashedTasks((prev) => [{ ...target, deletedAt: new Date().toISOString(), deletedById: currentUserId ?? undefined }, ...prev.filter((t) => t.id !== id)])
      }
      if (isRemoteConfigured) runRemote(remoteApi.removeTask(id))
    },
    [tasks, currentUserId, runRemote],
  )

  const restoreTask = useCallback(
    (id: string) => {
      const target = trashedTasks.find((t) => t.id === id)
      if (!target) return
      setTrashedTasks((prev) => prev.filter((t) => t.id !== id))
      setTasks((prev) => [{ ...target, deletedAt: undefined, deletedById: undefined }, ...prev.filter((t) => t.id !== id)])
      if (isRemoteConfigured) runRemote(remoteApi.restoreTask(id))
    },
    [trashedTasks, runRemote],
  )

  // すぐに完全に消す。ほかのタスクの前提タスクの一覧からも外す
  const purgeTask = useCallback(
    (id: string) => {
      setTrashedTasks((prev) => prev.filter((t) => t.id !== id))
      setTasks((prev) =>
        prev.map((t) =>
          t.dependsOnIds?.includes(id) ? { ...t, dependsOnIds: t.dependsOnIds.filter((depId) => depId !== id) } : t,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.purgeTask(id))
    },
    [runRemote],
  )

  // 承認しない（却下） — 承認待ちタスクを削除し、登録者へメールで通知する。
  // 宛先(登録者)とタスク名は、GAS がシートのタスクから決める(rejectTask)
  const rejectTask = useCallback(
    (id: string, reason?: string) => {
      locallyRejectedTaskIdsRef.current.add(id)
      setTasks((prev) =>
        prev
          .filter((t) => t.id !== id)
          .map((t) =>
            t.dependsOnIds?.includes(id)
              ? { ...t, dependsOnIds: t.dependsOnIds.filter((depId) => depId !== id) }
              : t,
          ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.rejectTask(id, reason))
    },
    [runRemote],
  )

  const addProject = useCallback(
    (name: string, description: string, type?: string, parentId?: string) => {
      const tempProjectId = `p-${Math.random().toString(36).slice(2, 9)}`
      setProjects((prev) => [...prev, { id: tempProjectId, name, description, type, parentId }])

      const templates = type ? projectTemplates[type] ?? [] : []
      const today = todayStr()
      // 業務テンプレート(applyTaskSetTemplate)と同じく、テンプレート内の
      // dependsOnはテンプレートローカルidで書かれているので、生成した
      // 一時idへのマップを介して実際のdependsOnIdsに変換する
      const tempIdByItemId = new Map(
        templates.map((t) => [t.id, `t-${Math.random().toString(36).slice(2, 9)}`]),
      )
      const templateTasks: Task[] = templates.map((t) => ({
        id: tempIdByItemId.get(t.id)!,
        name: t.name,
        description: '',
        projectId: tempProjectId,
        department: t.department,
        assigneeIds: [],
        deadline: null,
        category: t.category,
        skills: t.skills,
        difficulty: t.difficulty,
        priority: t.priority,
        wikiPageIds: t.wikiPageIds?.length ? t.wikiPageIds : undefined,
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        pendingApproval: false, // admin-initiated project setup — no approval needed
        dependsOnIds: (t.dependsOn ?? [])
          .map((localId) => tempIdByItemId.get(localId))
          .filter((id): id is string => !!id),
      }))
      if (templateTasks.length > 0) setTasks((prev) => [...templateTasks, ...prev])

      if (isRemoteConfigured) {
        const createdProject = remoteApi
          .createProject(name, description, type, parentId)
          .then(({ id }) => {
            setProjects((prev) => prev.map((p) => (p.id === tempProjectId ? { ...p, id } : p)))
            if (templateTasks.length > 0) {
              setTasks((prev) =>
                prev.map((t) => (t.projectId === tempProjectId ? { ...t, projectId: id } : t)),
              )
              const payloads = templateTasks.map((t) => ({
                tempId: t.id,
                title: t.name,
                projectId: id,
                department: t.department,
                category: t.category,
                skills: t.skills,
                difficulty: t.difficulty,
                priority: t.priority,
                deadline: null,
                creatorId: currentUserId ?? undefined,
                pendingApproval: false,
                wikiPageIds: t.wikiPageIds,
              }))
              createTasksRemote(payloads, {
                onCreated: (realId) => {
                  templateTasks.forEach((t) => {
                    if (!t.dependsOnIds || t.dependsOnIds.length === 0) return
                    const resolvedId = realId.get(t.id)
                    if (!resolvedId) return
                    const resolvedDeps = t.dependsOnIds.map((depId) => realId.get(depId) ?? depId)
                    runRemote(remoteApi.updateDependsOn(resolvedId, resolvedDeps))
                  })
                },
              })
            }
          })
        // プロジェクトを作れなかった時は、仮のプロジェクトとテンプレートのタスクを画面から除く
        runRemote(createdProject, () => {
          setProjects((prev) => prev.filter((p) => p.id !== tempProjectId))
          setTasks((prev) => prev.filter((t) => t.projectId !== tempProjectId))
        })
      }
    },
    [projectTemplates, currentUserId, createTasksRemote, runRemote],
  )

  // a task can't exist without a project (Task.projectId is required), so
  // unlike removeMember's unassign-in-place, this cascades to delete the
  // project's tasks too, and drops it from any scoped admin's project_ids
  const removeProject = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId))
      setTasks((prev) => prev.filter((t) => t.projectId !== projectId))
      setMembers((prev) =>
        prev.map((m) =>
          m.projectIds?.includes(projectId)
            ? { ...m, projectIds: m.projectIds.filter((id) => id !== projectId) }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.removeProject(projectId))
    },
    [runRemote],
  )

  // manual project membership (Admin → Projects) — grown automatically by
  // assignTask too, this covers explicitly adding/removing someone who
  // isn't (yet) assigned to any of the project's tasks
  const updateProjectMembers = useCallback(
    (projectId: string, memberIds: string[]) => {
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, memberIds } : p)))
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectMembers(projectId, memberIds))
    },
    [runRemote],
  )

  // 責任者 — the member accountable for the project overall
  const updateProjectOwner = useCallback(
    (projectId: string, ownerId: string | null) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, ownerId: ownerId ?? undefined } : p)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectOwner(projectId, ownerId))
    },
    [runRemote],
  )

  const updateProjectParent = useCallback(
    (projectId: string, parentId: string | null) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, parentId: parentId ?? undefined } : p)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectParent(projectId, parentId))
    },
    [runRemote],
  )

  // 概要・種類は作成後も編集できる（種類を変えても、既存タスクやテンプレートの
  // 自動追加には影響しない — あくまで新規作成時の初期タスク生成に使われるだけ）
  const updateProjectDetails = useCallback(
    (
      projectId: string,
      fields: { name: string; description: string; type?: string; goal?: string; startDate?: string | null; endDate?: string | null },
    ) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                name: fields.name,
                description: fields.description,
                type: fields.type || undefined,
                goal: fields.goal || undefined,
                startDate: fields.startDate || undefined,
                endDate: fields.endDate || undefined,
              }
            : p,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectDetails(projectId, fields))
    },
    [runRemote],
  )

  // プロジェクトのアーカイブ — 削除とは異なり、タスク履歴等は残したまま
  // OUTPUTの「プロジェクト」タブなど通常の一覧から隠すだけ
  const setProjectArchived = useCallback(
    (projectId: string, archived: boolean) => {
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, archived } : p)))
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectArchived(projectId, archived))
    },
    [runRemote],
  )

  // item 26: 幹部による健康状態の手動上書き。overrideがnullなら解除
  // （自動判定に戻す）。値がある場合はGAS側で必ず通知が飛ぶ（結果が
  // goodでも「変更した」という行為自体を知らせるため）。
  const updateProjectHealth = useCallback(
    (projectId: string, override: import('./types').ProjectHealthLevel | null) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                healthOverride: override ?? undefined,
                lastNotifiedHealth: override ?? p.lastNotifiedHealth,
              }
            : p,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateProjectHealth(projectId, override))
    },
    [runRemote],
  )

  const addMember = useCallback(
    (name: string, email: string, affiliation: string, role: string, sendInvite = false): Promise<import('./remote').MemberInviteResult | undefined> => {
      const tempId = `m-${Math.random().toString(36).slice(2, 9)}`
      const newMember: Member = {
        id: tempId,
        name,
        affiliation,
        role,
        avatarColor: colorForId(tempId),
        initials: initialsForName(name),
        will: [],
        judgment: [],
        facts: [],
        skills: [],
        email: email || undefined,
      }
      setMembers((prev) => [...prev, newMember])

      if (!isRemoteConfigured) return Promise.resolve(undefined)

      return remoteApi
        .addMember(name, email, affiliation, role, sendInvite && !!email)
        .then(({ id, invite }) => {
          setMembers((prev) => prev.map((m) => (m.id === tempId ? { ...m, id } : m)))
          setRemoteError(null)
          return invite
        })
        .catch((err: unknown) => {
          // Roll back the optimistic add so the local state stays consistent
          setMembers((prev) => prev.filter((m) => m.id !== tempId))
          reportRemoteError(err)
          throw err
        })
    },
    [reportRemoteError],
  )

  // 退会: メンバーは非表示にして保留する(個人情報は保存期間の後に GAS が消す)。
  // 未完了のタスクの担当からは外し、完了・確認待ちのタスクの担当は記録として残す(gas/Code.gs の removeMember_)
  const removeMember = useCallback(
    (memberId: string) => {
      const withdrawnAt = new Date().toISOString()
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, inactive: true, withdrawnAt } : m)))
      setTasks((prev) =>
        prev.map((t) =>
          t.assigneeIds.includes(memberId) && !isClosedStatus(t.status) && t.status !== 'review'
            ? { ...t, assigneeIds: t.assigneeIds.filter((a) => a !== memberId) }
            : t,
        ),
      )
      setCurrentUserId((prev) => (prev === memberId ? null : prev))
      if (isRemoteConfigured) runRemote(remoteApi.removeMember(memberId))
    },
    [runRemote],
  )

  const updateNotify = useCallback(
    (memberId: string, notify: boolean) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, notify } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateNotify(memberId, notify))
    },
    [runRemote],
  )

  const updateNotifySettings = useCallback(
    (memberId: string, settings: NotifySettings) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, notifySettings: settings } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateNotifySettings(memberId, settings))
    },
    [runRemote],
  )

  const updateEmail = useCallback(
    (memberId: string, email: string) => {
      const trimmed = email.trim()
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, email: trimmed || undefined } : m)),
      )
      if (memberId === currentUserId) setMyEmail(trimmed)
      if (isRemoteConfigured) runRemote(remoteApi.updateEmail(memberId, trimmed))
    },
    [runRemote, currentUserId],
  )

  // which projects a project-scoped admin (see isFullAdmin) manages
  const updateMemberProjects = useCallback(
    (memberId: string, projectIds: string[]) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, projectIds } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateMemberProjects(memberId, projectIds))
    },
    [runRemote],
  )

  const updateRole = useCallback(
    (memberId: string, role: Role) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, role } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateRole(memberId, role))
    },
    [runRemote],
  )

  const updateReportsTo = useCallback(
    (memberId: string, reportsToId: string | null) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, reportsToId: reportsToId ?? undefined } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateReportsTo(memberId, reportsToId))
    },
    [runRemote],
  )

  const updatePermissionOverrides = useCallback(
    (memberId: string, overrides: PermissionOverride[]) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, permissionOverrides: overrides } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updatePermissionOverrides(memberId, overrides))
    },
    [runRemote],
  )

  // item 14: メンター/サポート担当の設定
  const updateMentor = useCallback(
    (memberId: string, mentorId: string | null) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, mentorId: mentorId ?? undefined } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateMentor(memberId, mentorId))
    },
    [runRemote],
  )

  // ---- タレントマネジメント（人材DB／スキル管理／人材検索／育成・キャリア）----
  const updateSearchProfile = useCallback(
    (
      memberId: string,
      profile: {
        hasManagementExperience: boolean
        desiredAreas: string[]
        desiredSkills: string[]
      },
    ) => {
      setMembers((prev) =>
        prev.map((m) =>
          m.id === memberId
            ? {
                ...m,
                hasManagementExperience: profile.hasManagementExperience,
                desiredAreas: profile.desiredAreas,
                desiredSkills: profile.desiredSkills,
              }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateSearchProfile(memberId, profile))
    },
    [runRemote],
  )

  const updateCareerHistory = useCallback(
    (memberId: string, entries: CareerHistoryEntry[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, careerHistory: entries } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateCareerHistory(memberId, entries))
    },
    [runRemote],
  )

  const updateQualifications = useCallback(
    (memberId: string, entries: Qualification[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, qualifications: entries } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateQualifications(memberId, entries))
    },
    [runRemote],
  )

  const updateEvaluationHistory = useCallback(
    (memberId: string, entries: EvaluationRecord[]) => {
      // 評価に付けたスキルの見立ての点数を足し引きし、レベルを決め直す(GAS と同じ。レベルは下げない)
      setMembers((prev) =>
        prev.map((m) => {
          if (m.id !== memberId) return m
          const delta = assessmentPointDelta(m.evaluationHistory, entries)
          const hasAssessments = entries.some((e) => e.skillAssessments?.length) || (m.evaluationHistory ?? []).some((e) => e.skillAssessments?.length)
          if (!hasAssessments) return { ...m, evaluationHistory: entries }
          const skillPoints = applyPointDelta(m.skillPoints, delta)
          const evidence = evidenceOf(m, m.qualifications ?? [], entries)
          const skillLevels = [...(m.skillLevels ?? [])]
          Object.entries(skillPoints).forEach(([skill, pts]) => {
            const earned = skillLevelOf(pts, skill, evidence, levelInputsRef.current.rules)
            if (earned == null) return
            const idx = skillLevels.findIndex((sl) => sl.skill === skill)
            if (idx < 0) skillLevels.push({ skill, level: earned })
            else if (earned > skillLevels[idx].level) skillLevels[idx] = { ...skillLevels[idx], level: earned }
          })
          return { ...m, evaluationHistory: entries, skillPoints, skillLevels }
        }),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateEvaluationHistory(memberId, entries))
    },
    [runRemote],
  )

  const updateTransferHistory = useCallback(
    (memberId: string, entries: TransferRecord[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, transferHistory: entries } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateTransferHistory(memberId, entries))
    },
    [runRemote],
  )

  const updateSkillLevels = useCallback(
    (memberId: string, levels: SkillLevel[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, skillLevels: levels } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateSkillLevels(memberId, levels))
    },
    [runRemote],
  )

  const updateCompetencies = useCallback(
    (memberId: string, competencies: Competency[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, competencies } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateCompetencies(memberId, competencies))
    },
    [runRemote],
  )

  const updateCareerGoals = useCallback(
    (
      memberId: string,
      goals: { careerAspiration: string; desiredFutureRole: string; careerPlan: string },
    ) => {
      setMembers((prev) =>
        prev.map((m) =>
          m.id === memberId
            ? {
                ...m,
                careerAspiration: goals.careerAspiration || undefined,
                desiredFutureRole: goals.desiredFutureRole || undefined,
                careerPlan: goals.careerPlan || undefined,
              }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateCareerGoals(memberId, goals))
    },
    [runRemote],
  )

  const updateEducationInfo = useCallback(
    (
      memberId: string,
      info: { university: string; faculty: string; departmentName: string; gradeYear: string },
    ) => {
      setMembers((prev) =>
        prev.map((m) =>
          m.id === memberId
            ? {
                ...m,
                university: info.university || undefined,
                faculty: info.faculty || undefined,
                departmentName: info.departmentName || undefined,
                gradeYear: info.gradeYear || undefined,
              }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateEducationInfo(memberId, info))
    },
    [runRemote],
  )

  const updateTrainingHistory = useCallback(
    (memberId: string, entries: TrainingRecord[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, trainingHistory: entries } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateTrainingHistory(memberId, entries))
    },
    [runRemote],
  )

  // 研修申請の承認フロー — 通知だけを担う軽量アクション。実体の状態変更
  // (追加/承認/却下) は career-tab.tsx から updateTrainingHistory を直接
  // 呼んで行い、こちらは best-effort のメール通知のみを追加で発火する
  const notifyTrainingRequest = useCallback(
    (memberId: string, trainingId: string) => {
      if (isRemoteConfigured) runRemote(remoteApi.notifyTrainingRequest(memberId, trainingId))
    },
    [runRemote],
  )
  const notifyTrainingDecision = useCallback(
    (memberId: string, trainingId: string) => {
      if (isRemoteConfigured) runRemote(remoteApi.notifyTrainingDecision(memberId, trainingId))
    },
    [runRemote],
  )

  // NTF-005: 期限超過リマインドの手動発火。ローカルデモ(isRemoteConfigured
  // でない)ではメール送信先が無いため何もしない
  const triggerOverdueReminders = useCallback(async () => {
    if (!isRemoteConfigured) return
    await remoteApi.triggerOverdueReminders()
  }, [])

  const updateDevelopmentPlan = useCallback(
    (memberId: string, entries: DevelopmentPlanEntry[]) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, developmentPlan: entries } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateDevelopmentPlan(memberId, entries))
    },
    [runRemote],
  )

  const updateOneOnOnes = useCallback(
    (memberId: string, entries: OneOnOneRecord[]) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, oneOnOnes: entries } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateOneOnOnes(memberId, entries))
    },
    [runRemote],
  )

  const updateDisplayName = useCallback(
    (memberId: string, displayName: string) => {
      const trimmed = displayName.trim()
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, displayName: trimmed || undefined } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateDisplayName(memberId, trimmed))
    },
    [runRemote],
  )

  // 所属開始日 — 「経験年数」とは別に、この団体での所属歴を正確に表示するため
  const updateJoinedAt = useCallback(
    (memberId: string, joinedAt: string | null) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === memberId ? { ...m, joinedAt: joinedAt ?? undefined } : m)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateJoinedAt(memberId, joinedAt))
    },
    [runRemote],
  )

  // 本人のタイムゾーン設定 — コメント等の時刻表示にのみ影響する
  // (lib/ohsumi/timezone.ts)。selfOnly（GAS側）なので本人のみ変更可能。
  const setMemberTimezone = useCallback(
    (memberId: string, timezone: string) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, timezone } : m)))
      cacheTimezone(timezone)
      if (isRemoteConfigured) runRemote(remoteApi.updateTimezone(memberId, timezone))
    },
    [runRemote],
  )

  // 本人の表示言語設定 — I18nProvider（ブラウザのlocalStorage）とは別に、
  // 他デバイス/ブラウザでも同じ言語で開けるようスプレッドシートにも保存する。
  // selfOnly（GAS側）なので本人のみ変更可能。
  const setMemberLocale = useCallback(
    (memberId: string, locale: string) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, locale } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateLocale(memberId, locale))
    },
    [runRemote],
  )

  const toggleUnavailableDate = useCallback(
    (memberId: string, date: string) => {
      const member = members.find((m) => m.id === memberId)
      if (!member) return
      const cur = member.unavailableDates ?? []
      const next = cur.includes(date) ? cur.filter((d) => d !== date) : [...cur, date]
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, unavailableDates: next } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateUnavailableDates(memberId, next))
    },
    [members, runRemote],
  )

  // CAL-009: 日々の稼働可能時間帯。参考情報として表示するのみで、自動判定
  // には使わない
  const updateAvailableHours = useCallback(
    (memberId: string, hours: { start: string; end: string } | null) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, availableHours: hours ?? undefined } : m)))
      if (isRemoteConfigured) runRemote(remoteApi.updateAvailableHours(memberId, hours))
    },
    [runRemote],
  )

  // 保存の画面は GAS の応答を待たずに閉じ、日程はすぐに表示する。保存に失敗した時だけ、日程と
  // 変更の記録を元に戻して知らせる(changeTaskOptimistically)
  const updateSchedule = useCallback(
    (id: string, startDate: string | null, deadline: string | null) => {
      changeTaskOptimistically(
        id,
        ['startDate', 'deadline'],
        (t) => {
          let next: Task = { ...t, startDate, deadline }
          next = appendHistory(next, 'deadline', t.deadline ?? '', deadline ?? '')
          next = appendHistory(next, 'startDate', t.startDate ?? '', startDate ?? '')
          return next
        },
        () => remoteApi.updateSchedule(id, startDate, deadline),
      )
    },
    [appendHistory, changeTaskOptimistically],
  )

  const updateDependsOn = useCallback(
    (id: string, dependsOnIds: string[]) => {
      changeTaskOptimistically(id, ['dependsOnIds'], (t) => ({ ...t, dependsOnIds }), () => remoteApi.updateDependsOn(id, dependsOnIds))
    },
    [changeTaskOptimistically],
  )

  // "確認者" — distinct from assigneeIds, pairs with the 確認待ち status so
  // it's clear who's expected to sign off (item 8: 確認者・レビュワー設定)
  const updateReviewer = useCallback(
    (id: string, reviewerId: string | null) => {
      changeTaskOptimistically(
        id,
        ['reviewerId'],
        (t) => appendHistory({ ...t, reviewerId: reviewerId ?? undefined }, 'reviewer', t.reviewerId ?? '', reviewerId ?? ''),
        () => remoteApi.updateReviewer(id, reviewerId),
      )
    },
    [appendHistory, changeTaskOptimistically],
  )

  const updateReviewers = useCallback(
    (id: string, reviewerIds: string[], requiredApprovals?: number | 'all') => {
      changeTaskOptimistically(
        id,
        ['reviewerIds', 'reviewerId', 'requiredApprovals'],
        (t) =>
          appendHistory(
            { ...t, reviewerIds, reviewerId: reviewerIds[0], requiredApprovals },
            'reviewer',
            (t.reviewerIds ?? (t.reviewerId ? [t.reviewerId] : [])).join('、'),
            reviewerIds.join('、'),
          ),
        () => remoteApi.updateReviewers(id, reviewerIds, requiredApprovals),
      )
    },
    [appendHistory, changeTaskOptimistically],
  )

  // 複数確認者の承認トラッキング — 経費申請のApprovalStep/ApprovalRecordと
  // 同様、誰が・いつ承認したかを記録する。requiredApprovals(必要承認数、
  // 'all'なら確認者全員)に達したらローカルでも楽観的にstatus: 'done'へ
  // 進める。同じ確認者が重複して承認しても追加しない（冪等）。
  // GAS(approveTaskReview_)と同じく、数えるのは今の確認者の承認だけ。確認者でない人の承認は記録しない
  // (代表だけは、確認者でなくても承認として数えずに完了にできる)
  const approveTaskReview = useCallback(
    (taskId: string, comment?: string) => {
      if (!currentUserId) return
      const me = members.find((m) => m.id === currentUserId)
      const isTop = isTopRoleRef(roles, me?.role)
      // この承認を足した後のタスク(確認者でない人の承認は足さない)と、完了になるか
      const applyApproval = (t: Task): { next: Task; complete: boolean } | null => {
        const reviewerIds = t.reviewerIds ?? (t.reviewerId ? [t.reviewerId] : [])
        if (!reviewerIds.includes(currentUserId)) return isTop ? { next: t, complete: true } : null
        const already = (t.reviewApprovals ?? []).some((a) => a.memberId === currentUserId)
        const next = already
          ? t
          : { ...t, reviewApprovals: [...(t.reviewApprovals ?? []), { memberId: currentUserId, at: new Date().toISOString(), comment }] }
        return { next, complete: currentReviewApprovals(next).length >= reviewApprovalsNeeded(next) }
      }
      // 元タスクがこの承認で完了に達するかを先に判定しておき、達する場合は
      // APR-007: 対応する確認タスク(relatedReviewTaskIdが一致するもの)も
      // 同じ更新で自動的に完了にする
      const original = tasks.find((t) => t.id === taskId)
      const willComplete = original ? !!applyApproval(original)?.complete : false
      const today = todayStr()
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id === taskId) {
            const applied = applyApproval(t)
            if (!applied) return t
            if (applied.complete) {
              return { ...applied.next, status: 'done', completedDate: today, lastActivity: today }
            }
            return applied.next
          }
          if (willComplete && t.relatedReviewTaskId === taskId && !isClosedStatus(t.status)) {
            return { ...t, status: 'done', completedDate: today, lastActivity: today }
          }
          return t
        }),
      )
      if (isRemoteConfigured) runRemote(remoteApi.approveTaskReview(taskId, comment))
    },
    [currentUserId, members, roles, runRemote, tasks],
  )

  const bulkUpdateSkills = useCallback(
    (updates: { memberId: string; skill: string; level: number }[]) => {
      setMembers((prev) =>
        prev.map((m) => {
          const memberUpdates = updates.filter((u) => u.memberId === m.id)
          if (memberUpdates.length === 0) return m
          const existing = [...(m.skillLevels ?? [])]
          for (const u of memberUpdates) {
            const idx = existing.findIndex((sl) => sl.skill === u.skill)
            if (idx >= 0) existing[idx] = { ...existing[idx], level: u.level as import('./types').SkillLevelValue }
            else existing.push({ skill: u.skill, level: u.level as import('./types').SkillLevelValue })
          }
          return { ...m, skillLevels: existing }
        }),
      )
      if (isRemoteConfigured) runRemote(remoteApi.bulkUpdateSkills(updates))
    },
    [runRemote],
  )

  // "困っている/作業が止まっている" flag, independent of status (item 7:
  // ブロッカー管理) — pass null/empty to clear
  const setBlocker = useCallback(
    (id: string, note: string | null) => {
      const trimmed = note?.trim() || null
      const since = trimmed ? todayStr() : null
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, blocker: trimmed ? { note: trimmed, since: since! } : undefined } : t)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.setBlocker(id, trimmed, since))
    },
    [runRemote],
  )

  // ステータスを「保留」にする際の理由。blockerと同じ形(note+since)で
  // 独立管理し、保留を解除しても理由自体は履歴として残す
  const setHoldReason = useCallback(
    (id: string, note: string | null) => {
      const trimmed = note?.trim() || null
      const since = trimmed ? todayStr() : null
      setTasks((prev) =>
        prev.map((t) =>
          t.id === id ? { ...t, holdReason: trimmed ? { note: trimmed, since: since! } : undefined } : t,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.setHoldReason(id, trimmed, since))
    },
    [runRemote],
  )

  const applySkillTransferState = useCallback((memberId: string, state: import('./remote').SkillTransferMemberState) => {
    setMembers((prev) => prev.map((m) => (m.id === memberId
      ? { ...m, skillPoints: state.skillPoints, skillLevels: state.skillLevels, qualifications: state.qualifications, externalSkills: state.externalSkills }
      : m)))
  }, [])
  const setTaskWikiPages = useCallback(
    (taskId: string, pageIds: string[]) => {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, wikiPageIds: pageIds } : t)))
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.updateTaskWikiPages(taskId, pageIds).then((r) => {
            setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, wikiPageIds: r.wikiPageIds } : t)))
            return r
          }),
        )
      }
    },
    [runRemote],
  )
  const setProjectWikiPages = useCallback(
    (projectId: string, pageIds: string[]) => {
      setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, wikiPageIds: pageIds } : p)))
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.updateProjectWikiPages(projectId, pageIds).then((r) => {
            setProjects((prev) => prev.map((p) => (p.id === projectId ? { ...p, wikiPageIds: r.wikiPageIds } : p)))
            return r
          }),
        )
      }
    },
    [runRemote],
  )

  // 想定/実績の所要時間（item 5） — powers the Assignments page's
  // per-member 今週の工数 indicator and the INPUT screen's estimate suggestion
  const updateEstimatedHours = useCallback(
    (id: string, hours: number | null) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, estimatedHours: hours ?? undefined } : t)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateEstimatedHours(id, hours))
    },
    [runRemote],
  )
  const updateActualHours = useCallback(
    (id: string, hours: number | null) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, actualHours: hours ?? undefined } : t)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateActualHours(id, hours))
    },
    [runRemote],
  )

  // 完了時の振り返り（item 3） — pass null to clear
  const updateRetrospective = useCallback(
    (id: string, retrospective: TaskRetrospective | null) => {
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, retrospective: retrospective ?? undefined } : t)),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateRetrospective(id, retrospective))
    },
    [runRemote],
  )

  // 日程調整ツール — 候補日時＋招待メンバーを設定する（作成者/管理者）
  const setTaskSchedule = useCallback(
    (id: string, candidates: ScheduleCandidate[], invitedIds: string[]) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          const schedule: TaskSchedule = {
            candidates,
            invitedIds,
            responses: t.schedule?.responses ?? {},
          }
          if (isRemoteConfigured) runRemote(remoteApi.updateTaskSchedule(id, schedule))
          return { ...t, schedule }
        }),
      )
    },
    [runRemote],
  )

  // 招待されたメンバーが候補ごとに〇×△で回答する。招待者全員が全候補に
  // 回答し終えたら自動的にタスクを完了にし、作成者へ結果を通知する
  const respondToSchedule = useCallback(
    (id: string, memberId: string, responses: Record<string, ScheduleResponseValue>) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id || !t.schedule) return t
          const nextSchedule: TaskSchedule = {
            ...t.schedule,
            responses: { ...t.schedule.responses, [memberId]: responses },
          }
          const allDone = t.schedule.invitedIds.every((mid) => {
            const r = nextSchedule.responses[mid]
            return !!r && t.schedule!.candidates.every((c) => !!r[c.id])
          })
          if (isRemoteConfigured) runRemote(remoteApi.updateTaskSchedule(id, nextSchedule))
          if (allDone && !isClosedStatus(t.status)) {
            const today = todayStr()
            if (isRemoteConfigured) {
              runRemote(remoteApi.updateTaskStatus(id, 'done'))
              runRemote(remoteApi.notifyScheduleResult(id))
            }
            return appendHistory(
              { ...t, schedule: nextSchedule, status: 'done', completedDate: today, lastActivity: today },
              'status',
              t.status,
              'done',
            )
          }
          return { ...t, schedule: nextSchedule }
        }),
      )
    },
    [runRemote, appendHistory],
  )

  // INPUT画面の「クイック追加」から、日程調整専用のタスクを新規作成する。
  // 承認フローは経由しない（招待メンバーが即座に回答できる必要があるため）。
  // リモート保存は create → 実IDへの差し替え → schedule書き込み、の順で
  // 直列に行う（createTasksとupdateTaskScheduleを並行で投げると、後者が
  // 先にサーバーへ届いた場合に対象行がまだ存在せず失敗しうるため）
  const createScheduleTask = useCallback(
    (
      projectId: string,
      name: string,
      candidates: { id: string; label: string }[],
      invitedIds: string[],
    ) => {
      const tempId = `t-${Math.random().toString(36).slice(2, 9)}`
      const today = todayStr()
      const schedule: TaskSchedule = { candidates, invitedIds, responses: {} }
      const newTask: Task = {
        id: tempId,
        name,
        description: '',
        projectId,
        department: UNCATEGORIZED_DEPARTMENT,
        assigneeIds: [],
        deadline: null,
        category: '日程調整',
        skills: [],
        difficulty: 'beginner',
        priority: 'medium',
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        pendingApproval: false,
        schedule,
      }
      setTasks((prev) => [newTask, ...prev])

      if (isRemoteConfigured) {
        createTasksRemote(
          [
            {
              tempId,
              title: name,
              projectId,
              department: UNCATEGORIZED_DEPARTMENT,
              category: '日程調整',
              skills: [],
              difficulty: 'beginner',
              priority: 'medium',
              deadline: null,
              creatorId: currentUserId ?? undefined,
              pendingApproval: false,
              // 一般のメンバーでも承認なしで作れるクイック追加(GAS が中身を確かめて、作る時に保存する)
              quickKind: 'schedule',
              schedule,
            },
          ],
          {
            onCreated: (realId) => {
              const id = realId.get(tempId)
              if (id) runRemote(remoteApi.updateTaskSchedule(id, schedule))
            },
            unsavedTexts: [name, ...candidates.map((c) => c.label)],
          },
        )
      }
    },
    [currentUserId, runRemote, createTasksRemote],
  )

  // 汎用フォームツール — 質問項目＋招待メンバーを設定する（作成者/管理者）
  const setTaskForm = useCallback(
    (id: string, fields: FormFieldDef[], invitedIds: string[]) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t
          const form: TaskForm = {
            fields,
            invitedIds,
            responses: t.form?.responses ?? {},
          }
          if (isRemoteConfigured) runRemote(remoteApi.updateTaskForm(id, form))
          return { ...t, form }
        }),
      )
    },
    [runRemote],
  )

  // 招待されたメンバーが回答する。招待者全員が回答し終えたら自動的に
  // タスクを完了にし、作成者へ結果を通知する
  const respondToForm = useCallback(
    (id: string, memberId: string, responses: Record<string, FormAnswerValue>) => {
      setTasks((prev) =>
        prev.map((t) => {
          if (t.id !== id || !t.form) return t
          const nextForm: TaskForm = {
            ...t.form,
            responses: { ...t.form.responses, [memberId]: responses },
          }
          const allDone = t.form.invitedIds.every((mid) => !!nextForm.responses[mid])
          if (isRemoteConfigured) runRemote(remoteApi.updateTaskForm(id, nextForm))
          if (allDone && !isClosedStatus(t.status)) {
            const today = todayStr()
            if (isRemoteConfigured) {
              runRemote(remoteApi.updateTaskStatus(id, 'done'))
              runRemote(remoteApi.notifyFormResult(id))
            }
            return appendHistory(
              { ...t, form: nextForm, status: 'done', completedDate: today, lastActivity: today },
              'status',
              t.status,
              'done',
            )
          }
          return { ...t, form: nextForm }
        }),
      )
    },
    [runRemote, appendHistory],
  )

  // INPUT画面の「クイック追加」から、フォーム専用のタスクを新規作成する。
  // createScheduleTaskと同じ理由でcreate→実IDへの差し替え→form書き込み、の順で直列に行う
  const createFormTask = useCallback(
    (projectId: string, name: string, fields: FormFieldDef[], invitedIds: string[]) => {
      const tempId = `t-${Math.random().toString(36).slice(2, 9)}`
      const today = todayStr()
      const form: TaskForm = { fields, invitedIds, responses: {} }
      const newTask: Task = {
        id: tempId,
        name,
        description: '',
        projectId,
        department: UNCATEGORIZED_DEPARTMENT,
        assigneeIds: [],
        deadline: null,
        category: 'フォーム',
        skills: [],
        difficulty: 'beginner',
        priority: 'medium',
        status: 'todo',
        lastActivity: today,
        createdById: currentUserId ?? undefined,
        createdAt: new Date().toISOString(),
        progressHistory: [],
        pendingApproval: false,
        form,
      }
      setTasks((prev) => [newTask, ...prev])

      if (isRemoteConfigured) {
        createTasksRemote(
          [
            {
              tempId,
              title: name,
              projectId,
              department: UNCATEGORIZED_DEPARTMENT,
              category: 'フォーム',
              skills: [],
              difficulty: 'beginner',
              priority: 'medium',
              deadline: null,
              creatorId: currentUserId ?? undefined,
              pendingApproval: false,
              quickKind: 'form',
              form,
            },
          ],
          {
            onCreated: (realId) => {
              const id = realId.get(tempId)
              if (id) runRemote(remoteApi.updateTaskForm(id, form))
            },
            unsavedTexts: [name, ...fields.map((f) => f.label)],
          },
        )
      }
    },
    [currentUserId, runRemote, createTasksRemote],
  )

  // 成果物リンク管理（item 12） — Drive/Canva/GitHub/Figma等へのリンクを
  // タスクに複数紐付ける
  // 保存に失敗した時は、画面からも除く(消した時は戻す)。送る一覧も元に戻すので、次の保存で
  // 保存できなかった項目を「保存済み」として扱わない(remote.ts の postListOps)。
  // setTasks の中では送らない(開発時に2回呼ばれても1回だけ送る)
  const addDeliverable = useCallback(
    (id: string, label: string, url: string) => {
      const l = label.trim()
      const u = url.trim()
      if (!l || !u) return
      const entry: TaskDeliverable = { id: `dl-${Math.random().toString(36).slice(2, 9)}`, label: l, url: u }
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, deliverables: [...(t.deliverables ?? []), entry] } : t)))
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.addDeliverable(id, entry),
          () => {
            const now = currentTaskId(id)
            setTasks((prev) => prev.map((t) => (t.id === now ? { ...t, deliverables: (t.deliverables ?? []).filter((d) => d.id !== entry.id) } : t)))
          },
          [l, u],
        )
      }
    },
    [runRemote],
  )
  const removeDeliverable = useCallback(
    (id: string, deliverableId: string) => {
      const before = tasks.find((t) => t.id === id)?.deliverables ?? []
      const index = before.findIndex((d) => d.id === deliverableId)
      const removed = before[index]
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, deliverables: (t.deliverables ?? []).filter((d) => d.id !== deliverableId) } : t)))
      if (isRemoteConfigured) {
        runRemote(remoteApi.removeDeliverable(id, deliverableId), () => {
          if (!removed) return
          const now = currentTaskId(id)
          setTasks((prev) =>
            prev.map((t) => {
              if (t.id !== now || (t.deliverables ?? []).some((d) => d.id === deliverableId)) return t
              const list = [...(t.deliverables ?? [])]
              list.splice(Math.min(index, list.length), 0, removed)
              return { ...t, deliverables: list }
            }),
          )
        })
      }
    },
    [tasks, runRemote],
  )

  // コメント機能 — a discussion thread on the task, separate from
  // progressHistory (a status-update log, not a conversation)
  const addComment = useCallback(
    (id: string, text: string, replyToId?: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      // 自分自身への@メンションは通知しない
      const mentionedIds = parseMentions(trimmed, members).filter((mid) => mid !== currentUserId)
      const entry: TaskComment = {
        id: `cm-${Math.random().toString(36).slice(2, 9)}`,
        text: trimmed,
        byId: currentUserId ?? '',
        at: new Date().toISOString(),
        mentionedIds: mentionedIds.length > 0 ? mentionedIds : undefined,
        ...(replyToId ? { replyToId } : {}),
      }
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, comments: [...(t.comments ?? []), entry] } : t)))
      // メンションの通知は、GAS が保存したコメントから宛先を決めて送る
      if (isRemoteConfigured) {
        runRemote(
          remoteApi.addComment(id, entry),
          // 保存できなかったコメントは画面から除き、書いた文章をコピーできるように出す
          () => {
            const now = currentTaskId(id)
            setTasks((prev) => prev.map((t) => (t.id === now ? { ...t, comments: (t.comments ?? []).filter((c) => c.id !== entry.id) } : t)))
          },
          [trimmed],
        )
      }
    },
    [currentUserId, runRemote, members],
  )
  const removeComment = useCallback(
    (id: string, commentId: string) => {
      const before = tasks.find((t) => t.id === id)?.comments ?? []
      const index = before.findIndex((c) => c.id === commentId)
      const removed = before[index]
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, comments: (t.comments ?? []).filter((c) => c.id !== commentId) } : t)))
      if (isRemoteConfigured) {
        runRemote(remoteApi.removeComment(id, commentId), () => {
          if (!removed) return
          const now = currentTaskId(id)
          setTasks((prev) =>
            prev.map((t) => {
              if (t.id !== now || (t.comments ?? []).some((c) => c.id === commentId)) return t
              const list = [...(t.comments ?? [])]
              list.splice(Math.min(index, list.length), 0, removed)
              return { ...t, comments: list }
            }),
          )
        })
      }
    },
    [tasks, runRemote],
  )

  const updateAvatar = useCallback(
    (memberId: string, avatarColor: string, initials: string) => {
      const trimmedInitials = initials.trim().slice(0, 2).toUpperCase()
      // choosing a color+initials avatar supersedes any uploaded picture
      setMembers((prev) =>
        prev.map((m) =>
          m.id === memberId
            ? { ...m, avatarColor, initials: trimmedInitials || m.initials, avatarUrl: undefined }
            : m,
        ),
      )
      if (isRemoteConfigured) runRemote(remoteApi.updateAvatar(memberId, avatarColor, trimmedInitials))
    },
    [runRemote],
  )

  // uploads a resized profile picture (see person-detail.tsx) to the
  // configured Drive folder via GAS, returning a Promise so the UI can
  // show a loading/error state. Shows the raw data URL immediately as an
  // optimistic preview, then swaps in the real Drive-hosted URL.
  const uploadAvatarImage = useCallback(
    (memberId: string, dataUrl: string, filename: string) => {
      setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, avatarUrl: dataUrl } : m)))
      if (!isDriveConfigured) return Promise.resolve()
      return remoteApi
        .uploadAvatarImage(memberId, dataUrl, filename)
        .then(({ url }) => {
          setMembers((prev) => prev.map((m) => (m.id === memberId ? { ...m, avatarUrl: url } : m)))
          setRemoteError(null)
        })
        .catch((err) => {
          reportRemoteError(err)
          throw err
        })
    },
    [reportRemoteError],
  )

  // FRM-007: アンケート設問の画像をDriveにアップロードし、URLを返す。
  // uploadExpenseReceiptと同じパターン — 呼び出し側(admin-tags.tsxの
  // SurveyQuestionsEditor)がdraft上のimageUrlに反映する。
  // ナレッジの管理(承認・却下・ページを消す)。結果は呼んだ画面が読み直す
  const decideWikiProposal = useCallback(
    (proposalId: string, approve: boolean, reason: string) => remoteApi.decideWikiProposal(proposalId, approve, reason),
    [],
  )
  const deleteWikiPage = useCallback(async (pageId: string) => { await remoteApi.deleteWikiPage(pageId) }, [])

  const uploadSurveyImage = useCallback(
    (dataUrl: string, filename: string): Promise<string> => {
      if (!isDriveConfigured) return Promise.reject(new Error('Drive is not configured'))
      return remoteApi
        .uploadSurveyImage(dataUrl, filename)
        .then(({ url }) => {
          setRemoteError(null)
          return url
        })
        .catch((err) => {
          reportRemoteError(err)
          throw err
        })
    },
    [reportRemoteError],
  )

  const persistOnboarded = useCallback((ids: Set<string>) => {
    try {
      window.localStorage.setItem(ONBOARDED_STORAGE_KEY, JSON.stringify([...ids]))
    } catch {
      /* ignore */
    }
  }, [])

  const completeOnboarding = useCallback(
    (will: string[]) => {
      if (!currentUserId) return
      updateWill(currentUserId, will)
      setOnboardedIds((prev) => {
        const next = new Set(prev)
        next.add(currentUserId)
        persistOnboarded(next)
        return next
      })
    },
    [currentUserId, updateWill, persistOnboarded],
  )

  const skipOnboarding = useCallback(() => {
    if (!currentUserId) return
    setOnboardedIds((prev) => {
      const next = new Set(prev)
      next.add(currentUserId)
      persistOnboarded(next)
      return next
    })
  }, [currentUserId, persistOnboarded])

  const clearSkillCertifiedEvent = useCallback(() => setSkillCertifiedEvent(null), [])

  // 通知を既読にする(item 7 の「消す」の代わり)。履歴は GAS の本人だけの保存に残す
  const markNotificationRead = useCallback(
    (notificationId: string) => {
      setNotifHistory((prev) => (prev ? { ...prev, history: markReadIn(prev.history, notificationId) } : prev))
    },
    [],
  )
  // メンションを既読にする。既読は通知の履歴(GAS の本人だけの保存)に残すので、ほかの端末でも既読になる
  const markMentionSeen = useCallback(
    (commentId: string) => markNotificationRead(`mention-${commentId}`),
    [markNotificationRead],
  )
  const markAllNotificationsRead = useCallback(() => {
    setNotifHistory((prev) => (prev ? { ...prev, history: markAllReadIn(prev.history) } : prev))
  }, [])

  // Slack Incoming Webhook（item 8）— Discordと同様GAS PropertiesServiceに保存。
  // 保存直後に実際にテストメッセージを送信して接続確認する（setDiscordWebhookUrlと同じ理由）
  const setSlackWebhookUrl = useCallback(
    async (url: string): Promise<{ ok: boolean; error?: string }> => {
      setSlackWebhookUrlState(url)
      if (!isRemoteConfigured) return { ok: false, error: 'GASが未接続です' }
      try {
        await remoteApi.updateSlackWebhookUrl(url)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        reportRemoteError(err)
        return { ok: false, error: message }
      }
      if (!url) return { ok: true }
      try {
        await remoteApi.testSlackWebhook()
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    [reportRemoteError],
  )

  // Discord / Slack の連携状態。GAS は Webhook URL そのものは返さず、設定済み
  // かどうかと最後のテスト送信の結果・日時だけを返す(全権管理者と、Webhook を
  // 設定できる人だけが取得できる)
  const [webhookStatus, setWebhookStatus] = useState<WebhookStatus | null>(null)
  const refreshWebhookStatus = useCallback(async () => {
    if (!isRemoteConfigured) return
    try {
      setWebhookStatus(await remoteApi.getWebhookStatus())
    } catch {
      // 権限が無い場合など — 状態は表示しない
      setWebhookStatus(null)
    }
  }, [])

  const testWebhook = useCallback(
    async (kind: 'discord' | 'slack'): Promise<{ ok: boolean; error?: string }> => {
      if (!isRemoteConfigured) return { ok: false, error: 'GASが未接続です' }
      try {
        if (kind === 'discord') await remoteApi.testDiscordWebhook()
        else await remoteApi.testSlackWebhook()
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      } finally {
        void refreshWebhookStatus()
      }
    },
    [refreshWebhookStatus],
  )

  // item 20: 1on1質問項目を更新
  const setOneOnOneQuestions = useCallback((questions: string[]) => {
    setOneOnOneQuestionsState(questions)
    try { window.localStorage.setItem('ohsumi-1on1-questions', JSON.stringify(questions)) } catch {}
    if (isSettingsConfigured) runRemote(remoteApi.updateSetting('one_on_one_questions', JSON.stringify(questions)))
  }, [runRemote])

  // 活動休止トグル（item 9）— GAS側にも反映する
  const toggleMemberInactive = useCallback(
    (memberId: string) => {
      setMembers((prev) =>
        prev.map((m) => {
          if (m.id !== memberId) return m
          const next = { ...m, inactive: !m.inactive }
          if (isRemoteConfigured) runRemote(remoteApi.updateMemberInactive(memberId, !!next.inactive))
          return next
        }),
      )
    },
    [runRemote],
  )

  const updateMemberDepartmentPaths = useCallback(
    (memberId: string, departmentPaths: string[]) => {
      const next = Array.from(new Set(departmentPaths.map((p) => p.trim()).filter(Boolean)))
      setMembers((prev) => prev.map((m) => m.id !== memberId ? m : { ...m, departmentPaths: next }))
      if (isRemoteConfigured) runRemote(remoteApi.updateMemberDepartmentPaths(memberId, next))
    },
    [runRemote],
  )

  const updateAbsentDates = useCallback((memberId: string, dates: string[]) => {
    setMembers((prev) => prev.map((m) => m.id === memberId ? { ...m, absentDates: dates } : m))
    if (isRemoteConfigured) runRemote(remoteApi.updateAbsentDates(memberId, dates))
  }, [runRemote])

  const getMember = useCallback(
    (id: string | null) => members.find((m) => m.id === id),
    [members],
  )
  const getProject = useCallback(
    (id: string) => projects.find((p) => p.id === id),
    [projects],
  )
  const getInput = useCallback(
    (id: string | undefined) => (id ? inputs.find((i) => i.id === id) : undefined),
    [inputs],
  )

  const currentUser = useMemo(
    () => members.find((m) => m.id === currentUserId) ?? null,
    [members, currentUserId],
  )

  const visibleTasks = useMemo(() => {
    // 幹部限定のタスクは一般以外の役職に見える
    const canSeeExec = currentUser ? isAdminRoleRef(roles, currentUser.role) : false
    return tasks.filter(
      (t) =>
        !t.pendingApproval &&
        !isArchived(t) &&
        (t.visibility !== 'leaders' || canSeeExec),
    )
  }, [tasks, currentUser, roles])
  const pendingTasks = useMemo(() => tasks.filter((t) => t.pendingApproval), [tasks])
  const archivedTasks = useMemo(
    () => tasks.filter((t) => !t.pendingApproval && isArchived(t)),
    [tasks],
  )
  const workloadTasks = useMemo(() => [...visibleTasks, ...archivedTasks], [visibleTasks, archivedTasks])

  const getProjectMembers = useCallback(
    (projectId: string) => {
      const project = projects.find((p) => p.id === projectId)
      const ids = Array.from(
        new Set([
          ...(project?.memberIds ?? []),
          ...visibleTasks.filter((t) => t.projectId === projectId).flatMap((t) => t.assigneeIds),
        ]),
      )
      return ids.map((id) => members.find((m) => m.id === id)).filter(Boolean) as Member[]
    },
    [projects, visibleTasks, members],
  )

  // 全権管理者: 最上位の役職、または制限の無い管理者の役職(roles.ts の isFullAdminRoleRef)。
  // 制限付きの管理者は、見られるセクションと担当のプロジェクト・タスクが限られる
  const isFullAdminMember = useCallback(
    (member: Member | null | undefined) => isFullAdminRole(roles, member?.role),
    [roles],
  )
  const isFullAdmin = useMemo(() => isFullAdminMember(currentUser), [isFullAdminMember, currentUser])

  // できる操作。GAS とつながっている時は、GAS が起動時のデータで渡した一覧を使う(一度受け取った一覧は、
  // 中身を省いた応答・読み込み直しでも消さない。ログアウトの時だけ消す)。
  // GAS が一覧を送らない時(古い GAS)と、画面だけで動く時(デモ)は、GAS と同じ計算(roles.ts の memberCapabilities)。
  // 古い GAS でも GAS の側の判定は古い版のまま効くので、画面に出す部品が増えても、できることは変わらない
  const capabilities = useMemo<Capability[]>(() => {
    if (!currentUser) return []
    return resolveMemberCapabilities({ remote: isRemoteConfigured, server: serverCapabilities, roles, role: currentUser.role, overrides: currentUser.permissionOverrides })
  }, [currentUser, roles, serverCapabilities])
  const can = useCallback((capability: Capability) => capabilities.includes(capability), [capabilities])

  // which admin-screen sections the current role can see — falls back to
  // DEFAULT_NON_TOP_SECTIONS when no explicit choice was configured
  const visibleAdminSections = useMemo<AdminSection[]>(
    () => resolveVisibleAdminSections(roles, currentUser?.role),
    [currentUser, roles],
  )

  // Admin > Projectsのドラッグ並び替え(projectOrder)を反映した表示順。
  // 未設定のプロジェクトは元の並び順のまま末尾に追加される
  const orderedProjects = useMemo(
    () => sortByOrder(projects, projectOrder),
    [projects, projectOrder],
  )

  const adminProjects = useMemo(() => {
    if (isFullAdmin || !currentUser) return orderedProjects
    const scope = new Set(currentUser.projectIds ?? [])
    return orderedProjects.filter((p) => scope.has(p.id))
  }, [orderedProjects, isFullAdmin, currentUser])

  const adminTasks = useMemo(() => {
    if (isFullAdmin || !currentUser) return visibleTasks
    const scope = new Set(currentUser.projectIds ?? [])
    return visibleTasks.filter((t) => scope.has(t.projectId))
  }, [visibleTasks, isFullAdmin, currentUser])

  const adminPendingTasks = useMemo(() => {
    if (isFullAdmin || !currentUser) return pendingTasks
    const scope = new Set(currentUser.projectIds ?? [])
    return pendingTasks.filter((t) => scope.has(t.projectId))
  }, [pendingTasks, isFullAdmin, currentUser])

  // item 26: プロジェクト健康状態の自動判定変化通知 — 定期タスク生成チェック
  // (上記)と同じく、サーバー側cronが無いためクライアント側で検知する。
  // reportProjectHealthはGAS側でdaihyoOrLeader認可のため、管理者ロールの
  // 誰かのブラウザがOhsumiを開いたタイミングでのみ検知・送信する
  // （一般ロールの閲覧では実行しない＝GAS側の権限エラーを避ける）。
  // 送るものの選び方は selectProjectHealthReports を参照。変化したプロジェクトは
  // 1回の reportProjectHealth にまとめて送り、GAS 側がシート上の記録と比べて
  // 記録の更新と通知の要否を決める(通知は1通にまとめる)。健康状態が一度も
  // 記録されていないプロジェクトの初回の計算では、記録だけして通知しない。
  useEffect(() => {
    if (!hydrated || !isRemoteConfigured || !currentUser || !isAdminRoleRef(roles, currentUser.role)) return
    const tz = currentUser.timezone ?? DEFAULT_TIMEZONE
    const reports = selectProjectHealthReports(
      adminProjects,
      (p) => computeProjectAutoHealth(p, adminTasks, tz).health,
    )
    if (reports.length === 0) return
    const byId = new Map(reports.map((r) => [r.projectId, r.health]))
    setProjects((prev) =>
      prev.map((proj) => (byId.has(proj.id) ? { ...proj, lastNotifiedHealth: byId.get(proj.id) } : proj)),
    )
    runRemote(remoteApi.reportProjectHealth(reports))
  }, [hydrated, currentUser, adminProjects, adminTasks, runRemote])

  // 今の状態から作る通知(既読かどうかは見ない)
  const allNotifications = useMemo(() => {
    if (!currentUser) return []
    const items: import('./types').NotificationItem[] = []
    const isAdmin = isAdminRoleRef(roles, currentUser.role)
    if (isAdmin) {
      adminPendingTasks.forEach((task) => {
        items.push({
          id: `approval-${task.id}`,
          kind: 'approval',
          bell: 'approval',
          title: t('notification.approval.title', { name: task.name }),
          detail: t('notification.approval.detail'),
          taskId: task.id,
        })
      })
      adminTasks
        .filter((task) => task.status === 'review')
        .forEach((task) => {
          items.push({
            id: `review-${task.id}`,
            kind: 'review',
            bell: 'review',
            title: t('notification.review.title', { name: task.name }),
            detail: t('notification.review.detail'),
            taskId: task.id,
          })
        })
      // item 10: SLA/放置アラート — 確認待ちが3日・進行中タスクの更新が7日ない。管理者には、見られる範囲の
      // タスクを1件ずつではなく、1つにまとめて件数を出す(押すと ADMIN のホームの一覧。件数が増えたら未読に戻す)
      const staleReviewCount = adminTasks.filter((task) => isStaleReview(task)).length
      const staleProgressCount = adminTasks.filter((task) => isStaleProgress(task)).length
      if (staleProgressCount > 0) {
        items.push({
          id: 'stale-summary-progress',
          kind: 'stale',
          bell: 'staleProgress',
          count: staleProgressCount,
          adminList: 'stale',
          title: t('notification.staleSummary.progress', { days: STALE_PROGRESS_DAYS, count: staleProgressCount }),
          detail: t('notification.staleSummary.detail'),
          taskId: '',
        })
      }
      if (staleReviewCount > 0) {
        items.push({
          id: 'stale-summary-review',
          kind: 'stale',
          bell: 'staleReview',
          count: staleReviewCount,
          adminList: 'staleReview',
          title: t('notification.staleSummary.review', { days: STALE_REVIEW_DAYS, count: staleReviewCount }),
          detail: t('notification.staleSummary.detail'),
          taskId: '',
        })
      }
    }
    // 担当者本人には、自分のタスクの分だけ1件ずつ出す
    visibleTasks
      .filter((task) => task.assigneeIds.includes(currentUser.id))
      .forEach((task) => {
        const idle = daysSince(task.lastActivity) ?? 0
        if (isStaleReview(task)) {
          items.push({
            id: `stale-review-${task.id}`,
            kind: 'stale',
            bell: 'staleReview',
            title: t('notification.staleReview.title', { days: idle, name: task.name }),
            detail: t('notification.staleReview.detail'),
            taskId: task.id,
          })
        } else if (isStaleProgress(task)) {
          items.push({
            id: `stale-progress-${task.id}`,
            kind: 'stale',
            bell: 'staleProgress',
            title: t('notification.staleProgress.title', { days: idle, name: task.name }),
            detail: t('notification.staleProgress.detail'),
            taskId: task.id,
          })
        }
      })
    visibleTasks
      .filter((task) => task.assigneeIds.includes(currentUser.id) && !isClosedStatus(task.status))
      .forEach((task) => {
        const dl = deadlineLevel(task, currentUser.timezone ?? DEFAULT_TIMEZONE)
        const deadlineDetailKey: Partial<Record<import('./utils').DeadlineLevel, import('./i18n').TranslationKey>> = {
          overdue: 'notification.deadline.overdue',
          today: 'notification.deadline.today',
          soon: 'notification.deadline.soon',
          near: 'notification.deadline.near',
        }
        const detailKey = deadlineDetailKey[dl.level]
        if (detailKey) {
          items.push({
            id: `deadline-${task.id}`,
            kind: 'deadline',
            bell: 'deadline',
            title: task.name,
            detail: t(detailKey, { days: dl.days ?? 0 }),
            taskId: task.id,
          })
        }
      })
    // コメントのメンション・返信・メンションした相手のコメント(lib/ohsumi/comment-notifications.ts)。
    // 既読は通知の履歴(本人だけの保存)に残るので、ほかの端末でも既読になる
    const nameOf = (id: string) => {
      const m = members.find((x) => x.id === id)
      return m ? m.displayName || m.name : t('notification.someone')
    }
    items.push(...commentNotifications(visibleTasks, currentUser.id, nameOf, {
      mention: (name) => t('notification.mention.title', { name }),
      reply: (who, name) => t('notification.reply.title', { who, name }),
      mentionFollow: (who, name) => t('notification.mentionFollow.title', { who, name }),
      mentionFollowDetail: (text) => t('notification.mentionFollow.detail', { text }),
    }))
    // 日程調整・フォームに招待されていて、まだ答えていないもの
    items.push(...inviteNotifications(visibleTasks, currentUser.id, {
      schedule: (name) => t('notification.invite.schedule', { name }),
      form: (name) => t('notification.invite.form', { name }),
      detail: t('notification.invite.detail'),
    }))
    // item 25: 25日間未アクセスのメンバーを管理者に通知
    if (isAdmin) {
      const now = Date.now()
      const INACTIVE_DAYS = 25
      members
        .filter((m) => !m.inactive && m.lastLogin)
        .forEach((m) => {
          const last = new Date(m.lastLogin!).getTime()
          const days = Math.floor((now - last) / 86400000)
          if (days >= INACTIVE_DAYS) {
            items.push({
              id: `inactive-${m.id}`,
              kind: 'stale',
              bell: 'inactive',
              title: t('notification.inactive.title', { name: m.displayName || m.name, days }),
              detail: t('notification.inactive.detail'),
              taskId: '',
            })
          }
        })
    }
    // P16: 直属の部下がタスク少なめ状態なら、その上長に通知する
    // (isAdminである全管理者ではなく、その部下のreportsToIdが自分と一致
    // する場合のみ — item 25の「25日間未アクセス」通知とは異なり、対象を
    // 直属の上長に限定する)
    {
      members
        .filter((m) => !m.inactive && m.reportsToId === currentUser.id)
        .forEach((m) => {
          if (isLowWorkloadMember(m.id, workloadTasks, workloadRules)) {
            items.push({
              id: `low-workload-${m.id}`,
              kind: 'lowWorkload',
              bell: 'lowWorkload',
              title: t('notification.lowWorkload.title', { name: m.displayName || m.name }),
              detail: t('notification.lowWorkload.detail'),
              taskId: '',
              memberId: m.id,
            })
          }
        })
    }
    // P16/NTF-015: 本人が「タスクが少ない」状態なら、本人自身にも直接通知する
    // (上長への通知とは別。両方に通知する方針)
    {
      if (isLowWorkloadMember(currentUser.id, workloadTasks, workloadRules)) {
        items.push({
          id: `low-workload-self-${currentUser.id}`,
          kind: 'lowWorkload',
          bell: 'lowWorkload',
          title: t('notification.lowWorkloadSelf.title'),
          detail: t('notification.lowWorkloadSelf.detail'),
          taskId: '',
          memberId: currentUser.id,
        })
      }
    }
    // EXP-007: 経費申請 — 自分が次の承認ステップの担当者になっている申請への通知
    expenseApplications
      .filter((app) => app.status === 'pending')
      .forEach((app) => {
        const step = app.approvalSteps[app.currentStepIndex]
        if (!step) return
        const isApprover =
          (step.type === 'member' && step.memberId === currentUser.id) ||
          (step.type === 'role' && sameRole(roles, step.role, currentUser.role))
        if (!isApprover) return
        items.push({
          id: `expense-approval-${app.id}`,
          kind: 'expense',
          bell: 'expense',
          title: t('notification.expense.approval.title', { amount: app.amount }),
          detail: t('notification.expense.approval.detail'),
          taskId: '',
          applicationId: app.id,
        })
      })
    // EXP-007/EXP-008: 自分の申請が却下・差し戻しされたときの通知
    expenseApplications
      .filter((app) => app.applicantId === currentUser.id && (app.status === 'rejected' || app.status === 'returned'))
      .forEach((app) => {
        items.push({
          id: `expense-${app.status}-${app.id}`,
          kind: 'expense',
          bell: 'expense',
          title: t(app.status === 'returned' ? 'notification.expense.returned.title' : 'notification.expense.rejected.title'),
          detail: t(app.status === 'returned' ? 'notification.expense.returned.detail' : 'notification.expense.rejected.detail'),
          taskId: '',
          applicationId: app.id,
        })
      })
    // カレンダースコープ追加告知 — 一度「消す」まで表示する。予定の表示が停止中
    // (isGoogleCalendarReadEnabled が false)の間は、連携できないため出さない
    if (isGoogleCalendarReadEnabled) items.push({
      id: 'calendar-scope-notice',
      kind: 'info' as const,
      title: t('notification.calendarScope.title'),
      detail: t('notification.calendarScope.detail'),
      taskId: '',
    })
    return items
  }, [currentUser, adminPendingTasks, adminTasks, visibleTasks, workloadTasks, members, expenseApplications, workloadRules, t])

  // ---- 通知の履歴(lib/ohsumi/notification-history.ts) ----
  // 保存できない(GAS が古い・読み込みに失敗した)時は、この画面の中だけで持つ
  const notifSaveDisabledRef = useRef(false)
  // 最後に保存した(または読み込んだ)履歴。同じなら保存しない
  const notifSavedRef = useRef<NotificationHistory | null>(null)
  // 読み込み: GAS の本人だけの保存(デモはこの端末)。履歴が無ければ、以前の「消す」を既読に移す
  useEffect(() => {
    if (!currentUserId) return
    if (notifHistory?.userId === currentUserId) return
    let cancelled = false
    const start = (raw: string | null | undefined, canSave = true) => {
      if (cancelled) return
      // 以前の「消す」(履歴が無い時だけ)と、この端末だけで覚えていたメンションの既読を、履歴の既読に移す
      const legacy = [
        ...(raw ? [] : dismissedNotificationIds[currentUserId] ?? []),
        ...(seenMentionIds[currentUserId] ?? []).map((id) => `mention-${id}`),
      ]
      pendingDismissedRef.current = legacy.length ? legacy : null
      const history = raw ? parseNotificationHistory(raw) : { ...EMPTY_HISTORY, items: [] }
      notifSavedRef.current = history
      notifSaveDisabledRef.current = !canSave
      setNotifHistory({ userId: currentUserId, history })
    }
    if (isRemoteConfigured) {
      if (remoteStatus !== 'ready') return
      remoteApi
        .getMyStorage([NOTIFICATION_HISTORY_KEY])
        .then((res) => start(res.values?.[NOTIFICATION_HISTORY_KEY]))
        // GAS が古い(本人だけの保存が無い)・通信に失敗した時は、この画面の中だけで履歴を持つ(保存しない)
        .catch(() => start(null, false))
    } else {
      let raw: string | null = null
      try {
        const all = JSON.parse(window.localStorage.getItem(NOTIFICATION_HISTORY_STORAGE_KEY) || '{}') as Record<string, unknown>
        raw = all[currentUserId] ? JSON.stringify(all[currentUserId]) : null
      } catch { raw = null }
      start(raw)
    }
    return () => { cancelled = true }
  }, [currentUserId, remoteStatus, notifHistory?.userId, dismissedNotificationIds, seenMentionIds])

  // 今の通知を履歴に入れる(データと裏での読み込みがそろってから。そろう前に入れると、まだ読んでいない通知を「対応済み」にしてしまう)
  const notifDataReady = isRemoteConfigured ? remoteStatus === 'ready' && recordsLoaded : hydrated
  useEffect(() => {
    if (!notifDataReady || !currentUser || notifHistory?.userId !== currentUser.id) return
    const legacy = pendingDismissedRef.current
    pendingDismissedRef.current = null
    setNotifHistory((prev) => {
      if (!prev || prev.userId !== currentUser.id) return prev
      const next = legacy && legacy.length ? migrateDismissed(prev.history, legacy, allNotifications) : mergeNotifications(prev.history, allNotifications)
      return next === prev.history ? prev : { ...prev, history: next }
    })
    if (legacy && legacy.length) {
      // 移した後は、以前の「消す」とメンションの既読の記録を消す(この人の分だけ)
      for (const key of [DISMISSED_NOTIFICATIONS_STORAGE_KEY, SEEN_MENTIONS_STORAGE_KEY]) {
        try {
          const all = JSON.parse(window.localStorage.getItem(key) || '{}') as Record<string, string[]>
          delete all[currentUser.id]
          window.localStorage.setItem(key, JSON.stringify(all))
        } catch { /* ignore */ }
      }
    }
  }, [notifDataReady, currentUser, notifHistory?.userId, allNotifications])

  // 保存(変わってから1.5秒後にまとめて)。読み取り専用の間は保存しない
  useEffect(() => {
    if (!notifHistory) return
    if (notifSavedRef.current === notifHistory.history) return
    const { userId, history } = notifHistory
    const timer = setTimeout(() => {
      notifSavedRef.current = history
      if (isRemoteConfigured) {
        if (readOnly || notifSaveDisabledRef.current) return
        remoteApi.setMyStorage(NOTIFICATION_HISTORY_KEY, JSON.stringify(history)).catch(() => { /* 次の変更で保存し直す */ })
      } else {
        try {
          const all = JSON.parse(window.localStorage.getItem(NOTIFICATION_HISTORY_STORAGE_KEY) || '{}') as Record<string, unknown>
          all[userId] = history
          window.localStorage.setItem(NOTIFICATION_HISTORY_STORAGE_KEY, JSON.stringify(all))
        } catch { /* ignore */ }
      }
    }, 1500)
    return () => clearTimeout(timer)
  }, [notifHistory, readOnly])

  // ベルの通知のオン・オフ(本人の設定 notify_settings.bell)。履歴には全部入れておき、出す時に外す
  // (オフにした間に「対応済み」にして、オンに戻した時に読んだ通知がまた未読で出ないように)
  const bellSettings = currentUser?.notifySettings?.bell
  const notifications = useMemo(() => {
    if (!currentUser) return []
    const shown = filterByBellSettings(allNotifications, bellSettings)
    if (notifHistory?.userId === currentUser.id) return unreadNotifications(notifHistory.history, shown)
    const dismissedHere = dismissedNotificationIds[currentUser.id] ?? []
    return shown.filter((n) => !dismissedHere.includes(n.id))
  }, [currentUser, notifHistory, allNotifications, dismissedNotificationIds, bellSettings])
  const notificationHistory = useMemo(
    () => (currentUser && notifHistory?.userId === currentUser.id ? filterByBellSettings(notifHistory.history.items, bellSettings) : []),
    [currentUser, notifHistory, bellSettings],
  )

  const projectTypes = useMemo(
    () =>
      uniq([
        ...Object.keys(projectTemplates),
        ...projects.map((p) => p.type ?? '').filter(Boolean),
      ]),
    [projectTemplates, projects],
  )

  // アーカイブされていないプロジェクトだけ — OUTPUT「プロジェクト」タブや
  // プロジェクト選択欄など、通常の一覧表示で使う。Admin > Projectsだけは
  // アーカイブ済みも自前で見せるため、そちらは adminProjects をそのまま使う
  const activeProjects = useMemo(
    () => orderedProjects.filter((p) => !p.archived),
    [orderedProjects],
  )

  const needsOnboarding = !!(
    currentUser &&
    currentUser.will.length === 0 &&
    !onboardedIds.has(currentUser.id)
  )

  // true once every configured remote source has either resolved or given
  // up (error). Consumers (ohsumi-app.tsx's Router, admin-screen.tsx) use
  // this to avoid computing permissions/redirects against the transient
  // pre-fetch state, where members/roleLevels/rolePermissions can be empty
  // or still at their defaults.
  const dataReady =
    (!isRemoteConfigured || remoteStatus === 'ready' || remoteStatus === 'error') &&
    settingsReady

  const membersWithFacts = useMemo(() => {
    const doneTasks = tasks.filter((t) => t.status === 'done' && t.category)
    return members.map((m) => {
      const myDone = doneTasks.filter((t) => t.assigneeIds.includes(m.id))
      const counts: Record<string, number> = {}
      myDone.forEach((t) => { counts[t.category] = (counts[t.category] ?? 0) + 1 })
      const facts = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([label, count]) => ({ label, count }))
      return facts.length > 0 ? { ...m, facts } : m
    })
  }, [members, tasks])

  const value: OhsumiContextValue = {
    currentUserId,
    myEmail,
    tasks,
    visibleTasks,
    pendingTasks,
    archivedTasks,
    workloadTasks,
    members: membersWithFacts,
    projects: orderedProjects,
    inputs,
    mode,
    currentUser,
    remoteEnabled: isRemoteConfigured,
    driveEnabled: isDriveConfigured,
    remoteStatus,
    remoteError,
    remoteReverted,
    remoteRestricted,
    readOnly,
    readOnlyNotice,
    closeReadOnlyNotice,
    restartLogin,
    dataReady,
    refreshing,
    refreshAll,
    loadError,
    retryLoad,
    skillOptions,
    categoryOptions,
    addSkillOption,
    removeSkillOption,
    addCategoryOption,
    removeCategoryOption,
    roles,
    rolesFromSetting,
    baseRoleId,
    roleLevels,
    addRoleLevel,
    removeRoleLevel,
    reorderRoleLevel,
    renameRole,
    setRoleTier,
    restrictedRoles,
    toggleRestrictedRole,
    rolePermissions,
    setRolePermissions,
    isAdminRef,
    isTopRef,
    departments,
    activeDepartmentIds,
    allDepartmentIds,
    departmentOptions,
    departmentNameOf,
    addDepartment,
    renameDepartment,
    reorderDepartment,
    removeDepartment,
    restoreDepartment,
    moveDepartmentTasks,
    afterMigration: rolesFromSetting,
    visibleAdminSections,
    projectTemplates,
    projectTypes,
    setProjectTemplateTasks,
    removeProjectType,
    taskSetTemplates,
    addTaskSetTemplate,
    updateTaskSetTemplateItems,
    removeTaskSetTemplate,
    applyTaskSetTemplate,
    importTasksFromProject,
    recurringRules,
    jobRequirements,
    setJobRequirements,
    skillFieldOptions,
    addSkillFieldOption,
    removeSkillFieldOption,
    skillFieldSkills,
    setSkillFieldSkills,
    skillFieldThreshold,
    setSkillFieldThreshold,
    departmentTreeConfig,
    updateDepartmentTreeConfig,
    orgNotificationEmails,
    addOrgNotificationEmail,
    removeOrgNotificationEmail,
    surveyInvitedIds,
    updateSurveyInvitedIds,
    orgName,
    metricsSharingNotice,
    setOrgName,
    orgLogoUrl,
    setOrgLogoUrl,
    themeColor,
    setThemeColor,
    setDiscordWebhookUrl,
    addRecurringRule,
    removeRecurringRule,
    toggleRecurringRule,
    updateRecurringRule,
    needsOnboarding,
    completeOnboarding,
    skipOnboarding,
    skillCertifiedEvent,
    clearSkillCertifiedEvent,
    markMentionSeen,
    markNotificationRead,
    markAllNotificationsRead,
    setSlackWebhookUrl,
    webhookStatus,
    refreshWebhookStatus,
    testWebhook,
    toggleMemberInactive,
    updateMemberDepartmentPaths,
    updateAbsentDates,
    oneOnOneQuestions,
    setOneOnOneQuestions,
    login,
    logout,
    signInWithGoogle,
    sessionResuming,
    revokeAllMySessions,
    revokeMemberSessions,
    setMode,
    addTasksFromInput,
    updateTaskStatus,
    updatePriority,
    updateDifficulty,
    updateTaskDetails,
    updateProgress,
    updateProgressPercent,
    assignTask,
    applyToOpenBid,
    withdrawOpenBidApplication,
    updateWill,
    updateJudgment,
    approveTask,
    removeTask,
    trashedTasks,
    restoreTask,
    purgeTask,
    rejectTask,
    addProject,
    removeProject,
    updateProjectMembers,
    updateProjectOwner,
    updateProjectParent,
    updateProjectDetails,
    activeProjects,
    setProjectArchived,
    setProjectOrder,
    updateProjectHealth,
    addMember,
    removeMember,
    updateNotify,
    updateNotifySettings,
    updateEmail,
    updateMemberProjects,
    isFullAdmin,
    capabilities,
    can,
    adminLinks,
    recordRows,
    roleCapabilitiesOf,
    setRoleCapabilities,
    adminProjects,
    adminTasks,
    adminPendingTasks,
    updateRole,
    updateReportsTo,
    updatePermissionOverrides,
    skillLevelThresholds,
    updateSkillLevelThresholds,
    skillLevelRules,
    updateSkillLevelRules,
    workloadRules,
    updateWorkloadRules,
    assignCandidateRules,
    updateAssignCandidateRules,
    memberFieldVisibility,
    updateMemberFieldVisibility,
    fieldAudiencesSupported,
    evaluationSkillRules,
    updateEvaluationSkillRules,
    evaluationSkillsSupported,
    quizDefinitions,
    radarAxes,
    awardSkillPoints,
    importPortableRecord,
    updateQuizDefinitions,
    updateRadarAxes,
    submitQuizResult,
    learningContents,
    updateLearningContents,
    learningCourses,
    updateLearningCourses,
    trainingPrograms,
    updateTrainingPrograms,
    surveyQuestions,
    updateSurveyQuestions,
    customMemberColumns,
    updateCustomMemberColumns,
    updateCustomField,
    updateMentor,
    updateSearchProfile,
    updateCareerHistory,
    updateQualifications,
    updateEvaluationHistory,
    updateTransferHistory,
    updateSkillLevels,
    updateCompetencies,
    updateCareerGoals,
    updateTrainingHistory,
    notifyTrainingRequest,
    triggerOverdueReminders,
    notifyTrainingDecision,
    updateDevelopmentPlan,
    updateOneOnOnes,
    updateDisplayName,
    updateJoinedAt,
    setMemberTimezone,
    setMemberLocale,
    toggleUnavailableDate,
    updateAvailableHours,
    updateSchedule,
    updateDependsOn,
    updateReviewer,
    updateReviewers,
    approveTaskReview,
    setBlocker,
    setHoldReason,
    markTaskUnneeded,
    setTaskWikiPages,
    applySkillTransferState,
    setProjectWikiPages,
    updateEstimatedHours,
    updateActualHours,
    updateRetrospective,
    setTaskSchedule,
    createScheduleTask,
    respondToSchedule,
    setTaskForm,
    createFormTask,
    respondToForm,
    addDeliverable,
    removeDeliverable,
    addComment,
    removeComment,
    updateAvatar,
    uploadAvatarImage,
    uploadOrgLogo,
    notifications,
    notificationHistory,
    getMember,
    getProject,
    getInput,
    getProjectMembers,
    expenseCategories,
    expenseApplications,
    customFormDefs,
    customFormSubmissions,
    updateExpenseCategories,
    submitExpenseApplication,
    approveExpenseStep,
    rejectExpense,
    withdrawExpense,
    returnExpense,
    resubmitExpense,
    uploadExpenseReceipt,
    uploadSurveyImage,
    decideWikiProposal,
    deleteWikiPage,
    updateCustomFormDefs,
    submitCustomForm,
    approveFormStep,
    rejectFormSubmission,
    submitDailyReport,
    fetchDailyReports,
    bulkUpdateSkills,
    candidates,
    addCandidate,
    updateCandidate,
    removeCandidate,
    convertCandidateToMember,
    updateEducationInfo,
    surveyResponses,
    submitSurveyResponse,
  }

  // 機能停止中は、作成・編集の関数を、画面を変える前に止める(押された時だけ知らせる。自動で呼ばれた時は何もしない)
  const provided = readOnly
    ? guardStoreWrites(value, (_name, args) => {
        if (hasUserActivation()) setReadOnlyNotice({ texts: extractUnsavedTexts(args), at: Date.now() })
      })
    : value

  return <OhsumiContext.Provider value={provided}>{children}</OhsumiContext.Provider>
}

export function useOhsumi() {
  const ctx = useContext(OhsumiContext)
  if (!ctx) throw new Error('useOhsumi must be used within OhsumiProvider')
  return ctx
}
