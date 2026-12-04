import type { GitEvent, Repository, Task } from './model';

export type ProofKind='commit'|'pull_request'|'ci'|'test'|'preview';
export type GitEvidence={kind:ProofKind; title:string; link:string; status:string; repository:string|null; branch:string|null};
export type GitTicketReport={taskId:string;code:string;title:string;proofs:GitEvidence[];nextAction:string|null};

export function gitEvidenceLabel(proof:GitEvidence):string{
  switch(proof.kind){
    case 'commit':return proof.branch?'Commit observé sur '+proof.branch:'Commit lié (branche non vérifiée)';
    case 'pull_request':return ({
      closed:'PR fermée sans fusion',merged:'PR fusionnée',open:'PR ouverte',draft:'PR en brouillon',
    } as Record<string,string>)[proof.status]??'PR liée (état non vérifié)';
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
const onlyGitHub=/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/\d+|commit\/[\da-f]{7,64}(?:\/checks)?|actions\/runs\/\d+)(?=\?|#|$)/i;
function gitLink(raw:string):{link:string;kind:ProofKind}|null{
  const safe=evidenceUrl(raw);if(!safe)return null;
  const rawMatch=safe.match(onlyGitHub)?.[0];if(!rawMatch)return null;
  const url=new URL(rawMatch);
  const match=url.pathname.match(/^\/([\w.-]+\/[\w.-]+)\/(.+)$/)!;
  const path=match[2];
  return {link:'https://github.com/'+match[1].toLowerCase()+'/'+path,kind:path.startsWith('pull/')?'pull_request':path.startsWith('actions/')||path.endsWith('/checks')?'ci':'commit'};
}
const blockingCi=new Set(['failure','timed_out','action_required']);

export function gitProofReport(tasks:Pick<Task,'id'|'code'|'name'|'evidence'>[],repos:Pick<Repository,'id'|'name'|'branch'>[],events:GitEvent[]):GitTicketReport[]{
  const repositories=new Map(repos.map(r=>[r.id,r]));
  const known=events.filter(e=>e.kind!=='issue'&&repositories.has(e.repoId)&&gitLink(e.link));
  const result:GitTicketReport[]=[];
  for(const task of tasks){
    const proofs=new Map<string,GitEvidence>();
    const explicit=new Set<string>();
    for(const match of task.evidence.matchAll(/https:\/\/[^\s<>()\[\]"`]+/giu)){
      const tagged=task.evidence.slice(0,match.index).split(/\n/).at(-1)?.match(/(?:Aperçu|Preview|Test(?:s)?)[ \t]*:[ \t]*$/iu)?.[0];
      const link=gitLink(match[0]);
      const safe=evidenceUrl(match[0]);
      if(link){
        explicit.add(link.link);
        proofs.set(link.link,{...link,title:link.link,status:'unknown',repository:null,branch:null});
      }else if(tagged&&safe){
        const kind=/^test/i.test(tagged)?'test':'preview';
        proofs.set(safe,{kind,link:safe,title:new URL(safe).hostname,status:'unknown',repository:null,branch:null});
      }
    }
    const code=task.code.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    const exact=new RegExp('(?:^|[^A-Z0-9_-])'+code+'(?=$|[^A-Z0-9_-])','i');
    for(const event of known){
      const repo=repositories.get(event.repoId)!;
      const link=gitLink(event.link)!;
      if(!explicit.has(link.link)&&!(event.kind!=='ci'&&exact.test(event.title)))continue;
      proofs.set(link.link,{...link,title:event.title,status:event.status,repository:repo.name,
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
