// ---- タスクを「不要」にする ----
//
// やらないと決めたタスクを、消さずに記録として残す。状態のコードは cancelled(シートの表示は「不要」)。
//   できる人: 作成者・確認者・プロジェクトの責任者・全権管理者(担当者だけでは不要にできない。canMarkTaskUnneeded_)
//   理由は必ず書く(cancel_reason_note。CANCEL_REASON_MAX 文字まで)。不要にした日(cancel_reason_since)・人(cancelled_by)も残す
//   数え方: 終わったタスクとして扱う(期限超過・催促・稼働・未完了の数・カレンダーの予定から外す。isClosedStatus_)。
//          完了ではないので、完了の数・点数・スキルの実績には入れない(completed_date は空にする)
//   不要から別の状態に戻すのも、同じ人だけ(updateTaskStatus。10-authorize.gs)。戻しても理由・日・人は残す(保留の理由と同じ。
//   画面は状態が不要の時だけ出す。もう一度不要にすると書き換える)
// 古い GAS は cancelled を知らず、updateTaskStatus で送ると進行中として書いてしまう。そのため画面は、不要にする時だけ
// この操作(markTaskUnneeded)で送る(古い GAS は知らない操作として断る)
var CANCEL_REASON_MAX = 1000
var CANCEL_COLUMNS = ['cancel_reason_note', 'cancel_reason_since', 'cancelled_by']

// 不要にできる人か(不要から戻せる人も同じ)
function canMarkTaskUnneeded_(task, acting) {
  if (!task || !acting) return false
  if (isActingFullAdmin_(acting)) return true
  var id = String(acting.id)
  if (String(task.creator_id || '').trim() === id) return true
  if (taskReviewerIds_(task).indexOf(id) >= 0) return true
  return isProjectOwner_(task.project_id, acting)
}

// { taskId, reason }
function markTaskUnneeded_(body, acting) {
  var reason = String(body.reason || '').trim()
  if (!reason) throw userError_('不要にする理由を書いてください。')
  if (reason.length > CANCEL_REASON_MAX) throw userError_('不要にする理由は' + CANCEL_REASON_MAX + '文字までです。')
  var task = findRow_(SHEET_TASKS, String(body.taskId || ''))
  if (!task) throw userError_('対象のタスクが見つかりません。')
  ensureSheetHeaders_(SpreadsheetApp.getActiveSpreadsheet(), SHEET_TASKS, CANCEL_COLUMNS)
  return updateTaskFields_(String(body.taskId), {
    status: sheetCode_('status', 'cancelled'),
    last_activity: todayStr_(),
    completed_date: '',
    review_approvals_json: '',
    cancel_reason_note: reason,
    cancel_reason_since: todayStr_(),
    cancelled_by: String(acting.id),
  })
}
