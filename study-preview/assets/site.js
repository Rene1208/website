(() => {
  const canvas = document.querySelector('#paths');
  if (canvas) {
    let mode='all';
    function draw() {
      const ctx=canvas.getContext('2d'), box=canvas.getBoundingClientRect();
      const w=box.width,h=box.height,ratio=Math.min(window.devicePixelRatio||1,2);
      canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio); ctx.scale(ratio,ratio);
      const left=31,right=w-30,top=17,bottom=h-20,ww=right-left,hh=bottom-top;
      ctx.lineWidth=.65;ctx.strokeStyle='rgba(209,228,203,.16)';
      for(let i=0;i<=10;i++){const x=left+ww*i/10;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();}
      for(let i=0;i<=5;i++){const y=top+hh*i/5;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();}
      ctx.fillStyle='#9cb8a6'; ctx.font='9px ui-monospace,monospace';
      for(let i=0;i<=5;i++)ctx.fillText(String(i*2).padStart(2,'0'),left+ww*i/5-6,bottom+14);
      const xy=(u,v)=>{const rise=Math.sin(Math.PI*u)**1.15;
        const crest=Math.exp(-((u-(.50+.26*v))**2)/(.028+.06*v));
        const fall=Math.exp(-((u-.89)**2)/.014);
        const y=.64+.06*Math.sin(u*5.6+v*1.2)+rise*(.28*v-.12)-crest*(.13+.51*(1-v))+fall*(.05+.04*v)+(.16*v-.08)*(u**1.6);
        return [left+ww*u,top+y*hh];};
      const count=65;
      for(let i=count-1;i>=0;i--){const v=i/(count-1),selected=i===12;
        ctx.beginPath();for(let s=0;s<=170;s++){const [x,y]=xy(s/170,v);if(s===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}
        const rgb=[Math.round(225-142*v),Math.round(243-65*v),Math.round(151+9*v)];
        ctx.strokeStyle=mode==='one'?(selected?'#edffa3':'rgba(157,205,174,.13)'):'rgba('+rgb.join(',')+','+(.87-.22*v)+')';
        ctx.lineWidth=mode==='one'&&selected?2.5:1.12;ctx.stroke();}
      const [x,y]=xy(.61,12/64);ctx.fillStyle='#f1ffad';ctx.beginPath();ctx.arc(x,y,3.1,0,Math.PI*2);ctx.fill();
    }
    new ResizeObserver(draw).observe(canvas);
    document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>{mode=b.dataset.view;document.querySelectorAll('[data-view]').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));});draw();}));
  }
  const kind=document.querySelector('[name=kind]'), partner=document.querySelector('#partner-field');
  if(kind&&partner){const show=()=>{partner.hidden=kind.value!=='joint';partner.querySelector('input').required=!partner.hidden;};kind.addEventListener('change',show);show();}
  document.querySelectorAll('[data-copy]').forEach(btn=>btn.addEventListener('click',async()=>{const el=document.getElementById(btn.dataset.copy);try{await navigator.clipboard.writeText(el.value);btn.textContent='Copied';}catch{el.select();}}));
})();
