import { repositoryOrigins, repositoryWebUrl, type RepositoryProvider } from './evidence';
import type { GitEvent, Repository, Task } from './model';

export type ProofKind='commit'|'pull_request'|'ci'|'test'|'preview';
export type GitEvidence={key:string;kind:ProofKind; title:string; link:string; status:string; repository:string|null; provider?:RepositoryProvider; branch:string|null};
export type GitTicketReport={taskId:string;code:string;title:string;proofs:GitEvidence[];nextAction:string|null};

export function gitEvidenceLabel(proof:GitEvidence):string{
  switch(proof.kind){
    case 'commit':return proof.branch?'Commit observé sur '+proof.branch:'Commit lié (branche non vérifiée)';
    case 'pull_request':{
      const kind=proof.provider==='gitlab'?'MR':'PR';
      return ({closed:kind+' fermée sans fusion',merged:kind+' fusionnée',open:kind+' ouverte',draft:kind+' en brouillon'} as Record<string,string>)[proof.status]??kind+' liée (état non vérifié)';
    }
    case 'ci':return ({
      failure:'CI en échec',success:'CI réussie',queued:'CI en attente',in_progress:'CI en cours',
      cancelled:'CI annulée',timed_out:'CI hors délai',action_required:'CI : action requise',
    } as Record<string,string>)[proof.status]??'CI liée (résultat non vérifié)';
    case 'test':return 'Rapport de test (lien déclaré)';
    case 'preview':return 'Aperçu (lien déclaré)';
  }
}

function withoutPunctuation(url:string){return url.replace(/[.,;:!?]+$/u,'');}
function evidenceUrl(raw:string):string|null{
  try {
    const url=new URL(withoutPunctuation(raw));
    return url.protocol==='https:'&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
}
type ProofLink={link:string;kind:ProofKind;provider:RepositoryProvider;repository:string};
function gitLink(raw:string):ProofLink|null{
  const safe=evidenceUrl(raw);if(!safe)return null;
  const url=new URL(safe);
  const provider=url.origin===repositoryOrigins.github?'github':url.origin===repositoryOrigins.gitlab?'gitlab':null;
  if(!provider)return null;
  const match=provider==='github'
    ? url.pathname.match(/^\/([\w.-]+\/[\w.-]+)\/(pull\/\d+|commit\/[\da-f]{7,64}(?:\/checks)?|actions\/runs\/\d+)$/i)
    : url.pathname.match(/^\/([\w.-]+(?:\/[\w.-]+)+)\/-\/(merge_requests\/\d+|commit\/[\da-f]{40,64}|pipelines\/\d+)$/i);
  if(!match)return null;
  const repository=match[1].toLowerCase(),path=match[2];
  const kind=path.startsWith('pull/')||path.startsWith('merge_requests/')?'pull_request'
    : path.startsWith('actions/')||path.startsWith('pipelines/')||path.endsWith('/checks')?'ci':'commit';
  return {link:repositoryWebUrl(provider,repository)+(provider==='gitlab'? '/-/':'/')+path,kind,provider,repository};
}
const evidenceLinks=/https:\/\/[^\s<>()\[\]"`]+/giu;
export function explicitGitProofLinks(tasks:Pick<Task,'evidence'>[],repos:Pick<Repository,'name'|'provider'>[],limit=500){
  const repositories=new Set(repos.map(r=>r.provider+':'+r.name.toLowerCase()));
  const urls=new Set<string>();
  for(const task of tasks)for(const match of task.evidence.matchAll(evidenceLinks)){
    const link=gitLink(match[0]);
    if(link&&repositories.has(link.provider+':'+link.repository))urls.add(link.link);
    if(urls.size>=limit)return [...urls];
  }
  return [...urls];
}
/** AT-265: pull/merge request links of the project's own repositories found in a text (a ticket's evidence). */
export function linkedPullRequests(text:string,repos:Pick<Repository,'name'|'provider'>[]):string[]{
  const repositories=new Set(repos.map(r=>r.provider+':'+r.name.toLowerCase()));
  const links=new Set<string>();
  for(const match of text.matchAll(evidenceLinks)){
    const link=gitLink(match[0]);
    if(link?.kind==='pull_request'&&repositories.has(link.provider+':'+link.repository))links.add(link.link);
  }
  return [...links];
}
/** AT-265: whether a commit or PR title names this ticket code (same boundaries as the delivery report). */
export function titleNamesCode(title:string,code:string){
  if(!/^[A-Z0-9_-]{1,60}$/i.test(code))return false;
  return new RegExp('(^|[^A-Z0-9_-])'+code+'([^A-Z0-9_-]|$)','i').test(title);
}
const blockingCi=new Set(['failure','timed_out','action_required']);

export function gitProofReport(tasks:Pick<Task,'id'|'code'|'name'|'evidence'>[],repos:Pick<Repository,'id'|'name'|'branch'|'provider'>[],events:GitEvent[]):GitTicketReport[]{
  const repositories=new Map(repos.map(r=>[r.id,r]));
  const known=events.flatMap(event=>{
    const repo=repositories.get(event.repoId),link=gitLink(event.link);
    return repo&&link&&repo.provider===link.provider&&repo.name.toLowerCase()===link.repository&&event.kind===link.kind?[{event,link,repo}]:[];
  });
  const result:GitTicketReport[]=[];
  for(const task of tasks){
    const proofs=new Map<string,GitEvidence>();
    const explicit=new Set<string>();
    for(const match of task.evidence.matchAll(evidenceLinks)){
      const tagged=task.evidence.slice(0,match.index).split(/\n/).at(-1)?.match(/(?:Aperçu|Preview|Test(?:s)?)[ \t]*:[ \t]*$/iu)?.[0];
      const link=gitLink(match[0]);
      const safe=evidenceUrl(match[0]);
      if(link){
        explicit.add(link.link);
        proofs.set(link.link,{...link,key:link.link,title:link.link,status:'unknown',repository:null,branch:null});
      }else if(tagged&&safe){
        const kind=/^test/i.test(tagged)?'test':'preview';
        proofs.set(safe,{kind,key:safe,link:safe,title:new URL(safe).hostname,status:'unknown',repository:null,branch:null});
      }
    }
    const code=task.code.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const exact=new RegExp('(?:^|[^A-Z0-9_-])'+code+'(?=$|[^A-Z0-9_-])','i');
    for(const {event,link,repo} of known){
      if(!explicit.has(link.link)&&!(event.kind!=='ci'&&exact.test(event.title)))continue;
      // A GitHub commit's /checks page represents multiple check runs.
      // Keep each distinct persisted event instead of collapsing their statuses.
      proofs.delete(link.link);
      const key=event.kind==='ci'?'ci:'+event.id:link.link;
      proofs.set(key,{...link,key,title:event.title,status:event.status,repository:repo.name,
        branch:event.kind==='commit'&&event.ref===repo.branch?repo.branch:null});
    }
    if(!proofs.size)continue;
    const values=[...proofs.values()];
    const ciBlocked=values.some(p=>p.kind==='ci'&&blockingCi.has(p.status));
    const closed=values.some(p=>p.kind==='pull_request'&&p.status==='closed');
    const nextAction=ciBlocked
      ? 'Vérifier le dernier résultat CI et corriger le blocage avant de déclarer la livraison.'
      : closed?'Vérifier le code sur la branche cible ou rouvrir une PR : la fermeture ne prouve pas une livraison.':null;
    result.push({taskId:task.id,code:task.code,title:task.name,proofs:values,nextAction});
  }
  return result;
}
