/** Don't redownload a catalog in JS on a refused connection or a provider
 * error. Only parser incompatibilities can be helped by the legacy reader. */
export function isProviderFailure(message: string): boolean {
  return /^(?:HTTP error from |Failed to connect to |Failed to read (?:Xtream|M3U)|Invalid Xtream URL|EMPTY_PLAYLIST|database is (?:locked|busy))/i.test(message);
}
