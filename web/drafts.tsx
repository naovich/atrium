import {useEffect,useLayoutEffect,useRef,useState,type FormEvent,type MouseEvent} from 'react';
import {draftEpicLimit,draftNotesLimit,draftTaskLimit,draftTitleLimit,type DraftConversion,type DraftSummary,type ProjectDraft} from '../shared/drafts';
import {draftPath,projectPath} from '../shared/navigation';
import './drafts.css';

type Api=<T>(path:string,method?:string,body?:unknown,credential?:string,signal?:AbortSignal)=>Promise<T>;
type Follow=(event:MouseEvent<HTMLAnchorElement>)=>void;
type Props={activeId:string|null;api:Api;follow:Follow;navigate:(href:string,alreadySaved?:boolean)=>void;onConverted:()=>void;onDirty:(value:boolean)=>void};
type Fields={title:string;notes:string};
type Brief={name:string;description:string;epics:{name:string;tasks:string}[];tasks:string};
const empty:Fields={title:'',notes:''};
const emptyBrief:Brief={name:'',description:'',epics:[],tasks:''};
const heading=(draft:Pick<DraftSummary,'title'>)=>draft.title||'Brouillon sans titre';
const date=(value:string)=>new Date(value).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'});
const message=(error:unknown)=>error instanceof Error?error.message:'Impossible de récupérer le brouillon.';
const conflict=(error:unknown)=>Boolean(error&&typeof error==='object'&&'status'in error&&error.status===409);
const lines=(text:string)=>text.split(/\r?\n/u).map(line=>line.trim()).filter(Boolean);

