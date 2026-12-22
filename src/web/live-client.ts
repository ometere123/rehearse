export const LIVE_JS = `document.addEventListener('DOMContentLoaded',()=>{
  const root=document.querySelector('[data-public-live]');if(!root)return;
  const buttons=Array.from(root.querySelectorAll('[data-live-scenario]'));
  const caps=root.querySelector('[data-live-caps]');const reason=root.querySelector('[data-live-reason]');
  const progress=root.querySelector('[data-live-progress]');const result=root.querySelector('[data-live-result]');let busy=false;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function refresh(){try{const response=await fetch('/api/judge/live');const data=await response.json();
    if(caps)caps.textContent='Caps: $0.01 per run; 25 runs and $0.05 per UTC day; $0.25 lifetime. Today: '+data.runsUsedToday+'/25 runs, $'+Number(data.spendTodayUsd||0).toFixed(4)+'/$0.05.';
    const unavailable=!data.available||data.busy||busy;for(const button of buttons)button.disabled=unavailable;
    if(reason){reason.textContent=data.reason||(data.busy||busy?'A live run is already in progress. Try again in a minute.':'');reason.hidden=!reason.textContent}
  }catch{for(const button of buttons)button.disabled=true;if(reason){reason.textContent='Live availability could not be confirmed.';reason.hidden=false}}}
  function addItem(parent,text){const item=document.createElement('li');item.textContent=text;parent.append(item)}
  function stepLabel(step){const node=step.node.replace(/[._-]+/g,' ');return node.charAt(0).toUpperCase()+node.slice(1)+' · '+(step.status==='finished'?'completed':step.status)+' · '+(Number(step.ms)/1000).toFixed(1)+' s'}
  function renderSteps(data){
    if(!progress)return;progress.replaceChildren();
    for(const phase of data.phases||[])addItem(progress,phase);
    if(data.scenario==='S3'){
      for(const process of [1,2]){const group=document.createElement('li');const heading=document.createElement('strong');heading.textContent=process===1?'Process 1 (killed)':'Process 2 (resumed)';group.append(heading);
        const steps=document.createElement('ul');for(const step of data.workflow||[]){if(step.process===process)addItem(steps,stepLabel(step))}
        group.append(steps);progress.append(group)}
      const operations=data.operations||{};
      addItem(progress,'Committed restore count: '+Number(operations.restore_snapshot?.count||0));
      addItem(progress,'Committed order count: '+Number(operations.order_flow?.count||0));
      return;
    }
    for(const step of data.workflow||[])addItem(progress,stepLabel(step));
  }
  function renderSummary(id,data){
    if(!result)return;const summary=document.createElement('section');summary.setAttribute('aria-label','Live run summary');
    const heading=document.createElement('strong');heading.textContent='Run summary';summary.append(heading);
    const checks=data.checks||{};const resultText='Result: '+data.state+(data.scenario==='S2'&&data.state==='blocked'?' (backup refused)':'');
    const values=[resultText,'Checks passed: '+Number(checks.passed||0)+'/'+Number(checks.total||0),'Agent calls: '+Number(data.agentCalls||0),'Cost: $'+Number(data.costUsd||0).toFixed(6)];
    if(data.reporterNote)values.push('Reporter note: '+data.reporterNote);
    for(const value of values){const line=document.createElement('p');line.textContent=value;summary.append(line)}
    const link=document.createElement('a');link.href='/runs/'+encodeURIComponent(id);link.textContent='Open run '+id;summary.append(link);result.replaceChildren(summary);
  }
  async function poll(id){const started=Date.now();let received=false;
    while(Date.now()-started<360000){let response;
      try{response=await fetch('/api/judge/live/'+encodeURIComponent(id),{signal:AbortSignal.timeout(Math.max(1,360000-(Date.now()-started)))});}
      catch(error){if(Date.now()-started>=360000)break;throw error}
      if(response.ok){const data=await response.json();received=true;renderSteps(data);
        if(['passed','failed','blocked','unknown'].includes(data.state)){renderSummary(id,data);return}}
      if(!received&&progress)progress.textContent='Starting the run…';
      await wait(1000);
    }
    if(progress)progress.textContent='Stopped polling after 6 minutes.';
  }
  for(const button of buttons){button.addEventListener('click',async()=>{
    if(busy)return;busy=true;for(const item of buttons)item.disabled=true;
    if(progress)progress.textContent='Starting the run…';if(result)result.textContent='';if(reason)reason.hidden=true;
    try{const response=await fetch('/api/judge/live',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:button.dataset.liveScenario})});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Live request failed');await poll(data.runId);
    }catch(error){if(reason){reason.textContent=error instanceof Error?error.message:'Live request failed';reason.hidden=false}}
    finally{busy=false;await refresh()}
  })}
  void refresh();window.setInterval(()=>{if(!busy)void refresh()},5000);
});`;
