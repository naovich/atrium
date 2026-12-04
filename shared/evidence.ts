export const repositoryProviders = ['github','gitlab'] as const;
export type RepositoryProvider = typeof repositoryProviders[number];
export const repositoryProviderLabels:Record<RepositoryProvider,string>={github:'GitHub',gitlab:'GitLab'};
export const repositoryOrigins:Record<RepositoryProvider,string>={github:'https://github.com',gitlab:'https://gitlab.com'};

export function repositoryWebUrl(provider:RepositoryProvider,name:string){
  return repositoryOrigins[provider]+'/'+name.split('/').map(encodeURIComponent).join('/');
}

/** A normalized provider observation, not an instruction or a task transition. */
export type EvidenceEvent<Instant=string> = {
  kind:'commit'|'pull_request'|'ci'|'issue';
  title:string;
  link:string;
  status:string;
  ref:string|null;
  occurredAt:Instant;
};
