import 'dotenv/config';
import { readFileSync, statSync } from 'fs';
import { basename } from 'path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { epicStages, phaseInstructionMax, priorities, stages, type Stage } from '../shared/model';
import { draftNotesLimit,draftTitleLimit } from '../shared/drafts';
import { sniffImage } from '../shared/image';

const origin=new URL(process.env.ATRIUM_API_ORIGIN??'http://127.0.0.1:3000');
if (origin.username || origin.password || origin.pathname!=='/' || origin.search || origin.hash ||
    (origin.protocol!=='https:' && !(origin.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname)))) {
  throw new Error('ATRIUM_API_ORIGIN must be an HTTPS origin or localhost.');
}
const key=process.env.ATRIUM_MCP_TOKEN;
const intake=process.env.ATRIUM_MCP_DRAFT_INTAKE_TOKEN;
if ((!key&&!intake)||(key&&key.length<32)||(intake&&intake.length<32)||(key&&key===intake))
  throw new Error('Configure an assistant project token or a distinct draft intake token; do not use the owner key.');
function sanitizeActor(name:string):string{
  return name.trim().toLowerCase().replace(/\s+/g,'-');
}
const staticActor=sanitizeActor(process.env.ATRIUM_MCP_NAME||'');
let actorFileCache={mtime:-1,size:-1,name:''};
let fileWarned=false;
function warnOnce(message:string){if(!fileWarned){fileWarned=true;console.error('[atrium-mcp] '+message);}}
function resolveActor():string{
  if(staticActor)return staticActor;
  const file=process.env.ATRIUM_MCP_NAME_FILE?.trim();
  if(!file)return '';
  try{
    const stat=statSync(file);
    if(!stat.isFile()||stat.size>4096){warnOnce('ATRIUM_MCP_NAME_FILE doit désigner un fichier régulier de 4 Ko maximum ; nom non résolu.');return '';}
    if(stat.mtimeMs!==actorFileCache.mtime||stat.size!==actorFileCache.size){
      actorFileCache={mtime:stat.mtimeMs,size:stat.size,name:sanitizeActor(readFileSync(file,'utf8'))};
    }
    return actorFileCache.name;
  }catch(error:any){
    if(error?.code!=='ENOENT')warnOnce('ATRIUM_MCP_NAME_FILE illisible ('+(error?.code??error)+') ; nom non résolu.');
    return '';
  }
}
const server=new McpServer({name:'atrium',version:'0.1.0'});
const id=z.uuid();
const revision=z.string().regex(/^[a-f0-9]{64}$/).describe('Valeur revision renvoyée par read_project avant de commencer la modification.');
const title=z.string().trim().min(1).max(160);
const details=z.string().trim().max(12000);
const short=z.string().trim().max(250);
const phaseInstructions=z.strictObject(Object.fromEntries(stages.map(stage=>[stage,z.string().trim().max(phaseInstructionMax).optional()])) as Record<Stage,z.ZodOptional<z.ZodString>>)
  .describe('Consignes pour l’IA, une par phase (backlog, todo, doing, ai_review, done). Seules les phases envoyées changent ; un texte vide retire la consigne de cette phase.');
const followGuidance='Applique la consigne renvoyée dans guidance (consigne du projet, puis celle du ticket) pour la phase du ticket.';

