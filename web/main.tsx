import { AgentKeys } from './agent-keys';
import { AttachmentList, ImagePicker, uploadImages } from './attachments';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { epicStageLabels, epicStages, isCommitted, priorities, reviewKindLabels, type ReviewKind, stages, stageLabels, type Access, type AlertFeed, type Attachment, type Epic, type GitActivity, type Memory, type PortfolioProject, type Project, type Repository, type Stage, type PhaseInstructions, type Task, type TaskAuditEvent, type TaskChangeValue, type TaskDependency, type Workspace, waitingOn } from '../shared/model';
import { repositoryProviderLabels, repositoryProviders, repositoryWebUrl } from '../shared/evidence';
import { taskCaption } from '../shared/task-code';
import { boardColumn, isRecencyStage, type ColumnOrder, type RecencyStage } from '../shared/board';
import { codeMatches, highlightRanges, parseTaskQuery, rankTasks, searchTasks, type TaskQuery } from '../shared/task-search';
import { backlogFilterLabels, backlogFilters, defaultBacklogFilter, epicPasses, isBacklogFilter, taskPasses, type BacklogFilter } from '../shared/backlog-filter';
import { draftPath, projectPath, readRoute, type View } from '../shared/navigation';
import { DraftsView } from './drafts';
import type { ProjectReport } from '../shared/report';
import { MemoryHistory, PortfolioReport, ReportDetails } from './project-report';

import { GitDeliveryReport } from './git-delivery-report';
import './theme.css';
import { ScheduledReportsPanel, TargetedWatchPanel } from './watch-panels';

