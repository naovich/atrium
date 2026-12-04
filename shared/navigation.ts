const sections = { project:'', backlog:'backlog', board:'taches', memory:'memoire', git:'git', alerts:'alertes' } as const;

export type ProjectView = keyof typeof sections;
export type View = 'portfolio' | ProjectView;
export type Route = { view:'portfolio'; projectId:null } | { view:ProjectView; projectId:string };
export const portfolio:Route = { view:'portfolio', projectId:null };

const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const projectRoute = new RegExp('^/projets/('+uuid+')(?:/('+Object.values(sections).filter(Boolean).join('|')+'))?/?$','i');

export function projectPath(projectId:string,view:ProjectView='project'){
  return '/projets/'+encodeURIComponent(projectId)+(sections[view]?'/'+sections[view]:'');
}

export function readRoute(pathname:string):Route{
  const match=projectRoute.exec(pathname);
  if(!match)return portfolio;
  const section=match[2]?.toLowerCase()??'';
  const view=(Object.keys(sections) as ProjectView[]).find(key=>sections[key]===section)??'project';
  return {view,projectId:match[1].toLowerCase()};
}
