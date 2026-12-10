import { useState, type FormEvent, type MouseEvent } from 'react';
import { projectPath } from '../shared/navigation';
import type { GitActivity, Project, ReportSchedule, TargetedWatch, WatchKind, Workspace } from '../shared/model';

type Api=<T>(path:string,method?:string,body?:unknown)=>Promise<T>;
const watchKind:Record<WatchKind,string>={task:'Tâche',pull_request:'Pull request',ci:'Vérification CI',deadline:'Échéance'};
const date=(value:string)=>new Date(value).toLocaleString('fr-FR');
function dateInput(data:FormData,name:string){
  const n=new Date(String(data.get(name)??''));
  if(Number.isNaN(n.getTime()))throw new Error('Choisis une date valide.');
  return n.toISOString();
}

export function TargetedWatchPanel({workspace,api}:{workspace:Workspace;api:Api}){
  const [shown,show]=useState(false),[items,setItems]=useState<TargetedWatch[]>([]),[git,setGit]=useState<GitActivity|null>(null);
  const [kind,setKind]=useState<WatchKind>('task'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const base='/projects/'+workspace.project.id,endpoint=base+'/targeted-watches';
  async function load(){
    setBusy(true);setError('');try{
      const [watchRows,gitRows]=await Promise.all([api<TargetedWatch[]>(endpoint),api<GitActivity>(base+'/github')]);
      setItems(watchRows);setGit(gitRows);show(true);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function add(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,d=new FormData(form);
    setBusy(true);setError('');try{
      const body=kind==='deadline'?{kind,title:String(d.get('title')),dueAt:dateInput(d,'dueAt')}:{kind,targetId:String(d.get('targetId'))};
      const saved=await api<TargetedWatch>(endpoint,'POST',body);
      setItems(current=>[saved,...current.filter(item=>item.id!==saved.id)]);form.reset();
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function stop(id:string){
    setBusy(true);setError('');try{
      await api(endpoint+'/'+id,'DELETE');
      setItems(current=>current.filter(item=>item.id!==id));
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const available=kind==='task'?workspace.tasks.map(t=>({id:t.id,label:t.name})):
    (git?.events??[]).filter(g=>g.kind===kind).map(g=>({id:g.id,label:g.title}));
  return <section className="panel"><div className="section-head"><h2>Suivis ciblés</h2>
    {!shown&&<button type="button" className="soft" disabled={busy} onClick={()=>void load()}>Gérer les suivis</button>}
  </div>
    <p>Alertes dans Atrium uniquement. Le suivi commence à la création et s’arrête quand tu le retires ; une échéance n’alerte qu’une fois.</p>
    {!shown&&error&&<p role="alert">{error}</p>}
    {shown&&<>
      {items.length===0&&<p>Aucun suivi ciblé.</p>}
      {items.map(item=><div key={item.id} className="repo-row"><div><strong>{item.title}</strong><p>{watchKind[item.kind]}{item.dueAt?' · '+date(item.dueAt):''}{item.fired?' · Notifiée':''}</p></div>
        <button type="button" className="soft" disabled={busy} aria-label={'Arrêter le suivi '+item.title} onClick={()=>void stop(item.id)}>Arrêter</button>
      </div>)}
      <form className="watch-form" onSubmit={add}>
        <label className="field">Type de suivi<select value={kind} onChange={e=>setKind(e.target.value as WatchKind)}>
          {Object.entries(watchKind).map(([k,label])=><option key={k} value={k}>{label}</option>)}
        </select></label>
        {kind==='deadline'?<>
          <label className="field">Nom de l’échéance<input name="title" required maxLength={160}/></label>
          <label className="field">Date de l’échéance<input name="dueAt" type="datetime-local" required/></label>
        </>:<label className="field">Élément à suivre<select key={kind} name="targetId" required defaultValue="">
          <option value="">{available.length?'Sélectionner':'Aucun élément disponible'}</option>
          {available.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
        </select></label>}
        <button type="submit" disabled={busy||(kind!=='deadline'&&!available.length)} className="primary">Ajouter le suivi</button>
      </form>
      {error&&<p role="alert">{error}</p>}
    </>}
  </section>;
}

export function ScheduledReportsPanel({projects,api,follow}:{projects:Project[];api:Api;follow:(e:MouseEvent<HTMLAnchorElement>)=>void}){
  const [shown,show]=useState(false),[items,setItems]=useState<ReportSchedule[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [nextPage,setNextPage]=useState(0),[more,setMore]=useState(false);
  async function load(append=false){
    const page=append?nextPage:0;
    setBusy(true);setError('');try{
      const data=await api<ReportSchedule[]>('/report-schedules?page='+page);
      setItems(current=>append?[...current,...data.filter(x=>!current.some(c=>c.id===x.id))]:data);
      setNextPage(page+1);setMore(data.length===100);show(true);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function plan(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,d=new FormData(form);
    setBusy(true);setError('');try{
      const saved=await api<ReportSchedule>('/report-schedules','POST',{
        title:String(d.get('title')),frequency:d.get('frequency'),projectIds:d.getAll('projectId'),nextRunAt:dateInput(d,'nextRunAt'),
      });
      setItems(current=>[saved,...current]);form.reset();
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function stop(id:string){
    setBusy(true);setError('');try{
      const saved=await api<ReportSchedule>('/report-schedules/'+id+'/stop','PATCH');
      setItems(current=>current.map(i=>i.id===id?saved:i));
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  const active=projects.filter(p=>!p.archived);
  return <section className="panel"><div className="section-head"><h2>Rapports programmés</h2>
    <button className="soft" type="button" disabled={busy} onClick={()=>void load()}>{shown?'Actualiser les rapports':'Gérer les rapports'}</button>
  </div>
    {shown&&<>
      <p>Le dernier rapport est disponible ici, sans envoi externe. La fréquence suit des intervalles de 24 h ou de 7 jours.</p>
      {items.map(item=><article key={item.id} className="panel"><h3>{item.title}</h3>
        <p>{item.frequency==='daily'?'Quotidien':'Hebdomadaire'} · {item.enabled?'Prochain rapport : '+date(item.nextRunAt):'Arrêté'}</p>
        {item.latest?<details><summary>Dernier rapport · {date(item.latest.generatedAt)}</summary>
          {item.latest.projects.length===0&&<p>Aucun projet actif dans le périmètre.</p>}
          {item.latest.projects.map(p=><div className="repo-row" key={p.id}><div>
            <a href={projectPath(p.id)} onClick={follow}>{p.name}</a>
            <p>{p.backlog?p.backlog+' au backlog · ':''}{p.todo} à faire · {p.active} en cours ou en revue · {p.completed} terminé(s)</p>
            {p.nextAction&&<p>Ensuite : {p.nextAction}</p>}
            {p.blocked.length>0&&<p>Blocages : {p.blocked.join('; ')}</p>}
            {p.decisions.length>0&&<p>Décisions : {p.decisions.join('; ')}</p>}
          </div></div>)}
        </details>:<p>Aucun rapport généré.</p>}
        {item.enabled&&<button type="button" className="soft" disabled={busy} onClick={()=>void stop(item.id)}>Arrêter la programmation</button>}
      </article>)}
      {more&&<button className="soft" type="button" disabled={busy} onClick={()=>void load(true)}>Afficher les rapports suivants</button>}
      <form className="watch-form" onSubmit={plan}>
        <label className="field">Titre du rapport<input name="title" required maxLength={160}/></label>
        <label className="field">Fréquence<select name="frequency"><option value="daily">Quotidienne</option><option value="weekly">Hebdomadaire</option></select></label>
        <label className="field">Première exécution<input name="nextRunAt" type="datetime-local" required/></label>
        <fieldset><legend>Projets inclus</legend>{active.map(p=><label key={p.id}>
          <input type="checkbox" name="projectId" value={p.id}/> {p.name}
        </label>)}</fieldset>
        <button className="primary" type="submit" disabled={busy||!active.length}>Programmer le rapport</button>
      </form>
    </>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
