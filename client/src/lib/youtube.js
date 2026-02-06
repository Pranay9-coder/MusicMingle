export function extractVideoId(input) {
  if (!input) {
    return null;
  }

  const trimmed = input.trim();

  try {
    const url = new URL(trimmed);

    if (url.hostname.includes("youtu.be")) {
      return url.pathname.replace("/", "") || null;
    }

    const queryId = url.searchParams.get("v");
    if (queryId) {
      return queryId;
    }

    if (url.pathname.startsWith("/embed/")) {
      return url.pathname.split("/")[2] || null;
    }
  } catch {
    // fall through to regex
  }

  const match = trimmed.match(/(?:v=|\/)([0-9A-Za-z_-]{11})/);
  return match ? match[1] : null;
}
