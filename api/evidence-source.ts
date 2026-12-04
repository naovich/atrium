import type { EvidenceEvent } from '../shared/evidence';

export type EvidenceObservation=EvidenceEvent<Date>&{sourceKey:string};
export type EvidenceScope={name:string;branch:string};
export type EvidenceSnapshot={
  private:boolean;
  events:EvidenceObservation[];
  unavailable?:('merge_requests'|'pipelines')[];
};
/** A read-only adapter for one configured source; persistence and deduplication are shared. */
export type EvidenceSource={read(scope:EvidenceScope):Promise<EvidenceSnapshot>};
