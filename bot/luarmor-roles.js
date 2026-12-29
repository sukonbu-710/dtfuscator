export const GRANT_SKIP_REASON_LABELS = {
  already_has: "既に保持しています",
  qualification_role: "このスクリプトの資格ロール（/script-whitelist のロール指定）のため付与しません",
  delegation_role: "/server-whitelist の委任ロールのため付与しません（コマンド実行権が渡ってしまうため）",
  everyone_role: "@everyone は付与できません",
  managed_role: "Bot・連携専用ロール（managed）は付与できません",
  role_not_found: "ロールがこのサーバーに見つかりません（削除された可能性があります）",
  above_bot: "Bot のロールより上位（または同じ順位）のため付与できません。Bot のロールを対象ロールより上に移動してください",
  no_manage_roles: "Bot に「ロールの管理」権限がありません",
  not_in_guild: "このサーバーに参加していません",
  api_error: "Discord API エラーで付与できませんでした",
};

function normalizeGuildRoles(guildRoles) {
  if (!guildRoles) return null;
  const map = new Map();
  const put = (id, role) => {
    if (!id || !role) return;
    map.set(String(id), {
      position: typeof role.position === "number" ? role.position : null,
      managed: role.managed === true,
    });
  };
  if (guildRoles instanceof Map) {
    for (const [id, role] of guildRoles) put(id, role);
  } else if (Array.isArray(guildRoles)) {
    for (const role of guildRoles) put(role?.id, role);
  } else if (typeof guildRoles === "object") {

    if (typeof guildRoles.forEach === "function") {
      guildRoles.forEach((role, id) => put(role?.id ?? id, role));
    } else {
      for (const [id, role] of Object.entries(guildRoles)) put(id, role);
    }
  }
  return map;
}

function toIdSet(values) {
  return new Set((values || []).map((v) => String(v?.id ?? v)).filter(Boolean));
}

export function planRoleGrant({
  config,
  guildId,
  memberRoleIds,
  guildRoles = null,
  botHighestPosition = null,
  botCanManageRoles = true,
  qualificationRoleIds = [],
  delegationRoleIds = [],
} = {}) {
  const plan = { toAdd: [], already: [], skipped: [] };
  const roleIds = Array.isArray(config?.roleIds) ? config.roleIds.map(String).filter(Boolean) : [];
  if (roleIds.length === 0) return plan;
  const held = toIdSet(memberRoleIds);
  const qualification = toIdSet(qualificationRoleIds);
  const delegation = toIdSet(delegationRoleIds);
  const roles = normalizeGuildRoles(guildRoles);
  const seen = new Set();
  for (const roleId of roleIds) {
    if (seen.has(roleId)) continue;
    seen.add(roleId);
    const skip = (reason) => plan.skipped.push({ roleId, reason });
    if (held.has(roleId)) {
      plan.already.push(roleId);
      continue;
    }
    if (guildId && roleId === String(guildId)) { skip("everyone_role"); continue; }
    if (qualification.has(roleId)) { skip("qualification_role"); continue; }
    if (delegation.has(roleId)) { skip("delegation_role"); continue; }
    if (roles) {
      const role = roles.get(roleId);
      if (!role) { skip("role_not_found"); continue; }
      if (role.managed) { skip("managed_role"); continue; }
      if (
        typeof botHighestPosition === "number" &&
        typeof role.position === "number" &&
        role.position >= botHighestPosition
      ) {
        skip("above_bot");
        continue;
      }
    }
    if (!botCanManageRoles) { skip("no_manage_roles"); continue; }
    plan.toAdd.push(roleId);
  }
  return plan;
}

export function planRoleRemoval(input = {}) {
  const { config, guildId, memberRoleIds } = input;
  const plan = { toRemove: [], skipped: [] };
  const roleIds = Array.isArray(config?.roleIds) ? config.roleIds.map(String).filter(Boolean) : [];
  if (roleIds.length === 0 || config?.removeOnUnwhitelist !== true) return plan;
  const held = toIdSet(memberRoleIds);

  const grantPlan = planRoleGrant({ ...input, memberRoleIds: [] });
  const skippedByRole = new Map(grantPlan.skipped.map((s) => [s.roleId, s.reason]));
  for (const roleId of new Set(roleIds)) {
    if (!held.has(roleId)) continue;
    const reason = skippedByRole.get(roleId);
    if (reason) plan.skipped.push({ roleId, reason });
    else plan.toRemove.push(roleId);
  }
  void guildId;
  return plan;
}

