export type InviteLink = { ownerId: string; diagramId: string; token: string };
const tokenFormat = /^[0-9a-f-]{36}$/;
const safeOwner = /^[^/:%\s?#]+$/;
const safeDiagram = /^[^/%\s?#]+$/;

export function parseInvite(hash: string): InviteLink | null {
  const [ownerId, diagramId, token, extra] = hash
    .slice('#invite='.length)
    .split('/');
  if (
    !hash.startsWith('#invite=') ||
    extra !== undefined ||
    !safeOwner.test(ownerId ?? '') ||
    !safeDiagram.test(diagramId ?? '') ||
    !tokenFormat.test(token ?? '')
  )
    return null;
  return { ownerId, diagramId, token };
}

export function invitationHref(invite: InviteLink) {
  const url = new URL(location.pathname, location.origin);
  url.hash =
    'invite=' + [invite.ownerId, invite.diagramId, invite.token].join('/');
  return url.href;
}
