import { ConflictException, HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const revisionInput=z.string().regex(/^[a-f0-9]{64}$/);
export function withRevision<T extends object>(row:T){
  // Sort top-level keys so a SELECT and a RETURNING row have the same token.
  const snapshot=JSON.stringify(Object.entries(row).sort(([a],[b])=>a<b?-1:a>b?1:0));
  return {...row,revision:createHash('sha256').update(snapshot).digest('hex')};
}
export function checkRevision(row:object,expected:string|undefined,required:boolean){
  if(required&&!expected)throw new HttpException('Recharge la fiche avant de la modifier : la révision est obligatoire.',428);
  if(expected&&expected!==withRevision(row).revision)
    throw new ConflictException('Cette fiche a été modifiée entre-temps. Copie tes changements avant de fermer, puis recharge la fiche pour reprendre.');
}
