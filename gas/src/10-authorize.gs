function authorizeAction_(acting, action, body) {
  if (REMOVED_ACTIONS.indexOf(action) >= 0) throw userError_(REMOVED_ACTION_MESSAGE)
  // ゴミ箱のタスクは、元に戻す・完全に消す以外の操作を受け付けない(代表も)
  if (body && body.taskId && TRASH_ACTIONS.indexOf(action) < 0) {
    var trashed = null
    try { trashed = authFindRow_(SHEET_TASKS, String(body.taskId)) } catch (e) { trashed = null }
    if (trashed && String(trashed.deleted_at || '') !== '') throw userError_(TRASHED_TASK_MESSAGE)
  }
  var role = acting.role
  // isLeader: true for any role that is not '一般' (i.e. any admin-level role).
  // We cannot enumerate all possible role names (they are user-configurable in Admin → Tags),
  // so we match '代表' specially and treat everything else non-一般 as 班長-equivalent.
  // 役職の種類で判定する(名前・ID のどちらでも。役職の名前を変えても同じ)
  var isDaihyo = isTopRoleRef_(getRoles_(), role)
  var isLeader = !isDaihyo && isAdminRoleRef_(getRoles_(), role)

  // 代表 can do anything
  if (isDaihyo) return
  // 評価は、管理者の役職でなくても、その人を見る立場の人(上長・部署長・メンター・プロジェクトの責任者)が書ける。
  // その時は自分が書いた評価だけを変え・消せる(42-evaluation-skills.gs の checkSupervisorEvaluationEntries_)。印はここで付け直す
  if (action === 'updateEvaluationHistory' && body) body._evaluationSupervisorOnly = false
  // 日報・週報の読み取りは、ログインしている全員が呼べる。返す範囲は fetchDailyReports_ が閲覧者で絞る
  // (日報を見る権限の人〈管理者・権限の例外〉はすべて、ほかの人は本人と、公開範囲の daily_reports で見せる相手の分だけ)
  if (action === 'fetchDailyReports') return

  // バックアップ(一覧・戻す)は代表だけ(権限の個別の上書きでも渡さない)
  var backupActions = ['getBackupStatus', 'listBackups', 'previewRestore', 'searchBackupTasks', 'restoreBackup', 'restoreTasks', 'createBackupNow']
  if (backupActions.indexOf(action) >= 0) throw userError_('バックアップは代表だけが使えます。')
  // 個人情報の削除(保存期間・すぐ消す・延長・退会の取り消し)も代表だけ
  // 毎日・毎時の処理と共有の状態(代表の管理画面に出す)・共有の確かめ直しも代表だけ
  var opsActions = ['getOpsStatus', 'recheckSharing', 'getUsageStatus', 'getMetricsStatus', 'setMetricsSharing', 'getDiagnostics', 'sendDiagnostics']
  if (opsActions.indexOf(action) >= 0) throw userError_('この操作は代表だけが使えます。')
  // FSIF からのお知らせは、代表・管理者(一般以外の役職)が読める
  if (action === 'getAnnouncements') {
    if (isLeader) return
    throw userError_('FSIF からのお知らせは、代表・管理者だけが見られます。')
  }
  // 承認の記録(タスクの登録の承認・却下)は、代表・管理者が読める。担当プロジェクトでの絞り込みは getApprovalLog_ で行う
  if (action === 'getApprovalLog') {
    if (isLeader) return
    throw userError_('承認の履歴は、代表・管理者だけが見られます。')
  }
  // 記録の持ち方を移す・戻す(39-record-rows.gs)も代表だけ
  var recordRowsActions = ['getRecordRowsStatus', 'migrateRecordsToRows', 'revertRecordRows']
  if (recordRowsActions.indexOf(action) >= 0) throw userError_('データの持ち方の移行は、代表だけが使えます。')
  var privacyActions = ['getPersonalDataStatus', 'setPersonalDataRetention', 'purgePersonalDataNow', 'extendPersonalData', 'cancelWithdrawal', 'deleteOrphanEmails']
  if (privacyActions.indexOf(action) >= 0) throw userError_('個人情報の削除は代表だけが使えます。')

  // --- 最上位だけ(どの設定でも渡さない): 人ごとの権限の例外の編集 ---
  if (TOP_ONLY_ACTIONS.indexOf(action) >= 0) throw userError_('この操作は代表だけが使えます。')

  // --- できる操作(capability)のまとまりに入る操作(38-capabilities.gs) ---
  // 役職のできる操作で判定する。既定は、最上位: すべて、制限なしの管理者: org.rules・trash、ほか: なし
  // (今までの「代表のみ」「代表または全権管理者のみ」と同じ人)。
  // 役職で断られても、人ごとの権限の例外(OVERRIDE_SCOPE_BY_ACTION — 採用の例外・プロジェクトの例外)が
  // あれば許可するのは今までと同じ。役職を付ける操作は、最上位でなければ昇権の防止を確かめる
  var capability = CAPABILITY_BY_ACTION[action]
  if (capability) {
    if (roleHasCapability_(getRoles_(), role, capability)) {
      if (action === 'updateRole') assertRoleAssignable_(acting, body.role, body.memberId)
      // メンバーを対象にする操作(報告先・メール・退会など)も、自分より強い人には手を出せない
      assertMemberTargetable_(acting, action, body || {})
      if (action === 'addMember' && body.role) assertRoleAssignable_(acting, body.role, null)
      if (action === 'convertCandidateToMember' && roleTier_(getRoles_(), body.role) !== 'base') {
        // 候補者を一般以外の役職で登録するのは役職の付与にあたる(メンバーの登録・役職の付与と同じ確認)
        if (!roleHasCapability_(getRoles_(), role, 'members.add')) throw userError_(capabilityDeniedMessage_('members.add'))
        assertRoleAssignable_(acting, body.role, null)
      }
      return
    }
    if (checkPermissionOverride_(acting, action, body)) return
    throw userError_(capabilityDeniedMessage_(capability))
  }

  // プロジェクトにつなぐナレッジのページは、プロジェクトの責任者なら役職によらず付け外しできる
  if (action === 'updateProjectWikiPages' && isProjectOwner_(body && body.projectId, acting)) return

  // --- 代表 or 班長 (任意の管理者ロール) ---
  var daihyoOrLeader = [
    'approveTask',          // タスク承認
    'updateJudgment',       // 評価タグの編集（管理者権限）
    'assignTask',           // タスクのアサイン
    'updateTaskDetails',    // タスク詳細編集
    'updateVisibility',     // タスク公開範囲の変更
    'updateReviewer',       // レビュアー設定
    'updateReviewers',      // レビュアー設定（複数）
    'removeTask',           // タスク削除
    'createProject',        // プロジェクト作成
    'updateProjectDetails', // プロジェクト詳細編集
    'updateProjectWikiPages', // プロジェクトにつなぐナレッジのページ(責任者は上で許可済み)
    'updateProjectOwner',   // オーナー変更
    'updateProjectParent',  // 親プロジェクト変更
    'updateProjectArchived',// アーカイブ操作
    'updateProjectMembers', // プロジェクトメンバー管理
    // updateMemberProjects は daihyoOnly に移動（下記参照）
    'updatePriority',       // 優先度（管理者が設定するケースが主）
    'updateDifficulty',     // 難易度（管理者が設定するケースが主）
    'updateSchedule',       // 日程設定
    'updateDependsOn',      // 依存関係設定
    'setBlocker',           // ブロッカー設定（班長が管理）
    'rejectTask',           // タスクの却下(タスクを消し、作成者に知らせる)
    'notifyProjectHealth',  // item 26: プロジェクト健康状態の自動判定変化通知
    'updateProjectHealthRecord', // item 26(追補): attention回復時の記録更新（通知なし）
    'reportProjectHealth',  // 健康状態の自動判定の結果(複数プロジェクト)の記録と、まとめた通知
    'updateSearchProfile',  // 人材検索プロフィール（HR管理者が設定）
    'awardSkillPoints',     // スキルポイント付与（管理者操作）
    'approveExpenseStep',   // 経費承認（今の承認ステップの担当者。下記 APPROVAL_STEP_ACTIONS）
    'rejectExpense',        // 経費却下（同上）
    'returnExpense',        // EXP-008: 経費差し戻し（同上）
    'approveFormStep',      // フォーム承認（同上）
    'rejectFormSubmission', // フォーム却下（同上）
    'bulkUpdateSkills',          // スキル一括更新（管理者操作）
    'updateMemberInactive',      // 活動休止/再開（管理者操作）
    'updateMemberDepartmentPath',// 組織パス設定（管理者操作）
    'updateEvaluationHistory',   // 評価履歴（班長は担当メンバーのみ）
    'updateTransferHistory',     // 異動履歴（班長は担当メンバーのみ）
    'updateOneOnOnes',           // 1on1記録（班長は担当メンバーのみ）
    'updateCompetencies',        // コンピテンシー評価（班長は担当メンバーのみ）
    'triggerOverdueReminders',   // NTF-005: 期限超過リマインドの手動発火
    'uploadSurveyImage',         // FRM-007: アンケート設問の画像は管理者操作
  ]
  if (daihyoOrLeader.indexOf(action) >= 0) {
    // 経費・申請フォームの承認・却下・差し戻し: 今の承認ステップの担当者(人の指定が本人、または役職が同じ)なら、
    // 一般のメンバーでもできる。担当者でなければ、班長(管理者)でもできない(代表は上で許可済み。どの段でも代わりにできる)。
    // 役職での判定(班長以上)より先に確かめる
    if (APPROVAL_STEP_ACTIONS.indexOf(action) >= 0) {
      if (isCurrentApprovalStepApprover_(acting, action, body)) return
      if (checkPermissionOverride_(acting, action, body)) return
      throw userError_('この承認ステップの担当者ではありません。')
    }
    // 一般ロールでも、未アサインのタスクに自分だけを追加する「自己アサイン」
    // （taskDrawerの「このタスクを担当する」／公募タブの「応募する」）に限り許可する。
    // 既存の担当者変更・他人の追加・複数人同時追加は引き続き代表/管理者限定のまま。
    if (action === 'assignTask' && !isLeader) {
      var atTask = null
      try { atTask = authFindRow_(SHEET_TASKS, String(body.taskId || '')) } catch (e) {}
      var atCurrentAssignees = atTask
        ? String(atTask.assignee_id || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
        : []
      var atRequested = (body.assigneeIds || []).map(String)
      var isSelfClaim =
        atCurrentAssignees.length === 0 &&
        atRequested.length === 1 &&
        atRequested[0] === acting.id
      if (isSelfClaim) return
    }
    if (!isLeader) {
      // ロールで弾かれた場合でも permission_overrides_json に該当する例外があれば許可（OR条件）
      if (checkPermissionOverride_(acting, action, body)) return
      if (evaluationBySupervisor_(acting, action, body)) return
      throw userError_('この操作は代表または管理者（班長以上）のみ実行できます。')
    }
    // approveTask: importance に応じた承認者チェック（lib/ohsumi/permissions.ts の canApproveTask と同じロジック）
    if (action === 'approveTask') {
      var taskForApprove = null
      try { taskForApprove = authFindRow_(SHEET_TASKS, String(body.taskId || '')) } catch(e) {}
      if (taskForApprove) {
        var taskImportance = normalizeCode_('importance', taskForApprove.importance)
        if (taskImportance === 'important' || taskImportance === 'external') {
          // escalated: 全権管理者（isFullAdmin）のみ承認可能
          if (!isActingFullAdmin_(acting)) {
            if (checkPermissionOverride_(acting, action, body)) return
            throw userError_('重要度が「重要」または「対外公開」のタスクは、全権管理者のみ承認できます。')
          }
        } else {
          // non-escalated: タスク登録者の上長（creator の reports_to_id）のみ承認可能
          if (!isActingFullAdmin_(acting)) {
            var creatorId = String(taskForApprove.creator_id || '').trim()
            var approverId = ''
            if (creatorId) {
              try {
                var creatorRow = authFindRow_(SHEET_MEMBERS, creatorId)
                approverId = String(creatorRow.reports_to_id || '').trim()
              } catch(e) {}
            }
            if (approverId && acting.id !== approverId) {
              if (checkPermissionOverride_(acting, action, body)) return
              throw userError_('このタスクの承認者として指定されていないため、承認できません。')
            }
          }
        }
      }
    }

    // 班長（代表以外の管理者）はプロジェクトスコープに制限する。
    // acting.project_ids に対象プロジェクトが含まれなければ permission_overrides でのみ許可。
    var actingProjectIds = acting.project_ids ? String(acting.project_ids).split(',').map(function(s) { return s.trim() }).filter(Boolean) : []
    if (actingProjectIds.length > 0) {
      // 対象プロジェクトIDを特定する。
      // タスクの操作は、送られてきた projectId ではなく、保存されているタスクのプロジェクトで確かめる
      // (以前は projectId があるとそちらだけを見たため、projectId に担当のプロジェクトを付ければ
      // ほかのプロジェクトのタスクを編集・削除できた)。タスクを別のプロジェクトへ移す時(updateTaskDetails)は、
      // 移す先(projectId)も担当の範囲でなければならない
      var targetProjectIds = []
      if (body.taskId) {
        var taskObj = null
        try { taskObj = authFindRow_(SHEET_TASKS, String(body.taskId)) } catch(e) { taskObj = null }
        if (taskObj) targetProjectIds.push(String(taskObj.project_id || ''))
      }
      if (body.projectId) {
        // プロジェクト操作（createProject/updateProjectDetails/updateProjectMembers 等）と、タスクの移す先
        targetProjectIds.push(String(body.projectId))
      }
      // project_id が特定できた場合のみスコープチェック（特定できない操作は通過させる）
      var outOfScope = targetProjectIds.some(function (pid) { return pid && actingProjectIds.indexOf(pid) < 0 })
      if (outOfScope) {
        if (checkPermissionOverride_(acting, action, body)) return
        throw userError_('この操作は担当プロジェクトの範囲内でのみ実行できます。')
      }

      // updateSearchProfile は本人であればスコープ制限なしで許可
      if (action === 'updateSearchProfile' && body.memberId && acting.id === String(body.memberId)) return

      // メンバーを対象とするアクションのスコープチェック:
      // acting.project_ids に含まれるプロジェクトの member_ids を Projects シートから取得し、
      // 対象メンバーがそのいずれかに含まれるかで判定する（一般メンバーの project_ids は空欄設計のため）。
      var memberScopeActions = ['updateJudgment', 'updateSearchProfile', 'updateMemberInactive', 'updateMemberDepartmentPath', 'bulkUpdateSkills', 'updateEvaluationHistory', 'updateTransferHistory', 'updateOneOnOnes', 'updateCompetencies']
      if (memberScopeActions.indexOf(action) >= 0) {
        // acting.project_ids 配下の Projects を1回読んで所属メンバーIDのセットを作る
        var scopedMemberIdSet = {}
        try {
          var projectsSheet = getSheet_(SHEET_PROJECTS)
          var pHeaders = headerRow_(projectsSheet)
          var pIdCol = pHeaders.indexOf('id')
          var pMemberIdsCol = pHeaders.indexOf('member_ids')
          if (pIdCol >= 0 && pMemberIdsCol >= 0 && projectsSheet.getLastRow() > 1) {
            var pRows = projectsSheet.getRange(2, 1, projectsSheet.getLastRow() - 1, pHeaders.length).getValues()
            pRows.forEach(function(row) {
              var pid = String(row[pIdCol] || '').trim()
              if (actingProjectIds.indexOf(pid) >= 0) {
                var mids = String(row[pMemberIdsCol] || '').split(',').map(function(s) { return s.trim() }).filter(Boolean)
                mids.forEach(function(mid) { scopedMemberIdSet[mid] = true })
              }
            })
          }
        } catch(e) { /* Projects シート読み込み失敗時は scopedMemberIdSet が空のまま → 全件拒否（安全側） */ }

        // チェック対象の memberId 一覧を取得
        var memberIdsToCheck = []
        if (action === 'bulkUpdateSkills') {
          var bUpdates = body.updates || []
          bUpdates.forEach(function(u) { if (u && u.memberId) memberIdsToCheck.push(String(u.memberId)) })
        } else if (body.memberId) {
          memberIdsToCheck.push(String(body.memberId))
        }

        for (var mi = 0; mi < memberIdsToCheck.length; mi++) {
          if (!scopedMemberIdSet[memberIdsToCheck[mi]]) {
            if (checkPermissionOverride_(acting, action, body)) return
            if (evaluationBySupervisor_(acting, action, body)) return
            throw userError_('この操作は担当プロジェクトのメンバーにのみ実行できます。')
          }
        }
      }
    }
    return
  }

  // --- 本人 or 管理者 (selfOrAdmin) ---
  // これらのアクションは本人が自分の情報を編集するか、管理者が代理編集する。
  var selfOrAdmin = [
    'updateSkillLevels',    // 本人・管理者双方が編集可（タスク完了時に自動登録も）
    'updateCareerGoals',    // 本人・管理者双方が編集可
    'updateDevelopmentPlan',// 本人・管理者双方が編集可
    'updateCareerHistory',  // 本人が主体だが管理者も修正可（安全側: 本人or管理者）
    'updateQualifications', // 本人が主体だが管理者も修正可（安全側: 本人or管理者）
    'importPortableRecord', // 他団体からの実績持ち込みは本人が主体（管理者も代理可）
    'updateTrainingHistory',// 本人が申請、管理者が更新（ステータス変更）
    'notifyTrainingRequest',// 本人が申請するが念のため本人or管理者に制限
    'updateEducationInfo',  // 大学名・学部・学科・学年は本人・管理者双方が編集可
    'updateCustomFields',   // 人材DBのカスタム列は本人・管理者双方が編集可
  ]
  if (selfOrAdmin.indexOf(action) >= 0) {
    var targetId = String(body.memberId || '')
    if (targetId !== acting.id && !isLeader) {
      throw userError_('この操作は本人または管理者のみ実行できます。')
    }
    return
  }

  // --- 本人のみ (selfOnly) ---
  var selfOnly = [
    'removeTransferredSkills', // ほかの団体から引き継いだ実績を消す(本人。代表は上で許可済み)
    'updateWill',            // 得意分野・希望タグは本人のみ
    'updateNotify',          // 通知設定は本人のみ
    'updateNotifySettings',  // 通知設定詳細は本人のみ
    'updateAvatar',          // アイコン変更は本人のみ
    'uploadAvatar',          // 画像アップロードは本人のみ
    'updateDisplayName',     // 表示名変更は本人のみ
    'updateUnavailableDates',// 稼働不可日は本人のみ
    'updateAbsentDates',    // 不在日は本人のみ
    'updateAvailableHours', // CAL-009: 稼働可能時間帯は本人のみ
    'updateTimezone',       // タイムゾーン設定は本人のみ
    'updateLocale',         // 表示言語設定は本人のみ
  ]
  if (selfOnly.indexOf(action) >= 0) {
    var selfTargetId = String(body.memberId || '')
    if (selfTargetId !== acting.id) {
      throw userError_('この操作は本人のみ実行できます。')
    }
    return
  }

  // --- ログイン済みなら誰でも ---
  var anyLoggedIn = [
    'createTasks',
    'updateTaskStatus',      // 担当者チェックあり（下記）
    'updateProgress',
    'updateComments',
    'updateEstimatedHours',
    'updateActualHours',
    'updateRetrospective',
    'updateTaskSchedule',
    'notifyScheduleResult',
    'updateTaskForm',
    'notifyFormResult',
    'updateHistory',
    'updateDeliverables',
    'createSkillTransferCode', // スキルの引き継ぎ(44-skill-transfer.gs): いつも本人(acting.id)の分だけ。body の memberId は見ない
    'cancelSkillTransferCode',
    'claimSkillTransferCode',
    'updateTaskWikiPages',     // タスクにつなぐナレッジのページ(担当者・確認者・作成者・全権管理者: TASK_OWNER_SCOPED_ACTIONS)
    'setHoldReason',           // 保留理由の設定は担当者(または管理者)が本人操作
    'markTaskUnneeded',        // タスクを不要にする(作成者・確認者・プロジェクトの責任者・全権管理者だけ。下記でチェック)
    'submitQuizResult',        // 検定の受験はログイン済み誰でも
    'submitExpenseApplication',// 経費申請はログイン済み誰でも
    'withdrawExpense',         // 取り下げは本人（下層でチェック）
    'resubmitExpense',         // EXP-008: 再提出は本人（下層でチェック）
    'uploadExpenseReceipt',    // EXP-003: 領収書アップロードはログイン済み誰でも
    'submitCustomForm',        // フォーム申請はログイン済み誰でも
    'submitDailyReport',       // REP-004: 日報・週報の保存はログイン済み誰でも
    'updateLastLogin',         // ログイン日時の更新。常に acting.id が対象(body の memberId は見ない)
    'translateText',           // 自由入力テキストの自動翻訳は読み取り専用、誰でも
    'submitSurveyResponse',    // アンケート回答の送信はログイン済み誰でも（本人のみ実質的）
    'approveTaskReview',       // 複数確認者の承認（本人が確認者かどうかは下記でチェック）
    'checkAndGenerateRecurringTasks', // item 2/TSK-051: 生成はルール定義に従うだけなので誰でも呼べる
    'applyToOpenBid',          // TSK-027: 担当者未定タスクへの自己応募。既存の自己アサインと同等の緩さでよい
    'getMyStorage',            // 本人だけの保存を読む・書く(常に acting.id の分だけ)
    'setMyStorage',
    'getMyDigest',             // 兼部の統合表示: 本人の担当・確認待ち・回答待ちだけ(常に acting.id が対象。見えるタスクだけ)
    'getMyEmails',             // 自分自身のメールを読むだけ(常にacting.id基準、bodyのmemberIdは見ない)なので誰でも呼べる
    'getExpenses',             // 経費申請の読み取り。閲覧できる申請だけを返す(canViewExpense で絞り込む)
    'getCandidates',           // 採用の候補者の読み取り。採用の権限が無い人には何も返さない(canViewRecruiting)
    'getFormSubmissions',      // フォームの回答の読み取り。閲覧できる回答だけを返す(canViewFormSubmission で絞り込む)
    'getFiles',                // アップロードしたファイルの取得。種類ごとの権限を getFiles 内で確認する
    'getBackgroundData',       // 裏での読み込み(経費・フォームの回答・候補者・自分のメール)。中身はそれぞれ上の読み取りと同じ確認を通す
    'revokeMySessions',        // 全端末でログアウト(常に acting.id が対象、body の memberId は見ない)
    'getInviteMailStatus',     // ほかの端末で開く: 本人あてのメールを送れるか(常に acting.id が対象)
    'sendInviteLinkToMe',      // ほかの端末で開く: 本人の登録済みのアドレスにだけ招待リンクを送る(宛先は受け取らない)
    'reportClientError',       // 画面のエラーの記録(日時・操作の名前・エラーの種類だけ。1人1時間の上限あり)
    'approveSkillLevel',       // スキルのレベルの承認。代表と、その人を見る立場の人だけ・自分には不可(approveSkillLevel_ で確かめる)
    'getOrgStorage',           // 団体の保存。キーごとに決めた役職だけが読める(getOrgStorage_ で確かめる)
    'setOrgStorage',           // 団体の保存。キーごとに決めた役職だけが書ける(setOrgStorage_ で確かめる)
    'searchArchivedTasks',     // 移したタスクの検索。見てよいタスクだけを返す(canViewTaskRow_ で絞り込む)
    // ナレッジ(43-wiki.gs): 読み取りは見られるページだけを返す。提案・取り下げ・画像はログイン済み誰でも(反映は管理の権限を持つ人の承認の後)
    'listWikiPages',
    'getWikiPage',
    'getWikiRevision',
    'getWikiProposal',
    'searchWiki',
    'proposeWikiEdit',
    'withdrawWikiProposal',
    'uploadWikiImage',
  ]
  if (anyLoggedIn.indexOf(action) >= 0) {
    // updateTaskStatus: 全権管理者は制限なし。それ以外は担当者・確認者だけ。
    // 「完了」: 確認する人(確認者 → 報告先 → 全権管理者。reviewTargets_)はそのまま完了にできる。
    // 担当者は確認待ちに変わる(doneStatusFor_。13-write-actions.gs)
    // 確認者がいて、確認者の承認が必要な数に届いていないタスクは、確認者の「完了」は承認として記録し、
    // 担当者の「完了」は確認待ちにする(13-write-actions.gs)。確認者でも担当者でもない全権管理者は、
    // 「完了」にできない(1人の管理者が、複数の確認者の承認を飛ばさないように。代表は上で許可済み)
    // 不要にする・不要から戻す: 作成者・確認者・プロジェクトの責任者・全権管理者だけ(担当者だけではできない。45-task-unneeded.gs)
    if (action === 'markTaskUnneeded') {
      var unneededTask = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!unneededTask) throw userError_('対象のタスクが見つかりません。')
      if (!canMarkTaskUnneeded_(unneededTask, acting)) {
        throw userError_('「不要」にできるのは、このタスクの作成者・確認者・プロジェクトの責任者・管理者だけです。')
      }
    }
    if (action === 'updateTaskStatus') {
      var taskId = String(body.taskId || '')
      var task = authFindRow_(SHEET_TASKS, taskId)
      var fromUnneeded = !!task && normalizeCode_('status', task.status) === 'cancelled'
      if (fromUnneeded && !canMarkTaskUnneeded_(task, acting)) {
        throw userError_('「不要」から戻せるのは、このタスクの作成者・確認者・プロジェクトの責任者・管理者だけです。')
      }
      // 不要から戻す人(上で確かめた)は、担当者でなくても戻せる(完了にする時は、下の完了の決まりも通す)
      if (body.status === 'done') {
        if (!isActingFullAdmin_(acting)) {
          if (!task || doneStatusFor_(task, acting) === null) {
            throw userError_('「完了」にできるのは、このタスクの担当者・確認者・管理者だけです。')
          }
        } else if (task && reviewApprovalShortfall_(task)) {
          var tsAssignees = String(task.assignee_id || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
          if (taskReviewerIds_(task).indexOf(acting.id) < 0 && tsAssignees.indexOf(acting.id) < 0) {
            throw userError_('確認者の承認が必要な数に届いていないため、「完了」にできません。確認者の承認で完了になります。')
          }
        }
      } else if (!isActingFullAdmin_(acting) && !fromUnneeded) {
        // 「完了」以外のステータス変更は担当者のみ許可
        if (task) {
          var assigneeIds = String(task.assignee_id || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
          if (assigneeIds.length > 0 && assigneeIds.indexOf(acting.id) < 0) {
            throw userError_('このタスクの担当者のみステータスを変更できます。')
          }
        }
      }
    }
    // 確認者の承認: 今の確認者だけ(全権管理者でも、確認者でなければ承認できない。承認として数えないため)。
    // 代表は上で許可済み(確認者でなければ、承認として数えずに完了にする。approveTaskReview_)
    if (action === 'approveTaskReview') {
      var taskForApproval = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!taskForApproval || taskReviewerIds_(taskForApproval).indexOf(acting.id) < 0) {
        throw userError_('このタスクの確認者ではないため承認できません。')
      }
    }

    // 仕様変更(レビュー指摘対応1): updateComments は「タスクを閲覧できる人
    // なら誰でもコメント追加可」に緩和する(担当者・確認者・作成者に限らな
    // い)。閲覧可否はフロント(lib/ohsumi/types.ts の canSeeExecTasks /
    // store.tsx の visibleTasks)と同じ基準 = 幹部限定タスク
    // (visibility が幹部)は role が '一般' のメンバーには見えない、
    // それ以外は誰でも見える、をそのままGAS側で再現する。既存コメントの
    // 編集・削除は投稿者本人・全権管理者のみ(validateCommentsUpdate_)のまま。
    if (action === 'updateComments') {
      var ucTask = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!ucTask) throw userError_('対象のタスクが見つかりません。')
      if (normalizeCode_('visibility', ucTask.visibility) === 'leaders' && !isAdminRoleRef_(getRoles_(), acting.role)) {
        throw userError_('この操作は幹部限定タスクを閲覧できるメンバーのみ実行できます。')
      }
      validateCommentsUpdate_(ucTask, body.comments, acting)
      return
    }

    // 公募への応募: 変えてよいのは、応募者の一覧に自分を足す・自分を外すことだけ(全権管理者は制限なし)
    if (action === 'applyToOpenBid') {
      var bidTask = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!bidTask) throw userError_('対象のタスクが見つかりません。')
      if (!isActingFullAdmin_(acting)) {
        if (normalizeCode_('visibility', bidTask.visibility) === 'leaders' && !isAdminRoleRef_(getRoles_(), acting.role)) {
          throw userError_('この操作は幹部限定タスクを閲覧できるメンバーのみ実行できます。')
        }
        var splitIds = function (v) { return String(v || '').split(',').map(function (s) { return s.trim() }).filter(Boolean) }
        var beforeIds = splitIds(bidTask.open_bid_applicant_ids)
        var afterIds = (Array.isArray(body.applicantIds) ? body.applicantIds : []).map(String)
        var changed = beforeIds.filter(function (x) { return afterIds.indexOf(x) < 0 })
          .concat(afterIds.filter(function (x) { return beforeIds.indexOf(x) < 0 }))
        if (changed.some(function (x) { return x !== acting.id })) {
          throw userError_('公募の応募者は、自分の応募・取り下げだけを変えられます。')
        }
      }
      return
    }

    // 日程調整・フォーム: 担当者・確認者・作成者・全権管理者と、招待された人(自分の回答だけ。mergeAnswers_)
    if (action === 'updateTaskSchedule' || action === 'updateTaskForm') {
      var ansTask = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!ansTask) throw userError_('対象のタスクが見つかりません。')
      var ansKind = action === 'updateTaskSchedule' ? 'schedule' : 'form'
      if (!isTaskOwner_(ansTask, acting) && answerInvitedIds_(ansTask, ansKind).indexOf(String(acting.id)) < 0) {
        throw userError_('この日程調整・フォームに招待されていないため、回答できません。')
      }
      return
    }

    // タスクに紐づく更新のうち、担当者・確認者・作成者・全権管理者のみに限るもの(TASK_OWNER_SCOPED_ACTIONS)
    if (TASK_OWNER_SCOPED_ACTIONS.indexOf(action) >= 0) {
      var tosTask = authFindRow_(SHEET_TASKS, String(body.taskId || ''))
      if (!tosTask) throw userError_('対象のタスクが見つかりません。')

      if (!isActingFullAdmin_(acting)) {
        var tosAssigneeIds = String(tosTask.assignee_id || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
        var tosReviewerIds = String(tosTask.reviewer_ids || tosTask.reviewer_id || '').split(',').map(function (s) { return s.trim() }).filter(Boolean)
        var tosCreatorId = String(tosTask.creator_id || '').trim()
        var tosAllowed =
          tosAssigneeIds.indexOf(acting.id) >= 0 ||
          tosReviewerIds.indexOf(acting.id) >= 0 ||
          (tosCreatorId && tosCreatorId === acting.id)
        if (!tosAllowed) {
          throw userError_('この操作はタスクの担当者・確認者・作成者・管理者のみ実行できます。')
        }
      }

      // updateHistory はクライアントが配列を丸ごと置き換える仕様のため、
      // 他人が記録した既存データを書き換え/削除できないか追加でチェックする
      // (所有者チェックを通っていても対象)。
      if (action === 'updateHistory') validateHistoryUpdate_(tosTask, body.history, acting)
      // 進捗の記録も配列を丸ごと置き換えるので、他人の記録を変え・消していないか確かめる
      if (action === 'updateProgress' && body.progressHistory !== undefined) validateProgressHistoryUpdate_(tosTask, body.progressHistory, acting)
    }

    return
  }

  // Unknown action — 安全側に倒して管理者限定（新しいactionが追加された際の保護）
  if (!isLeader) {
    // コメント: 未分類のactionは代表/班長のみに制限（新機能追加時の安全装置）
    throw userError_('この操作は代表または管理者のみ実行できます。(未分類のaction: ' + action + ')')
  }
}

