import { useState, type MouseEvent } from 'react';
import { type Memory, type MemoryRevision, type Workspace } from '../shared/model';
import type { ProjectReport, ReportTask } from '../shared/report';
import { projectPath } from '../shared/navigation';
import { taskCaption } from '../shared/task-code';

type Follow=(event:MouseEvent<HTMLAnchorElement>)=>void;
const format=(value:string)=>new Date(value).toLocaleString('fr-FR');

function Source({text}:{text:string}){
  let link:URL|undefined;
  try{const parsed=new URL(text);if(['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password)link=parsed;}catch{/* non-URL references remain text */}
  return link?<a href={link.href} target="_blank" rel="noopener noreferrer">{text}</a>:<>{text}</>;
}

function References({text}:{text:string}){
  return <>{text.split(/(https?:\/\/[^\s<>"']+)/i).map((part,i)=><Source text={part} key={i}/>)}</>;
}

function WorkList({title,rows,follow}:{title:string;rows:ReportTask[];follow:Follow}){
  return <section><h3>{title} ({rows.length})</h3>{rows.length?<ul>{rows.map(t=><li key={t.id}>
    <a href={t.href} onClick={follow}><code>{t.code}</code> {taskCaption(t.title,t.code)}</a>
    {t.proof&&<p className="preserve">Preuve : <References text={t.proof}/></p>}
    {t.waitingOn?.length?<p>En attente de {t.waitingOn.join(', ')}</p>:null}
    {t.nextAction&&<p>Prochaine étape : {t.nextAction}</p>}
  </li>)}</ul>:<p>Aucun élément.</p>}</section>;
}

export function ReportDetails({report,follow}:{report:ProjectReport;follow:Follow}){
  const first=report.upcoming[0];
  return <div className="report-details">
    <dl><dt>Dernière action connue</dt><dd>{report.lastActivity?<><a href={report.lastActivity.href} onClick={follow}>{report.lastActivity.title}</a> · {format(report.lastActivity.at)}{report.lastActivity.actor?' · '+report.lastActivity.actor:''}</>:'Aucune action enregistrée.'}</dd>
      <dt>Prochaine étape</dt><dd>{report.nextAction|| (first?<a href={first.href} onClick={follow}>{first.nextAction||first.title}</a>:'Non renseignée.')}</dd></dl>
    <WorkList title="Résultats validés" rows={report.completed} follow={follow}/>
    <WorkList title="Bloqué" rows={report.blocked} follow={follow}/>
    {report.waiting&&<WorkList title="En attente d’un autre ticket" rows={report.waiting} follow={follow}/>}
    <WorkList title="Décision attendue" rows={report.needsDecision} follow={follow}/>
    <WorkList title="En cours ou en revue" rows={report.inProgress} follow={follow}/>
    <details><summary>À venir ({report.upcoming.length})</summary><WorkList title="Prochaines tâches" rows={report.upcoming} follow={follow}/></details>
    <section><h3>Notes et décisions (non vérifiées par ce rapport)</h3>{report.notes.length?<ul>{report.notes.map(n=><li key={n.id}><a href={n.href} onClick={follow}>{n.title}</a>{n.source&&<p className="preserve">Source : <Source text={n.source}/></p>}</li>)}</ul>:<p>Aucune note.</p>}</section>
  </div>;
}

export function PortfolioReport({reports,follow}:{reports:ProjectReport[];follow:Follow}){
  return <section className="panel report" aria-label="Compte rendu du portefeuille"><h2>Compte rendu du portefeuille</h2>
    {!reports.length?<p>Aucun projet actif.</p>:reports.map(r=><details key={r.id}>
      <summary>{r.project} · {r.completed.length} terminé(s), {r.blocked.length} bloqué(s), {r.needsDecision.length} décision(s) attendue(s)</summary>
      <p><a href={projectPath(r.id)} onClick={follow}>Ouvrir {r.project}</a></p><ReportDetails report={r} follow={follow}/>
    </details>)}
  </section>;
}

export function MemoryHistory({note,workspace,request}:{note:Memory;workspace:Workspace;request:(path:string)=>Promise<{entries:MemoryRevision[];hasMore:boolean}>}){
  const [data,setData]=useState<{entries:MemoryRevision[];hasMore:boolean}|null>(null),[page,setPage]=useState(0),[error,setError]=useState('');
  async function load(next:number){
    setError('');setData(null);setPage(next);
    try{setData(await request('/projects/'+workspace.project.id+'/memory/'+note.id+'/history?page='+next));}
    catch(e){setError((e as Error).message);}
  }
  return <details onToggle={e=>{if(e.currentTarget.open&&!data)void load(0);}}>
    <summary>Historique des corrections</summary>
    {error?<p role="alert">{error}</p>:data?<><ol>{data.entries.map(r=><li key={r.revision}>
      <p><strong>Version {r.revision} · {r.prior.title}</strong></p><p className="preserve">{r.prior.notes}</p>
      {r.prior.source&&<p className="preserve">Ancienne source : <Source text={r.prior.source}/></p>}
      <p>Correction par {r.editor}{r.source==='assistant'?' · IA':''} le {format(r.createdAt)}</p>
    </li>)}</ol>
    {page>0&&<button type="button" className="soft" onClick={()=>void load(page-1)}>Plus récent</button>}
    {data.hasMore&&<button type="button" className="soft" onClick={()=>void load(page+1)}>Plus ancien</button>}
    </>:<p>Chargement…</p>}
  </details>;
}
