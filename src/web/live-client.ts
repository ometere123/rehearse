export const LIVE_JS = `document.addEventListener('DOMContentLoaded',()=>{
  const root=document.querySelector('[data-public-live]');if(!root)return;
  const buttons=Array.from(root.querySelectorAll('[data-live-scenario]'));
  const caps=root.querySelector('[data-live-caps]');const reason=root.querySelector('[data-live-reason]');
  const progress=root.querySelector('[data-live-progress]');const result=root.querySelector('[data-live-result]');let busy=false;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function refresh(){try{const response=await fetch('/api/judge/live');const data=await response.json();
    if(caps){const runs=Number(data.runsUsedToday);const runLimit=Number(data.runsLimitToday);const spend=Number(data.spendTodayUsd);const spendLimit=Number(data.spendDailyCapUsd);
      caps.textContent=runs+' of '+runLimit+' runs used today · $'+spend.toFixed(4)+' of $'+spendLimit.toFixed(2)+' · at most $0.01 a run';
      if(typeof data.reason==='string'&&data.reason.toLowerCase().includes('cap'))caps.textContent+=' · '+data.reason}
    const unavailable=!data.available||data.busy||busy;const repairNote=root.querySelector('[data-live-repair]');if(repairNote)repairNote.hidden=data.repairReady!==false;
    for(const button of buttons)button.disabled=unavailable||(button.dataset.liveScenario==='S1'&&!data.repairReady);
    if(reason){reason.textContent=data.reason||(data.busy||busy?'A live run is already in progress. Try again in a minute.':'');reason.hidden=!reason.textContent}
  }catch{for(const button of buttons)button.disabled=true;if(reason){reason.textContent='Live availability could not be confirmed.';reason.hidden=false}}}
  const names={validate:'Backup check',planner:'Planner',plan_gate:'Plan check',recovery:'Recovery agent',restore:'Restore',start_service:'Start service',order_flow:'Test order',verify:'Business checks',reporter_facts:'Facts for report',reporter:'Reporter',finalize:'Finish',apply_recipe:'Apply recipe',diagnose:'Diagnose',diagnoser:'Diagnoser',repair_brief:'Repair brief',repair:'Repair',replay:'Replay',quality:'Quality gate'};
  const agents=new Set(['planner','recovery','diagnoser','repair_brief','reporter']);
  const order=['validate','planner','plan_gate','recovery','restore','apply_recipe','start_service','order_flow','verify','diagnose','diagnoser','repair_brief','repair','replay','quality','reporter_facts','reporter','finalize'];
  function makeStep(step,data){
    const item=document.createElement('li');item.className='live-step';
    let status=step.status||'pending';
    const killed=(data.phases||[]).some(phase=>phase.includes('Killed (SIGKILL)'));
    if(killed&&step.process===1&&status==='started')status='interrupted';
    const safeStatus=['started','finished','failed','blocked','retrying','interrupted'].includes(status)?status:'pending';
    item.classList.add('live-step-'+safeStatus);
    const dot=document.createElement('span');dot.className='live-step-dot';dot.setAttribute('aria-hidden','true');item.append(dot);
    const label=document.createElement('span');label.textContent=names[step.node]||String(step.node).replace(/[._-]+/g,' ');
    if(agents.has(step.node)){const chip=document.createElement('span');chip.className='live-agent';chip.textContent='agent';label.append(' ',chip)}
    if(status==='interrupted')label.append(' · interrupted');else if(status==='finished')label.append(' · completed');else if(status!=='started')label.append(' · '+status);
    item.append(label);const time=document.createElement('span');time.className='live-step-time';time.textContent=(Number(step.ms)/1000).toFixed(1)+' s';item.append(time);return item;
  }
  function renderSteps(data){
    if(!progress)return;progress.replaceChildren();
    const steps=(data.workflow||[]).filter(step=>step.node!=='input'&&step.node!=='output');
    if(data.scenario==='S3'){
      const columns=document.createElement('div');columns.className='live-timelines';
      for(const process of [1,2]){
        const group=document.createElement('section');group.className='live-process';const heading=document.createElement('h3');heading.textContent='Process '+process;group.append(heading);
        const list=document.createElement('ol');list.className='live-steps';
        const processSteps=steps.filter(step=>step.process===process).sort((a,b)=>order.indexOf(a.node)-order.indexOf(b.node));
        for(const step of processSteps)list.append(makeStep(step,data));
        if(process===1&&(data.phases||[]).some(phase=>phase.includes('Killed (SIGKILL)'))){const killed=document.createElement('li');killed.className='live-event live-event-killed';killed.textContent='Killed with SIGKILL, right after the restore';list.append(killed)}
        if(process===2){const resumed=(data.phases||[]).find(phase=>phase.includes('resumed from checkpoint'));if(resumed){const marker=document.createElement('li');marker.className='live-event live-event-resumed';marker.textContent='Resumed from checkpoint '+(resumed.match(/checkpoint (\\d+)/i)?.[1]||'unknown');list.prepend(marker)}}
        group.append(list);columns.append(group)
      }
      progress.append(columns);return;
    }
    const list=document.createElement('ol');list.className='live-steps';
    for(const step of steps.sort((a,b)=>order.indexOf(a.node)-order.indexOf(b.node)))list.append(makeStep(step,data));
    progress.append(list);
  }
  function figure(parent,value,label){const item=document.createElement('div');item.className='live-figure';const strong=document.createElement('strong');strong.textContent=value;const caption=document.createElement('span');caption.textContent=label;item.append(strong,caption);parent.append(item)}
  function line(parent,text,name){const item=document.createElement('p');if(name)item.className=name;item.textContent=text;parent.append(item)}
  function renderRepair(parent,data){
    const repair=data.repair;const money=value=>'$'+Number(value).toFixed(2);
    if(repair.example){const row=document.createElement('p');row.className='live-price';const before=document.createElement('span');before.textContent='Backup '+money(repair.example.backupUsd);
      const wrong=document.createElement('strong');wrong.textContent='After the migration '+money(repair.example.restoredUsd);row.append(before,' → ',wrong);parent.append(row)}
    if(repair.changedFiles.length){line(parent,'Tirion changed '+repair.changedFiles.join(', ')+' and nothing else, for $'+Number(repair.costUsd||0).toFixed(4)+'.');
      const diff=document.createElement('pre');diff.className='live-diff';for(const text of repair.diff.split('\\n').filter(entry=>/^[+-](?![+-])/.test(entry)&&entry.length>1)){const code=document.createElement('code');code.className=text[0]==='+'?'live-added':'live-removed';code.textContent=text;diff.append(code)}parent.append(diff)}
    if(repair.replay)line(parent,'Replay on three databases: '+repair.replay.passed+' of '+repair.replay.total+' checks passed.');
    if(repair.gate)line(parent,'SonarQube gate on this exact file: '+repair.gate+'.');
    if(repair.needsApproval)line(parent,'Not applied. A human still has to approve it.','live-approval');
  }
  function renderSummary(id,data){
    if(!result)return;const summary=document.createElement('section');summary.className='live-result';
    const state=['passed','blocked','failed','unknown'].includes(data.state)?data.state:'unknown';
    summary.classList.add('live-result-'+(state==='unknown'?'failed':state));
    const word=document.createElement('strong');word.className='live-result-word';word.textContent=data.verdict==='passed_with_candidate'?'repaired, waiting for you':state;summary.append(word);
    if(data.scenario==='S2'&&state==='blocked'){const refused=document.createElement('p');refused.textContent='Refused. No agent and no restore ran.';summary.append(refused)}
    const operations=data.operations||{};const restore=Number(operations.restore_snapshot?.count||0);const orderCount=Number(operations.order_flow?.count||0);
    if(data.scenario==='S3'&&restore===1&&orderCount===1){const exact=document.createElement('p');exact.textContent='1 restore · 1 order · nothing done twice';summary.append(exact)}
    if(data.repair)renderRepair(summary,data);
    const checks=data.checks||{};const figures=document.createElement('div');figures.className='live-figures';
    figure(figures,Number(checks.passed||0)+' of '+Number(checks.total||0),data.repair?'checks passed before the repair':'checks passed');figure(figures,String(Number(data.agentCalls||0)),'agent calls');
    figure(figures,'$'+Number(data.costUsd||0).toFixed(6),'cost');const elapsed=(data.workflow||[]).reduce((total,step)=>total+Number(step.ms||0),0);
    figure(figures,(elapsed/1000).toFixed(1)+' s','working time');summary.append(figures);
    if(data.reporterNote){const note=document.createElement('p');note.className='live-reporter-note';const label=document.createElement('strong');label.textContent='Reporter agent wrote';note.append(label,document.createTextNode(': '+data.reporterNote.replaceAll('**','')));summary.append(note)}
    const link=document.createElement('a');link.href='/runs/'+encodeURIComponent(id);link.textContent='Open run';summary.append(link);result.replaceChildren(summary);
  }
  async function poll(id,limit){const started=Date.now();let received=false;
    while(Date.now()-started<limit){let response;
      try{response=await fetch('/api/judge/live/'+encodeURIComponent(id),{signal:AbortSignal.timeout(Math.max(1,limit-(Date.now()-started)))});}
      catch(error){if(Date.now()-started>=limit)break;throw error}
      if(response.ok){const data=await response.json();received=true;renderSteps(data);
        if(['passed','failed','blocked','unknown'].includes(data.state)){renderSummary(id,data);return}}
      if(!received&&progress)progress.textContent='Starting the run… '+Math.round((Date.now()-started)/1000)+' s. The free server can need about 30 seconds.';
      await wait(1000);
    }
    if(progress)progress.textContent='Stopped watching after '+limit/60000+' minutes.';
  }
  for(const button of buttons){button.addEventListener('click',async()=>{
    if(busy)return;busy=true;for(const item of buttons)item.disabled=true;
    if(progress)progress.textContent='Starting the run…';if(result)result.textContent='';if(reason)reason.hidden=true;
    try{const response=await fetch('/api/judge/live',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:button.dataset.liveScenario})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Live request failed');await poll(data.runId,button.dataset.liveScenario==='S1'?780000:360000);
    }catch(error){if(reason){reason.textContent=error instanceof Error?error.message:'Live request failed';reason.hidden=false}}
    finally{busy=false;await refresh()}
  })}
  void refresh();window.setInterval(()=>{if(!busy)void refresh()},5000);
});`;
