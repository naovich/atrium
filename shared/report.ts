import type { Memory, ProjectRef } from './model';
export type ReportTask={id:string;code:string;title:string;proof:string;nextAction:string;href:string;waitingOn?:string[]};
export type ReportNote={id:string;title:string;source:string;kind:Memory['kind'];href:string};
export type ProjectReport={
  id:string;project:string;description:string;nextAction:string;
  parent:ProjectRef|null;children:ProjectRef[];dependencies:ProjectRef[];
  lastActivity:{title:string;href:string;at:string;actor:string|null;kind:'task'|'note'}|null;
  completed:ReportTask[];blocked:ReportTask[];
  /** AT-213: tickets waiting on an unfinished prerequisite. Missing in reports saved before. */
  waiting?:ReportTask[];needsDecision:ReportTask[];inProgress:ReportTask[];upcoming:ReportTask[];
  decisions:ReportNote[];notes:ReportNote[];
};
