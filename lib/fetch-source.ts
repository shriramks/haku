/** `fetch` for an outside feed: a request that never gets an answer names the feed and why, not just "fetch failed". */
export async function fetchSource(source: string, url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init)
  } catch (e) {
    const err = e as { name?: string; cause?: { code?: string } }
    const why = err.name === 'TimeoutError' ? 'timed out' : err.cause?.code
    throw new Error(`${source} couldn't be reached${why ? ` (${why})` : ''}.`, { cause: e })
  }
}
