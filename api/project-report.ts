import { waitingOn, type Memory, type ProjectRef, type Task, type TaskDependency } from '../shared/model';
import type { ProjectReport } from '../shared/report';
import { projectPath } from '../shared/navigation';

type StoredTask = Omit<Task,'createdAt'|'statusChangedAt'|'trashedAt'> & {createdAt:Date;statusChangedAt:Date;trashedAt:Date|null};
type StoredMemory = Omit<Memory,'createdAt'> & {createdAt:Date};
type ReportInput = {
  project: {id:string;name:string;description:string;nextAction:string;archived:boolean};
  parent:ProjectRef|null;children:ProjectRef[];dependencies:ProjectRef[];
  tasks:StoredTask[];memory:StoredMemory[];taskDependencies:Pick<TaskDependency,'taskId'|'dependsOnId'>[];
};
export function makeProjectReport(
  {project,tasks,memory,parent,children,dependencies,taskDependencies}:ReportInput,
  activity?:{taskId:string;kind:string;createdAt:Date;actorName:string},
  correction?:{memoryId:string;createdAt:Date;editor:string},
):ProjectReport{
  const path=projectPath(project.id,'backlog');
  const brief=(t:StoredTask)=>({id:t.id,code:t.code,title:t.name,proof:t.evidence,nextAction:t.nextAction,href:path+'#task-'+t.id});
  const asNote=(m:StoredMemory)=>({id:m.id,title:m.title,source:m.source,kind:m.kind,href:projectPath(project.id,'memory')+'#note-'+m.id});
  const task=activity&&tasks.find(t=>t.id===activity.taskId);
  const recentTask=task??tasks.at(-1),recentNote=(correction&&memory.find(m=>m.id===correction.memoryId))??memory[0];
  const noteDate=correction?.createdAt??recentNote?.createdAt;
  // A new note can be more recent than a correction to a different note.
  const note=memory[0]&&recentNote&&noteDate&&memory[0].createdAt>noteDate?memory[0]:recentNote;
  const noteTime=note&&correction?.memoryId===note.id?correction.createdAt:note?.createdAt;
  const taskTime=activity?.createdAt??recentTask?.createdAt;
  const lastActivity=note&&noteTime&&(!taskTime||noteTime>=taskTime)?
    {title:note.title,href:asNote(note).href,at:noteTime.toISOString(),actor:correction?.memoryId===note.id?correction.editor:note.author,kind:'note' as const}:
    recentTask&&taskTime?{title:recentTask.name,href:brief(recentTask).href,at:taskTime.toISOString(),actor:activity?.actorName??null,kind:'task' as const}:null;
  const ordered=[...tasks].reverse();
  // AT-213: a ticket waiting on an unfinished prerequisite is not « à venir » yet.
  const waitsFor=(t:StoredTask)=>waitingOn(t,tasks,taskDependencies).map(p=>p.code);
  return {
    id:project.id,project:project.name,description:project.description,nextAction:project.nextAction,parent,children,dependencies,lastActivity,
    completed:ordered.filter(t=>t.status==='done').map(brief),
    blocked:ordered.filter(t=>t.status!=='done'&&t.status!=='backlog'&&t.blocked).map(brief),
    needsDecision:ordered.filter(t=>t.status!=='done'&&t.needsDecision).map(brief),
    inProgress:ordered.filter(t=>t.status==='doing'||t.status==='ai_review').map(brief),
    waiting:ordered.filter(t=>t.status!=='done'&&t.status!=='backlog'&&waitsFor(t).length).map(t=>({...brief(t),waitingOn:waitsFor(t)})),
    upcoming:tasks.filter(t=>t.status!=='done'&&t.status!=='backlog'&&!t.blocked&&!t.needsDecision&&!waitsFor(t).length&&(t.nextAction||t.status==='todo'))
      .sort((a,b)=>({high:0,normal:1,low:2})[a.priority]-({high:0,normal:1,low:2})[b.priority]).map(brief),
    decisions:memory.filter(m=>m.kind==='decision').map(asNote),
    notes:memory.slice(0,5).map(asNote),
  };
}
