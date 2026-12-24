export const PEER_REVIEW_ONLY = "review-only";

function allowedGroups(roster) {
  return new Set(roster.groups.map(({ groupId }) => groupId).filter(isId));
}

function isId(value) {
  return typeof value === "string" && /^\d+$/.test(value);
}

function memberAssignment({ groupId, reviewOnly }) {
  if (reviewOnly === true) return groupId === null ? PEER_REVIEW_ONLY : null;
  return groupId;
}

export function createPeerRosterAssignments(roster) {
  return new Map(roster.members.map((member) => [member.userId, memberAssignment(member)]));
}

export function hasPeerRosterChanges(roster, assignments) {
  return roster.members.some(
    (member) => assignments.get(member.userId) !== memberAssignment(member),
  );
}

export function assignPeerRosterMembers(roster, assignments, userIds, assignment) {
  if (
    assignment !== null &&
    assignment !== PEER_REVIEW_ONLY &&
    !allowedGroups(roster).has(assignment)
  )
    return;
  for (const userId of userIds) {
    if (assignments.has(userId)) assignments.set(userId, assignment);
  }
}

export function getPeerRosterProgress(roster, assignments) {
  const groups = allowedGroups(roster);
  const total = roster.members.length;
  let assigned = 0;
  let reviewOnly = 0;
  for (const { userId } of roster.members) {
    const assignment = assignments.get(userId);
    if (assignment === PEER_REVIEW_ONLY) reviewOnly++;
    else if (groups.has(assignment)) assigned++;
  }
  return { total, assigned, reviewOnly, unassigned: total - assigned - reviewOnly };
}

export function filterPeerRosterMembers(roster, assignments, query, onlyUnassigned) {
  const keyword = query.trim().toLowerCase();
  const groups = allowedGroups(roster);
  return roster.members.filter(({ userId, name, username }) => {
    const assignment = assignments.get(userId);
    if (onlyUnassigned && (groups.has(assignment) || assignment === PEER_REVIEW_ONLY)) return false;
    return [name, username].some((value) =>
      String(value ?? "")
        .toLowerCase()
        .includes(keyword),
    );
  });
}

export function buildPeerRosterPayload(roster, assignments) {
  const groups = allowedGroups(roster);
  const users = new Set(roster.members.map(({ userId }) => userId));
  if (
    !roster.editable ||
    !isId(roster.revision) ||
    groups.size < 2 ||
    groups.size !== roster.groups.length ||
    roster.members.some((member) => member.available === false) ||
    users.size === 0 ||
    users.size !== roster.members.length ||
    users.size !== assignments.size
  ) {
    return null;
  }

  const members = [];
  for (const userId of users) {
    const assignment = assignments.get(userId);
    const reviewOnly = assignment === PEER_REVIEW_ONLY;
    if (!isId(userId) || (!reviewOnly && !groups.has(assignment))) return null;
    members.push({ userId, groupId: reviewOnly ? null : assignment, reviewOnly });
  }
  return { revision: roster.revision, groupIds: [...groups], members };
}
