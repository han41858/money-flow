export function isDiagramHash(hash: string) {
  return hash === '#d' || hash.startsWith('#d=');
}

function validSegment(value: string) {
  return (
    value.length > 0 &&
    value !== '.' &&
    value !== '..' &&
    !value.includes('/') &&
    !/^__.*__$/.test(value) &&
    new TextEncoder().encode(value).length <= 1500
  );
}

export function parseDiagramHash(hash: string) {
  if (!hash.startsWith('#d=')) return null;
  const parts = hash.slice(3).split('/');
  if (parts.length !== 2) return null;
  try {
    const [ownerId, diagramId] = parts.map((part) => decodeURIComponent(part));
    return validSegment(ownerId) && validSegment(diagramId)
      ? { ownerId, diagramId }
      : null;
  } catch {
    return null;
  }
}

export function diagramLink(ownerId: string, diagramId: string, base: string) {
  const url = new URL(base);
  url.searchParams.delete('mode');
  url.hash = `d=${encodeURIComponent(ownerId)}/${encodeURIComponent(diagramId)}`;
  return url.href;
}
