const assert=require('node:assert/strict');
const {test}=require('node:test');
const {parseTaskQuery,codeMatches,scoreTask,searchTasks,rankTasks,highlightRanges,searchWords}=require('../dist/api/shared/task-search.js');

const t=(id,code,name,extra={})=>({id,code,name,...extra});
const ids=(tasks,q)=>{const query=parseTaskQuery(q);return rankTasks(tasks,searchTasks(tasks,query)).map(x=>x.id);};

test('queries start at 2 characters, or 1 digit',()=>{
  assert.equal(parseTaskQuery(''),null);
  assert.equal(parseTaskQuery('  a '),null);
  assert.equal(parseTaskQuery('—'),null);
  assert.deepEqual(parseTaskQuery('7')?.words,['7']);
  assert.deepEqual(parseTaskQuery(' Événement  d’export ')?.words,['evenement','d','export']);
  assert.deepEqual(searchWords("l'export"),['l','export']);
});

test('codes match with or without dash, case or prefix',()=>{
  for(const q of ['AT-264','at264','AT 264','264','at-264'])assert.ok(codeMatches('AT-264',parseTaskQuery(q)),q);
  for(const q of ['26','AT-2640','AT-26','2'])assert.ok(!codeMatches('AT-264',parseTaskQuery(q)),q);
  for(const q of ['E7-US12','us12','e7 us12'])assert.ok(codeMatches('E7-US12',parseTaskQuery(q)),q);
  assert.ok(!codeMatches('E7-US12',parseTaskQuery('12')));
});

test('the exact code comes first even when its title has none of the words',()=>{
  const tasks=[t('a','AT-12','Trier les tickets 264 fois'),t('b','AT-264','Trier les phases'),t('c','AT-9','Autre')];
  assert.deepEqual(ids(tasks,'AT-264'),['b']);
  assert.deepEqual(ids(tasks,'264'),['b','a']);
});

test('every word must be found somewhere',()=>{
  const tasks=[t('a','AT-1','Exporter le projet'),t('b','AT-2','Exporter',{description:'en HTML'}),t('c','AT-3','Importer en HTML')];
  assert.deepEqual(ids(tasks,'export html'),['b']);
});

test('whole title word > title prefix > part of a title word > other fields',()=>{
  const tasks=[
    t('desc','AT-1','Corriger le tri',{description:'Le menu ne s’ouvre pas'}),
    t('part','AT-2','Gérer les sousmenus'),
    t('prefix','AT-3','Menus déroulants'),
    t('whole','AT-4','Afficher le menu contextuel'),
    t('none','AT-5','Rien à voir'),
  ];
  assert.deepEqual(ids(tasks,'menu'),['whole','prefix','part','desc']);
});

test('accents and case are ignored, in the query and in the ticket',()=>{
  const tasks=[t('a','AT-1','Événement GitHub reçu'),t('b','AT-2','Autre',{criteria:'Le déploiement ÉCHOUE'})];
  assert.deepEqual(ids(tasks,'evenement'),['a']);
  assert.deepEqual(ids(tasks,'RECU'),['a']);
  assert.deepEqual(ids(tasks,'echoue deploiement'),['b']);
});

test('all words in the title and the exact phrase rank higher',()=>{
  const tasks=[
    t('split','AT-1','Revue de code',{description:'IA'}),
    t('scattered','AT-2','IA : faire la revue'),
    t('phrase','AT-3','Passer en revue IA'),
  ];
  assert.deepEqual(ids(tasks,'revue ia'),['phrase','scattered','split']);
});

test('an edited ticket is searched with its new text',()=>{
  const task=t('a','AT-1','Ancien titre');
  assert.ok(scoreTask(task,parseTaskQuery('ancien'))>0);
  task.name='Nouveau titre';
  assert.equal(scoreTask(task,parseTaskQuery('ancien')),0);
  assert.ok(scoreTask(task,parseTaskQuery('nouveau'))>0);
});

test('description, criteria, next action, evidence and assignee are searched',()=>{
  const base=t('x','AT-1','Titre');
  for(const field of ['description','criteria','nextAction','evidence','assignee'])
    assert.ok(scoreTask({...base,[field]:'Valeur Zorglub'},parseTaskQuery('zorglub'))>0,field);
  assert.equal(scoreTask({...base,description:null},parseTaskQuery('zorglub')),0);
});

test('equal scores keep the order they came in',()=>{
  const tasks=[t('c','AT-3','Menu C'),t('a','AT-1','Menu A'),t('b','AT-2','Menu B')];
  assert.deepEqual(ids(tasks,'menu'),['c','a','b']);
});

test('highlights map back to the original text, accents included',()=>{
  assert.deepEqual(highlightRanges('Événement reçu',parseTaskQuery('evene recu')),[[0,5],[10,14]]);
  assert.deepEqual(highlightRanges('menu sous-menu',parseTaskQuery('menu')),[[0,4],[10,14]]);
  assert.deepEqual(highlightRanges('abc',null),[]);
  assert.deepEqual(highlightRanges('aaa',parseTaskQuery('aa')),[[0,3]]);
});

test('500 tickets are searched in well under a frame',()=>{
  const words='projet export tableau revue ticket phase menu déploiement image lien recherche épique'.split(' ');
  const tasks=Array.from({length:500},(_,i)=>t(String(i),'AT-'+i,words[i%12]+' '+words[(i*7)%12]+' numéro '+i,{description:words.join(' ').repeat(20),criteria:'1. '+words.join('\n2. ')}));
  const time=q=>{const query=parseTaskQuery(q),start=process.hrtime.bigint();searchTasks(tasks,query);return Number(process.hrtime.bigint()-start)/1e6;};
  const first=time('ex');
  assert.ok(first<200,`first search ${first} ms`);
  const typing=['exp','expo','export','export r','export revue'].map(time);
  assert.ok(Math.max(...typing)<16,`typing ${typing.join(', ')} ms`);
});
