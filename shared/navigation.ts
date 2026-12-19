const sections = { project:'', backlog:'backlog', board:'taches', memory:'memoire', git:'git', alerts:'alertes', trash:'corbeille' } as const;

export type ProjectView = keyof typeof sections;
export type View = 'portfolio' | ProjectView;
export type Route = { view:'portfolio'; projectId:null; draftId?:string|null } | { view:ProjectView; projectId:string };
export const portfolio:Route = { view:'portfolio', projectId:null };

const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const draftRoute=new RegExp('^/brouillons(?:/(nouveau|'+uuid+'))?/?$','i');
export const draftPath=(id?:string)=>'/brouillons'+(id?'/'+encodeURIComponent(id):'');
export const projectRoute = new RegExp('^/projets/('+uuid+')(?:/('+Object.values(sections).filter(Boolean).join('|')+'))?/?$','i');

export function projectPath(projectId:string,view:ProjectView='project'){
  return '/projets/'+encodeURIComponent(projectId)+(sections[view]?'/'+sections[view]:'');
}

export function readRoute(pathname:string):Route{
  const draft=draftRoute.exec(pathname);
  if(draft)return {view:'portfolio',projectId:null,draftId:draft[1]?.toLowerCase()??null};
  const match=projectRoute.exec(pathname);
  if(!match)return portfolio;
  const section=match[2]?.toLowerCase()??'';
  const view=(Object.keys(sections) as ProjectView[]).find(key=>sections[key]===section)??'project';
  return {view,projectId:match[1].toLowerCase()};
}
