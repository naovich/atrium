import { useEffect, useRef, useState, type DragEvent } from 'react';
import { attachmentMaxBytes, attachmentMaxCount, attachmentTypes, type Attachment } from '../shared/model';

const maxWidth=2000;
const authHeaders=(ownerKey:string):Record<string,string>=>({'X-Atrium-Local':'1',...(ownerKey?{Authorization:'Bearer '+ownerKey}:{})});
const sizeLabel=(bytes:number)=>bytes<1024*1024?Math.max(1,Math.round(bytes/1024))+' Ko':(bytes/1024/1024).toFixed(1).replace('.',',')+' Mo';
const accepted=(type:string)=>(attachmentTypes as readonly string[]).includes(type);

/** Recompress a capture (PNG or JPEG) to WebP, at most 2000 px wide, in the browser. */
export async function prepareImage(file:File):Promise<File>{
  // GIF and WebP may be animated: a canvas would keep only their first frame.
  if(file.type==='image/gif'||file.type==='image/webp'||typeof createImageBitmap!=='function')return file;
  let bitmap:ImageBitmap;
  try{bitmap=await createImageBitmap(file);}catch{return file;}
  const scale=Math.min(1,maxWidth/bitmap.width);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  canvas.getContext('2d')?.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/webp',0.85));
  // Some browsers silently fall back to PNG: keep the original then. Never make a small image heavier.
  if(!blob||blob.type!=='image/webp'||(scale===1&&blob.size>=file.size))return file;
  const base=(file.name||'capture').replace(/\.[^.]+$/,'')||'capture';
  return new File([blob],base+'.webp',{type:'image/webp'});
}

/** Upload images one by one; returns the error messages, if any. */
export async function uploadImages(path:string,files:File[],ownerKey:string):Promise<string[]>{
  const errors:string[]=[];
  for(const file of files){
    try{
      const res=await fetch('/api'+path+'/attachments?name='+encodeURIComponent(file.name||'image'),{method:'POST',
        headers:{...authHeaders(ownerKey),'Content-Type':file.type||'application/octet-stream'},body:file});
      if(!res.ok){
        const data=await res.json().catch(()=>null) as {message?:string|string[]}|null;
        const message=Array.isArray(data?.message)?data.message.join(' · '):data?.message;
        errors.push((file.name||'image')+' : '+(res.status===413?'image trop lourde (5 Mo maximum).':message??'envoi impossible.'));
      }
    }catch{errors.push((file.name||'image')+' : service Atrium indisponible.');}
  }
  return errors;
}

function useImageUrl(projectId:string,id:string,ownerKey:string){
  const [url,setUrl]=useState(''),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();let objectUrl='';
    void fetch('/api/projects/'+projectId+'/attachments/'+id,{signal:controller.signal,headers:authHeaders(ownerKey)})
      .then(async res=>{if(!res.ok)throw new Error();objectUrl=URL.createObjectURL(await res.blob());setUrl(objectUrl);})
      .catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[projectId,id,ownerKey]);
  return {url,failed};
}

function Zoom({src,name,close}:{src:string;name:string;close:()=>void}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const dialog=ref.current;dialog?.showModal();
    return ()=>dialog?.close();
  },[]);
  // Stop Escape here: the task dialog around it would otherwise close and lose unsaved edits.
  return <dialog ref={ref} className="image-zoom" aria-label={name} onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onClick={e=>{if(e.target===e.currentTarget)close();}}>
    <header className="dialog-head"><p>{name}</p><button className="quiet" type="button" onClick={close} aria-label="Fermer l’image">×</button></header>
    <img src={src} alt={name}/>
  </dialog>;
}

function Thumbnail({projectId,item,ownerKey,onDelete}:{projectId:string;item:Attachment;ownerKey:string;onDelete?:(item:Attachment)=>Promise<void>}){
  const {url,failed}=useImageUrl(projectId,item.id,ownerKey);
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false);
  return <li className="attachment">
    {url?<img src={url} alt={item.name} role="button" tabIndex={0} title="Agrandir" aria-label={'Agrandir '+item.name}
      onClick={()=>setOpen(true)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setOpen(true);}}}/>
      :<span className="attachment-placeholder">{failed?'Image indisponible':'Chargement…'}</span>}
    <span className="attachment-meta" title={item.name+' · '+item.author}>{item.name} · {sizeLabel(item.size)}</span>
    <span className="attachment-meta">par {item.author}{item.source==='assistant'?' (IA)':''}</span>
    {onDelete&&<button type="button" className="text-button" disabled={busy} aria-label={'Supprimer l’image '+item.name}
      onClick={()=>{setBusy(true);void onDelete(item).finally(()=>setBusy(false));}}>Supprimer</button>}
    {open&&url&&<Zoom src={url} name={item.name} close={()=>setOpen(false)}/>}
  </li>;
}

export function AttachmentList({projectId,items,ownerKey,onDelete,label='Images jointes'}:{projectId:string;items:Attachment[];ownerKey:string;onDelete?:(item:Attachment)=>Promise<void>;label?:string}){
  if(!items.length)return null;
  return <section className="attachments" aria-label={label}>
    <p>{label}</p>
    <ul>{items.map(item=><Thumbnail key={item.id} projectId={projectId} item={item} ownerKey={ownerKey} onDelete={onDelete}/>)}</ul>
  </section>;
}

