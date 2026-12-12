import type { Task } from './model';

/**
 * AT-266: find a ticket of the open project by its code or a few words.
 * Everything runs in the browser on the tickets already loaded, without accents or case.
 * A whole word of the title ranks above part of a title word, which ranks above the other fields.
 */
export type SearchableTask = Pick<Task,'id'|'code'|'name'> & Partial<Pick<Task,'description'|'criteria'|'nextAction'|'evidence'|'assignee'>>;
export interface TaskQuery { text:string; words:string[]; compact:string }

export const searchWeights = {
  code: 10_000,
  titleWord: 100,
  titlePrefix: 60,
  titlePart: 40,
  otherWord: 15,
  otherPart: 5,
  allInTitle: 50,
  titlePhrase: 30,
} as const;

/** Lower case, without accents (« Événement » → « evenement »). */
export const normalizeSearch=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
/** Words of a text: letters and digits only, so « l'export » gives « l » and « export ». */
export const searchWords=(value:string)=>normalizeSearch(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** A query starts at 2 characters, or 1 when it holds a digit (« 7 » can be a ticket number). */
export function parseTaskQuery(value:string):TaskQuery|null{
  const text=value.trim(), words=searchWords(text);
  if(!words.length)return null;
  const compact=words.join('');
  if(compact.length<2&&!/\p{N}/u.test(compact))return null;
  return {text,words,compact};
}

/** « AT-264 », « at264 », « AT 264 » or « 264 » name the ticket AT-264; « US12 » or « E7-US12 » name E7-US12. */
export function codeMatches(code:string,query:TaskQuery){
  const parts=searchWords(code);
  for(let i=0;i<parts.length;i++)if(parts.slice(i).join('')===query.compact)return true;
  return false;
}

function wordScore(word:string,title:string[],others:string[]){
  if(title.includes(word))return searchWeights.titleWord;
  if(title.some(t=>t.startsWith(word)))return searchWeights.titlePrefix;
  if(title.some(t=>t.includes(word)))return searchWeights.titlePart;
  if(others.some(t=>t.startsWith(word)))return searchWeights.otherWord;
  if(others.some(t=>t.includes(word)))return searchWeights.otherPart;
  return 0;
}

// Words of each loaded ticket, computed once: a new workspace load brings new objects, so edits are never stale.
const indexed=new WeakMap<SearchableTask,{title:string[];others:string[];key:string}>();
function wordsOf(task:SearchableTask){
  const fields=[task.description,task.criteria,task.nextAction,task.evidence,task.assignee];
  const key=task.name+'\u0000'+fields.join('\u0000');
  let entry=indexed.get(task);
  if(!entry||entry.key!==key){
    entry={title:[...new Set(searchWords(task.name))],others:[...new Set(fields.flatMap(v=>v?searchWords(v):[]))],key};
    indexed.set(task,entry);
  }
  return entry;
}

/** 0 means the ticket does not match. Every word must be found somewhere, unless the query is the ticket's code. */
export function scoreTask(task:SearchableTask,query:TaskQuery){
  const {title,others}=wordsOf(task);
  const code=codeMatches(task.code,query)?searchWeights.code:0;
  let total=0, inTitle=true;
  for(const word of query.words){
    const score=wordScore(word,title,others);
    if(!score)return code;
    if(score<searchWeights.titlePart)inTitle=false;
    total+=score;
  }
  if(inTitle)total+=searchWeights.allInTitle;
  if(query.words.length>1&&(' '+searchWords(task.name).join(' ')+' ').includes(' '+query.words.join(' ')))total+=searchWeights.titlePhrase;
  return code+total;
}

/** Scores of the matching tickets, by id. */
export function searchTasks(tasks:readonly SearchableTask[],query:TaskQuery){
  const scores=new Map<string,number>();
  for(const task of tasks){const score=scoreTask(task,query);if(score>0)scores.set(task.id,score);}
  return scores;
}

/** Keeps only the matching tickets, best first; equal scores keep the order they came in. */
export function rankTasks<T extends Pick<Task,'id'>>(tasks:readonly T[],scores:ReadonlyMap<string,number>){
  return tasks.filter(t=>scores.has(t.id)).map((t,i)=>({t,i,s:scores.get(t.id)!})).sort((a,b)=>b.s-a.s||a.i-b.i).map(x=>x.t);
}

/** Where the query's words appear in a text, as [start, end) ranges of the original string, merged and sorted. */
export function highlightRanges(text:string,query:TaskQuery|null):[number,number][]{
  if(!query)return [];
  let normalized='';
  const origin:number[]=[];
  for(let i=0;i<text.length;){
    const char=String.fromCodePoint(text.codePointAt(i)!);
    const plain=normalizeSearch(char);
    for(let k=0;k<plain.length;k++)origin.push(i);
    normalized+=plain;
    i+=char.length;
  }
  origin.push(text.length);
  const ranges:[number,number][]=[];
  for(const word of new Set(query.words)){
    for(let at=normalized.indexOf(word);at>=0;at=normalized.indexOf(word,at+1)){
      const last=origin[at+word.length-1]!, end=last+String.fromCodePoint(text.codePointAt(last)!).length;
      ranges.push([origin[at]!,end]);
    }
  }
  ranges.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const merged:[number,number][]=[];
  for(const r of ranges){const prev=merged[merged.length-1];if(prev&&r[0]<=prev[1])prev[1]=Math.max(prev[1],r[1]);else merged.push([...r]);}
  return merged;
}
