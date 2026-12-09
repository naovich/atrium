import {test,expect} from '@playwright/test';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// Le pont MCP résout le nom d’assistant par requête : ATRIUM_MCP_NAME fixe, sinon
// le contenu de ATRIUM_MCP_NAME_FILE (relu quand le fichier change). Avec la clé
// propriétaire de test, l’auteur enregistré est celui du corps (api/projects.ts:442),
// ce qui rend le nom résolu observable via l’API.
const owner='atrium-pilot-test-key-not-production';
const projectId='7bdf375d-58c5-476b-ae95-7c4c117cd4bb';

async function bridge(env:Record<string,string>){
  const {Client}=await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport}=await import('@modelcontextprotocol/sdk/client/stdio.js');
  const client=new Client({name:'atrium-name-test',version:'1.0'});
  await client.connect(new StdioClientTransport({
    command:process.execPath,args:['dist/api/mcp/main.js'],
    env:{ATRIUM_MCP_TOKEN:owner,ATRIUM_API_ORIGIN:'http://127.0.0.1:'+(process.env.ATRIUM_TEST_API_PORT??'3000'),...env},
  }));
  return client;
}

async function memoryAuthors(request:any,title:string){
  const res=await request.get('/api/projects/'+projectId,{headers:{Authorization:'Bearer '+owner}});
  expect(res.status()).toBe(200);
  const data=await res.json();
  return (data.memory as Array<{title:string;author:string}>).filter(m=>m.title===title).map(m=>m.author);
}

test('nom d’assistant lu dans ATRIUM_MCP_NAME_FILE, cache invalidé à la réécriture',async ({request})=>{
  const dir=mkdtempSync(join(tmpdir(),'atrium-name-'));
  const file=join(dir,'model.txt');
  writeFileSync(file,'Premier Nom\n');
  const client=await bridge({ATRIUM_MCP_NAME_FILE:file});
  try{
    const recorded=await client.callTool({name:'record_memory',arguments:{projectId,kind:'finding',title:'Nom dynamique',notes:'Écrit depuis un pont configuré par fichier.'}});
    expect(recorded.isError).toBeFalsy();
    expect(await memoryAuthors(request,'Nom dynamique')).toEqual(['premier-nom']);
    // Réécriture avec une taille différente : le cache (date + taille) doit suivre.
    writeFileSync(file,'Deuxieme Nom Plus Long\n');
    const updated=await client.callTool({name:'record_memory',arguments:{projectId,kind:'finding',title:'Nom mis à jour',notes:'Après réécriture du fichier.'}});
    expect(updated.isError).toBeFalsy();
    expect(await memoryAuthors(request,'Nom mis à jour')).toEqual(['deuxieme-nom-plus-long']);
  } finally { await client.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('ATRIUM_MCP_NAME fixe prime sur le fichier',async ({request})=>{
  const dir=mkdtempSync(join(tmpdir(),'atrium-name-'));
  const file=join(dir,'model.txt');
  writeFileSync(file,'Nom Du Fichier\n');
  const client=await bridge({ATRIUM_MCP_NAME_FILE:file,ATRIUM_MCP_NAME:'Override Nom'});
  try{
    const recorded=await client.callTool({name:'record_memory',arguments:{projectId,kind:'finding',title:'Nom fixe',notes:'Le nom fixe passe devant le fichier.'}});
    expect(recorded.isError).toBeFalsy();
    expect(await memoryAuthors(request,'Nom fixe')).toEqual(['override-nom']);
  } finally { await client.close(); rmSync(dir,{recursive:true,force:true}); }
});

test('sans nom configuré, l’auteur par défaut est Assistant MCP',async ({request})=>{
  const client=await bridge({ATRIUM_MCP_NAME:'',ATRIUM_MCP_NAME_FILE:''});
  try{
    const recorded=await client.callTool({name:'record_memory',arguments:{projectId,kind:'finding',title:'Nom par défaut',notes:'Aucune source de nom configurée.'}});
    expect(recorded.isError).toBeFalsy();
    expect(await memoryAuthors(request,'Nom par défaut')).toEqual(['Assistant MCP']);
  } finally { await client.close(); }
});