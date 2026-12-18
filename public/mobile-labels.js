// Keep every label in two ordered rails; leader lines retain its desk association.
export function layoutMobileLabels(items,width,height){
 const top=112,bottom=Math.max(top+32,height-70),labelWidth=82,gap=5;
 const rails=[[],[]];
 const sorted=items.slice().sort((a,b)=>a.x-b.x||a.id.localeCompare(b.id));
 sorted.forEach((a,i)=>rails[i<Math.ceil(sorted.length/2)?0:1].push(a));
 return rails.flatMap((rail,side)=>{
  rail.sort((a,b)=>a.y-b.y||a.id.localeCompare(b.id));
  let cursor=top;
  const positions=rail.map(a=>{let h=a.height||30;let y=Math.max(cursor,Math.min(bottom-h,a.y-h/2));cursor=y+h+gap;return {...a,left:side?width-labelWidth-5:5,top:y,width:labelWidth,height:h,side}});
  let edge=bottom;
  for(let i=positions.length-1;i>=0;i--){let a=positions[i];a.top=Math.min(a.top,edge-a.height);edge=a.top-gap}
  return positions;
 });
}
