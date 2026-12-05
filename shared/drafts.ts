export const draftTitleLimit=160;
export const draftNotesLimit=120_000;
export const draftEpicLimit=20;
export const draftTaskLimit=50;

export type DraftSummary={id:string;title:string;revision:number;projectId:string|null;projectName:string|null;
  createdAt:string;updatedAt:string;convertedAt:string|null};
export type ProjectDraft=DraftSummary&{notes:string};
export type DraftConversion={expectedRevision:number;name:string;description:string;
  epics?:{name:string;tasks?:string[]}[];tasks?:string[]};