// 経費・申請フォームの承認・却下・差し戻し(今の承認ステップの担当者だけができる操作)
var APPROVAL_STEP_ACTIONS = ['approveExpenseStep', 'rejectExpense', 'returnExpense', 'approveFormStep', 'rejectFormSubmission']

// 今の承認ステップの担当者か: 人を指定した段はその人、役職の段はその役職のメンバー。
// 経費は申請に保存した段(approval_steps_json)、申請フォームは団体の設定のフォームの段(custom_form_defs)で判定する
function isCurrentApprovalStepApprover_(acting, action, body) {
  var step = null
  try {
    if (action === 'approveExpenseStep' || action === 'rejectExpense' || action === 'returnExpense') {
      var expFound = findExpenseRow_(ensureExpensesSheet_(), String(body.applicationId || ''))
      if (expFound) {
        var expSteps = JSON.parse(String(expFound.data[expFound.headers.indexOf('approval_steps_json')] || '[]'))
        step = expSteps[Number(expFound.data[expFound.headers.indexOf('current_step_index')]) || 0] || null
      }
    } else {
      var fmFound = findFormSubmissionRow_(ensureFormSubmissionsSheet_(), String(body.submissionId || ''))
      if (fmFound) {
        var fmIdx = Number(fmFound.data[fmFound.headers.indexOf('current_step_index')]) || 0
        var fmId = String(fmFound.data[fmFound.headers.indexOf('form_id')] || '')
        var fmDefs = []
        try { var fmRaw = getSettingValue_('custom_form_defs'); if (fmRaw) fmDefs = JSON.parse(fmRaw) } catch (e2) { fmDefs = [] }
        var fmDef = (Array.isArray(fmDefs) ? fmDefs : []).filter(function (f) { return f && f.id === fmId })[0]
        step = fmDef ? (fmDef.approvalSteps || [])[fmIdx] || null : null
      }
    }
  } catch (e) { step = null }
  if (!step) return false
  if (step.type === 'member') return !!step.memberId && String(step.memberId) === String(acting.id)
  if (step.type === 'role') return !!step.role && sameRole_(getRoles_(), step.role, acting.role)
  return false
}

