import { useState, type FormEvent } from 'react';

type Key={id:string;name:string;role:'reader'|'editor';projectIds:string[];createdAt:string};
type Api=<T>(path:string,method?:string,body?:unknown)=>Promise<T>;
type Project={id:string;name:string};
export function AgentKeys({api,projects}:{api:Api;projects:Project[]}){
  const [keys,setKeys]=useState<Key[]|null>(null),[secret,setSecret]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function run(action:()=>Promise<void>){
    setBusy(true);setError('');try{await action();}catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function create(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget,fields=new FormData(form);
    await run(async()=>{
      const {secret,...key}=await api<Key&{secret:string}>('/agent-keys','POST',{name:fields.get('name'),role:fields.get('role'),projectIds:fields.getAll('project')});
      setSecret(secret);setKeys(previous=>[...(previous??[]),key]);form.reset();
    });
  }
  return <section className="panel" aria-label="Clés des assistants IA">
    <h2>Clés des assistants IA</h2>
    <p>Une clé par assistant, avec accès aux seuls projets que tu choisis.</p>
    {error&&<p role="alert">{error}</p>}
    {keys===null?<button className="soft" disabled={busy} onClick={()=>void run(async()=>setKeys(await api<Key[]>('/agent-keys')))}>Gérer les clés</button>:<>
      {keys.length===0&&<p>Aucune clé créée.</p>}
      {keys.map(key=><div key={key.id} className="repo-row"><span>{key.name} · {key.role==='editor'?'Modification':'Lecture'} · {key.projectIds.map(id=>projects.find(p=>p.id===id)?.name??id).join(', ')}</span>
        <button type="button" className="soft" disabled={busy} onClick={()=>{if(window.confirm('Révoquer la clé de '+key.name+' ?'))void run(async()=>{await api('/agent-keys/'+key.id,'DELETE');setSecret('');setKeys(previous=>previous?.filter(item=>item.id!==key.id)??[]);});}}>Révoquer</button></div>)}
      <form className="stack" onSubmit={create}>
        <label className="field">Nom de l’assistant<input name="name" required maxLength={160} /></label>
        <label className="field">Droits<select name="role"><option value="reader">Lecture</option><option value="editor">Modification</option></select></label>
        <fieldset><legend>Projets autorisés</legend>{projects.map(p=><label key={p.id} className="agent-project-option"><input type="checkbox" name="project" value={p.id}/> {p.name}</label>)}</fieldset>
        <button className="primary" disabled={busy||!projects.length}>Créer une clé IA</button>
      </form>
      {secret&&<div role="status"><p>Copie la clé maintenant dans le coffre de ton assistant : elle ne sera plus affichée.</p><input aria-label="Nouvelle clé IA" value={secret} readOnly size={45}/>{' '}
        <button type="button" className="soft" onClick={()=>void run(async()=>{await navigator.clipboard.writeText(secret);setSecret('');})}>Copier et masquer</button>{' '}
        <button type="button" className="soft" onClick={()=>setSecret('')}>Masquer</button></div>}
    </>}
  </section>;
}
