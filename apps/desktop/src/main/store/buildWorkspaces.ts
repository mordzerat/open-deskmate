import Store from 'electron-store';

/**
 * Working folder chosen per agent with Build mode's "Select folder". Values are either a path
 * relative to the app data folder (for folders inside it) or an absolute path.
 * Agents without an entry use the default `<data folder>/workspace/<agent>`.
 */
type BuildWorkspacesSchema = {
  roots: Record<string, string>;
};

const buildWorkspacesStore = new Store<BuildWorkspacesSchema>({
  name: 'build-workspaces',
  defaults: { roots: {} },
});

export function getConfiguredBuildWorkspaceRoot(agentId: string): string | null {
  const value = buildWorkspacesStore.get('roots')?.[agentId];
  return typeof value === 'string' && value.trim() ? value : null;
}

export function setConfiguredBuildWorkspaceRoot(agentId: string, storedPath: string | null): void {
  const roots = { ...(buildWorkspacesStore.get('roots') ?? {}) };
  if (storedPath) roots[agentId] = storedPath;
  else delete roots[agentId];
  buildWorkspacesStore.set('roots', roots);
}