function Preview({file,remove}:{file:File;remove:()=>void}){
  const [url,setUrl]=useState('');
  useEffect(()=>{const u=URL.createObjectURL(file);setUrl(u);return ()=>URL.revokeObjectURL(u);},[file]);
  return <li className="attachment">
    {url&&<img src={url} alt={file.name}/>}
    <span className="attachment-meta" title={file.name}>{file.name} · {sizeLabel(file.size)}</span>
    <button type="button" className="text-button" onClick={remove} aria-label={'Retirer l’image '+file.name}>Retirer</button>
  </li>;
}

/**
 * Images waiting to be sent with the form: button, drag and drop, or Ctrl+V anywhere in the form.
 * They are kept in a hidden file input named "images", so the form's submit handler reads them from FormData.
 */
export function ImagePicker({existing=0,label='Ajouter des images'}:{existing?:number;label?:string}){
  const [files,setFiles]=useState<File[]>([]),[message,setMessage]=useState(''),[preparing,setPreparing]=useState(false),[over,setOver]=useState(false);
  const store=useRef<HTMLInputElement>(null),chooser=useRef<HTMLInputElement>(null),zone=useRef<HTMLDivElement>(null);
  const room=attachmentMaxCount-existing-files.length;
  useEffect(()=>{
    if(!store.current||typeof DataTransfer==='undefined')return;
    const transfer=new DataTransfer();files.forEach(f=>transfer.items.add(f));store.current.files=transfer.files;
  },[files]);
  // Successive pastes or drops are queued, so each one sees the images already added.
  const count=useRef(0),queue=useRef(Promise.resolve());
  count.current=files.length;
  function add(list:File[]){
    queue.current=queue.current.then(()=>addNow(list));
    return queue.current;
  }
  async function addNow(list:File[]){
    if(!list.length)return;
    const room=attachmentMaxCount-existing-count.current;
    const problems:string[]=[];
    const images=list.filter(f=>{if(accepted(f.type))return true;problems.push((f.name||'fichier')+' : seuls PNG, JPEG, WebP et GIF sont acceptés.');return false;});
    if(images.length>room)problems.push(`${attachmentMaxCount} images maximum : ${images.length-Math.max(0,room)} image(s) ignorée(s).`);
    setPreparing(true);
    const ready:File[]=[];
    for(const file of images.slice(0,Math.max(0,room))){
      const prepared=await prepareImage(file);
      if(prepared.size>attachmentMaxBytes)problems.push((file.name||'image')+' : image trop lourde ('+sizeLabel(prepared.size)+', 5 Mo maximum).');
      else ready.push(prepared.name?prepared:new File([prepared],'capture.'+prepared.type.split('/')[1],{type:prepared.type}));
    }
    setPreparing(false);setMessage(problems.join(' '));
    if(ready.length){count.current+=ready.length;setFiles(current=>[...current,...ready]);}
  }
  useEffect(()=>{
    const form=zone.current?.closest('form');
    if(!form)return;
    const onPaste=(e:ClipboardEvent)=>{
      // Some browsers expose a copied capture only as a clipboard item, not in files.
      const items=[...(e.clipboardData?.items??[])].filter(item=>item.kind==='file').map(item=>item.getAsFile()).filter((f):f is File=>!!f);
      const pasted=(items.length?items:[...(e.clipboardData?.files??[])]).filter(f=>f.type.startsWith('image/'));
      if(!pasted.length)return;
      e.preventDefault();
      void add(pasted.map((f,i)=>f.name&&f.name!=='image.png'?f:new File([f],`capture-${new Date().toISOString().slice(0,23).replace(/[:T.]/g,'-')}${pasted.length>1?'-'+(i+1):''}.${f.type.split('/')[1]}`,{type:f.type})));
    };
    // Accept a file dropped anywhere on the form, so a near miss never makes the browser leave the page.
    const hasFiles=(e:DragEvent|globalThis.DragEvent)=>[...(e.dataTransfer?.types??[])].includes('Files');
    const onDragOver=(e:globalThis.DragEvent)=>{if(hasFiles(e))e.preventDefault();};
    const onDrop=(e:globalThis.DragEvent)=>{if(!hasFiles(e))return;e.preventDefault();setOver(false);void add([...(e.dataTransfer?.files??[])]);};
    form.addEventListener('paste',onPaste);form.addEventListener('dragover',onDragOver);form.addEventListener('drop',onDrop);
    return ()=>{form.removeEventListener('paste',onPaste);form.removeEventListener('dragover',onDragOver);form.removeEventListener('drop',onDrop);};
  });
  return <div ref={zone} className={'image-picker'+(over?' over':'')} onDragOver={e=>{if([...e.dataTransfer.types].includes('Files'))setOver(true);}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setOver(false);}}>
    <input ref={store} type="file" name="images" multiple hidden tabIndex={-1} aria-hidden="true"/>
    <input ref={chooser} type="file" accept={attachmentTypes.join(',')} multiple hidden onChange={e=>{void add([...(e.target.files??[])]);e.target.value='';}}/>
    <div className="image-picker-head">
      <button type="button" className="soft" disabled={room<=0||preparing} onClick={()=>chooser.current?.click()}>{label}</button>
      <span>{preparing?'Préparation de l’image…':room>0?'Ou glisse une image ici, ou colle une capture (Ctrl+V).':`Limite de ${attachmentMaxCount} images atteinte.`}</span>
    </div>
    {files.length>0&&<ul aria-label="Images à envoyer">{files.map((file,i)=><Preview key={i+file.name+file.size} file={file} remove={()=>setFiles(current=>current.filter((_,j)=>j!==i))}/>)}</ul>}
    {message&&<p role="alert" className="notice failure">{message}</p>}
  </div>;
}
