type Operation='watch_tick'|'watch_poll'|'watch_task_lookup'|'watch_task_poll'|'report_run'|'task_alert';
type Failure='db_unavailable'|'db_concurrency'|'db_schema'|'unexpected';
type Signal={event:'background_operation_failed';operation:Operation;failure:Failure;count:number};

const failures:ReadonlyMap<string,Failure>=new Map([
  ['ECONNREFUSED','db_unavailable'],['ECONNRESET','db_unavailable'],['ETIMEDOUT','db_unavailable'],
  ['CONNECT_TIMEOUT','db_unavailable'],['08006','db_unavailable'],['57P01','db_unavailable'],
  ['40001','db_concurrency'],['40P01','db_concurrency'],['55P03','db_concurrency'],
  ['42P01','db_schema'],['42703','db_schema'],
]);

function classify(error:unknown):Failure {
  // Drizzle wraps driver errors. Never stringify either object or let arbitrary codes through.
  let current=error;
  for(let n=0;n<3;n++){
    if(typeof current!=='object'||current===null)break;
    const candidate=current as {code?:unknown;cause?:unknown};
    if(typeof candidate.code==='string'){
      const known=failures.get(candidate.code);
      if(known)return known;
    }
    current=candidate.cause;
  }
  return 'unexpected';
}

export class BackgroundFailures {
  private states=new Map<Operation,{count:number;lastLog:number}>();
  constructor(private readonly warn:(signal:Signal)=>void,private readonly now=Date.now){}
  report(operation:Operation,error:unknown){
    const failure=classify(error),now=this.now(),previous=this.states.get(operation);
    const count=Math.min((previous?.count??0)+1,999_999);
    if(!previous||now-previous.lastLog>=60_000){
      this.states.set(operation,{count,lastLog:now});
      this.warn({event:'background_operation_failed',operation,failure,count});
    }else{
      this.states.set(operation,{...previous,count});
    }
    return count;
  }
  recover(operation:Operation){this.states.delete(operation);}
}

export const tickBackoff=(interval:number,failures:number)=>interval*2**Math.min(Math.max(failures-1,0),3);