// 確認待ちが届く人(確認する人)。タスクの確認者 → いなければ担当者の報告先 → それもいなければ全権管理者(代表を含む)。
// 退会した人は除く。担当者自身は報告先・全権管理者の候補から除く(全員が担当者なら除かない)。
// 画面の lib/ohsumi/permissions.ts の reviewTargets と同じ決まり
function reviewTargets_(task) {
  var split = function (v) { return String(v || '').split(',').map(function (s) { return s.trim() }).filter(Boolean) }
  var reviewerIds = split(task.reviewer_ids || task.reviewer_id)
  if (reviewerIds.length > 0) return { kind: 'reviewers', ids: reviewerIds }
  var assigneeIds = split(task.assignee_id)
  var members = snapshotTableOrSheet_(SHEET_MEMBERS)
  var col = function (name) { return members.headers.indexOf(name) }
  var idCol = col('id'), reportsCol = col('reports_to_id'), roleCol = col('role'), withdrawnCol = col('withdrawn_at')
  var active = {}
  members.rows.forEach(function (r) {
    if (withdrawnCol >= 0 && String(r[withdrawnCol] || '').trim()) return
    active[String(r[idCol])] = r
  })
  var managers = []
  assigneeIds.forEach(function (aid) {
    var row = active[aid]
    var managerId = row && reportsCol >= 0 ? String(row[reportsCol] || '').trim() : ''
    if (managerId && active[managerId] && assigneeIds.indexOf(managerId) < 0 && managers.indexOf(managerId) < 0) managers.push(managerId)
  })
  if (managers.length > 0) return { kind: 'reportsTo', ids: managers }
  var roles = getRoles_()
  var admins = Object.keys(active).filter(function (id) { return roleCol >= 0 && isFullAdminRoleRef_(roles, active[id][roleCol]) })
  var others = admins.filter(function (id) { return assigneeIds.indexOf(id) < 0 })
  return { kind: 'fullAdmins', ids: others.length > 0 ? others : admins }
}

// 「完了」を選んだ時に、実際に入る状態。全権管理者・確認する人(reviewTargets_)は 'done'。
// 担当者(確認する人でない人)は 'review'(確認する人の承認で完了になる)。それ以外の人は null(完了にできない)。
// 画面の lib/ohsumi/permissions.ts の doneTransition と同じ決まり
function doneStatusFor_(task, acting) {
  var split = function (v) { return String(v || '').split(',').map(function (s) { return s.trim() }).filter(Boolean) }
  if (isActingFullAdmin_(acting)) return 'done'
  var targets = reviewTargets_(task)
  if (targets.ids.indexOf(String(acting.id)) >= 0) return 'done'
  if (split(task.assignee_id).indexOf(String(acting.id)) >= 0) return targets.ids.length > 0 ? 'review' : 'done'
  return null
}
