function median(values){const sorted=values.slice().sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]??255;}
const rgb=values=>`rgb(${values.map(Math.round).join(',')})`;
const rgba=(values,a)=>`rgba(${values.map(Math.round).join(',')},${a})`;
const luma=values=>values[0]*.2126+values[1]*.7152+values[2]*.0722;
const FONT_FAMILY='"Pretendard Variable", Pretendard, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';

export function pixelBox(region,width,height,pad=0){const [x,y,w,h]=region.box;const left=Math.max(0,Math.floor(x/1000*width)-pad),top=Math.max(0,Math.floor(y/1000*height)-pad);return {x:left,y:top,w:Math.min(width-left,Math.ceil(w/1000*width)+pad*2),h:Math.min(height-top,Math.ceil(h/1000*height)+pad*2)};}

export function wrapText(context,text,width){
  const lines=[];
  for(const paragraph of String(text??'').split('\n')){
    const tokens=paragraph.match(/\S+\s*|\s+/g)??[''];
    let line='';
    for(const token of tokens){
      if(!line){
        if(context.measureText(token.trimEnd()).width<=width){line=token;continue;}
      }else if(context.measureText((line+token).trimEnd()).width<=width){
        line+=token;continue;
      }else{
        lines.push(line.trimEnd());
        line='';
        if(context.measureText(token.trimStart().trimEnd()).width<=width){line=token.trimStart();continue;}
      }
      // Break overly long token by grapheme/character
      for(const ch of [...token.trimStart()]){
        if(line&&context.measureText(line+ch).width>width){lines.push(line.trimEnd());line=ch.trimStart();}
        else line+=ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export function fitText(context,text,width,height,initialSize){
  let size=Math.max(7,Math.round(initialSize));let lines=[];
  for(;size>=7;size--){
    context.font=`600 ${size}px ${FONT_FAMILY}`;
    lines=wrapText(context,text,width);
    if(lines.length*size*1.24<=height&&lines.every(line=>context.measureText(line).width<=width+0.5))break;
  }
  return {size:Math.max(7,size),lines};
}

function colorsAt(context,box,width,height){
  const {x,y,w,h}=box;
  const sx=Math.max(0,x-3),sy=Math.max(0,y-3);
  const sw=Math.max(1,Math.min(width-sx,w+6)),sh=Math.max(1,Math.min(height-sy,h+6));
  const sample=context.getImageData(sx,sy,sw,sh);
  const border=[[],[],[]],borderLumas=[],light=[],dark=[];
  for(let yy=0;yy<sample.height;yy++)for(let xx=0;xx<sample.width;xx++){
    const i=(yy*sample.width+xx)*4;const color=[sample.data[i],sample.data[i+1],sample.data[i+2]];
    if(xx<2||yy<2||xx>=sample.width-2||yy>=sample.height-2){
      color.forEach((n,c)=>border[c].push(n));
      borderLumas.push(luma(color));
    }else if((xx+yy)%3===0)(luma(color)>128?light:dark).push(color);
  }
  const background=border.map(median);
  const bgLuma=luma(background);
  const meanLuma=borderLumas.length?borderLumas.reduce((a,b)=>a+b,0)/borderLumas.length:bgLuma;
  const variance=borderLumas.length?borderLumas.reduce((acc,v)=>acc+(v-meanLuma)**2,0)/borderLumas.length:0;
  const complex=Math.sqrt(variance)>28;
  const opposite=bgLuma>128?dark:light;
  const foreground=opposite.length?Array.from({length:3},(_,c)=>median(opposite.map(pixel=>pixel[c]))):(bgLuma>128?[18,22,28]:[248,250,252]);
  return {background:rgb(background),backgroundRgb:background,foreground:rgb(foreground),foregroundRgb:foreground,complex,bgLuma};
}

function drawRoundedRect(ctx,x,y,w,h,r){
  const radius=Math.max(0,Math.min(r,w/2,h/2));
  ctx.beginPath();
  if(typeof ctx.roundRect==='function'){ctx.roundRect(x,y,w,h,radius);}
  else{
    ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);ctx.arcTo(x+w,y+h,x,y+h,radius);
    ctx.arcTo(x,y+h,x,y,radius);ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();
  }
}

export function typesetImage(document,image,regions,{guides=false,selected=-1}={}){
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,canvas.width,canvas.height);
  // Sample from the untouched image so one erased block cannot alter another block's colors.
  const source=document.createElement('canvas');source.width=canvas.width;source.height=canvas.height;const original=source.getContext('2d');original.drawImage(image,0,0,source.width,source.height);
  const padPx=Math.max(2,Math.round(canvas.width/600));
  const colorCache=new Map();
  regions.forEach((region,index)=>{
    if(region.hidden)return;
    const box=pixelBox(region,canvas.width,canvas.height,padPx);
    const colors=colorsAt(original,box,canvas.width,canvas.height);
    colorCache.set(index,colors);
    region.detectedBackground=colors.background;
    region.detectedColor=colors.foreground;
    const radius=Math.min(12,Math.max(4,Math.min(box.w,box.h)*0.16));
    ctx.save();
    drawRoundedRect(ctx,box.x,box.y,box.w,box.h,radius);
    if(region.background==='auto'&&colors.complex){
      ctx.fillStyle=rgba(colors.backgroundRgb,0.88);
    }else{
      ctx.fillStyle=region.background==='auto'?colors.background:region.background;
    }
    ctx.fill();
    ctx.restore();
  });
  regions.forEach((region,index)=>{
    if(region.hidden)return;
    const colors=colorCache.get(index);
    const box=pixelBox(region,canvas.width,canvas.height);
    const padding=Math.min(6,Math.max(2,box.w*.04));
    const initial=region.fontSize||Math.min(box.h*.78,canvas.width*.075);
    const {size,lines}=fitText(ctx,region.translation,Math.max(1,box.w-padding*2),Math.max(1,box.h),initial);
    region.renderedFontSize=size;
    ctx.save();
    ctx.direction=/\p{Script=Arabic}/u.test(region.translation)?'rtl':'ltr';
    ctx.beginPath();ctx.rect(box.x-2,box.y-2,box.w+4,box.h+4);ctx.clip();
    ctx.font=`600 ${size}px ${FONT_FAMILY}`;
    ctx.fillStyle=region.color==='auto'?region.detectedColor:region.color;
    ctx.textBaseline='middle';ctx.textAlign=region.align;
    const x=region.align==='left'?box.x+padding:region.align==='right'?box.x+box.w-padding:box.x+box.w/2;
    const lineHeight=size*1.24,top=box.y+(box.h-lines.length*lineHeight)/2+lineHeight/2;
    if(colors?.complex&&region.background==='auto'){
      ctx.lineJoin='round';
      ctx.lineWidth=Math.max(2,size*0.14);
      ctx.strokeStyle=colors.bgLuma>128?'rgba(255,255,255,0.85)':'rgba(15,23,42,0.85)';
      lines.forEach((line,i)=>ctx.strokeText(line,x,top+i*lineHeight));
    }
    lines.forEach((line,i)=>ctx.fillText(line,x,top+i*lineHeight));
    ctx.restore();
    if(guides){ctx.strokeStyle=index===selected?'#2563eb':'#f59e0b';ctx.lineWidth=Math.max(1.5,canvas.width/650);ctx.strokeRect(box.x,box.y,box.w,box.h);}
  });
  return canvas;
}