type GithubConnection = {state:'unavailable'|'unregistered'|'uninstalled'|'connected';installUrl?:string;accounts?:{login:string;selection:'all'|'selected'}[]};
type Editor = {kind:'project';item?:Project;parentId?:string}|{kind:'epic';item?:Epic}|{kind:'epicCompletion';item:Epic}|{kind:'task';item?:Task;epicId?:string}|{kind:'review';item:Task}|{kind:'memory';item?:Memory};
const viewLabels: Record<View,string> = {portfolio:'Vue d’ensemble', project:'Fiche projet', backlog:'Backlog', board:'Tâches', memory:'Mémoire', git:'Activité Git', alerts:'Alertes', trash:'Corbeille'};
const pLabels={high:'Haute',normal:'Normale',low:'Basse'};
const kindLabels={decision:'Décision',finding:'Constat',blocker:'Blocage'};
/** AT-264: dates in the ticket detail, to the minute, in the browser's time zone. */
const minuteDate=(iso:string)=>{const d=new Date(iso);return d.toLocaleDateString('fr-FR')+' à '+d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'});};
const columnOrderKey='atrium-column-order';
function readColumnOrders():Partial<Record<RecencyStage,ColumnOrder>>{
  try{
    const saved=JSON.parse(localStorage.getItem(columnOrderKey)??'{}') as Record<string,unknown>;
    return Object.fromEntries(Object.entries(saved).filter(([stage,order])=>isRecencyStage(stage as Stage)&&(order==='newest'||order==='oldest'))) as Partial<Record<RecencyStage,ColumnOrder>>;
  }catch{return {};}
}
const backlogFilterKey='atrium-backlog-filter';
const readBacklogFilter=():BacklogFilter=>{const saved=localStorage.getItem(backlogFilterKey);return isBacklogFilter(saved)?saved:defaultBacklogFilter;};
const plural=(n:number,word:string)=>n+' '+word+(n>1?'s':'');
function str(data:FormData,key:string){ return String(data.get(key)??'').trim(); }

type ExpandTarget={label:string;el:HTMLInputElement|HTMLTextAreaElement};
/** Present only in forms whose text fields can open in the large editor (project, epic, task). */
const ExpandContext=createContext<((target:ExpandTarget)=>void)|null>(null);
function Field({label,name,value,wide,required,kind}:{label:string;name:string;value?:string;wide?:boolean;required?:boolean;kind?:string}){
  const expand=useContext(ExpandContext);
  const field=<label className="field">{label}{wide?<textarea name={name} defaultValue={value} required={required} rows={3}/>:<input name={name} defaultValue={value} required={required} type={kind??'text'}/>}</label>;
  if(!expand||kind)return field;
  return <div className="expandable">{field}<button type="button" className="expand-button" title={'Agrandir « '+label+' »'} aria-label="Agrandir ce champ"
    onClick={e=>{const el=e.currentTarget.parentElement?.querySelector<HTMLInputElement|HTMLTextAreaElement>('input,textarea');if(el)expand({label,el});}}>⤢</button></div>;
}
const leaveMessage='Des modifications ne sont pas enregistrées. Fermer sans les enregistrer ?';
/** Large editor for one text field. « Enregistrer » saves the whole form at once. */
function ExpandEditor({label,initial,multiline,readOnly,busy,error,save,close}:{label:string;initial:string;multiline:boolean;readOnly:boolean;busy:boolean;error:string;save:(text:string)=>void;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null),area=useRef<HTMLTextAreaElement>(null);
  const [text,setText]=useState(initial);
  const pressed=useRef(false);
  useEffect(()=>{
    const dialog=ref.current;
    dialog?.showModal();
    const el=area.current;
    if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);el.scrollTop=el.scrollHeight;}
    return ()=>dialog?.close();
  },[]);
  const tryClose=()=>{if(busy)return;if(readOnly||text===initial||window.confirm(leaveMessage))close();};
  const submit=()=>{if(!busy&&!readOnly)save(text);};
  return <dialog ref={ref} className="expand-editor" aria-labelledby="expand-title" onCancel={e=>{e.preventDefault();e.stopPropagation();tryClose();}}
    onMouseDown={e=>{e.stopPropagation();pressed.current=e.target===ref.current;}} onClick={e=>{e.stopPropagation();if(pressed.current&&e.target===ref.current)tryClose();pressed.current=false;}}>
    <div className="dialog-form expand-form">
      <header className="dialog-head"><h2 id="expand-title">{label}</h2><button className="quiet" type="button" disabled={busy} onClick={tryClose} aria-label="Fermer la grande fenêtre">×</button></header>
      <div className="expand-body">
        <textarea ref={area} aria-label={label} value={text} readOnly={readOnly} onChange={e=>setText(multiline?e.target.value:e.target.value.replace(/\s*\n\s*/g,' '))}
          onKeyDown={e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();submit();}}}/>
        {error&&<p role="alert" className="notice failure">{error}</p>}
      </div>
      <footer className="dialog-foot">
        {!readOnly&&<span className="hint expand-hint">Ctrl/Cmd+Entrée pour enregistrer</span>}
        <button type="button" className="soft" onClick={tryClose} disabled={busy}>{readOnly?'Fermer':'Annuler'}</button>
        {!readOnly&&<button type="button" className="primary" onClick={submit} disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button>}
      </footer>
    </div>
  </dialog>;
}
/** Text of every field, so closing can tell whether anything changed since the form was opened or saved. */
function formSnapshot(form:HTMLFormElement|null){
  if(!form)return '';
  return JSON.stringify([...new FormData(form).entries()].map(([k,v])=>[k,typeof v==='string'?v:v.name+':'+v.size]));
}
const instructionField=(stage:Stage)=>'instruction_'+stage;
function readInstructions(data:FormData):PhaseInstructions{
  // Every phase is sent: an emptied field removes that phase's instruction.
  return Object.fromEntries(stages.map(stage=>[stage,str(data,instructionField(stage))]));
}
const instructionCount=(value?:PhaseInstructions)=>stages.filter(stage=>value?.[stage]?.trim()).length;
function PhaseInstructionFields({value,inherited,intro}:{value?:PhaseInstructions;inherited?:PhaseInstructions;intro:string}){
  return <details className="phase-instructions" open={instructionCount(value)>0}>
    <summary>Consignes IA par phase{instructionCount(value)>0&&<> ({instructionCount(value)})</>}</summary>
    <p className="hint">{intro}</p>
    {stages.map(stage=><div key={stage}>
      <Field label={stageLabels[stage]} name={instructionField(stage)} value={value?.[stage]} wide/>
      {inherited?.[stage]&&<p className="hint preserve">Consigne du projet : {inherited[stage]}</p>}
    </div>)}
  </details>;
}
function PhaseInstructionsPanel({project}:{project:Project}){
  const filled=stages.filter(stage=>project.phaseInstructions[stage]);
  return <section className="panel" aria-labelledby="phase-instructions-title">
    <h2 id="phase-instructions-title">Consignes IA par phase</h2>
    {filled.length===0&&!project.requireReviewImage?<p>Aucune consigne. Modifie le projet pour indiquer à l’IA quoi faire à chaque phase des tickets.</p>:<dl className="phase-list">
      {filled.map(stage=><div key={stage}><dt>{stageLabels[stage]}</dt><dd className="preserve">{project.phaseInstructions[stage]}</dd></div>)}
    </dl>}
    {project.requireReviewImage&&<p><span className="badge warning">Capture exigée en revue IA</span></p>}
  </section>;
}
function Select({label,name,value,children}:{label:string;name:string;value?:string;children:ReactNode}){
  return <label className="field">{label}<select name={name} defaultValue={value}>{children}</select></label>;
}
/** Tickets still waiting for this one: not done themselves, linked to it as a prerequisite. */
const unblocks=(task:Task,workspace:Workspace)=>{
  const dependents=new Set(workspace.taskDependencies.filter(l=>l.dependsOnId===task.id).map(l=>l.taskId));
  return workspace.tasks.filter(t=>dependents.has(t.id)&&t.status!=='done');
};
function TaskDependencies({task,workspace,readOnly,link}:{task:Task;workspace:Workspace;readOnly:boolean;link:(task:Task,dependsOn:string,method:'POST'|'DELETE')=>Promise<boolean>}){
  const [choice,setChoice]=useState(''),[working,setWorking]=useState(false);
  const prerequisites=new Set(workspace.taskDependencies.filter(l=>l.taskId===task.id).map(l=>l.dependsOnId));
  const dependsOn=workspace.tasks.filter(t=>prerequisites.has(t.id));
  const blocks=unblocks(task,workspace);
  const candidates=workspace.tasks.filter(t=>t.id!==task.id&&!prerequisites.has(t.id));
  async function run(dependsOn:string,method:'POST'|'DELETE'){
    setWorking(true);
    try{if(await link(task,dependsOn,method)&&method==='POST')setChoice('');}finally{setWorking(false);}
  }
  return <section className="task-links" aria-label="Tickets liés">
    <p>Dépend de</p>
    {dependsOn.length?<ul>{dependsOn.map(t=><li key={t.id}>
      <code>{t.code}</code> {taskCaption(t.name,t.code)} <span className={'badge'+(t.status==='done'?' success':' warning')}>{stageLabels[t.status]}</span>
      {!readOnly&&<button type="button" className="text-button" disabled={working} aria-label={'Retirer le prérequis '+t.code} onClick={()=>void run(t.id,'DELETE')}>Retirer</button>}
    </li>)}</ul>:<p className="hint">Aucun prérequis : ce ticket peut se faire seul.</p>}
    {!readOnly&&<div className="actions">
      <label className="field">Ajouter un prérequis<select aria-label="Prérequis à ajouter" value={choice} onChange={e=>setChoice(e.target.value)}>
        <option value="">Choisir un ticket…</option>
        {candidates.map(t=><option key={t.id} value={t.id}>{t.code} · {taskCaption(t.name,t.code)}</option>)}
      </select></label>
      <button type="button" className="soft" disabled={!choice||working} onClick={()=>void run(choice,'POST')}>Lier</button>
    </div>}
    {blocks.length>0&&<p>Débloque : {blocks.map(t=>t.code).join(', ')}</p>}
  </section>;
}
function PriorityField({value}:{value?:string}){ return <Select label="Priorité" name="priority" value={value??'normal'}>{priorities.map(p=><option key={p} value={p}>{pLabels[p]}</option>)}</Select>; }
function ReviewBadge({task, workspace}:{task:Task;workspace:Workspace}){
  // Only a human review fills this badge: an AI review has its own (AT-232).
  const review = workspace.reviews.find(r=>r.taskId===task.id&&r.kind==='human');
  if(!review) return <span className="badge">Non relu par un humain</span>;
  if(review.version!==task.version) return <span className="badge warning">Revue sur une version précédente</span>;
  return <span className={'badge '+(review.verdict==='approved'?'success':'warning')}>{review.verdict==='approved'?'Relu par':'Changements demandés par'} {review.reviewer}</span>;
}
function AiReviewBadge({task, workspace}:{task:Task;workspace:Workspace}){
  const review = workspace.reviews.find(r=>r.taskId===task.id&&r.kind==='ai');
  if(!review) return null;
  const self=review.selfReview?' (auto-revue)':'';
  if(task.version&&review.version!==task.version) return <span className="badge warning">Revue IA sur une version précédente</span>;
  return <span className={'badge '+(review.verdict==='approved'?'success':'warning')}>{review.verdict==='approved'?'Revue IA approuvée':'Revue IA : changements'}{self}</span>;
}
type HistoryPage={entries:TaskAuditEvent[];hasMore:boolean};
const auditLabels:Record<string,string>={sortOrder:'Ordre du backlog',status:'Statut',name:'Titre',description:'Description',criteria:'Critères de fin',evidence:'Preuve',nextAction:'Prochaine action',priority:'Priorité',epicId:'Épique',assignee:'Responsable',version:'Version',blocked:'Blocage',needsDecision:'Décision attendue',dependsOn:'Dépend de',blocks:'Débloque',reviewer:'Relecteur',verdict:'Avis',reviewKind:'Type de revue',selfReview:'Auto-revue',image:'Image',reviewImage:'Image de revue',autoReason:'Motif'};
const auditSource={local:'Local',owner_key:'Clé propriétaire',assistant:'IA',human:'Humain',automation:'Automatique'};
function TaskHistory({task,ownerKey,revision,epics}:{task:Task;ownerKey:string;revision:Workspace;epics:Epic[]}){
  const [open,setOpen]=useState(false),[page,setPage]=useState(0),[result,setResult]=useState<HistoryPage|null>(null),[error,setError]=useState('');
  useEffect(()=>{
    if(!open)return;
    const controller=new AbortController();
    setResult(null);setError('');
    const path='/api/projects/'+task.projectId+'/tasks/'+task.id+'/history?page='+page;
    void fetch(path,{signal:controller.signal,headers:{'X-Atrium-Local':'1',...(ownerKey?{Authorization:'Bearer '+ownerKey}:{})}})
      .then(async r=>{if(!r.ok)throw new Error('Impossible de lire l’historique.');return r.json() as Promise<HistoryPage>;})
      .then(data=>{if(!controller.signal.aborted)setResult(data);})
      .catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);});
    return ()=>controller.abort();
  },[open,page,task.projectId,task.id,ownerKey,revision]);
  function display(field:string,value:TaskChangeValue){
    if(value===null||value==='')return '—';
    if(typeof value==='boolean')return value?'Oui':'Non';
    if(field==='status')return stageLabels[value as Stage]??value;
    if(field==='priority')return pLabels[value as keyof typeof pLabels]??value;
    if(field==='verdict')return value==='approved'?'Validée':'Changements demandés';
    if(field==='reviewKind')return reviewKindLabels[value as ReviewKind]??value;
    if(field==='epicId')return epics.find(e=>e.id===value)?.name??'Épique indisponible';
    return value;
  }
  return <details className="review-log task-audit" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Historique des actions</summary>
    {open&&<>
      {error?<p role="alert">{error}</p>:!result?<p>Chargement…</p>:result.entries.length===0?<p>Aucune action enregistrée. Les actions antérieures à l’activation du journal ne sont pas reconstituées.</p>:
        <ol>{result.entries.map(event=><li key={event.id}>
          <div className="tags"><strong>{event.actorName}</strong>{event.source!=='owner_key'&&<span className="badge">{auditSource[event.source]}</span>}{event.keyName&&<span className="badge" title="Clé IA utilisée">Clé : {event.keyName}</span>}</div>
          <time dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString('fr-FR')}</time>
          <p>{event.kind==='created'?'Ticket créé':event.kind==='reviewed'?(event.changes.reviewKind?.after==='ai'?'Revue IA consignée':'Revue humaine consignée'):event.changes.status?'Statut modifié':event.changes.sortOrder?'Ticket réordonné':'Ticket modifié'}</p>
          <ul>{Object.entries(event.changes).map(([field,change])=><li key={field}>{auditLabels[field]??(field.startsWith('phaseInstructions.')?'Consigne IA · '+(stageLabels[field.slice(18) as Stage]??field.slice(18)):field)} : {event.kind==='updated'&&<>{display(field,change.before)} → </>}{display(field,change.after)}</li>)}</ul>
        </li>)}</ol>}
      {(page>0||result?.hasMore)&&<nav aria-label="Pages de l’historique" className="actions">
        {page>0&&<button className="text-button" type="button" onClick={()=>setPage(page-1)}>Plus récent</button>}
        {result?.hasMore&&<button className="text-button" type="button" onClick={()=>setPage(page+1)}>Plus ancien</button>}
      </nav>}
    </>}
  </details>;
}
/** AT-266: the query's words, marked in a ticket title. */
function Highlight({text,query}:{text:string;query:TaskQuery|null}){
  const ranges=highlightRanges(text,query);
  if(!ranges.length)return <>{text}</>;
  const parts:ReactNode[]=[];let at=0;
  ranges.forEach(([start,end],i)=>{if(start>at)parts.push(text.slice(at,start));parts.push(<mark key={i}>{text.slice(start,end)}</mark>);at=end;});
  if(at<text.length)parts.push(text.slice(at));
  return <>{parts}</>;
}
const taskSearchParam=()=>new URLSearchParams(location.search).get('q')??'';
/** AT-266: search field of the Tâches and Backlog pages. Échap clears it, Entrée opens the ticket when only one fits. */
function TaskSearchField({value,onChange,onOpen,inputRef,status}:{value:string;onChange:(value:string)=>void;onOpen:()=>void;inputRef:RefObject<HTMLInputElement|null>;status:string}){
  return <div className="task-search">
    <label className="field">Rechercher un ticket
      <span className="task-search-box"><input ref={inputRef} type="search" value={value} placeholder="Code (AT-264) ou mots-clés" autoComplete="off" spellCheck={false}
        aria-describedby="task-search-status" aria-keyshortcuts="/"
        onChange={e=>onChange(e.target.value)}
        onKeyDown={e=>{
          if(e.key==='Escape'&&value){e.preventDefault();e.stopPropagation();onChange('');}
          else if(e.key==='Enter'){e.preventDefault();onOpen();}
        }}/>
        {value&&<button type="button" className="text-button task-search-clear" aria-label="Effacer la recherche" onClick={()=>{onChange('');inputRef.current?.focus();}}>×</button>}
      </span></label>
    <p id="task-search-status" className="task-search-status" role="status">{status}</p>
  </div>;
}
function TaskCode({code}:{code:string}){
  const [notice,setNotice]=useState('');
  async function copy(){
    try{
      await navigator.clipboard.writeText(code);
      setNotice('Code copié');
    }catch{
      setNotice('Copie automatique indisponible. Tu peux sélectionner le code.');
    }
  }
  return <div className="task-code">
    <code>{code}</code>
    <button className="text-button" type="button" onClick={()=>void copy()} aria-label={'Copier le code '+code}>Copier</button>
    {notice&&<span className="task-code-notice" role="status">{notice}</span>}
  </div>;
}
function Dialog({editor,workspace,projects,close,submit,error,busy,access,ownerKey,removeImage,link,trash}:{editor:Editor;workspace:Workspace|null;projects:Project[];close:()=>void;submit:(event:FormEvent<HTMLFormElement>)=>void;error:string;busy:boolean;access:Access|null;ownerKey:string;removeImage:(item:Attachment)=>Promise<void>;link:(task:Task,dependsOn:string,method:'POST'|'DELETE')=>Promise<boolean>;trash:(task:Task)=>void}){
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;
    const opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('input[required], textarea[required]')?.focus();
    return ()=>{
      dialog?.close();
      if(opener?.isConnected)opener.focus();
    };
  },[]);
  const readOnly=access?.role==='reader';
  const formRef=useRef<HTMLFormElement>(null),baseline=useRef('');
  const [expanded,setExpanded]=useState<ExpandTarget&{initial:string}|null>(null);
  const first=useRef(true);
  useEffect(()=>{
    // On open, and after a save that keeps the window open: the saved state becomes the reference.
    baseline.current=formSnapshot(formRef.current);
    if(first.current){first.current=false;return;}
    setExpanded(null);
  },[editor]);
  const tryClose=()=>{if(busy)return;if(readOnly||formSnapshot(formRef.current)===baseline.current||window.confirm(leaveMessage))close();};
  const pressed=useRef(false);
  const expandable=editor.kind==='project'||editor.kind==='epic'||editor.kind==='task';
  const openExpand=useCallback((target:ExpandTarget)=>setExpanded({...target,initial:target.el.value}),[]);
  function saveExpanded(text:string){
    const form=formRef.current;
    if(!expanded||!form)return;
    expanded.el.value=text;
    if(!form.checkValidity()){setExpanded(null);form.reportValidity();return;}
    form.dataset.stay='1';
    form.requestSubmit();
  }
  const taskImages=editor.kind==='task'&&editor.item?workspace?.attachments.filter(a=>a.taskId===editor.item!.id&&!a.reviewId)??[]:[];
  const name=readOnly?'Consulter la tâche':editor.kind==='project'?(editor.item?'Modifier le projet':editor.parentId?'Nouveau sous-projet':'Nouveau projet'):editor.kind==='epic'?(editor.item?'Modifier l’epic':'Nouvel epic'):editor.kind==='epicCompletion'?(editor.item.closedAt?'Rouvrir l’épic':'Terminer l’épic'):editor.kind==='task'?(editor.item?'Modifier la tâche':'Nouvelle tâche'):editor.kind==='review'?'Consigner une revue humaine':editor.item?'Corriger la note':'Ajouter à la mémoire';
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={e=>{e.preventDefault();tryClose();}}
    onMouseDown={e=>{pressed.current=e.target===ref.current;}} onClick={e=>{if(pressed.current&&e.target===ref.current)tryClose();pressed.current=false;}}>
    <ExpandContext.Provider value={expandable?openExpand:null}>
    <form ref={formRef} onSubmit={submit} className="dialog-form">
      <header className="dialog-head"><h2 id="dialog-title">{name}</h2><button className="quiet" type="button" disabled={busy} onClick={tryClose} aria-label="Fermer">×</button></header>
      <div className="dialog-body"><fieldset className="dialog-fields" disabled={readOnly}>
        {editor.kind==='project'&&<>
          <Field label="Nom du projet" name="name" value={editor.item?.name} required/>
          <Field label="Description globale" name="description" value={editor.item?.description} wide required/>
          <Field label="Prochaine action" name="nextAction" value={editor.item?.nextAction}/>
          <Field label="Liens utiles" name="links" value={editor.item?.links} wide/>
          <PhaseInstructionFields value={editor.item?.phaseInstructions} intro="Ce que l’IA doit faire à chaque phase des tickets de ce projet. Elle reçoit la consigne quand elle lit un ticket ou change sa phase."/>
          <div className="check-row"><label><input type="checkbox" name="requireReviewImage" defaultChecked={editor.item?.requireReviewImage}/> Capture exigée en revue IA (une IA ne peut pas terminer un ticket sans avoir joint une image pendant la revue)</label></div>
          {access?.kind==='owner'&&<Select label="Projet parent" name="parentId" value={editor.item?.parentId??editor.parentId??''}>
            <option value="">Aucun (projet principal)</option>
            {projects.filter(p=>p.id!==editor.item?.id&&(!p.archived||p.id===editor.item?.parentId)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>}
        </>}
        {editor.kind==='epic'&&<>
          <Field label="Nom de l’epic" name="name" value={editor.item?.name} required/>
          <Field label="Objectif" name="goal" value={editor.item?.goal} wide/>
          <Field label="Critères de fin" name="criteria" value={editor.item?.criteria} wide/>
          <div className="field-grid">
            <PriorityField value={editor.item?.priority}/>
            <Select label="État" name="stage" value={editor.item?.stage??'active'}>{epicStages.map(s=><option key={s} value={s}>{epicStageLabels[s]}</option>)}</Select>
          </div>
        </>}
        {editor.kind==='epicCompletion'&&<>
          <p>{editor.item.name}</p>
          {editor.item.closedAt?<p>La validation actuelle sera retirée ; les statuts des tâches ne changent pas.</p>:<>
            <p className="preserve">Critères de fin : {editor.item.criteria||'Non renseignés. Modifie l’épic avant de le terminer.'}</p>
            <Field label="Preuve de réalisation des critères" name="completionEvidence" wide required/>
          </>}
        </>}
        {editor.kind==='task'&&<>
          {editor.item&&<section aria-label="Code du ticket"><p>Code du ticket</p><TaskCode code={editor.item.code}/></section>}
          {editor.item&&<p className="task-dates" aria-label="Dates du ticket">Créé le {minuteDate(editor.item.createdAt)} · Dans « {stageLabels[editor.item.status]} » depuis le {minuteDate(editor.item.statusChangedAt)}</p>}

          <Field label="Titre de la tâche" name="name" value={editor.item?.name} required/>
          <div className="field-grid">
            <Select label="Epic" name="epicId" value={editor.item?.epicId??editor.epicId??''}>
              <option value="">À classer</option>{workspace?.epics.map(e=><option value={e.id} key={e.id}>{e.name}</option>)}
            </Select>
            <Select label="Statut" name="status" value={editor.item?.status??(workspace?.epics.find(e=>e.id===editor.epicId)?.stage==='backlog'?'backlog':'todo')}>{stages.map(s=><option key={s} value={s}>{stageLabels[s]}</option>)}</Select>
            <PriorityField value={editor.item?.priority}/>
            <Field label="Responsable" name="assignee" value={editor.item?.assignee}/>
          </div>
          <Field label="Description" name="description" value={editor.item?.description} wide/>
          <Field label="Critères de fin" name="criteria" value={editor.item?.criteria} wide/>
          <Field label="Preuve de validation" name="evidence" value={editor.item?.evidence} wide/>
          <Field label="Commit ou version du livrable" name="version" value={editor.item?.version}/>
          <Field label="Prochaine action" name="nextAction" value={editor.item?.nextAction}/>
          <PhaseInstructionFields value={editor.item?.phaseInstructions} inherited={workspace?.project.phaseInstructions} intro="Consignes propres à ce ticket. Elles s’ajoutent à celles du projet, rappelées sous chaque phase."/>
          {workspace&&editor.item&&<TaskDependencies task={editor.item} workspace={workspace} readOnly={readOnly} link={link}/>}
          <div className="check-row"><label><input type="checkbox" name="blocked" defaultChecked={editor.item?.blocked}/> Bloquée</label><label><input type="checkbox" name="needsDecision" defaultChecked={editor.item?.needsDecision}/> À valider</label></div>
          {workspace&&<AttachmentList projectId={workspace.project.id} items={taskImages} ownerKey={ownerKey} onDelete={readOnly?undefined:removeImage}/>}
          {!readOnly&&<ImagePicker key={editor.item?.revision??'new'} existing={taskImages.length} label="Ajouter une image"/>}
        </>}
        {editor.kind==='review'&&<>
          <p>Cette revue n’est pas nécessaire pour terminer la tâche.</p>
          {access?.kind==='human'?<p>Relecteur : {access.name}</p>:<Field label="Nom du relecteur" name="reviewer" required/>}
          <Field label="Version relue (commit, tag ou référence)" name="version" value={editor.item.version} required/>
          <Select label="Avis" name="verdict"><option value="approved">Validée</option><option value="changes">Changements demandés</option></Select>
          <Field label="Remarques" name="notes" wide/>
          <ImagePicker label="Joindre des captures"/>
        </>}
        {editor.kind==='memory'&&<>
          <Select label="Type" name="kind" value={editor.item?.kind}>{Object.entries(kindLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</Select>
          <Field label="Titre" name="title" value={editor.item?.title} required/>
          <Field label="Contexte ou raison" name="notes" value={editor.item?.notes} wide required/>
          <Field label="Source (lien ou référence)" name="source" value={editor.item?.source}/>
          {!editor.item&&(access?.kind!=='owner'?<p>Auteur : {access?.name}</p>:<Field label="Auteur" name="author" required/>)}
        </>}
        {error&&<p role="alert" className="notice failure">{error}</p>}
      </fieldset></div>
      <footer className="dialog-foot">{!readOnly&&editor.kind==='task'&&editor.item&&<button type="button" className="soft danger dialog-foot-start" disabled={busy} onClick={()=>trash(editor.item!)}>Mettre à la corbeille</button>}<button type="button" className="soft" onClick={tryClose} disabled={busy}>{readOnly?'Fermer':'Annuler'}</button>{!readOnly&&<button type="submit" className="primary" disabled={busy}>{busy?'Enregistrement…':'Enregistrer'}</button>}</footer>
    </form>
    </ExpandContext.Provider>
    {expanded&&<ExpandEditor label={expanded.label} initial={expanded.initial} multiline={expanded.el instanceof HTMLTextAreaElement} readOnly={readOnly} busy={busy} error={error}
      save={saveExpanded} close={()=>setExpanded(null)}/>}
  </dialog>;
}

/** AT-542: a plain Oui / Non question in an Atrium window, instead of the browser's own box. */
function ConfirmDialog({title,yes,no,busy,close,confirm,children}:{title:string;yes:string;no:string;busy:boolean;close:()=>void;confirm:()=>void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current,opener=document.activeElement instanceof HTMLElement?document.activeElement:null;
    dialog?.showModal();
    return ()=>{dialog?.close();if(opener?.isConnected)opener.focus();};
  },[]);
  return <dialog ref={ref} aria-labelledby="confirm-title" className="confirm-dialog" onCancel={e=>{e.preventDefault();close();}}>
    <div className="dialog-form">
      <header className="dialog-head"><h2 id="confirm-title">{title}</h2></header>
      <div className="dialog-body">{children}</div>
      <footer className="dialog-foot"><button type="button" className="soft" autoFocus disabled={busy} onClick={close}>{no}</button><button type="button" className="primary danger-fill" disabled={busy} onClick={confirm}>{yes}</button></footer>
    </div>
  </dialog>;
}

const portfolioFilters=['all','active','archived','blocked','decision'] as const;
type PortfolioFilter=typeof portfolioFilters[number];
const portfolioFilterLabels:Record<PortfolioFilter,string>={all:'Tous',active:'Actifs',archived:'Archivés',blocked:'Avec blocages',decision:'Avec décisions attendues'};
const searchKey=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
function projectMatches(p:PortfolioProject,filter:PortfolioFilter){
  switch(filter){
    case 'active':return !p.archived;
    case 'archived':return p.archived;
    case 'blocked':return p.blockedCount>0;
    case 'decision':return p.decisionCount>0;
    default:return true;
  }
}
function UsefulLinks({value}:{value:string}){
  return <p className="preserve project-links">{value.split(/(https?:\/\/[^\s<>"']+)/i).map((part,i)=>{
    if(i%2!==1)return part;
    try{
      const url=new URL(part);
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return part;
      return <a key={i} href={url.href} target="_blank" rel="noopener noreferrer">{part}</a>;
    }catch{return part;}
  })}</p>;
}
class ApiError extends Error{
  constructor(message:string,readonly status:number){super(message);}
}

function App(){
  const [booting,setBooting]=useState(true),[local,setLocal]=useState(false);
  const [connection,setConnection]=useState<GithubConnection|null>(null),[connectionError,setConnectionError]=useState(''),[connectionBusy,setConnectionBusy]=useState(false);
  const [access,setAccess]=useState<Access|null>(null);
  const writable=access?.role==='editor', owner=access?.kind==='owner', canReview=writable&&access?.kind!=='assistant';
  const [key,setKey]=useState(''), [projects,setProjects]=useState<PortfolioProject[]>([]), [loadedWorkspace,setWorkspace]=useState<Workspace|null>(null);
  const mainRef=useRef<HTMLElement>(null),focusOnRoute=useRef(false);
  const draggedTask=useRef<string|null>(null);
  const [dropTarget,setDropTarget]=useState<Stage|null>(null),[movingTask,setMovingTask]=useState<string|null>(null);
  const [route,setRoute]=useState(()=>readRoute(location.pathname)),[editor,setEditor]=useState<Editor|null>(null);
  const [menuOpen,setMenuOpen]=useState(false);
  const [stageFilter,setStageFilter]=useState<Stage|'all'>('all');
  const [showBacklog,setShowBacklog]=useState(false);
  // AT-266: kept in the address (?q=) and while switching between Tâches and Backlog of the same project.
  const [taskSearch,setTaskSearch]=useState(taskSearchParam);
  const taskSearchInput=useRef<HTMLInputElement>(null);
  const searchProject=useRef<string|null>(readRoute(location.pathname).projectId);
  const menuButton=useRef<HTMLButtonElement>(null);
  const [trashNotice,setTrashNotice]=useState(''),[trashError,setTrashError]=useState(''),[confirmDelete,setConfirmDelete]=useState<Task|null>(null);
  useEffect(()=>{setMenuOpen(false);setStageFilter('all');setBoardNotice('');setTrashNotice('');setTrashError('');},[route]);
  const {view,projectId}=route;
  const [production,setProduction]=useState(false),[signedIn,setSignedIn]=useState(false);
  const ready=local||signedIn||!!key;
  const draftPage=route.view==='portfolio'&&route.draftId!==undefined;
  const draftDirty=useRef(false);
  const draftHistory=useRef({href:location.pathname+location.search+location.hash,position:Number.isSafeInteger(history.state?.atriumPosition)?Number(history.state.atriumPosition):0,restoring:false});
  const reportDraftDirty=useCallback((dirty:boolean)=>{draftDirty.current=dirty;},[]);
  const confirmDraftLeave=()=>!draftDirty.current||window.confirm('Le brouillon contient des modifications non enregistrées. Quitter sans les conserver ?');

  const workspace=loadedWorkspace?.project.id===projectId?loadedWorkspace:null;
  const [boardNotice,setBoardNotice]=useState('');
  const [error,setError]=useState(''),[editError,setEditError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(false);
  const [search,setSearch]=useState(''),[portfolioFilter,setPortfolioFilter]=useState<PortfolioFilter>('all'),[epicFilter,setEpicFilter]=useState('all'), [theme,setTheme]=useState(()=>localStorage.getItem('atrium-theme')==='light'?'light':'dark');
  const [alerts,setAlerts]=useState<AlertFeed|null>(null),[alertError,setAlertError]=useState(''),[alertBusy,setAlertBusy]=useState(false),[alertNotice,setAlertNotice]=useState('');
  const [git,setGit]=useState<GitActivity|null>(null),[gitBusy,setGitBusy]=useState(false),[gitError,setGitError]=useState(''),[gitNotice,setGitNotice]=useState('');
  const [report,setReport]=useState<ProjectReport|null>(null);
  const [portfolioReport,setPortfolioReport]=useState<ProjectReport[]|null>(null);
  useEffect(()=>{document.documentElement.dataset.theme=theme; localStorage.setItem('atrium-theme',theme);},[theme]);
  // AT-264: each recency column keeps its own sort direction in this browser only.
  const [columnOrders,setColumnOrders]=useState<Partial<Record<RecencyStage,ColumnOrder>>>(()=>readColumnOrders());
  useEffect(()=>{localStorage.setItem(columnOrderKey,JSON.stringify(columnOrders));},[columnOrders]);
  // AT-274: one choice for every project, kept in this browser; finished tickets opened in one epic stay open until the page changes.
  const [backlogFilter,setBacklogFilter]=useState<BacklogFilter>(readBacklogFilter);
  useEffect(()=>{localStorage.setItem(backlogFilterKey,backlogFilter);},[backlogFilter]);
  const [revealedDone,setRevealedDone]=useState<ReadonlySet<string>>(new Set());
  useEffect(()=>{setRevealedDone(new Set());},[projectId,backlogFilter]);
  const searchable=view==='board'||view==='backlog';
  const taskQuery=useMemo(()=>searchable?parseTaskQuery(taskSearch):null,[searchable,taskSearch]);
  const taskScores=useMemo(()=>taskQuery&&workspace?searchTasks(workspace.tasks,taskQuery):null,[taskQuery,workspace]);
  useEffect(()=>{
    if(!searchable)return;
    const params=new URLSearchParams(location.search);
    if(taskSearch)params.set('q',taskSearch);else params.delete('q');
    const search=params.toString(),href=location.pathname+(search?'?'+search:'')+location.hash;
    if(href!==location.pathname+location.search+location.hash){history.replaceState(history.state,'',href);draftHistory.current.href=href;}
  },[searchable,taskSearch,route]);
  useEffect(()=>{
    if(!searchable)return;
    function onKey(e:KeyboardEvent){
      if(e.key!=='/'||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented)return;
      const target=e.target as HTMLElement|null;
      if(target&&(target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)||target.closest('dialog')))return;
      if(document.querySelector('dialog[open]'))return;
      e.preventDefault();taskSearchInput.current?.focus();taskSearchInput.current?.select();
    }
    document.addEventListener('keydown',onKey);
    return ()=>document.removeEventListener('keydown',onKey);
  },[searchable]);
  async function api<T>(path:string,method='GET',body?:unknown,credential=key,signal?:AbortSignal):Promise<T>{
    const res=await fetch('/api'+path,{signal,method,headers:{'X-Atrium-Local':'1',...(credential?{Authorization:'Bearer '+credential}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await res.json().catch(()=>null);
    if(res.status===401&&signedIn){setSignedIn(false);setAccess(null);setProjects([]);setWorkspace(null);}
    if(!res.ok) throw new ApiError(Array.isArray(data?.message)?data.message.join(' · '):(data?.message??'Service Atrium indisponible.'),res.status);
    return data as T;
  }
  async function refreshConnection(){
    setConnectionError('');
    try{setConnection(await api<GithubConnection>('/github-app'));}catch(e){setConnectionError((e as Error).message);}
  }
  useEffect(()=>{
    async function init(){
      let isLocal=false;
      try{
        const session=await api<{local:boolean;production:boolean;authenticated:boolean}>('/session');
        setProduction(session.production);
        isLocal=session.local;
        if(!isLocal&&!session.authenticated)return;
        const [actor,projects]=await Promise.all([api<Access>('/projects/access'),api<PortfolioProject[]>('/projects')]);
        setAccess(actor);setLocal(isLocal);setSignedIn(session.authenticated);setProjects(projects);
        if(!isLocal)return;
        await refreshConnection();
        const marker=new URLSearchParams(location.search).get('github');
        if(marker==='error')setConnectionError('GitHub n’a pas pu enregistrer l’application. Réessaie depuis Atrium.');
        if(marker)history.replaceState(history.state,'',location.pathname);
      }catch(e){if(isLocal)setError((e as Error).message);}
      finally{setBooting(false);}
    }
    void init();
  },[]);
  async function registerGithub(){
    setConnectionBusy(true);setConnectionError('');
    try{
      const data=await api<{action:string;manifest:object}>('/github-app/register','POST');
      const action=new URL(data.action);
      if(action.origin!=='https://github.com'||action.pathname!=='/settings/apps/new')throw new Error('Lien de connexion GitHub invalide.');
      const form=document.createElement('form');form.method='POST';form.action=action.href;
      const hidden=document.createElement('input');hidden.type='hidden';hidden.name='manifest';hidden.value=JSON.stringify(data.manifest);
      form.append(hidden);document.body.append(form);form.submit();
    }catch(e){setConnectionError((e as Error).message);setConnectionBusy(false);}
  }
  function githubConnection(){
    if(!local||connection?.state==='unavailable')return null;
    return <section className="panel" aria-label="Connexion GitHub">
      <div className="section-head"><div><h2>Connexion GitHub</h2><p>Accès en lecture seule. Seuls les dépôts que tu relies à un projet sont synchronisés.</p></div>
        <div className="actions">
          {connection?.state==='unregistered'&&<button className="primary" type="button" disabled={connectionBusy} onClick={()=>void registerGithub()}>{connectionBusy?'Ouverture de GitHub…':'Connecter GitHub'}</button>}
          {connection?.state==='uninstalled'&&connection.installUrl&&<a className="primary" href={connection.installUrl}>Autoriser les dépôts</a>}
          {(connection?.state==='uninstalled'||!connection)&&<button type="button" className="soft" onClick={()=>void refreshConnection()}>Vérifier la connexion</button>}
        </div>
      </div>
      {connection?.state==='uninstalled'&&<p>Sur GitHub, choisis « All repositories » pour autoriser tous tes dépôts.</p>}
      {connection?.state==='connected'&&<p role="status">GitHub connecté : {connection.accounts?.map(a=>a.login+(a.selection==='all'?' (tous les dépôts)':' (dépôts sélectionnés)')).join(', ')}.</p>}
      {connectionError&&<p role="alert" className="notice failure">{connectionError}</p>}
    </section>;
  }
  async function login(e:FormEvent<HTMLFormElement>){
    e.preventDefault(); const value=str(new FormData(e.currentTarget),'key');
    setLoading(true);setError('');
    try{
      if(production)await api('/session/login','POST',{key:value},'');
      const credential=production?'':value;
      const [actor,projects]=await Promise.all([api<Access>('/projects/access','GET',undefined,credential),api<PortfolioProject[]>('/projects','GET',undefined,credential)]);
      setAccess(actor);setProjects(projects);if(production)setSignedIn(true);else setKey(value);
    }catch(e){setError((e as Error).message);}finally{setLoading(false);}
  }
  function updateRoute(pathname:string){
    focusOnRoute.current=true;
    const next=readRoute(pathname),q=new URLSearchParams(location.search).get('q');
    if(q!==null)setTaskSearch(q);else if(next.projectId!==searchProject.current)setTaskSearch('');
    searchProject.current=next.projectId;
    setRoute(next);setError('');setEditor(null);setReport(null);setPortfolioReport(null);
    setGit(null);setGitError('');setGitNotice('');setAlerts(null);setAlertError('');setAlertNotice('');
  }
  function navigate(href:string,alreadySaved=false){
    if(location.pathname+location.hash===href||(!alreadySaved&&!confirmDraftLeave()))return;
    draftDirty.current=false;
    const nav=draftHistory.current;
    nav.href=href;nav.position++;
    history.pushState({atriumPosition:nav.position},'',href);
    updateRoute(location.pathname);
    window.scrollTo(0,0);
  }
  function follow(e:MouseEvent<HTMLAnchorElement>){
    if(e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    e.preventDefault();navigate(e.currentTarget.pathname+e.currentTarget.hash);
  }
  useEffect(()=>{
    const nav=draftHistory.current;
    history.replaceState({...history.state,atriumPosition:nav.position},'');
    function onPop(event:PopStateEvent){
      if(nav.restoring){nav.restoring=false;return;}
      const position=Number.isSafeInteger(event.state?.atriumPosition)?Number(event.state.atriumPosition):null;
      if(!confirmDraftLeave()){
        if(position!==null&&position!==nav.position){nav.restoring=true;history.go(nav.position-position);}
        else history.pushState({atriumPosition:nav.position},'',nav.href);
        return;
      }
      draftDirty.current=false;nav.href=location.pathname+location.search+location.hash;nav.position=position??0;
      if(position===null)history.replaceState({...history.state,atriumPosition:nav.position},'');
      updateRoute(location.pathname);
    }
    function onUnload(event:BeforeUnloadEvent){
      if(!draftDirty.current)return;
      event.preventDefault();event.returnValue=true;
    }
    window.addEventListener('popstate',onPop);window.addEventListener('beforeunload',onUnload);
    return ()=>{window.removeEventListener('popstate',onPop);window.removeEventListener('beforeunload',onUnload);};
  },[]);
  useEffect(()=>{
    if(!ready||!projectId){setWorkspace(null);setLoading(false);return;}
    const controller=new AbortController();
    setLoading(true);setEpicFilter('all');
    void api<Workspace>('/projects/'+projectId,'GET',undefined,key,controller.signal)
      .then(data=>{if(!controller.signal.aborted)setWorkspace(data);})
      .catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[projectId,ready,key]);
  useEffect(()=>{
    if(!ready||!projectId||(view!=='git'&&view!=='alerts'))return;
    const controller=new AbortController();
    if(view==='git')void loadGit(projectId,controller.signal);
    else void loadAlerts(projectId,controller.signal);
    return ()=>controller.abort();
  },[view,projectId,ready,key]);
  useEffect(()=>{
    if(!ready||projectId||!loadedWorkspace)return;
    const controller=new AbortController();
    setLoading(true);
    api<PortfolioProject[]>('/projects','GET',undefined,key,controller.signal)
      .then(rows=>{if(!controller.signal.aborted)setProjects(rows);})
      .catch(e=>{if(!controller.signal.aborted)setError((e as Error).message);})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[projectId,ready,key]);
  useEffect(()=>{
    if(!focusOnRoute.current)return;
    focusOnRoute.current=false;
    mainRef.current?.focus();
  },[route]);
  // AT-274: a link to a ticket hidden by the backlog filter shows that ticket's group first.
  const focusedHash=useRef('');
  useEffect(()=>{
    const target=location.hash.slice(1);
    if(!target||!workspace||view!=='backlog')return;
    const task=workspace.tasks.find(t=>'task-'+t.id===target);
    if(task&&!backlogTaskVisible(task))setRevealedDone(current=>new Set(current).add(task.epicId??'none'));
  },[route,workspace]);
  useEffect(()=>{focusedHash.current='';},[route]);
  useEffect(()=>{
    const target=location.hash.slice(1);
    if(!target||!workspace)return;
    const frame=requestAnimationFrame(()=>{
      const el=document.getElementById(target);
      if(!el||focusedHash.current===location.pathname+location.hash)return;
      focusedHash.current=location.pathname+location.hash;
      el.focus({preventScroll:true});el.scrollIntoView({block:'center'});
    });
    return ()=>cancelAnimationFrame(frame);
  },[route,workspace,revealedDone]);
  function edit(value:Editor){setEditError('');setEditor(value);}
  async function removeImage(item:Attachment){
    if(!workspace)return;
    const id=workspace.project.id;
    setEditError('');
    try{
      await api('/projects/'+id+'/attachments/'+item.id,'DELETE');
      const fresh=await api<Workspace>('/projects/'+id);
      if(readRoute(location.pathname).projectId===id)setWorkspace(fresh);
    }catch(e){setEditError((e as Error).message);}
  }
  async function linkTask(task:Task,dependsOn:string,method:'POST'|'DELETE'){
    if(!workspace)return false;
    const id=workspace.project.id,path='/projects/'+id+'/tasks/'+task.id+'/dependencies';
    setEditError('');
    try{
      await api(method==='POST'?path:path+'/'+dependsOn,method,method==='POST'?{dependsOn}:undefined);
      const fresh=await api<Workspace>('/projects/'+id);
      if(readRoute(location.pathname).projectId===id)setWorkspace(fresh);
      return true;
    }catch(e){setEditError((e as Error).message);return false;}
  }
  /** AT-542: the ticket leaves every list but keeps its status, epic and place for a restore. */
  async function trashTask(task:Task){
    if(!workspace||busy)return;
    // No confirmation: the ticket can be restored from the trash.
    const id=workspace.project.id;
    setEditError('');setBusy(true);
    try{
      await api('/projects/'+id+'/tasks/'+task.id+'/trash','POST',{expectedRevision:task.revision});
      const fresh=await api<Workspace>('/projects/'+id);
      if(readRoute(location.pathname).projectId===id)setWorkspace(fresh);
      setEditor(null);
      setTrashNotice(task.code+' est à la corbeille.');
    }catch(e){setEditError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function trashAction(task:Task,action:'restore'|'delete'){
    if(!workspace||busy)return;
    const id=workspace.project.id;
    setTrashError('');setTrashNotice('');setBusy(true);
    try{
      await api('/projects/'+id+'/tasks/'+task.id+(action==='restore'?'/restore':''),action==='restore'?'POST':'DELETE');
      const fresh=await api<Workspace>('/projects/'+id);
      if(readRoute(location.pathname).projectId===id)setWorkspace(fresh);
      setTrashNotice(action==='restore'?task.code+' est restauré dans « '+stageLabels[task.status]+' ».':task.code+' est supprimé définitivement.');
    }catch(e){setTrashError((e as Error).message);}
    finally{setBusy(false);}
  }
  async function save(e:FormEvent<HTMLFormElement>){
    e.preventDefault(); if(!editor||busy||!writable)return;
    const form=e.currentTarget,stay=form.dataset.stay==='1';delete form.dataset.stay;
    const d=new FormData(form); const f=(...keys:string[])=>Object.fromEntries(keys.map(k=>[k,str(d,k)]));
    let path='/projects'+(workspace?'/'+workspace.project.id:'');
    let method='POST';let body:unknown;
    const ifCurrent=editor.kind==='project'||editor.kind==='epic'||editor.kind==='task'
      ?editor.item&&{expectedRevision:editor.item.revision}:undefined;
    if(editor.kind==='project'){
      path='/projects'+(editor.item?'/'+editor.item.id:''); method=editor.item?'PATCH':'POST';body={...f('name','description','nextAction','links'),phaseInstructions:readInstructions(d),requireReviewImage:d.has('requireReviewImage'),...(owner?{parentId:str(d,'parentId')||null}:{}),...ifCurrent};
    }else if(editor.kind==='epic'){
      path+='/epics'+(editor.item?'/'+editor.item.id:'');method=editor.item?'PATCH':'POST';body={...f('name','goal','criteria','priority','stage'),...ifCurrent};
    }else if(editor.kind==='epicCompletion'){
      path+='/epics/'+editor.item.id+'/completion';method='PATCH';
      body=editor.item.closedAt?{closed:false,expectedRevision:editor.item.revision}:{closed:true,evidence:str(d,'completionEvidence'),expectedRevision:editor.item.revision};
    }else if(editor.kind==='task'){
      path+='/tasks'+(editor.item?'/'+editor.item.id:'');method=editor.item?'PATCH':'POST';
      body={...ifCurrent,...f('name','status','priority','assignee','description','criteria','evidence','version','nextAction'),epicId:str(d,'epicId')||null,blocked:d.has('blocked'),needsDecision:d.has('needsDecision'),phaseInstructions:readInstructions(d)};
    }else if(editor.kind==='review'){
      path+='/tasks/'+editor.item.id+'/reviews';body={...f('reviewer','verdict','version','notes'),...(access?.kind==='human'?{reviewer:access.name}:{})};
    }else{
      path+='/memory'+(editor.item?'/'+editor.item.id:'');method=editor.item?'PATCH':'POST';
      body=editor.item?{...f('kind','title','notes','source'),expectedRevision:editor.item.revision}:{...f('kind','title','notes','source','author'),...(!owner?{author:access?.name}:{})};
    }
    const images=(editor.kind==='task'||editor.kind==='review')?(d.getAll('images') as File[]).filter(file=>file instanceof File&&file.size>0):[];
    setBusy(true);setEditError('');
    let saved:{id:string};
    try{saved=await api(path,method,body);}catch(e){
      setEditError((e as Error).message);setBusy(false);
      if(e instanceof ApiError&&e.status===409&&workspace){
        const id=workspace.project.id;
        // Keep the dialog (and unsaved text); refresh only the underlying card/board.
        try{const fresh=await api<Workspace>('/projects/'+id);if(readRoute(location.pathname).projectId===id)setWorkspace(fresh);}catch{ /* keep edit error */ }
      }
      return;
    }
    if(images.length&&workspace){
      const target='/projects/'+workspace.project.id+(editor.kind==='review'?'/reviews/':'/tasks/')+saved.id;
      const failures=await uploadImages(target,images,key);
      if(failures.length)setError((editor.kind==='review'?'Revue enregistrée':'Ticket enregistré')+', mais certaines images n’ont pas été envoyées. '+failures.join(' · '));
    }
    // Saved from the large editor: keep the window open on the fresh item, so editing can go on.
    if(stay&&workspace&&(editor.kind==='task'||editor.kind==='epic'||(editor.kind==='project'&&saved.id===workspace.project.id))){
      setBusy(false);setReport(null);
      try{
        const fresh=await api<Workspace>('/projects/'+workspace.project.id);
        if(readRoute(location.pathname).projectId===fresh.project.id)setWorkspace(fresh);
        if(editor.kind==='project')setProjects(await api<PortfolioProject[]>('/projects'));
        const next:Editor|null|undefined=editor.kind==='task'?(t=>t&&{kind:'task',item:t})(fresh.tasks.find(t=>t.id===saved.id))
          :editor.kind==='epic'?(ep=>ep&&{kind:'epic',item:ep})(fresh.epics.find(ep=>ep.id===saved.id))
          :{kind:'project',item:fresh.project};
        setEditor(next??null);
      }catch{setEditor(null);setError('Modification enregistrée. Le rechargement de la vue a échoué.');}
      return;
    }
    setEditor(null);setBusy(false);setReport(null);
    try{
      if(editor.kind==='project'){
        setProjects(await api<PortfolioProject[]>('/projects'));
        if(saved.id===projectId)setWorkspace(await api<Workspace>('/projects/'+saved.id));
        navigate(projectPath(saved.id));
      }else if(workspace){setWorkspace(await api<Workspace>('/projects/'+workspace.project.id));}
    }catch{setError('Modification enregistrée. Le rechargement de la vue a échoué.');}
  }
  const query=searchKey(search.trim());
  const shownProjects=projects.filter(p=>projectMatches(p,portfolioFilter)
    &&(query?searchKey(p.name).includes(query):portfolioFilter!=='all'||!p.parentId));
  const committed=workspace?.tasks.filter(isCommitted)??[];
  const done=committed.filter(t=>t.status==='done').length;
  const blocked=committed.filter(t=>t.blocked).length;
  const backlogCount=(workspace?.tasks.length??0)-committed.length;
  const relevant=workspace?.tasks.filter(t=>epicFilter==='all'||(t.epicId??'none')===epicFilter)??[];
  const boardStages=showBacklog?stages:stages.filter(s=>s!=='backlog');
  async function refreshReport(){
    setError('');
    try{
      if(!workspace){
        const data=await api<{projects:ProjectReport[]}>('/projects/report');
        if(readRoute(location.pathname).view==='portfolio')setPortfolioReport(data.projects);
      }else{
        const id=workspace.project.id;
        const data=await api<ProjectReport>('/projects/'+id+'/report');
        if(readRoute(location.pathname).projectId===id)setReport(data);
      }
    }catch(e){setError((e as Error).message);}
  }
  async function exportProject(){
    if(!workspace)return;
    setError('');
    try{
      const data=await api<unknown>('/projects/'+workspace.project.id+'/export');
      const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+'\n'],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='atrium-'+workspace.project.id+'.json';
      link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError((e as Error).message);}
  }
  async function loadGit(projectId:string,signal?:AbortSignal){
    setGitError('');
    try{const data=await api<GitActivity>('/projects/'+projectId+'/github','GET',undefined,key,signal);if(!signal?.aborted&&readRoute(location.pathname).projectId===projectId)setGit(data);}
    catch(e){if(!signal?.aborted&&readRoute(location.pathname).projectId===projectId)setGitError((e as Error).message);}
  }
  async function linkGit(e:FormEvent<HTMLFormElement>){
    e.preventDefault(); if(!workspace||gitBusy)return;
    const projectId=workspace.project.id;
    const form=e.currentTarget, values=new FormData(form);
    setGitBusy(true);setGitError('');setGitNotice('');
    try{
      await api('/projects/'+projectId+'/github','POST',{name:str(values,'repo'),branch:str(values,'branch')||'main',provider:str(values,'provider')||'github'});
      form.reset();setGitNotice('Dépôt relié. Lance une synchronisation pour importer son activité.');await loadGit(projectId);
    }catch(e){setGitError((e as Error).message);}finally{setGitBusy(false);}
  }
  async function gitAction(repo:Repository,action:'sync'|'detach'){
    if(!workspace||gitBusy)return;
    if(action==='detach'&&!window.confirm('Délier ce dépôt et retirer sa timeline importée ? Les tâches et les notes restent intactes.'))return;
    const projectId=workspace.project.id;
    setGitBusy(true);setGitError('');setGitNotice('');
    try{
      const data=await api<{imported?:number;issueStatus?:'disabled'|'unavailable'|'synced';unavailable?:string[]}>('/projects/'+projectId+'/github/'+repo.id+(action==='sync'?'/sync':''),action==='sync'?'POST':'DELETE');
      const unavailable=data.unavailable?.map(feature=>feature==='pipelines'?'pipelines':'merge requests')??[];
      const details=unavailable.length?' Synchronisation GitLab partielle : '+unavailable.join(', ')+' indisponibles.'
        : data.issueStatus==='unavailable'?' Issues non synchronisées : vérifie la permission Issues en lecture sur GitHub.'
        : data.issueStatus==='disabled'?' Issues désactivées sur ce dépôt.':' La timeline est à jour.';
      setGitNotice(action==='sync'?((data.imported??0)+' événements lus.'+details):'Dépôt délié.');await loadGit(projectId);
    }catch(e){setGitError((e as Error).message);}finally{setGitBusy(false);}
  }
  async function moveGit(e:FormEvent<HTMLFormElement>,repo:Repository){
    e.preventDefault();if(!workspace||gitBusy)return;
    const projectId=workspace.project.id,targetProjectId=str(new FormData(e.currentTarget),'targetProjectId');
    if(!targetProjectId)return;
    setGitBusy(true);setGitError('');setGitNotice('');
    try{
      await api('/projects/'+projectId+'/github/'+repo.id,'PATCH',{targetProjectId});
      await loadGit(projectId);setGitNotice('Dépôt déplacé avec son historique.');
    }catch(e){setGitError((e as Error).message);}finally{setGitBusy(false);}
  }
  async function changeDependency(id:string,method:'POST'|'DELETE'){
    if(!workspace||!id||busy)return;
    const projectId=workspace.project.id;
    setBusy(true);setError('');
    try{
      await api('/projects/'+projectId+'/dependencies'+(method==='DELETE'?'/'+id:''),method,method==='POST'?{dependencyId:id}:undefined);
      const refreshed=await api<Workspace>('/projects/'+projectId);
      if(readRoute(location.pathname).projectId===projectId)setWorkspace(refreshed);
    }catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function loadAlerts(projectId:string,signal?:AbortSignal){
    setAlertError('');
    try{const data=await api<AlertFeed>('/projects/'+projectId+'/alerts','GET',undefined,key,signal);if(!signal?.aborted&&readRoute(location.pathname).projectId===projectId)setAlerts(data);}
    catch(e){if(!signal?.aborted&&readRoute(location.pathname).projectId===projectId)setAlertError((e as Error).message);}
  }
  async function saveWatch(e:FormEvent<HTMLFormElement>){
    e.preventDefault();if(!workspace||alertBusy)return;
    const values=new FormData(e.currentTarget),projectId=workspace.project.id;
    setAlertBusy(true);setAlertNotice('');setAlertError('');
    try{
      await api('/projects/'+projectId+'/alerts/settings','PATCH',{
        taskBlocked:values.has('taskBlocked'),decisionNeeded:values.has('decisionNeeded'),ciFailure:values.has('ciFailure'),
      });
      setAlertNotice('Préférences enregistrées.');await loadAlerts(projectId);
    }catch(e){setAlertError((e as Error).message);}finally{setAlertBusy(false);}
  }
  async function readAlert(alertId:string){
    if(!workspace)return;
    const projectId=workspace.project.id;
    try{await api('/projects/'+projectId+'/alerts/'+alertId+'/read','PATCH');await loadAlerts(projectId);}
    catch(e){setAlertError((e as Error).message);}
  }
  async function toggleArchive(){
    if(!workspace)return;setError('');
    try{
      const updated=await api<Project>('/projects/'+workspace.project.id,'PATCH',{archived:!workspace.project.archived,expectedRevision:workspace.project.revision});
      setWorkspace({...workspace,project:updated});setProjects(p=>p.map(x=>x.id===updated.id?{...x,...updated}:x));
    }catch(e){setError((e as Error).message);}
  }
  async function moveTask(task:Task,status:Stage){
    if(!workspace||task.status===status||movingTask)return;
    const id=workspace.project.id, path='/projects/'+id;
    setMovingTask(task.id);setError('');setBoardNotice('');setReport(null);
    try{
      const changed=await api<Task&{waitingOn?:{code:string}[];guidance?:unknown}>(path+'/tasks/'+task.id,'PATCH',{status,expectedStatus:task.status,expectedRevision:task.revision});
      const {waitingOn:open,guidance:_guidance,...saved}=changed;
      if(saved.status==='doing'&&open?.length)setBoardNotice(saved.id);
      setWorkspace(current=>current?.project.id===id?{...current,tasks:current.tasks.map(t=>t.id===saved.id?saved:t)}:current);
      if(isCommitted(changed)&&changed.status!=='done'&&workspace.epics.some(e=>e.id===changed.epicId&&(e.closedAt||e.stage==='backlog'))){
        const refreshed=await api<Workspace>(path);
        if(readRoute(location.pathname).projectId===id)setWorkspace(refreshed);
      }
    }catch(e){
      setError((e as Error).message);
      try{const data=await api<Workspace>(path);if(readRoute(location.pathname).projectId===id)setWorkspace(data);}catch{ /* keep the original message */ }
    }finally{setMovingTask(null);}
  }
  function finishDrag(){draggedTask.current=null;setDropTarget(null);}
  function dropTask(e:DragEvent<HTMLElement>,status:Stage){
    if(!draggedTask.current)return;
    e.preventDefault();
    const task=workspace?.tasks.find(t=>t.id===draggedTask.current);
    finishDrag();
    if(task)void moveTask(task,status);
  }
  const [reordering,setReordering]=useState(false);
  async function reorder(task:Task,neighbor:Task,direction:'up'|'down'){
    if(reordering||!workspace||!writable)return;
    const id=workspace.project.id,path='/projects/'+id;
    setReordering(true);setError('');
    try{
      const changed=await api<{task:Task;neighbor:Task}>(path+'/tasks/'+task.id+'/order','PATCH',{neighborId:neighbor.id,direction,expectedRevision:task.revision,expectedNeighborRevision:neighbor.revision});
      setWorkspace(current=>current?.project.id===id?{...current,tasks:current.tasks.map(t=>t.id===changed.task.id?changed.task:t.id===changed.neighbor.id?changed.neighbor:t).sort((a,b)=>a.sortOrder-b.sortOrder)}:current);
    }catch(e){
      setError((e as Error).message);
      try{const data=await api<Workspace>(path);if(readRoute(location.pathname).projectId===id)setWorkspace(data);}catch{ /* keep the original message */ }
    }finally{setReordering(false);}
  }
  function openSearchResult(candidates:Task[]){
    if(!taskQuery||!taskScores)return;
    const ranked=rankTasks(candidates,taskScores),exact=ranked.filter(t=>codeMatches(t.code,taskQuery));
    const pick=exact.length===1?exact[0]:ranked.length===1?ranked[0]:undefined;
    if(pick)edit({kind:'task',item:pick});
  }
  function searchStatus(found:number){
    if(!taskSearch.trim())return '';
    if(!taskQuery)return 'Tape au moins 2 caractères, ou un numéro de ticket.';
    return found===0?'Aucun ticket ne correspond à « '+taskQuery.text+' ».':found+' ticket'+(found>1?'s trouvés':' trouvé');
  }
  function drawTaskList(items:Task[]){
    // AT-266: no reordering while a search shows only part of the list.
    if(taskScores)return rankTasks(items,taskScores).map(item=>drawTask(item));
    return items.map((item,index)=>drawTask(item,{previous:items[index-1],next:items[index+1]}));
  }
  function backlogTaskVisible(t:Task){
    return taskPasses(t,backlogFilter)||revealedDone.has(t.epicId??'none');
  }
  function toggleDone(group:string){
    setRevealedDone(current=>{const next=new Set(current);if(!next.delete(group))next.add(group);return next;});
  }
  function drawBacklogTasks(items:Task[],group:string){
    const shown=items.filter(t=>backlogTaskVisible(t)&&(!taskScores||taskScores.has(t.id)));
    const tickets=shown.filter(isCommitted),ideas=shown.filter(t=>!isCommitted(t));
    // AT-274: in « À faire », finished tickets of a listed epic can be shown for that epic only.
    const done=backlogFilter==='open'&&!taskScores?items.filter(t=>t.status==='done').length:0,revealed=revealedDone.has(group);
    return <>
      {tickets.length>0&&<div className="task-list">{drawTaskList(tickets)}</div>}
      {ideas.length>0&&<details className="backlog-ideas" key={(taskScores?'search':'all')+backlogFilter} open={tickets.length===0||!!taskScores||backlogFilter==='backlog'}><summary>Au backlog, pas encore pris en ticket ({ideas.length})</summary>
        <div className="task-list">{drawTaskList(ideas)}</div></details>}
      {done>0&&<p className="hidden-done"><button type="button" className="text-button" aria-expanded={revealed} onClick={()=>toggleDone(group)}>
        {revealed?'Masquer les '+plural(done,'ticket')+' terminé'+(done>1?'s':''):plural(done,'ticket')+' terminé'+(done>1?'s':'')+' masqué'+(done>1?'s':'')+' · Afficher'}</button></p>}
    </>;
  }
  function drawTask(t:Task,order?:{previous?:Task;next?:Task}){
    if(!workspace)return null;
    return <article className="task-card" key={t.id} id={'task-'+t.id} tabIndex={-1} aria-label={t.name}>
      {view==='board'&&writable&&<span className="drag-handle" aria-hidden="true" draggable={!movingTask} title="Faire glisser le ticket"
        onDragStart={e=>{draggedTask.current=t.id;e.dataTransfer.setData('text/plain',t.name);e.dataTransfer.effectAllowed='move';}}
        onDragEnd={finishDrag}>⠿ Glisser</span>}
      <TaskCode code={t.code}/>
      <button className="task-title" onClick={()=>edit({kind:'task',item:t})}><Highlight text={taskCaption(t.name,t.code)} query={taskScores?taskQuery:null}/></button>
      {t.nextAction&&<p>{t.nextAction}</p>}
      <div className="tags">{t.status==='backlog'&&<span className="badge">Backlog</span>}{t.blocked&&<span className="badge warning">Bloquée</span>}{t.status!=='done'&&(()=>{const open=waitingOn(t,workspace.tasks,workspace.taskDependencies);return open.length>0&&<span className="badge warning">En attente de {open.map(p=>p.code).join(', ')}</span>;})()}{t.status!=='done'&&(()=>{const n=unblocks(t,workspace).length;return n>0&&<span className="badge">Débloque {n} ticket{n>1?'s':''}</span>;})()}{t.needsDecision&&<span className="badge review">À valider</span>}{t.status==='done'&&<ReviewBadge task={t} workspace={workspace}/>}<AiReviewBadge task={t} workspace={workspace}/>{(()=>{const n=workspace.attachments.filter(a=>a.taskId===t.id&&!a.reviewId).length;return n>0&&<span className="badge">{n} image{n>1?'s':''}</span>;})()}</div>
      <footer><span>{t.assignee||pLabels[t.priority]}</span>{canReview&&<button className="text-button" onClick={()=>edit({kind:'review',item:t})}>Revue humaine</button>}</footer>
      {view==='board'&&writable&&<label className="field">Déplacer vers<select aria-label={'Déplacer '+t.name} value={t.status} disabled={movingTask!==null} onChange={e=>void moveTask(t,e.target.value as Stage)}>
        {stages.map(stage=><option key={stage} value={stage}>{stageLabels[stage]}</option>)}
      </select></label>}
      {view==='backlog'&&writable&&(t.status==='backlog'||t.status==='todo')&&<div className="actions">
        <button type="button" className="text-button" disabled={movingTask!==null} onClick={()=>void moveTask(t,t.status==='backlog'?'todo':'backlog')}>
          {t.status==='backlog'?'Prendre en ticket':'Remettre au backlog'}</button></div>}
      {writable&&order&&<div className="actions task-order" aria-label="Ordre du ticket">
        <button type="button" className="text-button" aria-label={'Monter '+t.code} aria-disabled={!order.previous||reordering}
          onClick={()=>{if(order.previous)void reorder(t,order.previous,'up');}}>↑ Monter</button>
        <button type="button" className="text-button" aria-label={'Descendre '+t.code} aria-disabled={!order.next||reordering}
          onClick={()=>{if(order.next)void reorder(t,order.next,'down');}}>↓ Descendre</button>
      </div>}
      <TaskHistory task={t} revision={workspace} epics={workspace.epics} ownerKey={key}/>
      {workspace.reviews.some(r=>r.taskId===t.id)&&<details className="review-log"><summary>Historique des revues</summary>{workspace.reviews.filter(r=>r.taskId===t.id).map(r=><div key={r.id}><div className="tags"><span className={'badge'+(r.kind==='ai'?' review':'')}>{reviewKindLabels[r.kind]}</span>{r.selfReview&&<span className="badge warning">Auto-revue</span>}{r.keyName&&<span className="badge" title="Clé IA utilisée">Clé : {r.keyName}</span>}</div><p>{r.reviewer} · {r.verdict==='approved'?'Validée':'Changements demandés'} · <code>{r.version}</code> · {new Date(r.createdAt).toLocaleDateString('fr-FR')}{r.notes&&<><br/>{r.notes}</>}</p>
        <AttachmentList projectId={workspace.project.id} items={workspace.attachments.filter(a=>a.reviewId===r.id)} ownerKey={key} label="Captures de la revue"/></div>)}</details>}
    </article>;
  }

  return <div className="app">
    <a className="skip-link" href="#atrium-main" onClick={e=>{e.preventDefault();mainRef.current?.focus();}}>Aller au contenu</a>
    <aside className="sidebar" data-menu-open={menuOpen} onKeyDown={event=>{
      if(event.key==='Escape'&&menuOpen&&menuButton.current?.getClientRects().length){
        event.stopPropagation();setMenuOpen(false);menuButton.current.focus();
      }
    }}>
      <div className="brand"><span className="brand-mark" aria-hidden="true">▥</span><strong>Atrium</strong>
        <button type="button" className="soft mobile-nav-toggle" ref={menuButton} aria-controls="atrium-navigation atrium-account-actions"
          aria-expanded={menuOpen} onClick={()=>setMenuOpen(open=>!open)}>Menu</button>
      </div>
      <p className="sidebar-label">ESPACE DE TRAVAIL</p>
      <nav id="atrium-navigation" aria-label="Navigation principale">
        {(Object.keys(viewLabels) as View[]).map((v,i)=>{
          const label=<><span aria-hidden="true">{['⌂','◇','≡','▥','○','↗','◉','⌫'][i]}</span>{viewLabels[v]}{v==='trash'&&projectId&&workspace?.project.id===projectId&&workspace.trash.length>0&&' ('+workspace.trash.length+')'}</>;
          if(ready&&v==='portfolio')return <a key={v} href="/" onClick={follow} aria-current={v===view&&!draftPage?'page':undefined}>{label}</a>;
          if(ready&&projectId&&v!=='portfolio')return <a key={v} href={projectPath(projectId,v)} onClick={follow} aria-current={v===view?'page':undefined}>{label}</a>;
          return <span className="nav-disabled" aria-disabled="true" key={v}>{label}</span>;
        })}
        {ready&&owner&&<a href={draftPath()} onClick={follow} aria-current={draftPage?'page':undefined}><span aria-hidden="true">✎</span>Brouillons</a>}
      </nav>
      <div className="sidebar-end" id="atrium-account-actions"><button className="soft" onClick={()=>setTheme(theme==='dark'?'light':'dark')}>{theme==='dark'?'Thème clair':'Thème sombre'}</button>{access?.kind==='human'&&<span>{access.name}{access.role==='reader'?' · Lecture seule':''}</span>}{(key||signedIn)&&<button className="text-button" onClick={async()=>{if(!confirmDraftLeave())return;if(signedIn){try{await api('/session/logout','POST');}catch(e){setError((e as Error).message);return;}}draftDirty.current=false;setSignedIn(false);setKey('');setAccess(null);setEditor(null);setProjects([]);setWorkspace(null);setReport(null);setPortfolioReport(null);setGit(null);}}>Verrouiller</button>}</div>
    </aside>
    <main className="main" id="atrium-main" ref={mainRef} tabIndex={-1} aria-busy={booting||loading}>
      {booting?<p role="status">Chargement…</p>:!ready?<section className="panel login">
        <p className="eyebrow">ESPACE PRIVÉ</p><h1>Tous tes projets au même endroit.</h1><p>{production?'Saisis ta clé propriétaire pour ouvrir une session sécurisée.':'Saisis la clé d’accès de ton compte ou celle de l’instance Atrium.'}</p>
        <form onSubmit={login}><Field name="key" label="Clé d’accès" kind="password" required/><button className="primary" disabled={loading}>{loading?'Connexion…':'Ouvrir Atrium'}</button></form>
        {error&&<p role="alert" className="notice failure">{error}</p>}
      </section>:draftPage?(owner?<DraftsView activeId={route.view==='portfolio'?route.draftId??null:null} api={api} follow={follow}
        navigate={navigate} onDirty={reportDraftDirty} onConverted={()=>{void api<PortfolioProject[]>('/projects').then(setProjects).catch(()=>{});}}/>:
        <section className="panel"><h1>Brouillons</h1><p>Cette section est réservée au propriétaire.</p><a href="/" onClick={follow}>Retour au portefeuille</a></section>):<>
        {projectId&&<a href={workspace?.parent?projectPath(workspace.parent.id):'/'} onClick={follow} className="text-button project-back"><span aria-hidden="true">←</span> {workspace?.parent?'Retour à '+workspace.parent.name:'Retour aux projets'}</a>}
        <header className="top"><div><p className="eyebrow">{view==='portfolio'?'PORTEFEUILLE':workspace?.project.name}</p><h1>{view==='portfolio'?'Portefeuille de projets':view==='project'?workspace?.project.name||'Fiche projet':viewLabels[view]}</h1><p>{view==='portfolio'?'Suis les projets, les décisions et la prochaine action.':view==='project'?'Description, progression et décisions.':view==='backlog'?'Organise les tâches par objectif.':view==='board'?'Retrouve les mêmes tâches, par statut.':view==='git'?'Dépôts liés et événements importés en lecture seule.':view==='alerts'?'Choisis les événements qui demandent ton attention.':view==='trash'?'Tickets retirés, à restaurer ou à supprimer définitivement.':'Garde les raisons et les preuves, pas seulement les résultats.'}</p></div>
        {view==='portfolio'?(owner&&<button className="primary" onClick={()=>edit({kind:'project'})}>＋ Ajouter un projet</button>):view==='project'?(writable&&<button className="soft" onClick={()=>workspace&&edit({kind:'project',item:workspace.project})}>Modifier le projet</button>):view==='backlog'?(writable&&<div className="actions"><button className="soft" onClick={()=>edit({kind:'task'})}>Nouvelle tâche</button><button className="primary" onClick={()=>edit({kind:'epic'})}>＋ Nouvel epic</button></div>):view==='board'?(writable&&<button className="primary" onClick={()=>edit({kind:'task'})}>＋ Nouvelle tâche</button>):view==='memory'?(writable&&<button className="primary" onClick={()=>edit({kind:'memory'})}>＋ Ajouter une note</button>):null}</header>
        {error&&<p className="notice failure" role="alert">{error}</p>}{workspace&&(()=>{
          // Shown while the started ticket still waits; it goes away once its prerequisites are done.
          const started=workspace.tasks.find(t=>t.id===boardNotice&&t.status==='doing'),open=started?waitingOn(started,workspace.tasks,workspace.taskDependencies):[];
          return started&&open.length>0&&<p className="notice warning" role="status">{started.code} est en cours alors qu’il attend encore {open.map(p=>p.code).join(', ')}. Il ne pourra pas passer à Terminé avant.</p>;
        })()}{loading&&<p role="status">Chargement…</p>}
        {view==='portfolio'&&<>
          {production&&owner&&<AgentKeys api={api} projects={projects}/>}
          {githubConnection()}
          <button type="button" className="soft" onClick={()=>void refreshReport()}>Compte rendu du portefeuille</button>
          {portfolioReport&&<PortfolioReport reports={portfolioReport} follow={follow}/>}
          <div className="metrics"><section className="panel"><span>Projets principaux actifs</span><strong>{projects.filter(p=>!p.archived&&!p.parentId).length}</strong></section><section className="panel"><span>Archivés</span><strong>{projects.filter(p=>p.archived).length}</strong></section></div>
          <section className="panel"><div className="section-head"><h2>Projets</h2><div className="actions portfolio-filters">
            <label className="field">Rechercher un projet<input placeholder="Rechercher…" value={search} onChange={e=>setSearch(e.target.value)}/></label>
            <label className="field">Filtrer les projets<select value={portfolioFilter} onChange={e=>setPortfolioFilter(e.target.value as PortfolioFilter)}>
              {portfolioFilters.map(filter=><option key={filter} value={filter}>{portfolioFilterLabels[filter]}</option>)}
            </select></label>
          </div></div>
          {shownProjects.length===0?<p className="empty" role="status">{projects.length?'Aucun projet ne correspond à ces filtres.':'Aucun projet. Crée le premier, sans connexion Git requise.'}</p>:shownProjects.map(p=>
            <a className="project-row" key={p.id} href={projectPath(p.id)} onClick={follow}>
              <span className="project-icon" aria-hidden="true">◇</span><span><strong>{p.name}</strong><small>{p.archived?'Archivé':p.parentId?'Sous-projet':'Actif'}</small>
              {(p.blockedCount>0||p.decisionCount>0)&&<span className="tags project-flags">
                {p.blockedCount>0&&<span className="badge warning">Blocages : {p.blockedCount}</span>}
                {p.decisionCount>0&&<span className="badge review">Décisions attendues : {p.decisionCount}</span>}
              </span>}</span>
              <span className="project-next">{p.nextAction||'Aucune prochaine action définie'}</span><span aria-hidden="true">›</span>
            </a>)}</section>
          {owner&&<ScheduledReportsPanel api={api} projects={projects} follow={follow}/>}
        </>}
        {view==='project'&&workspace&&<>
          {owner&&workspace.originDraftId&&<p><a href={draftPath(workspace.originDraftId)} onClick={follow}>Voir le brouillon d’origine</a></p>}
          <div className="split"><section className="panel"><h2>Description globale</h2><p className="preserve">{workspace.project.description}</p>{workspace.project.links&&<><h3>Liens utiles</h3><UsefulLinks value={workspace.project.links}/></>}</section><section className="panel"><h2>Prochaine action</h2><p className="preserve">{workspace.project.nextAction||'Non renseignée.'}</p><button className="soft" onClick={()=>void refreshReport()}>Compte rendu</button><button type="button" className="soft" onClick={()=>void exportProject()}>Exporter en JSON</button></section></div>
          <PhaseInstructionsPanel project={workspace.project}/>
          <div className="metrics"><section className="panel"><span>Tickets terminés</span><strong>{done} / {committed.length}</strong></section><section className="panel"><span>Bloquées</span><strong>{blocked}</strong></section><section className="panel"><span>Au backlog</span><strong>{backlogCount}</strong></section></div>
          {report&&<section className="panel report"><h2>Compte rendu et reprise</h2><ReportDetails report={report} follow={follow}/></section>}
          <div className="split">
            <section className="panel" aria-labelledby="subprojects-title">
              <div className="section-head"><h2 id="subprojects-title">Sous-projets</h2>{owner&&<button className="soft" type="button" onClick={()=>edit({kind:'project',parentId:workspace.project.id})}>Ajouter un sous-projet</button>}</div>
              {workspace.children.length===0?<p>Aucun sous-projet.</p>:workspace.children.map(p=><a key={p.id} className="relation-row text-button" href={projectPath(p.id)} onClick={follow}>{p.name}{p.archived?' (archivé)':''} <span aria-hidden="true">›</span></a>)}
            </section>
            <section className="panel" aria-labelledby="dependencies-title">
              <h2 id="dependencies-title">Dépendances</h2><p>Projets utilisés, sans déplacer leurs tâches ni changer leur parent.</p>
              {workspace.dependencies.map(p=><div key={p.id} className="repo-row"><a className="text-button" href={projectPath(p.id)} onClick={follow}>{p.name}{p.archived?' (archivé)':''}</a>{owner&&<button type="button" className="text-button" disabled={busy} onClick={()=>void changeDependency(p.id,'DELETE')} aria-label={'Retirer la dépendance '+p.name}>Retirer</button>}</div>)}
              {owner&&<form className="actions" onSubmit={e=>{e.preventDefault();void changeDependency(str(new FormData(e.currentTarget),'dependencyId'),'POST');}}>
                <label className="field">Projet utilisé<select name="dependencyId" defaultValue="" required><option value="" disabled>Choisir un projet</option>
                  {projects.filter(p=>p.id!==workspace.project.id&&!p.archived&&!workspace.dependencies.some(x=>x.id===p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                </select></label><button className="soft" disabled={busy}>Ajouter une dépendance</button>
              </form>}
            </section>
          </div>
          {owner&&<button className="text-button" onClick={()=>void toggleArchive()}>{workspace.project.archived?'Désarchiver le projet':'Archiver le projet'}</button>}
        </>}
        {view==='backlog'&&workspace&&(()=>{
          // AT-274: the filter decides which epics and tickets are listed; a search only looks inside what the filter keeps.
          const epicList=[...workspace.epics].sort((a,b)=>priorities.indexOf(a.priority)-priorities.indexOf(b.priority)).map(ep=>({epic:ep,tasks:workspace.tasks.filter(t=>t.epicId===ep.id)}));
          const loose=workspace.tasks.filter(t=>!t.epicId);
          const matching=(tasks:Task[])=>tasks.some(t=>backlogTaskVisible(t)&&taskScores?.has(t.id));
          const listed=(tasks:Task[],group:string)=>taskScores?matching(tasks):epicPasses(tasks,backlogFilter)||revealedDone.has(group);
          const shownEpics=epicList.filter(g=>listed(g.tasks,g.epic.id));
          const looseListed=taskScores?matching(loose):backlogFilter==='all'||loose.some(backlogTaskVisible);// revealed tasks count as visible
          const found=taskScores?workspace.tasks.filter(t=>backlogTaskVisible(t)&&taskScores.has(t.id)):[];
          const hiddenMatches=taskScores?workspace.tasks.filter(t=>!backlogTaskVisible(t)&&taskScores.has(t.id)).length:0;
          const hiddenEpics=taskScores?0:epicList.length-shownEpics.length;
          const hiddenLoose=taskScores||backlogFilter==='all'?0:loose.filter(t=>!backlogTaskVisible(t)).length;
          const hiddenParts=[hiddenEpics>0&&plural(hiddenEpics,'épic')+(backlogFilter==='open'?' terminé'+(hiddenEpics>1?'s':''):' sans élément au backlog'),
            hiddenLoose>0&&plural(hiddenLoose,backlogFilter==='open'?'ticket':'tâche')+' sans épic'+(backlogFilter==='open'?' terminé'+(hiddenLoose>1?'s':''):' hors backlog')].filter(Boolean);
          const showAll=<button type="button" className="text-button" onClick={()=>setBacklogFilter('all')}>Tout afficher</button>;
          const empty=!shownEpics.length&&!looseListed&&!taskScores;
          return <>
            <div className="task-search-row">
              <TaskSearchField value={taskSearch} onChange={setTaskSearch} inputRef={taskSearchInput}
                onOpen={()=>openSearchResult(found)} status={searchStatus(found.length)}/>
              <fieldset className="backlog-filter"><legend>Afficher</legend>
                {backlogFilters.map(f=><label key={f} className={backlogFilter===f?'selected':undefined}>
                  <input type="radio" name="backlog-filter" value={f} checked={backlogFilter===f} onChange={()=>setBacklogFilter(f)}/>{backlogFilterLabels[f]}</label>)}
              </fieldset>
              {hiddenMatches>0&&<p className="backlog-hidden">{plural(hiddenMatches,'ticket')} masqué{hiddenMatches>1?'s':''} par le filtre correspond{hiddenMatches>1?'ent':''} aussi · {showAll}</p>}
            </div>
            <div className="backlog">
              {shownEpics.map(({epic:ep,tasks})=>{
                const tickets=tasks.filter(isCommitted);
                return <details className={'panel epic'+(ep.stage==='backlog'?' epic-backlog':'')} key={ep.id+(taskScores?'-search':'')} open><summary><strong>{ep.name}</strong>{ep.stage==='backlog'&&<span className="badge">US au backlog</span>}<span className="badge">{tickets.filter(t=>t.status==='done').length} / {tickets.length} terminées</span>{ep.closedAt&&<span className="badge success">Épic terminé</span>}{tasks.some(t=>t.blocked)&&<span className="badge warning">Blocage</span>}</summary>
                  {ep.goal&&<p className="preserve">{ep.goal}</p>}{ep.criteria&&<p className="preserve"><strong>Critères : </strong>{ep.criteria}</p>}
                  {ep.closedAt&&<p className="preserve"><strong>Preuve :</strong> {ep.completionEvidence}</p>}
                  {writable&&<div className="actions"><button className="text-button" onClick={()=>edit({kind:'epic',item:ep})}>Modifier l’epic</button><button className="text-button" onClick={()=>edit({kind:'task',epicId:ep.id})}>Ajouter une tâche</button><button className="text-button" onClick={()=>edit({kind:'epicCompletion',item:ep})}>{ep.closedAt?'Rouvrir l’épic':'Terminer l’épic'}</button></div>}
                  {drawBacklogTasks(tasks,ep.id)}
                </details>;
              })}
              {looseListed&&<details className="panel epic unclassified" key={'none'+(taskScores?'-search':'')} open><summary><strong>À classer</strong><span className="badge">{plural(loose.length,'tâche')} sans epic</span></summary>{drawBacklogTasks(loose,'none')}{!loose.length&&<p className="empty">Aucune tâche sans epic.</p>}</details>}
              {empty&&<p className="empty" role="status">{!workspace.tasks.length&&!workspace.epics.length?'Aucun epic ni tâche pour l’instant.':backlogFilter==='open'?'Tout est terminé.':'Rien au backlog pour l’instant.'}{hiddenParts.length>0&&<> {showAll}</>}</p>}
              {!empty&&hiddenParts.length>0&&<p className="backlog-hidden">Masqués par le filtre : {hiddenParts.join(', ')} · {showAll}</p>}
            </div>
          </>;
        })()}
        {view==='board'&&workspace&&<>
          {(()=>{
            const shown=relevant.filter(t=>(boardStages as readonly Stage[]).includes(t.status)),hidden=taskScores&&!showBacklog?relevant.filter(t=>t.status==='backlog'&&taskScores.has(t.id)).length:0;
            return <div className="task-search-row"><TaskSearchField value={taskSearch} onChange={setTaskSearch} inputRef={taskSearchInput}
              onOpen={()=>openSearchResult(shown)} status={searchStatus(taskScores?shown.filter(t=>taskScores.has(t.id)).length:0)}/>
              {hidden>0&&<button type="button" className="text-button" onClick={()=>setShowBacklog(true)}>{hidden} au backlog : afficher le backlog</button>}</div>;
          })()}
          <div className="board-filter">
            <label className="field mobile-board-status">Filtrer par statut<select value={stageFilter} onChange={e=>setStageFilter(e.target.value as Stage|'all')}>
              <option value="all">Tous les tickets</option>
              {boardStages.map(s=><option key={s} value={s}>{stageLabels[s]}</option>)}
            </select></label>
            <label className="check-row"><input type="checkbox" checked={showBacklog} onChange={e=>{setShowBacklog(e.target.checked);if(!e.target.checked&&stageFilter==='backlog')setStageFilter('all');}}/> Afficher le backlog</label>
            <label className="field">Filtrer par epic<select value={epicFilter} onChange={e=>setEpicFilter(e.target.value)}><option value="all">Tous les epics</option><option value="none">À classer</option>{workspace.epics.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label></div>
          <div className={'board'+(showBacklog?' with-backlog':'')}>{boardStages.map(s=><section key={s} className={'column '+s+(dropTarget===s?' drop-target':'')} aria-label={stageLabels[s]}
            data-mobile-hidden={stageFilter!=='all'&&stageFilter!==s}
            onDragOver={e=>{if(draggedTask.current){e.preventDefault();e.dataTransfer.dropEffect='move';setDropTarget(s);}}}
            onDragLeave={e=>{if(!(e.relatedTarget instanceof Node)||!e.currentTarget.contains(e.relatedTarget))setDropTarget(current=>current===s?null:current);}}
            onDrop={e=>dropTask(e,s)}><h2>{stageLabels[s]} <span className="column-tools">{(()=>{const total=relevant.filter(t=>t.status===s).length,found=taskScores&&total?relevant.filter(t=>t.status===s&&taskScores.has(t.id)).length:null;
              return <span className="badge" aria-label={found===null?undefined:found+' trouvés sur '+total}>{found===null?total:found+' / '+total}</span>;})()}{isRecencyStage(s)&&(()=>{const order=columnOrders[s]??'newest';const label=order==='newest'?'Plus récents en haut':'Plus anciens en haut';
              return <button type="button" className="text-button column-order" aria-label={stageLabels[s]+' : '+label+'. Inverser l’ordre'} title={label+' (cliquer pour inverser)'}
                onClick={()=>setColumnOrders(current=>({...current,[s]:order==='newest'?'oldest':'newest'}))}>{order==='newest'?'↓':'↑'}</button>;})()}</span></h2>
            {(()=>{const column=boardColumn(relevant,s,workspace.tasks,workspace.taskDependencies,isRecencyStage(s)?columnOrders[s]??'newest':undefined);
              const shown=taskScores?rankTasks(column,taskScores):column;
              return <>{shown.map(t=>drawTask(t))}
                {taskScores&&column.length>0&&shown.length===0&&<p className="empty">Aucun ticket trouvé.</p>}
                {stageFilter===s&&shown.length===0&&!(taskScores&&column.length>0)&&<p className="empty mobile-board-empty" role="status">Aucun ticket avec ces filtres.</p>}</>;})()}
          </section>)}</div>
        </>}
        {view==='git'&&workspace&&<>
          {githubConnection()}
          <section className="panel" aria-labelledby="github-links"><h2 id="github-links">Dépôts Git</h2>
            <p>Cette intégration est facultative. Elle ne modifie ni les dépôts ni les branches.</p>
            {owner&&<form className="actions repo-form" onSubmit={linkGit}>
              <Select label="Source Git" name="provider" value="github">{repositoryProviders.map(provider=><option key={provider} value={provider}>{repositoryProviderLabels[provider]}</option>)}</Select>
              <Field label="Dépôt (espace de noms/projet)" name="repo" required/>
              <Field label="Branche de référence" name="branch" value="main"/>
              <button type="submit" className="primary" disabled={gitBusy}>Relier le dépôt</button>
            </form>}
            {gitError&&<p role="alert" className="notice failure">{gitError}</p>}
            {gitNotice&&<p role="status">{gitNotice}</p>}
            {git?.repositories.map(repo=><div key={repo.id} className="repo-row">
              <div><a className="text-button" href={repositoryWebUrl(repo.provider,repo.name)} target="_blank" rel="noreferrer">{repo.name}</a><p>{repositoryProviderLabels[repo.provider]} · {repo.branch} · {repo.lastSyncAt?'Dernière lecture : '+new Date(repo.lastSyncAt).toLocaleString('fr-FR'):'Pas encore synchronisé'}</p></div>
              {owner&&<div className="actions"><button className="soft" onClick={()=>void gitAction(repo,'sync')} disabled={gitBusy}>Synchroniser</button><button className="text-button" onClick={()=>void gitAction(repo,'detach')} disabled={gitBusy}>Délier</button></div>}
              {owner&&workspace.children.some(p=>!p.archived)&&<form className="actions" onSubmit={e=>void moveGit(e,repo)}>
                <label className="field">Déplacer vers un sous-projet<select name="targetProjectId" defaultValue="" required><option value="" disabled>Choisir un sous-projet</option>{workspace.children.filter(p=>!p.archived).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
                <button className="soft" disabled={gitBusy}>Déplacer le dépôt</button>
              </form>}
            </div>)}
          </section>
          <GitDeliveryReport report={git?.delivery??[]}/>
          <section className="panel" aria-labelledby="github-timeline"><h2 id="github-timeline">Chronologie Git</h2>
            {!git?.events.length&&<p className="empty">Aucun événement importé.</p>}
            {git?.events.map(event=>{
              const repo=git.repositories.find(r=>r.id===event.repoId);
              const states: Record<string,string>={pushed:'Commit poussé',open:repo?.provider==='gitlab'?'MR ouverte':'PR ouverte',draft:repo?.provider==='gitlab'?'MR en brouillon':'PR en brouillon',closed:'Fermée sans fusion',merged:'Fusionnée',success:'Réussie',failure:'En échec',completed:'Terminée',queued:'En attente',in_progress:'En cours',cancelled:'Annulée',action_required:'Action requise',skipped:'Ignorée',unknown:'État inconnu'};
              return <article className="repo-row" key={event.id}>
                <div><a className="text-button" href={event.link} target="_blank" rel="noreferrer">{event.title}</a><p>{repo?.name} · {new Date(event.occurredAt).toLocaleString('fr-FR')}{event.ref?' · '+event.ref:''}</p></div>
                <span className={'badge '+(event.status==='success'||event.status==='merged'?'success':event.status==='failure'||event.status==='closed'?'warning':'')}>{event.kind==='issue'?(event.status==='closed'?'Issue fermée':'Issue ouverte'):(states[event.status]??event.status)}</span>
              </article>;
            })}
          </section>
        </>}
        {view==='alerts'&&workspace&&<>
          <section className="panel"><h2>Surveillance du projet</h2>
            <p>Les alertes sont enregistrées ici, sans envoi externe. Décoche une option pour arrêter le suivi correspondant.</p>
            {owner&&alerts&&<form className="watch-form" key={Object.values(alerts.settings).join('-')} onSubmit={saveWatch}>
              <label><input type="checkbox" name="taskBlocked" defaultChecked={alerts.settings.taskBlocked}/> Nouvelle tâche bloquée</label>
              <label><input type="checkbox" name="decisionNeeded" defaultChecked={alerts.settings.decisionNeeded}/> Décision demandée</label>
              <label><input type="checkbox" name="ciFailure" defaultChecked={alerts.settings.ciFailure}/> Échec CI (événement GitHub reçu)</label>
              <button className="primary" type="submit" disabled={alertBusy}>Enregistrer les préférences</button>
            </form>}
            {alertError&&<p role="alert" className="notice failure">{alertError}</p>}
            {alertNotice&&<p role="status">{alertNotice}</p>}
          </section>
          {owner&&<TargetedWatchPanel key={workspace.project.id} workspace={workspace} api={api}/>}
          <section className="panel"><div className="section-head"><h2>Alertes reçues</h2><button className="soft" onClick={()=>void loadAlerts(workspace.project.id)}>Actualiser</button></div>
            {!alerts?.alerts.length&&<p className="empty">Aucune alerte.</p>}
            {alerts?.alerts.map(a=><article className="repo-row" key={a.id}><div><strong>{a.title}</strong><p>{new Date(a.createdAt).toLocaleString('fr-FR')}</p></div>
            {a.read?<span className="badge">Lue</span>:owner&&<button className="text-button" onClick={()=>void readAlert(a.id)}>Marquer comme lue</button>}</article>)}
          </section>
        </>}
        {trashNotice&&view!=='trash'&&<p role="status" className="notice">{trashNotice} <a href={projectPath(workspace?.project.id??'', 'trash')} onClick={follow}>Voir la corbeille</a></p>}
        {view==='trash'&&workspace&&<section className="panel trash" aria-label="Corbeille">
          <p>Les tickets à la corbeille n’apparaissent plus sur le tableau, le backlog ni dans les listes. Ils gardent leur statut, leur épique et leur place : « Restaurer » les y remet.{access?.kind!=='assistant'&&' La suppression définitive efface aussi leurs revues, leur historique et leurs images.'}</p>
          {trashNotice&&<p role="status" className="notice success">{trashNotice}</p>}
          {trashError&&<p role="alert" className="notice failure">{trashError}</p>}
          {workspace.trash.length===0?<p className="empty">La corbeille est vide.</p>:<ul className="trash-list">
            {workspace.trash.map(t=><li key={t.id} className="task-card" id={'task-'+t.id}>
              <p><code>{t.code}</code> <strong>{t.name}</strong></p>
              <div className="tags"><span className="badge">{stageLabels[t.status]}</span>{t.epicId&&<span className="badge">{workspace.epics.find(e=>e.id===t.epicId)?.name??'Épique'}</span>}</div>
              <p className="task-dates">Mis à la corbeille par {t.trashedBy||'inconnu'} le {t.trashedAt?minuteDate(t.trashedAt):''}</p>
              {t.trashReason&&<p className="preserve">Raison : {t.trashReason}</p>}
              {writable&&<div className="actions">
                <button type="button" className="soft" disabled={busy} onClick={()=>void trashAction(t,'restore')}>Restaurer</button>
                {access?.kind!=='assistant'&&<button type="button" className="soft danger" disabled={busy} onClick={()=>setConfirmDelete(t)}>Supprimer définitivement</button>}
              </div>}
            </li>)}
          </ul>}
        </section>}
        {view==='memory'&&workspace&&<section className="panel memory">
          {workspace.memory.length===0?<p className="empty">Aucune note pour ce projet.</p>:workspace.memory.map(m=><article key={m.id} id={'note-'+m.id} tabIndex={-1}><span className="badge">{kindLabels[m.kind]}</span><h2>{m.title}</h2><p className="preserve">{m.notes}</p>{m.source&&<p className="preserve">Source : {m.source}</p>}<small>{m.author} · {new Date(m.createdAt).toLocaleDateString('fr-FR')}</small>{writable&&<button type="button" className="text-button" onClick={()=>edit({kind:'memory',item:m})}>Corriger la note</button>}{m.revision>1&&<MemoryHistory key={m.revision} note={m} workspace={workspace} request={api}/>}</article>)}
        </section>}
      </>}
    </main>
    {confirmDelete&&<ConfirmDialog title="Supprimer définitivement ?" yes="Oui" no="Non" busy={busy}
      close={()=>setConfirmDelete(null)} confirm={()=>{const t=confirmDelete;setConfirmDelete(null);void trashAction(t,'delete');}}>
      <p><code>{confirmDelete.code}</code> {confirmDelete.name}</p>
      <p>Ses revues, son historique, ses images et ses liens seront effacés. Cette action est irréversible.</p>
    </ConfirmDialog>}
    {editor&&<Dialog editor={editor} workspace={workspace} projects={projects} close={()=>setEditor(null)} submit={save} error={editError} busy={busy} access={access} ownerKey={key} removeImage={removeImage} link={linkTask} trash={t=>void trashTask(t)}/>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);

