import { regionLabelData, voxelToWorld, worldToVoxel } from './volume.js';

function hexToRgb(hex) {
  const clean = String(hex || '#3b6cf6').replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) || 59,
    parseInt(clean.slice(2, 4), 16) || 108,
    parseInt(clean.slice(4, 6), 16) || 246
  ];
}

// World RAS planes with nearest-neighbour sampling: label IDs are never interpolated.
export class SliceViews {
  constructor(root, { onSelect, colorFor, getTone = () => 'light', getAccent = () => '#3b6cf6' }) {
    this.onSelect=onSelect; this.colorFor=colorFor; this.getTone=getTone; this.getAccent=getAccent; this.world=[0,0,0]; this.selected=null; this.selectedIds=new Set();
    this.planes=[
      {name:'轴向',nameEn:'Axial',axis:2,u:0,v:1,h:['L','R'],vLabel:['A','P']},
      {name:'冠状',axis:1,nameEn:'Coronal',u:0,v:2,h:['L','R'],vLabel:['S','I']},
      {name:'矢状',axis:0,nameEn:'Sagittal',u:1,v:2,h:['P','A'],vLabel:['S','I']}
    ];
    this.planes.forEach(p=>{
      const el=document.createElement('section');el.className='slice';
      el.innerHTML=`<header><h3>${p.name}</h3><output>—</output></header><div class="slice-image"><canvas aria-label="${p.name}切片，单击选中脑区"></canvas><span class="orient top">${p.vLabel[0]}</span><span class="orient bottom">${p.vLabel[1]}</span><span class="orient left">${p.h[0]}</span><span class="orient right">${p.h[1]}</span></div><input type="range" aria-label="${p.name}切片位置">`;
      root.append(el);p.el=el;p.canvas=el.querySelector('canvas');p.slider=el.querySelector('input');
      p.slider.addEventListener('input',()=>{this.world[p.axis]=+p.slider.value;this.render();});
      p.canvas.addEventListener('click',e=>{
        if(!this.volume)return;
        const r=p.canvas.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
        const point=[...this.world];point[p.u]=this.min[p.u]+x*(this.max[p.u]-this.min[p.u]);point[p.v]=this.max[p.v]-y*(this.max[p.v]-this.min[p.v]);
        this.world=point;this.onSelect(this.sample(point)||null,point,{additive:Boolean(e.shiftKey||e.ctrlKey||e.metaKey)});this.render();
      });
      p.canvas.addEventListener('wheel',e=>{if(!this.volume)return;e.preventDefault();this.world[p.axis]=Math.max(this.min[p.axis],Math.min(this.max[p.axis],this.world[p.axis]+Math.sign(e.deltaY)*Math.min(...this.volume.spacing)));this.render();},{passive:false});
    });
  }
  setLanguage(lang = 'zh'){
    const en = lang === 'en';
    this.planes.forEach(p=>{
      const label = en ? p.nameEn : p.name;
      const h3 = p.el?.querySelector('h3');
      if (h3) h3.textContent = label;
      if (p.canvas) p.canvas.setAttribute('aria-label', en ? `${label} slice, click to select region` : `${label}切片，单击选中脑区`);
      if (p.slider) p.slider.setAttribute('aria-label', en ? `${label} slice position` : `${label}切片位置`);
    });
  }
  setVolume(volume){
    this.volume=volume;this.selected=null;this.selectedIds.clear();this.min=[Infinity,Infinity,Infinity];this.max=[-Infinity,-Infinity,-Infinity];
    for(const x of [-.5,volume.dims[0]-.5])for(const y of [-.5,volume.dims[1]-.5])for(const z of [-.5,volume.dims[2]-.5])voxelToWorld(volume,[x,y,z]).forEach((v,i)=>{this.min[i]=Math.min(this.min[i],v);this.max[i]=Math.max(this.max[i],v);});
    this.world=this.min.map((v,i)=>(v+this.max[i])/2);
    this.planes.forEach(p=>{p.slider.min=this.min[p.axis];p.slider.max=this.max[p.axis];p.slider.step=Math.min(...volume.spacing);});this.render();
  }
  sample(world, preferred){
    const [x,y,z]=worldToVoxel(this.volume,world).map(Math.round),[nx,ny,nz]=this.volume.dims;
    if(x<0||y<0||z<0||x>=nx||y>=ny||z>=nz)return 0;
    const index=x+nx*(y+ny*z);
    return preferred&&regionLabelData(this.volume,preferred)[index]===preferred?preferred:this.volume.data[index];
  }
  select(id,point,extraIds=null){
    this.selected=id;
    this.selectedIds=new Set();
    if(id!==null&&id!==undefined)this.selectedIds.add(Number(id));
    if(extraIds){for(const item of extraIds){const n=Number(item);if(Number.isFinite(n))this.selectedIds.add(n);}}
    if(point)this.world=point.map((x,i)=>Math.max(this.min[i],Math.min(this.max[i],x)));
    this.render();
  }
  render(){
    if(!this.volume)return;
    const dark = this.getTone() === 'dark';
    const bgRgb = dark ? [34, 40, 48] : [238, 241, 245];
    const accentRgb = hexToRgb(this.getAccent());
    this.planes.forEach(p=>{
      const ru=this.max[p.u]-this.min[p.u],rv=this.max[p.v]-this.min[p.v];
      const w=Math.max(1,Math.round(220*ru/Math.max(ru,rv))),h=Math.max(1,Math.round(220*rv/Math.max(ru,rv)));
      const c=p.canvas;c.width=w;c.height=h;c.style.aspectRatio=`${w}/${h}`;
      const ctx=c.getContext('2d'),img=ctx.createImageData(w,h),point=[...this.world],palette=new Map();
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        point[p.u]=this.min[p.u]+(x+.5)/w*ru;point[p.v]=this.max[p.v]-(y+.5)/h*rv;
        const id=this.sample(point,this.selected);let rgb=bgRgb;
        if(id!==0){
          if(this.selectedIds.size>0&&this.selectedIds.has(id)){
            rgb=accentRgb;
          }else{
            if(!palette.has(id)){
              const raw=hexToRgb(this.colorFor(id));
              // Airy mineral tint on light canvas; crisp legible tint on dark canvas.
              palette.set(id, dark
                ? raw.map(n=>Math.min(255,Math.round(n*0.76+42)))
                : raw.map(n=>Math.min(255,Math.round(n*0.64+80))));
            }
            rgb=palette.get(id);
            if(this.selectedIds.size>0){
              // Keep unselected brain context bright and clear instead of crushing to black.
              rgb=dark
                ? rgb.map(n=>Math.round(n*0.36+46))
                : rgb.map(n=>Math.round(n*0.34+144));
            }
          }
        }
        img.data.set([...rgb,255],(x+y*w)*4);
      }
      ctx.putImageData(img,0,0);const cx=(this.world[p.u]-this.min[p.u])/ru*w,cy=(this.max[p.v]-this.world[p.v])/rv*h;
      ctx.strokeStyle=dark?'rgba(255,255,255,0.45)':'rgba(26,36,48,0.34)';ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(cx,0);ctx.lineTo(cx,h);ctx.moveTo(0,cy);ctx.lineTo(w,cy);ctx.stroke();
      p.slider.value=this.world[p.axis];p.el.querySelector('output').textContent=`${['x','y','z'][p.axis]} ${this.world[p.axis].toFixed(1)} mm`;
    });
  }
}
