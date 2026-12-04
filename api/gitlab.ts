import { BadGatewayException, Logger } from '@nestjs/common';
import { z } from 'zod';
import { repositoryOrigins, repositoryWebUrl } from '../shared/evidence';
import type { EvidenceObservation, EvidenceSource } from './evidence-source';

const pathSegment=/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
export const gitLabRepoName=z.string().trim().min(3).max(240).refine(name=>{
  const parts=name.split('/');
  return parts.length>=2&&parts.every(part=>pathSegment.test(part));
});
const date=(v:unknown)=>{const d=new Date(typeof v==='string'?v:'');return Number.isNaN(d.getTime())?null:d;};
const label=(v:unknown,fallback:string)=>typeof v==='string'?v.split(/\r?\n/,1)[0].trim().slice(0,240)||fallback:fallback;
const ref=(v:unknown)=>typeof v==='string'?v.slice(0,240)||null:null;
const record=z.record(z.string(),z.unknown());
const id=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0?v:null;
function items(list:unknown,toEvent:(record:Record<string,unknown>)=>EvidenceObservation|null){
  if(!Array.isArray(list))throw new Error('Invalid collection');
  return list.slice(0,10).flatMap(item=>{
    const parsed=record.safeParse(item);
    const event=parsed.success?toEvent(parsed.data):null;
    return event?[event]:[];
  });
}

function commit(c:Record<string,unknown>,base:string,branch:string):EvidenceObservation|null{
  const sha=typeof c.id==='string'&&/^[a-f0-9]{40,64}$/i.test(c.id)?c.id:null;
  const when=date(c.committed_date??c.created_at);
  if(!sha||!when)return null;
  return {sourceKey:'commit:'+sha,kind:'commit',title:label(c.title??c.message,'Commit '+sha.slice(0,7)),
    link:base+'/-/commit/'+sha,status:'pushed',ref:branch,occurredAt:when};
}
function pull(m:Record<string,unknown>,base:string):EvidenceObservation|null{
  const iid=id(m.iid),when=date(m.updated_at??m.created_at);
  if(!iid||!when)return null;
  const status=m.state==='merged'?'merged':m.state==='closed'||m.state==='locked'?'closed'
    : m.state==='opened'?(m.draft===true||m.work_in_progress===true?'draft':'open'):null;
  if(!status)return null;
  return {sourceKey:'pull:'+iid,kind:'pull_request',title:'!'+iid+' '+label(m.title,'Merge request'),
    link:base+'/-/merge_requests/'+iid,status,ref:ref(m.target_branch),occurredAt:when};
}
function run(p:Record<string,unknown>,base:string):EvidenceObservation|null{
  const number=id(p.id),when=date(p.updated_at??p.created_at);
  if(!number||!when)return null;
  let status:string;
  switch(p.status){
    case 'success': status='success';break;
    case 'failed': status='failure';break;
    case 'canceled': status='cancelled';break;
    case 'running': status='in_progress';break;
    case 'manual': status='action_required';break;
    case 'skipped': status='skipped';break;
    case 'created': case 'waiting_for_resource': case 'preparing': case 'waiting_for_callback':
    case 'pending': case 'scheduled':status='queued';break;
    case 'canceling':status='in_progress';break;
    default:status='unknown';
  }
  return {sourceKey:'pipeline:'+number,kind:'ci',title:label(p.name,'Pipeline #'+number),
    link:base+'/-/pipelines/'+number,status,ref:ref(p.ref),occurredAt:when};
}

const projectMeta=z.object({visibility:z.enum(['public','internal','private'])});
const inaccessible=Symbol('optional feature unavailable');
type AuxiliaryFeed='merge_requests'|'pipelines';
type Diagnostic={event:'gitlab_partial_sync';feed:AuxiliaryFeed;category:'http'|'timeout'|'transport'|'invalid_response';status?:number};
const logger=new Logger('GitLabEvidence');
export function gitLabEvidence(token?:string,fetcher:typeof fetch=fetch,warn:(event:Diagnostic)=>void=event=>logger.warn(event)):EvidenceSource {
  const headers:Record<string,string>={Accept:'application/json','User-Agent':'Atrium'};
  if(token)headers['PRIVATE-TOKEN']=token;
  return {async read(scope){
    const name=gitLabRepoName.parse(scope.name);
    const api=repositoryOrigins.gitlab+'/api/v4/projects/'+encodeURIComponent(name);
    const site=repositoryWebUrl('gitlab',name);
    async function request(path:string,params:Record<string,string>={},optional?:AuxiliaryFeed){
      const url=new URL(api+path);
      for(const [key,value] of Object.entries(params))url.searchParams.set(key,value);
      const signal=AbortSignal.timeout(7000);
      let response:Response;
      try{
        response=await fetcher(url,{method:'GET',headers,signal,redirect:'error'});
      }catch(error){
        if(!optional)throw error;
        warn({event:'gitlab_partial_sync',feed:optional,category:signal.aborted||error instanceof Error&&error.name==='TimeoutError'?'timeout':'transport'});
        return inaccessible;
      }
      if(!response.ok){
        if(!optional)throw new Error('HTTP '+response.status);
        warn({event:'gitlab_partial_sync',feed:optional,category:'http',status:response.status});
        return inaccessible;
      }
      try{
        const data:unknown=await response.json();
        if(optional&&!Array.isArray(data))throw new Error('Invalid collection');
        return data;
      }catch(error){
        if(!optional)throw error;
        warn({event:'gitlab_partial_sync',feed:optional,category:'invalid_response'});
        return inaccessible;
      }
    }
    try{
      const meta=projectMeta.parse(await request(''));
      const [commits,pulls,pipelines]=await Promise.all([
        request('/repository/commits',{per_page:'10',ref_name:scope.branch}),
        request('/merge_requests',{per_page:'10',scope:'all',state:'all',order_by:'updated_at',sort:'desc'},'merge_requests'),
        request('/pipelines',{per_page:'10',order_by:'updated_at',sort:'desc'},'pipelines'),
      ]);
      const unavailable:('merge_requests'|'pipelines')[]=[];
      if(pulls===inaccessible)unavailable.push('merge_requests');
      if(pipelines===inaccessible)unavailable.push('pipelines');
      return {private:meta.visibility!=='public',events:[
        ...items(commits,c=>commit(c,site,scope.branch)),
        ...(pulls===inaccessible?[]:items(pulls,m=>pull(m,site))),
        ...(pipelines===inaccessible?[]:items(pipelines,p=>run(p,site))),
      ],...(unavailable.length?{unavailable}:{})};
    }catch{
      throw new BadGatewayException('Lecture GitLab impossible. Vérifie le chemin du projet, la branche et les droits en lecture.');
    }
  }};
}
