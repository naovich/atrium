import { and, eq, isNull, sql } from 'drizzle-orm';
import { automationActor } from '../shared/model';
import { titleNamesCode } from '../shared/git-proof';
import { alerts, gitEvents, tasks, taskAudit } from './schema';
import type { Alerts } from './alerts';
import type { AlertTransaction } from './targeted-watch';

type Task=typeof tasks.$inferSelect;
type GitEvent=typeof gitEvents.$inferSelect;

/** AT-265: only a ticket in progress, neither blocked nor waiting for a decision, moves by itself. */
export const canAutoReview=(task:Pick<Task,'status'|'blocked'|'needsDecision'>)=>task.status==='doing'&&!task.blocked&&!task.needsDecision;

/**
 * AT-265: Atrium moves a finished ticket to En revue IA by itself, under its own name, with the reason in the history.
 * The pull request link is added to the evidence when it is not there yet.
 */
export async function autoMoveToAiReview(tx:AlertTransaction,watch:Alerts,current:Task,reason:string,link?:string){
  const evidence=link&&!current.evidence.includes(link)?(current.evidence.trim()?current.evidence.trimEnd()+'\n':'')+link:undefined;
  const [moved]=await tx.update(tasks).set({status:'ai_review',statusChangedAt:sql`clock_timestamp()`,...(evidence!==undefined?{evidence}:{})})
    .where(and(eq(tasks.id,current.id),eq(tasks.status,'doing'))).returning();
  if(!moved)return null;
  await tx.insert(taskAudit).values({taskId:moved.id,kind:'updated',actorName:automationActor,source:'automation',changes:{
    status:{before:current.status,after:moved.status},
    ...(evidence!==undefined?{evidence:{before:current.evidence,after:moved.evidence}}:{}),
    autoReason:{before:null,after:reason},
  }});
  await watch.recordTask(tx,moved,current);
  return moved;
}

const prLabel=(event:Pick<GitEvent,'link'>)=>event.link.includes('/-/merge_requests/')?'MR':'PR';

/**
 * AT-265: a pull request event that has just changed state acts on the tickets it names (code in its title or link in their evidence).
 * Open (not draft) or merged: tickets in progress move to En revue IA. Closed without merge: an alert only.
 */
export async function autoReviewFromPullRequest(tx:AlertTransaction,watch:Alerts,projectId:string,event:GitEvent,previousStatus:string|undefined){
  if(event.kind!=='pull_request'||previousStatus===event.status)return 0;
  if(!['open','merged','closed'].includes(event.status))return 0;
  const candidates=await tx.select().from(tasks).where(and(eq(tasks.projectId,projectId),isNull(tasks.trashedAt),
    event.status==='closed'?sql`${tasks.status} in ('doing','ai_review')`:eq(tasks.status,'doing'))).for('update');
  const named=candidates.filter(task=>titleNamesCode(event.title,task.code)||task.evidence.includes(event.link));
  let moved=0;
  for(const task of named){
    if(event.status==='closed'){
      await tx.insert(alerts).values({projectId,eventKey:'auto-review:'+event.id+':'+task.id+':closed',kind:'task',
        title:(task.code+' · '+prLabel(event)+' fermée sans fusion : '+event.title).slice(0,350)}).onConflictDoNothing();
      continue;
    }
    if(!canAutoReview(task))continue;
    const reason=prLabel(event)+' '+(event.status==='merged'?'fusionnée':'ouverte')+' : '+event.title;
    if(await autoMoveToAiReview(tx,watch,task,reason.slice(0,240),event.link))moved++;
  }
  return moved;
}
