export function isGitHubPages(location) {
  return location?.hostname?.endsWith('.github.io') === true;
}