async function callApi(token:string,method:string,path:string,body?:unknown,actor?:string){
  try {
    const actorName=actor??(token===key?resolveActor():'');
    const response=await fetch(new URL('/api'+path,origin),{
      method,redirect:'error',signal:AbortSignal.timeout(10_000),
      headers:{Authorization:'Bearer '+token, ...(actorName?{'X-Atrium-Assistant-Name':encodeURIComponent(actorName)}:{}), ...(body===undefined?{}:{'Content-Type':'application/json'})},
      body:body===undefined?undefined:JSON.stringify(body),
    });
    const data=await response.json().catch(()=>({message:'Réponse API illisible.'}));
    return {isError:!response.ok,content:[{type:'text' as const,text:JSON.stringify(data,null,2)}]};
  } catch {
    return {isError:true,content:[{type:'text' as const,text:'API Atrium indisponible.'}]};
  }
}
if(key){
const call=(method:string,path:string,body?:unknown,actor?:string)=>callApi(key,method,'/projects'+path,body,actor);
server.registerTool('list_projects',{description:'Lister les projets accessibles à cet assistant.',inputSchema:{},annotations:{readOnlyHint:true}},()=>call('GET',''));
server.registerTool('list_tickets',{description:'Lister les tickets par statut, tous projets accessibles confondus, en un seul appel (AT-272) : par exemple status=[\'doing\',\'ai_review\'] pour les tickets en cours. Chaque ticket renvoie son projet {id,name} et son epic éventuel, sans description ni historique ; la réponse donne aussi total, limit et offset. Préférer cet outil à read_project projet par projet pour savoir ce qui est en cours. Les projets archivés sont exclus sauf includeArchived.',inputSchema:{status:z.array(z.enum(stages)).min(1).optional(),projectId:id.optional(),priority:z.array(z.enum(priorities)).min(1).optional(),assignee:short.min(1).optional(),blocked:z.boolean().optional(),needsDecision:z.boolean().optional(),includeArchived:z.boolean().optional(),limit:z.number().int().min(1).max(500).optional(),offset:z.number().int().min(0).optional()},annotations:{readOnlyHint:true}},(filters)=>{
  const query=new URLSearchParams();
  for(const [name,value] of Object.entries(filters))if(value!==undefined)query.set(name,Array.isArray(value)?value.join(','):String(value));
  const suffix=query.size?'?'+query.toString():'';
  return callApi(key,'GET','/tickets'+suffix);
});
server.registerTool('read_project',{description:'Lire la description, les consignes par phase (phaseInstructions, requireReviewImage), le backlog, les liens entre tickets (taskDependencies : taskId dépend de dependsOnId), la mémoire, les revues, la liste des images jointes (attachments) et les tickets à la corbeille (trash) d’un projet. Pour travailler sur un ticket, lire plutôt read_task, qui renvoie la consigne de sa phase.',inputSchema:{projectId:id},annotations:{readOnlyHint:true}},({projectId})=>call('GET','/'+projectId));
server.registerTool('read_alerts',{description:'Consulter les alertes et les préférences de surveillance d’un projet autorisé.',inputSchema:{projectId:id},annotations:{readOnlyHint:true}},({projectId})=>call('GET','/'+projectId+'/alerts'));
server.registerTool('read_git_activity',{description:'Lire les dépôts et les derniers événements GitHub importés pour un projet.',inputSchema:{projectId:id},annotations:{readOnlyHint:true}},({projectId})=>call('GET','/'+projectId+'/github'));
server.registerTool('project_report',{description:'Lister les réalisations, blocages, décisions attendues et preuves récentes.',inputSchema:{projectId:id},annotations:{readOnlyHint:true}},({projectId})=>call('GET','/'+projectId+'/report'));
server.registerTool('portfolio_report',{description:'Consulter les comptes rendus des projets actifs et autorisés.',inputSchema:{},annotations:{readOnlyHint:true}},()=>call('GET','/report'));
server.registerTool('save_project_report',{description:'Enregistrer un instantané horodaté d’un compte rendu calculé par Atrium.',inputSchema:{projectId:id,title}},({projectId,title})=>call('POST','/'+projectId+'/reports',{title}));
server.registerTool('list_saved_reports',{description:'Lister les comptes rendus enregistrés d’un projet autorisé.',inputSchema:{projectId:id,page:z.number().int().min(0).max(1000).optional()},annotations:{readOnlyHint:true}},({projectId,page})=>call('GET','/'+projectId+'/reports?page='+(page??0)));
server.registerTool('read_saved_report',{description:'Lire un compte rendu enregistré d’un projet autorisé.',inputSchema:{projectId:id,reportId:id},annotations:{readOnlyHint:true}},({projectId,reportId})=>call('GET','/'+projectId+'/reports/'+reportId));
server.registerTool('export_project',{description:'Exporter les données et décisions d’un projet autorisé en JSON.',inputSchema:{projectId:id},annotations:{readOnlyHint:true}},({projectId})=>call('GET','/'+projectId+'/export'));
server.registerTool('create_project',{description:'Créer un projet Atrium, éventuellement sous un parent. Clé universelle requise ; aucun dépôt Git n’est créé.',inputSchema:{name:title,description:details.min(1),parentId:id.optional(),nextAction:details.optional()}},body=>call('POST','',body));
server.registerTool('set_project_archived',{description:'Archiver ou réactiver un projet Atrium. Clé universelle requise.',inputSchema:{projectId:id,expectedRevision:revision,archived:z.boolean()}},({projectId,...body})=>call('PATCH','/'+projectId,body));
server.registerTool('list_portfolio_drafts',{description:'Lister les brouillons du portefeuille. Clé universelle requise.',inputSchema:{},annotations:{readOnlyHint:true}},()=>callApi(key,'GET','/drafts'));
server.registerTool('read_portfolio_draft',{description:'Lire un brouillon du portefeuille. Clé universelle requise.',inputSchema:{draftId:id},annotations:{readOnlyHint:true}},({draftId})=>callApi(key,'GET','/drafts/'+draftId));
server.registerTool('create_portfolio_draft',{description:'Créer un brouillon du portefeuille. Clé universelle requise.',inputSchema:{title:z.string().max(draftTitleLimit).optional(),notes:z.string().max(draftNotesLimit).optional()}},body=>callApi(key,'POST','/drafts',body));
server.registerTool('delete_portfolio_draft',{description:'Supprimer définitivement un brouillon du portefeuille, seulement sur demande explicite. Un projet déjà créé depuis ce brouillon reste intact. Clé universelle requise.',inputSchema:{draftId:id},annotations:{destructiveHint:true}},({draftId})=>callApi(key,'DELETE','/drafts/'+draftId));
server.registerTool('convert_portfolio_draft',{description:'Convertir un brouillon en projet seulement sur demande. Clé universelle requise, aucun dépôt Git créé.',inputSchema:{draftId:id,expectedRevision:z.number().int().min(1),name:title,description:details.min(1),tasks:z.array(title).max(50).optional()}},({draftId,...body})=>callApi(key,'POST','/drafts/'+draftId+'/convert',body));
server.registerTool('update_project',{description:'Mettre à jour la description, la prochaine action ou les consignes par phase d’un projet existant. « Capture exigée » (requireReviewImage) se règle seulement par une personne.',inputSchema:{projectId:id,expectedRevision:revision, changes:z.strictObject({name:title.optional(),description:details.min(1).optional(),nextAction:details.optional(),links:details.optional(),phaseInstructions:phaseInstructions.optional()})}},({projectId,changes,expectedRevision})=>call('PATCH','/'+projectId,{...changes,expectedRevision}));
const epicData=z.strictObject({name:title,goal:details.optional(),criteria:details.optional(),priority:z.enum(priorities).optional(),stage:z.enum(epicStages).optional().describe('backlog : US gardée pour plus tard, pas encore engagée ; active (défaut) : US engagée.')});
server.registerTool('create_epic',{description:'Créer un epic (US) pour un projet. stage=backlog pour une US seulement au backlog.',inputSchema:{projectId:id,epic:epicData}},({projectId,epic})=>call('POST','/'+projectId+'/epics',epic));
server.registerTool('update_epic',{description:'Modifier l’objectif, les critères, la priorité ou l’état (backlog/active) d’un epic. Passer en backlog est refusé tant qu’un ticket engagé n’est pas terminé.',inputSchema:{projectId:id,epicId:id,expectedRevision:revision,changes:epicData.partial()}},({projectId,epicId,changes,expectedRevision})=>call('PATCH','/'+projectId+'/epics/'+epicId,{...changes,expectedRevision}));
const taskData=z.strictObject({
  name:title,epicId:id.nullable().optional(),description:details.optional(),criteria:details.optional(),evidence:details.optional(),
  nextAction:details.optional(),priority:z.enum(priorities).optional(),status:z.enum(stages).optional().describe('backlog : idée gardée au backlog, pas encore prise en ticket. todo par défaut, sauf dans un epic au backlog.'),
  assignee:short.optional(),version:short.optional(),blocked:z.boolean().optional(),needsDecision:z.boolean().optional(),
  phaseInstructions:phaseInstructions.optional().describe('Consignes propres à ce ticket, ajoutées à celles du projet. Seules les phases envoyées changent ; un texte vide retire la consigne.'),
});
server.registerTool('create_task',{description:'Ajouter une tâche, avec ou sans epic. Utiliser status=backlog pour une idée pas encore prise en ticket. La réponse contient guidance, la consigne de sa phase. '+followGuidance,inputSchema:{projectId:id,task:taskData}},({projectId,task})=>call('POST','/'+projectId+'/tasks',task));
server.registerTool('read_task',{description:'Lire un ticket, son épique, ses revues (kind : human ou ai ; selfReview : auto-revue), ses images, ses liens (dependsOn : tickets dont il dépend ; blocks : tickets qu’il débloque ; waitingOn : prérequis pas encore terminés) guidance : la consigne effective de sa phase actuelle, createdAt (création) et statusChangedAt (entrée dans sa phase actuelle). '+followGuidance,inputSchema:{projectId:id,taskId:id},annotations:{readOnlyHint:true}},({projectId,taskId})=>call('GET','/'+projectId+'/tasks/'+taskId));
const taskRef=z.string().trim().min(1).max(160).describe('Identifiant ou code du ticket (ex. AT-208), dans le même projet.');
server.registerTool('link_tasks',{description:'Indiquer qu’un ticket dépend d’un autre du même projet : il reste « en attente » et ne peut pas passer à Terminé tant que le prérequis n’est pas terminé. Les boucles sont refusées.',inputSchema:{projectId:id,taskId:taskRef,dependsOn:taskRef},annotations:{idempotentHint:true}},({projectId,taskId,dependsOn})=>call('POST','/'+projectId+'/tasks/'+encodeURIComponent(taskId)+'/dependencies',{dependsOn}));
server.registerTool('unlink_tasks',{description:'Retirer le lien de dépendance entre un ticket et son prérequis.',inputSchema:{projectId:id,taskId:taskRef,dependsOn:taskRef},annotations:{destructiveHint:true,idempotentHint:true}},({projectId,taskId,dependsOn})=>call('DELETE','/'+projectId+'/tasks/'+encodeURIComponent(taskId)+'/dependencies/'+encodeURIComponent(dependsOn)));
server.registerTool('trash_task',{description:'Mettre un ticket à la corbeille (AT-542) : il disparaît du tableau, du backlog, des listes et des comptes rendus, et ne bloque plus les tickets qui en dépendent. Il garde son statut, son épique et sa place pour une restauration (restore_task). Indique une raison. Une IA ne peut pas supprimer définitivement un ticket : seule une personne le fait, depuis la corbeille.',inputSchema:{projectId:id,taskId:taskRef,reason:z.string().trim().max(2000).optional().describe('Pourquoi le ticket part à la corbeille (doublon, créé par erreur…).')},annotations:{idempotentHint:true}},({projectId,taskId,reason})=>call('POST','/'+projectId+'/tasks/'+encodeURIComponent(taskId)+'/trash',reason?{reason}:{}));
server.registerTool('restore_task',{description:'Sortir un ticket de la corbeille : il revient avec son statut, son épique et sa place d’origine. Les tickets à la corbeille sont listés dans trash de read_project.',inputSchema:{projectId:id,taskId:taskRef},annotations:{idempotentHint:true}},({projectId,taskId})=>call('POST','/'+projectId+'/tasks/'+encodeURIComponent(taskId)+'/restore'));
server.registerTool('read_task_history',{description:'Consulter les modifications d’une tâche, leurs auteurs et leur date.',inputSchema:{projectId:id,taskId:id,page:z.number().int().min(0).max(1000).optional()},annotations:{readOnlyHint:true}},({projectId,taskId,page})=>call('GET','/'+projectId+'/tasks/'+taskId+'/history?page='+(page??0)));
server.registerTool('update_task',{description:'Actualiser une tâche, sa prochaine action, son statut, ses consignes et les preuves. La réponse contient guidance, la consigne de la phase où se trouve le ticket après la modification. '+followGuidance+' Pour la revue IA, utiliser record_ai_review ; une revue humaine ne peut pas être ajoutée par un assistant. Mettre le lien de la PR d’un dépôt lié dans la preuve d’un ticket En cours le passe automatiquement En revue IA (autoStatus dans la réponse). Une IA ne passe à Terminé que depuis En revue IA.',inputSchema:{projectId:id,taskId:id,expectedRevision:revision,changes:taskData.partial()}},({projectId,taskId,changes,expectedRevision})=>call('PATCH','/'+projectId+'/tasks/'+taskId,{...changes,expectedRevision}));
server.registerTool('record_memory',{description:'Consigner une décision, un constat ou un blocage avec sa source.',inputSchema:{projectId:id,kind:z.enum(['decision','finding','blocker']),title,notes:details.min(1),source:details.optional()}},({projectId,...entry})=>{const actor=resolveActor();return call('POST','/'+projectId+'/memory',{...entry,author:actor||'Assistant MCP'},actor);});
server.registerTool('update_memory',{description:'Corriger une note en conservant sa version précédente.',inputSchema:{projectId:id,memoryId:id,expectedRevision:z.number().int().positive(),changes:z.strictObject({kind:z.enum(['decision','finding','blocker']).optional(),title:title.optional(),notes:details.min(1).optional(),source:details.optional()})}},({projectId,memoryId,expectedRevision,changes})=>call('PATCH','/'+projectId+'/memory/'+memoryId,{...changes,expectedRevision}));
async function sendImage(target:string,image:Buffer,name:string){
  try{
    const actorName=resolveActor();
    const response=await fetch(new URL('/api/projects/'+target+'/attachments?name='+encodeURIComponent(name),origin),{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(30_000),body:new Uint8Array(image),
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/octet-stream',...(actorName?{'X-Atrium-Assistant-Name':encodeURIComponent(actorName)}:{})},
    });
    const data=await response.json().catch(()=>({message:'Réponse API illisible.'}));
    return {ok:response.ok,data};
  }catch{
    return {ok:false,data:{message:'API Atrium indisponible.'}};
  }
}
const imageSource={
  path:z.string().min(1).max(4096).optional().describe('Chemin absolu du fichier image sur la machine du client MCP.'),
  dataBase64:z.string().max(7_200_000).optional().describe('Contenu de l’image en base64, si aucun fichier local.'),
  name:z.string().trim().min(1).max(120).optional().describe('Nom affiché, par défaut le nom du fichier.'),
};
/** Reads one image from a local path or base64; only real images ever leave this machine. */
function loadImage({path,dataBase64,name}:{path?:string;dataBase64?:string;name?:string}):{image:Buffer;name:string}|{error:string}{
  if(!!path===!!dataBase64)return {error:'Indique soit path, soit dataBase64.'};
  let image:Buffer;
  try{
    if(path){
      const stat=statSync(path);
      if(!stat.isFile()||stat.size>5*1024*1024)return {error:'Fichier introuvable ou plus lourd que 5 Mo.'};
      image=readFileSync(path);
    }else image=Buffer.from(dataBase64!,'base64');
  }catch{
    return {error:'Fichier illisible.'};
  }
  if(!sniffImage(image))return {error:'Ce fichier n’est pas une image PNG, JPEG, WebP ou GIF.'};
  return {image,name:name??(path?basename(path):'image')};
}
const textResult=(isError:boolean,data:unknown)=>({isError,content:[{type:'text' as const,text:JSON.stringify(data,null,2)}]});
server.registerTool('add_task_image',{description:'Joindre une image (PNG, JPEG, WebP ou GIF, 5 Mo max, 10 par ticket) à un ticket. Donner soit le chemin d’un fichier local, soit son contenu en base64. Pour une capture de revue IA, préférer record_ai_review. Impossible sur une revue humaine.',inputSchema:{
  projectId:id,taskId:id,...imageSource,
}},async ({projectId,taskId,...source})=>{
  const loaded=loadImage(source);
  if('error' in loaded)return textResult(true,{message:loaded.error});
  const sent=await sendImage(projectId+'/tasks/'+taskId,loaded.image,loaded.name);
  return textResult(!sent.ok,sent.data);
});
server.registerTool('record_ai_review',{description:'Consigner ta revue IA d’un ticket (distincte de la revue humaine) : verdict, version relue (commit), notes et captures. À utiliser pendant la phase « En revue IA » au lieu d’écrire la revue dans la preuve. Une IA ne termine un ticket, quelle que soit sa phase, qu’avec une revue IA approuvée de la version actuelle ; « changes » renvoie le ticket En cours. Si tu as réalisé ce ticket, la revue est marquée « Auto-revue ».',inputSchema:{
  projectId:id,taskId:taskRef,verdict:z.enum(['approved','changes']).describe('approved : conforme aux critères ; changes : corrections demandées.'),
  version:z.string().trim().min(1).max(250).describe('Version relue, par exemple le commit.'),notes:details.optional().describe('Ce qui a été vérifié, critère par critère, et ce qui reste à corriger.'),
  images:z.array(z.strictObject(imageSource)).max(10).optional().describe('Captures de la revue (PNG, JPEG, WebP ou GIF, 5 Mo max chacune).'),
}},async ({projectId,taskId,images,...review})=>{
  const loaded=(images??[]).map(loadImage);
  const invalid=loaded.findIndex(l=>'error' in l);
  if(invalid>=0)return textResult(true,{message:'Image '+(invalid+1)+' : '+(loaded[invalid] as {error:string}).error+' Aucune revue consignée.'});
  const saved=await call('POST','/'+projectId+'/tasks/'+encodeURIComponent(taskId)+'/reviews',review);
  if(saved.isError)return saved;
  const result=JSON.parse(saved.content[0].text),failures:string[]=[],attached:unknown[]=[];
  for(const l of loaded as {image:Buffer;name:string}[]){
    const sent=await sendImage(projectId+'/reviews/'+result.id,l.image,l.name);
    if(sent.ok)attached.push(sent.data);else failures.push(l.name+' : '+((sent.data as {message?:string}).message??'refusée'));
  }
  return textResult(failures.length>0,{...result,attachments:attached,...(failures.length?{message:'Revue consignée, mais certaines images n’ont pas été jointes. '+failures.join(' · ')}:{})});
});
server.registerTool('read_image',{description:'Voir une image jointe à un ticket ou à une revue (humaine ou IA). Les identifiants sont dans attachments de read_project.',inputSchema:{projectId:id,attachmentId:id},annotations:{readOnlyHint:true}},async ({projectId,attachmentId})=>{
  try{
    const actorName=resolveActor();
    const response=await fetch(new URL('/api/projects/'+projectId+'/attachments/'+attachmentId,origin),{
      redirect:'error',signal:AbortSignal.timeout(30_000),
      headers:{Authorization:'Bearer '+key,...(actorName?{'X-Atrium-Assistant-Name':encodeURIComponent(actorName)}:{})},
    });
    if(!response.ok){
      const data=await response.json().catch(()=>({message:'Réponse API illisible.'}));
      return {isError:true,content:[{type:'text' as const,text:JSON.stringify(data,null,2)}]};
    }
    const mimeType=response.headers.get('content-type')?.split(';')[0]??'image/png';
    return {content:[{type:'image' as const,data:Buffer.from(await response.arrayBuffer()).toString('base64'),mimeType}]};
  }catch{
    return {isError:true,content:[{type:'text' as const,text:'API Atrium indisponible.'}]};
  }
});
server.registerTool('delete_task_image',{description:'Retirer une image jointe à un ticket ou à ta propre revue IA (jamais celles d’une revue humaine).',inputSchema:{projectId:id,attachmentId:id}},({projectId,attachmentId})=>call('DELETE','/'+projectId+'/attachments/'+attachmentId));
server.registerTool('read_memory_history',{description:'Consulter les versions précédentes et les auteurs des corrections.',inputSchema:{projectId:id,memoryId:id,page:z.number().int().min(0).max(1000).optional()},annotations:{readOnlyHint:true}},({projectId,memoryId,page})=>call('GET','/'+projectId+'/memory/'+memoryId+'/history?page='+(page??0)));
}
if(intake){
  server.registerTool('create_draft',{description:'Déposer un brouillon privé dans Atrium. Le titre est facultatif. Aucun projet ni dépôt Git n’est créé.',inputSchema:{
    title:z.string().max(draftTitleLimit).optional(),notes:z.string().max(draftNotesLimit).optional(),
  }},body=>callApi(intake,'POST','/drafts',body));
  server.registerTool('append_draft',{description:'Ajouter le texte exact à un brouillon créé par cette clé. Inclure les sauts de ligne souhaités. Jamais de lecture, modification des notes existantes ou conversion.',inputSchema:{
    draftId:id,expectedRevision:z.number().int().min(1),text:z.string().min(1).max(draftNotesLimit),
  }},({draftId,...body})=>callApi(intake,'POST','/drafts/'+draftId+'/append',body));
}
void server.connect(new StdioServerTransport()).catch((error:unknown)=>{console.error(error);process.exitCode=1;});

