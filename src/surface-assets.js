import { decodeSurfaceTemplate } from './surface-data.js';

/** All defaults are embedded by esbuild, so file:// needs no network fetch. */
export function createSurfaceAssetStore(bundle){
  const cache=new Map();
  const bytes=name=>{
    if(!bundle.files[name])throw Error('未找到内置表面资源：'+name);
    return Uint8Array.from(atob(bundle.files[name]),value=>value.charCodeAt(0));
  };
  return {manifest:bundle.manifest,bytes,
    file(name){return new File([bytes(name)],name,{type:'application/octet-stream'});},
    template(id){
      if(cache.has(id))return cache.get(id);
      const metadata=bundle.manifest.templates.find(item=>item.id===id);
      if(!metadata)throw Error('请选择有效的标准表面模板。');
      const hemispheres=Object.fromEntries(Object.entries(metadata.hemispheres).map(([side,item])=>[side,decodeSurfaceTemplate(bytes(item.file))]));
      const template={...metadata,hemispheres};cache.set(id,template);return template;
    }
  };
}
