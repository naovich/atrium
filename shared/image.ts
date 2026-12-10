import type { AttachmentType } from './model';

/** Detect the real image format from its first bytes, so a renamed file or an SVG is refused. */
export function sniffImage(data:Uint8Array):AttachmentType|null{
  if(data.length>=8&&[0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a].every((b,i)=>data[i]===b))return 'image/png';
  if(data.length>=3&&data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)return 'image/jpeg';
  if(data.length>=12&&ascii(data,0,4)==='RIFF'&&ascii(data,8,12)==='WEBP')return 'image/webp';
  if(data.length>=6&&['GIF87a','GIF89a'].includes(ascii(data,0,6)))return 'image/gif';
  return null;
}
const ascii=(data:Uint8Array,from:number,to:number)=>String.fromCharCode(...data.subarray(from,to));