export function DraftsView(props:Props){
  return props.activeId===null?<DraftList api={props.api} follow={props.follow}/>:<DraftEditor key={props.activeId} {...props} id={props.activeId}/>;
}
function DraftList({api,follow}:{api:Api;follow:Follow}){
  const apiRef=useRef(api);apiRef.current=api;
  const [page,setPage]=useState(0),[attempt,reload]=useState(0);
  const [loaded,setLoaded]=useState<{page:number;drafts:DraftSummary[];hasMore:boolean}|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    const request=new AbortController();setError('');
    void apiRef.current<{drafts:DraftSummary[];hasMore:boolean}>('/drafts?page='+page,'GET',undefined,undefined,request.signal)
      .then(data=>{if(!request.signal.aborted)setLoaded({page,...data});})
      .catch(cause=>{if(!request.signal.aborted)setError(message(cause));});
    return ()=>request.abort();
  },[page,attempt]);
  const shown=loaded?.page===page?loaded:null;
  return <section className="drafts-panel" aria-labelledby="titre-brouillons">
    <a className="text-button project-back" href="/" onClick={follow}>← Retour au portefeuille</a>
    <header className="top"><div><p className="eyebrow">ESPACE PRIVÉ</p><h1 id="titre-brouillons">Brouillons</h1>
      <p>Un carnet d’idées avant de créer un projet. Les brouillons ne figurent pas dans le portefeuille actif ni dans ses comptes rendus.</p></div>
      <a className="primary draft-button-link" href={draftPath('nouveau')} onClick={follow}>Nouveau brouillon</a></header>
    <div className="panel draft-stack">
      {error?<><p role="alert" className="notice failure">{error}</p><button className="soft" type="button" onClick={()=>reload(v=>v+1)}>Réessayer</button></>
        :!shown?<p role="status">Chargement des brouillons…</p>
        :shown.drafts.length===0?<p>Aucun brouillon pour le moment.</p>:<ul className="draft-list">
          {shown.drafts.map(draft=><li key={draft.id}><a href={draftPath(draft.id)} onClick={follow}>{heading(draft)}</a>
            <small>{draft.projectId?'Converti en projet':'Brouillon'} · <time dateTime={draft.updatedAt}>{date(draft.updatedAt)}</time></small>
          </li>)}
        </ul>}
      {(page>0||shown?.hasMore)&&<div className="actions">
        {page>0&&<button type="button" className="soft" onClick={()=>setPage(value=>value-1)}>Page précédente</button>}
        {shown?.hasMore&&<button type="button" className="soft" onClick={()=>setPage(value=>value+1)}>Page suivante</button>}
      </div>}
    </div>
  </section>;
}
function DraftEditor({id,api,follow,navigate,onConverted,onDirty}:Props&{id:string}){
  const creating=id==='nouveau';
  const apiRef=useRef(api);apiRef.current=api;
  const [saved,setSaved]=useState<ProjectDraft|null>(null),[fields,setFields]=useState<Fields>(empty),[attempt,reload]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  const [stale,setStale]=useState(false),[remote,setRemote]=useState<ProjectDraft|null>(null);
  const [converting,setConverting]=useState(false),[brief,setBrief]=useState<Brief>(emptyBrief);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  useEffect(()=>{
    if(creating)return;
    const controller=new AbortController();
    void apiRef.current<ProjectDraft>('/drafts/'+id,'GET',undefined,undefined,controller.signal).then(result=>{
      if(!controller.signal.aborted){setSaved(result);setFields({title:result.title,notes:result.notes});}
    }).catch(cause=>{if(!controller.signal.aborted)setError(message(cause));});
    return ()=>controller.abort();
  },[id,creating,attempt]);
  const dirty=fields.title!==(saved?.title??'')||fields.notes!==(saved?.notes??'');
  const unsafe=(!saved?.projectId&&dirty)||(converting&&(brief.name!==fields.title.trim()||!!brief.description||!!brief.tasks||brief.epics.length>0));
  useLayoutEffect(()=>{onDirty(unsafe);return ()=>onDirty(false);},[unsafe,onDirty]);
  const counts=brief.epics.reduce((sum,epic)=>sum+lines(epic.tasks).length,lines(brief.tasks).length);
  const validBrief=Boolean(brief.name.trim()&&brief.description.trim())&&counts<=draftTaskLimit&&
    [...lines(brief.tasks),...brief.epics.flatMap(epic=>lines(epic.tasks))].every(name=>name.length<=draftTitleLimit)
    &&brief.epics.every(epic=>Boolean(epic.name.trim()));
  const canWrite=!saved?.projectId&&!busy&&!stale;
  const excessNotes=Math.max(0,fields.notes.length-draftNotesLimit);
  function change<K extends keyof Fields>(key:K,value:Fields[K]){
    setNotice('');setFields(previous=>({...previous,[key]:value}));
  }
  async function run(work:(signal:AbortSignal)=>Promise<void>){
    if(request.current)return;
    const controller=new AbortController();request.current=controller;setBusy(true);setError('');setNotice('');
    try{await work(controller.signal);}
    catch(cause){if(!controller.signal.aborted){setError(message(cause));if(conflict(cause))setStale(true);}}
    finally{if(request.current===controller){request.current=null;if(!controller.signal.aborted)setBusy(false);}}
  }
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!canWrite||excessNotes>0||(!creating&&(!saved||!dirty)))return;
    void run(async signal=>{
      const clean={title:fields.title.trim(),notes:fields.notes};
      if(creating){
        const result=await apiRef.current<{id:string}>('/drafts','POST',clean,undefined,signal);
        if(!signal.aborted)navigate(draftPath(result.id),true);
      }else if(saved){
        const result=await apiRef.current<{revision:number;updatedAt:string}>('/drafts/'+id,'PATCH',{...clean,expectedRevision:saved.revision},undefined,signal);
        if(!signal.aborted){setSaved({...saved,...clean,...result});setFields(clean);setNotice('Brouillon enregistré.');}
      }
    });
  }
  function compareLatest(){
    void run(async signal=>{
      const result=await apiRef.current<ProjectDraft>('/drafts/'+id,'GET',undefined,undefined,signal);
      if(!signal.aborted)setRemote(result);
    });
  }
  function useLatest(keepLocal:boolean){
    if(!remote)return;
    setSaved(remote);if(!keepLocal||remote.projectId)setFields({title:remote.title,notes:remote.notes});
    if(remote.projectId)setConverting(false);
    setRemote(null);setStale(false);setError('');
  }
  function remove(){
    if(!saved||busy)return;
    const warning=saved.projectId?'Supprimer définitivement ce brouillon ? Ses notes d’origine seront effacées. Le projet créé depuis ce brouillon reste intact.'
      :'Supprimer définitivement ce brouillon ? Ses notes seront effacées'+(dirty?', y compris les modifications non enregistrées':'')+'.';
    if(!window.confirm(warning))return;
    void run(async signal=>{
      await apiRef.current('/drafts/'+id,'DELETE',undefined,undefined,signal);
      if(!signal.aborted)navigate(draftPath(),true);
    });
  }
  function convert(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!saved||!canWrite||dirty||!validBrief)return;
    const body:DraftConversion={expectedRevision:saved.revision,name:brief.name.trim(),description:brief.description.trim(),
      epics:brief.epics.map(epic=>({name:epic.name.trim(),tasks:lines(epic.tasks)})),tasks:lines(brief.tasks)};
    void run(async signal=>{
      const result=await apiRef.current<{id:string;alreadyConverted:boolean}>('/drafts/'+id+'/convert','POST',body,undefined,signal);
      if(signal.aborted)return;
      onConverted();
      setSaved(previous=>previous?{...previous,projectId:result.id,projectName:result.alreadyConverted?null:body.name}:previous);
      setConverting(false);setNotice(result.alreadyConverted?'Ce brouillon était déjà lié au projet.':'Projet créé. Les notes d’origine sont conservées.');
      reload(value=>value+1);
    });
  }
  return <section className="drafts-panel" aria-labelledby="titre-brouillon">
    <a className="text-button project-back" href={draftPath()} onClick={follow}>← Retour aux brouillons</a>
    <header className="top"><div><p className="eyebrow">BROUILLONS</p><h1 id="titre-brouillon">{creating?'Nouveau brouillon':saved?heading(saved):'Brouillon'}</h1>
      <p>Prends tes notes librement. Rien ne devient un projet tant que tu ne le confirmes pas.</p></div></header>
    {error&&<p role="alert" className="notice failure">{error}</p>}
    {notice&&<p role="status" className="notice">{notice}</p>}
    {!creating&&!saved&&(!error?<p role="status">Chargement du brouillon…</p>:<button className="soft" type="button" onClick={()=>{setError('');reload(v=>v+1);}}>Réessayer</button>)}
    {stale&&<section className="panel draft-stack" aria-label="Brouillon modifié ailleurs">
      <p>Les modifications saisies ici sont conservées. Recharge la version enregistrée avant de choisir quoi garder.</p>
      <button className="soft" type="button" onClick={compareLatest} disabled={busy}>Recharger le brouillon</button>
      {remote&&<>
        <p>Version enregistrée : <strong>{heading(remote)}</strong></p><p className="preserve draft-archive">{remote.notes||'Aucune note.'}</p>
        <div className="actions"><button className="soft" type="button" onClick={()=>useLatest(false)}>Utiliser la version enregistrée</button>
          {!remote.projectId&&<button className="soft" type="button" onClick={()=>useLatest(true)}>Garder le texte saisi ici</button>}</div>
      </>}
    </section>}
    {saved?.projectId?<div className="panel draft-stack">
      <p>Projet créé. Le brouillon d’origine est désormais en lecture seule.</p>
      <a href={projectPath(saved.projectId)} onClick={follow}>{saved.projectName?'Ouvrir le projet « '+saved.projectName+' »':'Ouvrir le projet'}</a>
      <h2>Notes d’origine</h2><p className="preserve draft-archive">{saved.notes||'Aucune note.'}</p>
    </div>:(creating||saved)&&<form className="panel draft-stack" aria-label="Notes du brouillon" onSubmit={save}>
      <label className="field">Titre (facultatif)<input value={fields.title} maxLength={draftTitleLimit} disabled={busy||converting} onChange={event=>change('title',event.currentTarget.value)}/></label>
      <label className="field">Notes<textarea rows={16} value={fields.notes} disabled={busy||converting} aria-invalid={excessNotes>0}
        aria-describedby={excessNotes>0?"draft-notes-hint draft-notes-overflow":"draft-notes-hint"}
        onChange={event=>change('notes',event.currentTarget.value)} placeholder="Colle ta dictée ou écris librement…"/></label>
      <p id="draft-notes-hint" className="draft-hint">Tu peux dicter avec ton appareil ou coller du texte. Les sauts de ligne et le texte sont conservés. {fields.notes.length.toLocaleString('fr-FR')} / {draftNotesLimit.toLocaleString('fr-FR')}</p>
      {excessNotes>0&&<p id="draft-notes-overflow" role="alert" className="notice failure">Texte trop long de {excessNotes.toLocaleString("fr-FR")} caractère(s). Rien n’a été coupé. Copie ou retire le passage en trop avant d’enregistrer.</p>}
      <div className="actions"><button className="primary" type="submit" disabled={!canWrite||converting||excessNotes>0||(!creating&&!dirty)}>Enregistrer le brouillon</button>
        {!creating&&!converting&&<button className="soft" type="button" disabled={!canWrite||dirty} onClick={()=>{
          setBrief({...emptyBrief,name:fields.title.trim()});setConverting(true);setNotice('');
        }}>Préparer la création du projet</button>}
      </div>
      {dirty&&<p className="draft-hint">Modifications non enregistrées. Enregistre le brouillon pour les conserver.</p>}
    </form>}
    {converting&&!saved?.projectId&&<form className="panel draft-stack" aria-label="Créer un projet depuis le brouillon" onSubmit={convert}>
      <h2>Créer un projet depuis le brouillon</h2>
      <p>Renseigne la fiche du projet. Les notes d’origine restent dans le brouillon. Aucun dépôt Git ne sera créé ou connecté.</p>
      <label className="field">Nom du projet<input required maxLength={draftTitleLimit} value={brief.name} disabled={busy}
        onChange={event=>setBrief({...brief,name:event.currentTarget.value})}/></label>
      <label className="field">Description du projet<textarea required maxLength={12000} rows={5} value={brief.description} disabled={busy}
        onChange={event=>setBrief({...brief,description:event.currentTarget.value})}/></label>
      <fieldset className="draft-stack"><legend>Backlog initial (facultatif)</legend>
        {brief.epics.map((epic,i)=><div className="draft-epic" key={i}>
          <label className="field">Nom de l’épic {i+1}<input required maxLength={draftTitleLimit} value={epic.name} disabled={busy} onChange={event=>{
            const name=event.currentTarget.value;
            setBrief({...brief,epics:brief.epics.map((entry,j)=>i===j?{...entry,name}:entry)});
          }}/></label>
          <label className="field">Tâches de l’épic {i+1} (une par ligne)<textarea rows={3} value={epic.tasks} disabled={busy} onChange={event=>{
            const tasks=event.currentTarget.value;
            setBrief({...brief,epics:brief.epics.map((entry,j)=>i===j?{...entry,tasks}:entry)});
          }}/></label>
          <button type="button" className="text-button" disabled={busy} onClick={()=>setBrief({...brief,epics:brief.epics.filter((_,j)=>i!==j)})}>Retirer l’épic {i+1}</button>
        </div>)}
        <button type="button" className="soft" disabled={busy||brief.epics.length>=draftEpicLimit} onClick={()=>setBrief({...brief,epics:[...brief.epics,{name:'',tasks:''}]})}>Ajouter un épic initial</button>
        <label className="field">Tâches sans épic (une par ligne)<textarea rows={3} value={brief.tasks} disabled={busy} onChange={event=>setBrief({...brief,tasks:event.currentTarget.value})}/></label>
        <p className="draft-hint">{counts} / {draftTaskLimit} tâches initiales. Le nom de chaque tâche est limité à {draftTitleLimit} caractères.</p>
      </fieldset>
      <div className="actions"><button className="soft" type="button" disabled={busy} onClick={()=>setConverting(false)}>Annuler</button>
        <button className="primary" type="submit" disabled={!canWrite||dirty||!validBrief}>{busy?'Création…':'Confirmer et créer le projet'}</button></div>
    </form>}
    {saved&&!converting&&<div className="actions draft-delete">
      <button className="soft danger" type="button" disabled={busy} onClick={remove}>Supprimer le brouillon</button>
    </div>}
  </section>;
}