export async function applyRoleGrant(member, plan, reason = "Whitelist auto role") {
  const toAdd = plan?.toAdd || [];
  if (toAdd.length === 0) return { added: [], error: null };
  try {
    await member.roles.add(toAdd, reason);
    return { added: [...toAdd], error: null };
  } catch (err) {
    return { added: [], error: err?.message || String(err) };
  }
}

export async function applyRoleRemoval(member, plan, reason = "Whitelist removed") {
  const toRemove = plan?.toRemove || [];
  if (toRemove.length === 0) return { removed: [], error: null };
  try {
    await member.roles.remove(toRemove, reason);
    return { removed: [...toRemove], error: null };
  } catch (err) {
    return { removed: [], error: err?.message || String(err) };
  }
}

export async function retroactiveRoleGrant({ userIds, fetchMember, makePlan, reason = "Whitelist auto role (retroactive)" }) {
  const summary = {
    total: 0,
    grantedUsers: 0,
    addedRoles: 0,
    alreadyUsers: 0,
    notInGuild: 0,
    failed: [],
    skippedRoles: 0,
  };
  const seen = new Set();
  for (const rawId of userIds || []) {
    const userId = String(rawId || "");
    if (!userId || seen.has(userId)) continue;
    seen.add(userId);
    summary.total++;
    let member = null;
    try {
      member = await fetchMember(userId);
    } catch {
      member = null;
    }
    if (!member) {
      summary.notInGuild++;
      summary.failed.push({ userId, reason: "not_in_guild" });
      continue;
    }
    const plan = makePlan(member, userId);
    summary.skippedRoles += plan.skipped?.length || 0;
    if (!plan.toAdd || plan.toAdd.length === 0) {

      if ((plan.already?.length || 0) > 0 && (plan.skipped?.length || 0) === 0) summary.alreadyUsers++;
      else if ((plan.skipped?.length || 0) > 0) {
        summary.failed.push({ userId, reason: plan.skipped[0].reason });
      } else summary.alreadyUsers++;
      continue;
    }
    const result = await applyRoleGrant(member, plan, reason);
    if (result.error) {
      summary.failed.push({ userId, reason: "api_error", detail: result.error });
    } else {
      summary.grantedUsers++;
      summary.addedRoles += result.added.length;
    }
  }
  return summary;
}

export function describeRetroactiveSummary(summary) {
  const lines = [
    `既存登録者 ${summary.total} 人中、${summary.grantedUsers} 人にロールを付与しました` +
      `（付与ロール合計 ${summary.addedRoles} 件、既に保持 ${summary.alreadyUsers} 人、サーバー未参加 ${summary.notInGuild} 人）。`,
  ];
  const failures = (summary.failed || []).filter((f) => f.reason !== "not_in_guild");
  if (failures.length > 0) {
    const byReason = new Map();
    for (const f of failures) byReason.set(f.reason, (byReason.get(f.reason) || 0) + 1);
    const detail = [...byReason.entries()]
      .map(([reason, count]) => `${GRANT_SKIP_REASON_LABELS[reason] || reason}（${count}人）`)
      .join(" / ");
    lines.push(`付与できなかった人: ${failures.length} 人 — ${detail}`);
  }
  return lines.join("\n");
}

export function describeGrantOutcome({ plan, added = [], error = null } = {}) {
  if (error) {
    return "ロール自動付与は失敗しました（登録自体は完了しています）。Bot の「ロールの管理」権限とロール順位を確認してください。";
  }
  const parts = [];
  if (added.length > 0) {
    parts.push(`ロールを自動付与しました: ${added.map((id) => `<@&${id}>`).join(" ")}`);
  }
  const skipped = plan?.skipped || [];
  if (skipped.length > 0) {
    const detail = skipped
      .map((s) => `<@&${s.roleId}>（${GRANT_SKIP_REASON_LABELS[s.reason] || s.reason}）`)
      .join("、");
    parts.push(`付与しなかったロール: ${detail}（登録自体は完了しています）`);
  }
  return parts.length > 0 ? parts.join("\n") : null;
}
