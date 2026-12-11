const RESET_BLOCKS = [
  ['busy', '工作区当前正在执行数据操作，请完成后再重置。'],
  ['legacyUpdateAvailable', '检测到另一个标签页或旧版工作台有尚未处理的更新。请先导入并核对最新快照。'],
  ['recoveryRequired', '当前工作区处于恢复保护状态。请先处理恢复问题，不要直接重置。'],
  ['remoteChanged', '检测到云端版本变化。请先读取并核对云端版本，再决定是否重置。'],
  ['externalChange', '检测到其他标签页或旧版工作台更新。请先导入并核对最新快照。'],
  ['autoPushInFlight', '自动推送正在进行。请等待当前提交完成后再重置。'],
  ['hasActiveDraft', '存在尚未保存的编辑草稿。请先保存或取消草稿，再重置。'],
];

export function getWorkspaceResetPolicy(input = {}) {
  const blockedBy = RESET_BLOCKS.find(([key]) => input[key] === true);
  const revision = Number(input.remoteRevision);
  const willSyncToCloud = input.autoSyncEnabled === true
    && Number.isSafeInteger(revision)
    && revision > 0;

  return {
    canReset: !blockedBy,
    blockedReason: blockedBy?.[1] || '',
    willSyncToCloud,
    requiresManualRemoteReview: !willSyncToCloud,
  };
}
