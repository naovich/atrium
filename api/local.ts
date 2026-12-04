export type LocalHeaders = Record<string,string|string[]|undefined>;

export function localOrigin(): URL|null {
  const value=process.env.ATRIUM_LOCAL_ORIGIN;
  if(!value) return null;
  const url=new URL(value);
  if(process.env.ATRIUM_SERVE_WEB!=='true'||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.origin!==value) {
    throw new Error('ATRIUM_LOCAL_ORIGIN doit être une origine IPv4 loopback avec port et une interface intégrée.');
  }
  return url;
}
export function localHost(h:LocalHeaders){
  const origin=localOrigin();
  return origin!==null&&h.host===origin.host&&!h.forwarded&&!h['x-forwarded-host']&&!h['x-forwarded-for']&&!h['x-forwarded-proto'];
}
export function localBrowser(h:LocalHeaders){
  return localHost(h)&&h['x-atrium-local']==='1'
    &&(!h.origin||h.origin===localOrigin()?.origin)
    &&(!h['sec-fetch-site']||h['sec-fetch-site']==='same-origin');
}
