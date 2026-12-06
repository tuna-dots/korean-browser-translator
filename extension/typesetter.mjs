function median(values){const sorted=values.slice().sort((a,b)=>a-b);return sorted[Math.floor(sorted.length/2)]??255;}
const rgb=values=>`rgb(${values.map(Math.round).join(',')})`;
const luma=values=>values[0]*.2126+values[1]*.7152+values[2]*.0722;
const FONT_FAMILY='"NanumSquareRound", "Pretendard Variable", Pretendard, "NanumBarunGothic", "Noto Sans KR", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';
const DISPLAY_FONT_FAMILY='"TmonMonsori Black", "BM JUA", "BM DoHyeon", "NanumSquare Neo Heavy", "Noto Sans KR Black", "HYHeadLine-Medium", "Malgun Gothic", sans-serif';

export function pixelBox(region,width,height,pad=0){
  const [x,y,w,h]=region.box;
  const left=Math.max(0,Math.floor(x/1000*width)-pad),top=Math.max(0,Math.floor(y/1000*height)-pad);
  return {x:left,y:top,w:Math.min(width-left,Math.ceil(w/1000*width)+pad*2),h:Math.min(height-top,Math.ceil(h/1000*height)+pad*2)};
}

function wrapGreedy(context,text,width){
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
      for(const ch of [...token.trimStart()]){
        if(line&&context.measureText(line+ch).width>width){lines.push(line.trimEnd());line=ch.trimStart();}
        else line+=ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function wrapBalancedWords(context,text,width){
  const words=String(text??'').trim().split(/\s+/).filter(Boolean);
  if(words.length<=1||words.length>32)return null;
  const spaceW=context.measureText(' ').width;
  const wordW=words.map(w=>context.measureText(w).width);
  if(wordW.some(w=>w>width+0.5))return null;

  let minLines=1,cur=0;
  for(let i=0;i<words.length;i++){
    const next=cur?cur+spaceW+wordW[i]:wordW[i];
    if(next<=width+0.5){cur=next;}else{minLines++;cur=wordW[i];}
  }
  if(minLines<=1)return [words.join(' ')];

  const totalW=wordW.reduce((a,b)=>a+b,0)+spaceW*(words.length-1);
  const ideal=Math.min(width,totalW/minLines);
  const n=words.length;
  const dp=Array.from({length:minLines+1},()=>new Float64Array(n+1).fill(Infinity));
  const prev=Array.from({length:minLines+1},()=>new Int32Array(n+1).fill(-1));
  dp[0][0]=0;
  for(let k=1;k<=minLines;k++){
    for(let i=k;i<=n;i++){
      let lineW=0;
      for(let j=i-1;j>=k-1;j--){
        lineW=j===i-1?wordW[j]:wordW[j]+spaceW+lineW;
        if(lineW>width+0.5)break;
        if(dp[k-1][j]===Infinity)continue;
        const diff=ideal-lineW;
        const shortPenalty=(i-j===1&&words[j].length<=2)?width*width*0.12:0;
        const cost=dp[k-1][j]+diff*diff+shortPenalty;
        if(cost<dp[k][i]){dp[k][i]=cost;prev[k][i]=j;}
      }
    }
  }
  if(prev[minLines][n]===-1)return null;
  const lines=[];
  let idx=n;
  for(let k=minLines;k>=1;k--){
    const start=prev[k][idx];
    lines.push(words.slice(start,idx).join(' '));
    idx=start;
  }
  return lines.reverse();
}

export function wrapText(context,text,width){
  if(!String(text??'').includes('\n')){
    const balanced=wrapBalancedWords(context,text,width);
    if(balanced)return balanced;
  }
  return wrapGreedy(context,text,width);
}

export function fitText(context,text,width,height,initialSize,weight=700,minSize=8,fontFamily=FONT_FAMILY){
  const floor=Math.max(8,Math.round(minSize));
  const shortWords=String(text??'').trim().split(/\s+/).filter(w=>w.length>0&&w.length<=10);
  let size=Math.max(floor,Math.round(initialSize));
  let lines=[];
  for(;size>=floor;size--){
    context.font=`${weight} ${size}px ${fontFamily}`;
    // Avoid breaking normal Korean words mid-word unless font size is already tiny.
    const wordsFit=size<=Math.max(11,floor)||shortWords.every(w=>context.measureText(w).width<=width+0.5);
    if(!wordsFit)continue;
    lines=wrapText(context,text,width);
    const lh=size*1.22;
    if(lines.length*lh<=height&&lines.every(line=>context.measureText(line).width<=width+0.5))break;
  }
  return {size:Math.max(floor,size),lines};
}

function colorDist(a,b){
  const dr=a[0]-b[0],dg=a[1]-b[1],db=a[2]-b[2];
  return Math.sqrt(dr*dr+dg*dg+db*db);
}

function findDominantColor(pixels){
  if(!pixels.length)return {color:[255,255,255],ratio:1};
  const buckets=new Map();
  let bestKey='',bestCount=0;
  for(const p of pixels){
    const key=`${p[0]>>4},${p[1]>>4},${p[2]>>4}`;
    const c=(buckets.get(key)??0)+1;
    buckets.set(key,c);
    if(c>bestCount){bestCount=c;bestKey=key;}
  }
  const [br,bg,bb]=bestKey.split(',').map(n=>Number(n)*16+8);
  const center=[br,bg,bb];
  const near=pixels.filter(p=>colorDist(p,center)<=36);
  const color=near.length?[0,1,2].map(c=>median(near.map(p=>p[c]))):center;
  const matched=pixels.filter(p=>colorDist(p,color)<=30).length;
  return {color,ratio:matched/pixels.length};
}

function colorsAt(context,box,width,height){
  const {x,y,w,h}=box;
  const sx=Math.max(0,x),sy=Math.max(0,y);
  const sw=Math.max(1,Math.min(width-sx,w)),sh=Math.max(1,Math.min(height-sy,h));
  const sample=context.getImageData(sx,sy,sw,sh);
  // Sample inside an inner ellipse so rectangular box corners outside oval speech bubbles never pollute background color.
  const cx=(sw-1)/2,cy=(sh-1)/2;
  const rx=Math.max(2,sw*0.42),ry=Math.max(2,sh*0.42);
  const bgCandidates=[],light=[],dark=[];
  const stride=sw*sh>40000?2:1;
  for(let yy=0;yy<sh;yy+=stride)for(let xx=0;xx<sw;xx+=stride){
    const dx=(xx-cx)/rx,dy=(yy-cy)/ry;
    if(dx*dx+dy*dy>1.0)continue;
    const i=(yy*sw+xx)*4;const color=[sample.data[i],sample.data[i+1],sample.data[i+2]];
    bgCandidates.push(color);
    (luma(color)>128?light:dark).push(color);
  }
  const dominant=findDominantColor(bgCandidates.length?bgCandidates:[[255,255,255]]);
  const background=dominant.color;
  const bgLuma=luma(background);
  // Inside a solid speech bubble, >=54% of inner-ellipse pixels share one dominant flat tone (rest is lettering strokes).
  const complex=dominant.ratio<0.54;
  const opposite=bgLuma>128?dark:light;
  let foreground=complex
    ?(bgLuma>160?[18,22,28]:[252,253,255])
    :(opposite.length?Array.from({length:3},(_,c)=>median(opposite.map(pixel=>pixel[c]))):(bgLuma>128?[18,22,28]:[250,252,255]));
  // Ensure strong contrast between foreground and background.
  if(Math.abs(luma(foreground)-bgLuma)<85){
    foreground=bgLuma>135?[18,22,28]:[252,253,255];
  }
  return {background:rgb(background),backgroundRgb:background,foreground:rgb(foreground),foregroundRgb:foreground,complex,bgLuma};
}

function detectBubbleInterior(originalCtx,box,bgRgb,canvasW,canvasH){
  // Search a bounded window around the text box for a closed solid-color speech bubble interior.
  const expandX=Math.min(Math.round(canvasW*0.22),Math.max(28,Math.round(box.w*0.85)));
  const expandY=Math.min(Math.round(canvasH*0.18),Math.max(24,Math.round(box.h*0.45)));
  const wx=Math.max(0,box.x-expandX),wy=Math.max(0,box.y-expandY);
  const wx2=Math.min(canvasW,box.x+box.w+expandX),wy2=Math.min(canvasH,box.y+box.h+expandY);
  const ww=wx2-wx,wh=wy2-wy;
  if(ww<8||wh<8||ww*wh>1200000)return null;

  // Downsample large search windows slightly for fast flood-fill while keeping crisp edges.
  const step=ww*wh>250000?2:1;
  const gw=Math.ceil(ww/step),gh=Math.ceil(wh/step);
  const img=originalCtx.getImageData(wx,wy,ww,wh).data;
  const isBg=new Uint8Array(gw*gh);
  const tol=38;
  for(let gy=0;gy<gh;gy++){
    const py=Math.min(wh-1,gy*step);
    for(let gx=0;gx<gw;gx++){
      const px=Math.min(ww-1,gx*step);
      const idx=(py*ww+px)*4;
      const dr=img[idx]-bgRgb[0],dg=img[idx+1]-bgRgb[1],db=img[idx+2]-bgRgb[2];
      if(dr*dr+dg*dg+db*db<=tol*tol)isBg[gy*gw+gx]=1;
    }
  }

  // Seed flood-fill from background pixels strictly inside the inner ellipse of the AI text box
  // so outer box corners sticking past oval bubble outlines never seed outside the bubble.
  const bx1=Math.max(0,Math.floor((box.x-wx)/step));
  const by1=Math.max(0,Math.floor((box.y-wy)/step));
  const bx2=Math.min(gw-1,Math.ceil((box.x+box.w-wx)/step));
  const by2=Math.min(gh-1,Math.ceil((box.y+box.h-wy)/step));
  const ecx=(bx1+bx2)/2,ecy=(by1+by2)/2;
  const erx=Math.max(2,(bx2-bx1)*0.38),ery=Math.max(2,(by2-by1)*0.38);
  const visited=new Uint8Array(gw*gh);
  const queue=new Int32Array(gw*gh);
  let head=0,tail=0;
  for(let gy=by1;gy<=by2;gy++){
    for(let gx=bx1;gx<=bx2;gx++){
      const dx=(gx-ecx)/erx,dy=(gy-ecy)/ery;
      if(dx*dx+dy*dy>1.0)continue;
      const pos=gy*gw+gx;
      if(isBg[pos]&&!visited[pos]){visited[pos]=1;queue[tail++]=pos;}
    }
  }
  if(!tail){
    for(let gy=by1;gy<=by2;gy++){
      for(let gx=bx1;gx<=bx2;gx++){
        const pos=gy*gw+gx;
        if(isBg[pos]&&!visited[pos]){visited[pos]=1;queue[tail++]=pos;}
      }
    }
  }
  if(!tail)return null;

  let internalLeak=0,topLeak=0,botLeak=0,leftLeak=0,rightLeak=0;
  const edgeLeft=wx===0,edgeTop=wy===0,edgeRight=wx2>=canvasW,edgeBot=wy2>=canvasH;
  let minX=gw,maxX=0,minY=gh,maxY=0;
  while(head<tail){
    const pos=queue[head++];
    const gx=pos%gw,gy=(pos-gx)/gw;
    if(gx===0&&!edgeLeft){leftLeak++;internalLeak++;}
    if(gx===gw-1&&!edgeRight){rightLeak++;internalLeak++;}
    if(gy===0&&!edgeTop){topLeak++;internalLeak++;}
    if(gy===gh-1&&!edgeBot){botLeak++;internalLeak++;}
    if(gx<minX)minX=gx;if(gx>maxX)maxX=gx;
    if(gy<minY)minY=gy;if(gy>maxY)maxY=gy;
    if(gx>0){const n=pos-1;if(isBg[n]&&!visited[n]){visited[n]=1;queue[tail++]=n;}}
    if(gx+1<gw){const n=pos+1;if(isBg[n]&&!visited[n]){visited[n]=1;queue[tail++]=n;}}
    if(gy>0){const n=pos-gw;if(isBg[n]&&!visited[n]){visited[n]=1;queue[tail++]=n;}}
    if(gy+1<gh){const n=pos+gw;if(isBg[n]&&!visited[n]){visited[n]=1;queue[tail++]=n;}}
  }

  // Open backgrounds leak across 3+ internal sides; page-edge or margin-open speech bubbles stay bounded on 2+ sides.
  const perimeter=2*(gw+gh);
  const leakedSides=(topLeak>gw*0.24?1:0)+(botLeak>gw*0.24?1:0)+(leftLeak>gh*0.24?1:0)+(rightLeak>gh*0.24?1:0);
  if(leakedSides>=3||internalLeak>perimeter*0.38)return null;

  // Fill interior holes (the original Japanese lettering & furigana strokes surrounded by bubble background!)
  // Any non-visited pixel that cannot reach the outer window border is inside the bubble.
  const outside=new Uint8Array(gw*gh);
  let oHead=0,oTail=0;
  const pushOutside=(gx,gy)=>{
    const p=gy*gw+gx;
    if(!visited[p]&&!outside[p]){outside[p]=1;queue[oTail++]=p;}
  };
  for(let gx=0;gx<gw;gx++){pushOutside(gx,0);pushOutside(gx,gh-1);}
  for(let gy=0;gy<gh;gy++){pushOutside(0,gy);pushOutside(gw-1,gy);}
  while(oHead<oTail){
    const pos=queue[oHead++];
    const gx=pos%gw,gy=(pos-gx)/gw;
    if(gx>0)pushOutside(gx-1,gy);
    if(gx+1<gw)pushOutside(gx+1,gy);
    if(gy>0)pushOutside(gx,gy-1);
    if(gy+1<gh)pushOutside(gx,gy+1);
  }

  // Bubble interior mask = pixels NOT reachable from outside, shrunk slightly from dark borders to protect bubble outlines.
  const interior=new Uint8Array(gw*gh);
  // If a bubble leaked slightly into a white page margin on 1-2 sides, clamp the mask to a reasonable box around rawBox.
  const clampPadX=Math.max(12,Math.round(box.w*0.25/step));
  const clampPadY=Math.max(10,Math.round(box.h*0.2/step));
  for(let gy=0;gy<gh;gy++){
    for(let gx=0;gx<gw;gx++){
      const i=gy*gw+gx;
      if(outside[i])continue;
      if(leakedSides>0&&(gx<bx1-clampPadX||gx>bx2+clampPadX||gy<by1-clampPadY||gy>by2+clampPadY))continue;
      interior[i]=1;
    }
  }

  // Erode 1 grid cell from non-image-edge boundaries on light speech bubbles so we never eat into drawn black outlines.
  // For dark/black narration boxes (bgLuma < 45), keep interior pixels inside rawBox intact so white edge strokes never peek out.
  const darkBox=luma(bgRgb)<45;
  const safeMask=new Uint8Array(gw*gh);
  for(let gy=0;gy<gh;gy++){
    for(let gx=0;gx<gw;gx++){
      const p=gy*gw+gx;
      if(!interior[p])continue;
      if(darkBox&&gx>=bx1&&gx<=bx2&&gy>=by1&&gy<=by2){safeMask[p]=1;continue;}
      const okL=gx===0?edgeLeft:interior[p-1]===1;
      const okR=gx===gw-1?edgeRight:interior[p+1]===1;
      const okT=gy===0?edgeTop:interior[p-gw]===1;
      const okB=gy===gh-1?edgeBot:interior[p+gw]===1;
      if(okL&&okR&&okT&&okB)safeMask[p]=1;
    }
  }

  // Compute safe inscribed text rect inside the detected bubble (using middle band horizontal spans).
  const rowLeft=new Int32Array(gh).fill(gw);
  const rowRight=new Int32Array(gh).fill(-1);
  let validTop=gh,validBot=-1;
  for(let gy=0;gy<gh;gy++){
    for(let gx=0;gx<gw;gx++){
      if(safeMask[gy*gw+gx]){
        if(gx<rowLeft[gy])rowLeft[gy]=gx;
        if(gx>rowRight[gy])rowRight[gy]=gx;
        if(gy<validTop)validTop=gy;
        if(gy>validBot)validBot=gy;
      }
    }
  }
  if(validBot<=validTop+2)return null;

  const spanH=validBot-validTop;
  const bandTop=validTop+Math.floor(spanH*0.16);
  const bandBot=validBot-Math.floor(spanH*0.16);
  let innerL=0,innerR=gw-1;
  for(let gy=bandTop;gy<=bandBot;gy++){
    if(rowRight[gy]>rowLeft[gy]){
      if(rowLeft[gy]>innerL)innerL=rowLeft[gy];
      if(rowRight[gy]<innerR)innerR=rowRight[gy];
    }
  }
  const margin=Math.max(5,Math.round(step*2.5));
  const rawInnerW=(innerR-innerL)*step-margin*2;
  const rawInnerH=(bandBot-bandTop)*step-margin*2;
  let textBox;
  if(rawInnerW>=Math.max(28,box.w*0.7)&&rawInnerH>=Math.max(24,box.h*0.6)){
    const tx=wx+innerL*step+margin;
    const ty=wy+bandTop*step+margin;
    textBox={x:tx,y:ty,w:Math.min(canvasW-tx,rawInnerW),h:Math.min(canvasH-ty,rawInnerH)};
  }else{
    textBox={x:box.x,y:box.y,w:box.w,h:box.h};
  }

  return {wx,wy,ww,wh,gw,gh,step,safeMask,textBox};
}

function paintBubbleMask(ctx,bubble,fillColor){
  // Paint the exact flood-filled bubble interior cleanly onto canvas.
  const {wx,wy,gw,gh,step,safeMask}=bubble;
  ctx.save();
  ctx.fillStyle=fillColor;
  for(let gy=0;gy<gh;gy++){
    let runStart=-1;
    for(let gx=0;gx<=gw;gx++){
      const on=gx<gw&&safeMask[gy*gw+gx]===1;
      if(on&&runStart===-1)runStart=gx;
      else if(!on&&runStart!==-1){
        ctx.fillRect(wx+runStart*step,wy+gy*step,(gx-runStart)*step,step);
        runStart=-1;
      }
    }
  }
  ctx.restore();
}

function inpaintComplexBox(ctx,originalCtx,box,canvasW,canvasH,softArtwork=false){
  // Smoothly interpolate border pixels across gradients, or apply soft localized cleanup when straddling harsh artwork edges.
  const pad=Math.max(5,Math.min(10,Math.round(Math.min(box.w,box.h)*0.08)));
  const sx=Math.max(0,box.x-pad),sy=Math.max(0,box.y-pad);
  const sw=Math.min(canvasW-sx,box.w+pad*2),sh=Math.min(canvasH-sy,box.h+pad*2);
  if(sw<4||sh<4)return;
  const src=originalCtx.getImageData(sx,sy,sw,sh);
  const out=ctx.createImageData(sw,sh);
  const d=src.data,o=out.data;
  const rx1=box.x-sx,ry1=box.y-sy,rx2=rx1+box.w,ry2=ry1+box.h;

  // Sample median of 3 nearby border pixels to prevent stray stroke tips from streaking across the fill.
  const samplePx=(x,y,horizontal)=>{
    const rs=[],gs=[],bs=[];
    for(const delta of [-2,0,2]){
      const cx=Math.max(0,Math.min(sw-1,Math.round(x+(horizontal?delta:0))));
      const cy=Math.max(0,Math.min(sh-1,Math.round(y+(horizontal?0:delta))));
      const i=(cy*sw+cx)*4;
      rs.push(d[i]);gs.push(d[i+1]);bs.push(d[i+2]);
    }
    return [median(rs),median(gs),median(bs)];
  };

  // Detect extreme luminance jump OR noisy/busy stroke-filled border strips (which would turn into plaid barcodes if stretched).
  const topMid=samplePx((rx1+rx2)/2,Math.max(0,ry1-2),true);
  const botMid=samplePx((rx1+rx2)/2,Math.min(sh-1,ry2+1),true);
  const leftMid=samplePx(Math.max(0,rx1-2),(ry1+ry2)/2,false);
  const rightMid=samplePx(Math.min(sw-1,rx2+1),(ry1+ry2)/2,false);
  const harshEdge=Math.max(Math.abs(luma(topMid)-luma(botMid)),Math.abs(luma(leftMid)-luma(rightMid)))>115;

  // Measure jagged pixel-to-pixel jumps along the 4 borders; smooth sky gradients stay low while busy cover art spikes high.
  let edgeJumps=0,edgeSteps=0;
  const checkEdgeRow=(y)=>{
    let prev=null;
    for(let x=rx1;x<rx2;x+=4){
      const c=samplePx(x,y,true);
      if(prev){edgeSteps++;if(colorDist(c,prev)>48)edgeJumps++;}
      prev=c;
    }
  };
  const checkEdgeCol=(x)=>{
    let prev=null;
    for(let y=ry1;y<ry2;y+=4){
      const c=samplePx(x,y,false);
      if(prev){edgeSteps++;if(colorDist(c,prev)>48)edgeJumps++;}
      prev=c;
    }
  };
  checkEdgeRow(Math.max(0,ry1-2));checkEdgeRow(Math.min(sh-1,ry2+1));
  checkEdgeCol(Math.max(0,rx1-2));checkEdgeCol(Math.min(sw-1,rx2+1));
  const noisyBorder=edgeSteps>4&&(edgeJumps/edgeSteps)>0.22;

  const largeArtBox=(box.w*box.h)>(canvasW*canvasH*0.032);
  if(harshEdge||noisyBorder||softArtwork||largeArtBox){
    // Pure-canvas cover/artwork cleanup: sample perimeter background colors and blend inside a soft super-ellipse mask
    // so there are ZERO hard rectangular slab corners while original Japanese lettering is softly veiled behind new pop-art Korean text.
    const collectRing=(y)=>{
      const rs=[],gs=[],bs=[];
      for(let x=rx1;x<rx2;x+=Math.max(1,Math.floor(box.w/20))){
        const c=samplePx(x,y,true);
        const lum=luma(c);
        // Skip pure black outline tips when sampling surrounding cover tones
        if(lum<30)continue;
        rs.push(c[0]);gs.push(c[1]);bs.push(c[2]);
      }
      return rs.length?[median(rs),median(gs),median(bs)]:null;
    };
    const collectSide=(x)=>{
      const rs=[],gs=[],bs=[];
      for(let y=ry1;y<ry2;y+=Math.max(1,Math.floor(box.h/20))){
        const c=samplePx(x,y,false);
        if(luma(c)<30)continue;
        rs.push(c[0]);gs.push(c[1]);bs.push(c[2]);
      }
      return rs.length?[median(rs),median(gs),median(bs)]:null;
    };
    const fallbackC=[220,210,210];
    const tC=collectRing(Math.max(0,ry1-2))??fallbackC;
    const bC=collectRing(Math.min(sh-1,ry2+1))??tC;
    const lC=collectSide(Math.max(0,rx1-2))??tC;
    const rC=collectSide(Math.min(sw-1,rx2+1))??lC;
    const cx=(rx1+rx2)/2,cy=(ry1+ry2)/2;
    const radX=Math.max(6,box.w*0.54),radY=Math.max(6,box.h*0.54);
    for(let y=0;y<sh;y++){
      for(let x=0;x<sw;x++){
        const idx=(y*sw+x)*4;
        const nx=Math.abs((x-cx)/radX);
        const ny=Math.abs((y-cy)/radY);
        const superDist=Math.pow(Math.pow(nx,2.6)+Math.pow(ny,2.6),1/2.6);
        if(superDist>=1.0){o[idx+3]=0;continue;}
        const u=Math.max(0,Math.min(1,(x-rx1)/Math.max(1,box.w-1)));
        const v=Math.max(0,Math.min(1,(y-ry1)/Math.max(1,box.h-1)));
        const wt=1/(v+0.25),wb=1/(1-v+0.25),wl=1/(u+0.25),wr=1/(1-u+0.25);
        const wSum=wt+wb+wl+wr;
        const bgR=(tC[0]*wt+bC[0]*wb+lC[0]*wl+rC[0]*wr)/wSum;
        const bgG=(tC[1]*wt+bC[1]*wb+lC[1]*wl+rC[1]*wr)/wSum;
        const bgB=(tC[2]*wt+bC[2]*wb+lC[2]*wl+rC[2]*wr)/wSum;
        const fade=superDist<=0.58?1:Math.max(0,1-(superDist-0.58)/0.42);
        const smooth=fade*fade*(3-2*fade);
        o[idx]=Math.round(bgR);o[idx+1]=Math.round(bgG);o[idx+2]=Math.round(bgB);
        o[idx+3]=Math.round(smooth*232);
      }
    }
    const tmp=ctx.canvas.ownerDocument.createElement('canvas');
    tmp.width=sw;tmp.height=sh;
    tmp.getContext('2d').putImageData(out,0,0);
    ctx.save();
    ctx.filter='blur(6px)';
    ctx.drawImage(tmp,sx,sy);
    ctx.restore();
    return;
  }

  // Smooth gradient background (sky, banner, wall): 4-edge median inverse-distance blend.
  const collectRow=(y)=>{
    const rs=[],gs=[],bs=[];
    for(let x=rx1;x<rx2;x+=Math.max(1,Math.floor(box.w/24))){
      const c=samplePx(x,y,true);rs.push(c[0]);gs.push(c[1]);bs.push(c[2]);
    }
    return rs.length?[median(rs),median(gs),median(bs)]:[240,240,240];
  };
  const collectCol=(x)=>{
    const rs=[],gs=[],bs=[];
    for(let y=ry1;y<ry2;y+=Math.max(1,Math.floor(box.h/24))){
      const c=samplePx(x,y,false);rs.push(c[0]);gs.push(c[1]);bs.push(c[2]);
    }
    return rs.length?[median(rs),median(gs),median(bs)]:[240,240,240];
  };
  const topC=collectRow(Math.max(0,ry1-Math.min(3,pad-1)));
  const botC=collectRow(Math.min(sh-1,ry2+Math.min(2,pad-1)));
  const leftC=collectCol(Math.max(0,rx1-Math.min(3,pad-1)));
  const rightC=collectCol(Math.min(sw-1,rx2+Math.min(2,pad-1)));

  for(let y=0;y<sh;y++){
    for(let x=0;x<sw;x++){
      const idx=(y*sw+x)*4;
      const dx=x<rx1?rx1-x:(x>=rx2?x-rx2+1:0);
      const dy=y<ry1?ry1-y:(y>=ry2?y-ry2+1:0);
      const outDist=Math.sqrt(dx*dx+dy*dy);
      if(outDist>pad){
        o[idx]=0;o[idx+1]=0;o[idx+2]=0;o[idx+3]=0;
        continue;
      }
      const u=Math.max(0,Math.min(1,(x-rx1)/Math.max(1,box.w-1)));
      const v=Math.max(0,Math.min(1,(y-ry1)/Math.max(1,box.h-1)));
      const wt=1/(v+0.15),wb=1/(1-v+0.15),wl=1/(u+0.15),wr=1/(1-u+0.15);
      const wSum=wt+wb+wl+wr;
      const r=(topC[0]*wt+botC[0]*wb+leftC[0]*wl+rightC[0]*wr)/wSum;
      const g=(topC[1]*wt+botC[1]*wb+leftC[1]*wl+rightC[1]*wr)/wSum;
      const b=(topC[2]*wt+botC[2]*wb+leftC[2]*wl+rightC[2]*wr)/wSum;
      const alpha=outDist<=1?255:Math.round(Math.max(0,1-(outDist-1)/Math.max(1,pad-1))*255);
      o[idx]=Math.round(r);o[idx+1]=Math.round(g);o[idx+2]=Math.round(b);o[idx+3]=alpha;
    }
  }
  const tmp=ctx.canvas.ownerDocument.createElement('canvas');
  tmp.width=sw;tmp.height=sh;
  tmp.getContext('2d').putImageData(out,0,0);
  ctx.save();
  ctx.filter='blur(1.2px)';
  ctx.drawImage(tmp,sx,sy);
  ctx.restore();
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

function drawFeatheredPatch(ctx,patchImage,cropBox,subRect,document){
  const w=Math.max(1,Math.round(cropBox.w)),h=Math.max(1,Math.round(cropBox.h));
  const tmp=document.createElement('canvas');
  tmp.width=w;tmp.height=h;
  const tctx=tmp.getContext('2d');
  const pw=patchImage.naturalWidth||patchImage.width||w;
  const ph=patchImage.naturalHeight||patchImage.height||h;
  if(subRect&&Number.isFinite(subRect.fw)&&subRect.fw>0&&subRect.fh>0){
    const sx=Math.max(0,Math.min(pw-1,subRect.fx*pw));
    const sy=Math.max(0,Math.min(ph-1,subRect.fy*ph));
    const sw=Math.max(1,Math.min(pw-sx,subRect.fw*pw));
    const sh=Math.max(1,Math.min(ph-sy,subRect.fh*ph));
    tctx.drawImage(patchImage,sx,sy,sw,sh,0,0,w,h);
  }else{
    tctx.drawImage(patchImage,0,0,w,h);
  }
  const feather=Math.min(20,Math.max(6,Math.round(Math.min(w,h)*0.1)));
  // Apply smooth perimeter alpha fade so the restored clean-plate crop blends invisibly into untouched original pixels.
  const imgData=tctx.getImageData(0,0,w,h);
  const d=imgData.data;
  for(let y=0;y<h;y++){
    const fy=Math.min(1,(Math.min(y,h-1-y)+1)/feather);
    for(let x=0;x<w;x++){
      const fx=Math.min(1,(Math.min(x,w-1-x)+1)/feather);
      const a=Math.min(fx,fy);
      if(a<1){
        const smooth=a*a*(3-2*a);
        const idx=(y*w+x)*4+3;
        d[idx]=Math.round(d[idx]*smooth);
      }
    }
  }
  tctx.putImageData(imgData,0,0);
  ctx.drawImage(tmp,cropBox.x,cropBox.y,w,h);
}

export function planLocalInpaintCrops(document,image,regions,maxRegions=12){
  if(!Array.isArray(regions)||!regions.length)return [];
  const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height;
  if(!width||!height)return [];
  const source=document.createElement('canvas');source.width=width;source.height=height;
  const original=source.getContext('2d');original.drawImage(image,0,0,width,height);
  const padPx=Math.max(3,Math.round(width/420));
  const crops=[];
  for(let index=0;index<regions.length&&crops.length<maxRegions;index++){
    const region=regions[index];
    if(region.hidden||!region.translation?.trim())continue;
    const rawBox=pixelBox(region,width,height,padPx);
    if(rawBox.w<14||rawBox.h<14)continue;
    const colors=colorsAt(original,rawBox,width,height);
    const bubble=!colors.complex?detectBubbleInterior(original,rawBox,colors.backgroundRgb,width,height):null;
    // Keep clean solid speech bubbles on instant 0ms canvas flood-fill; send only complex cover/artwork regions to local GPU LaMa.
    if(bubble)continue;

    const marginBase=Math.round(Math.max(rawBox.w,rawBox.h)*0.075);
    const marginX=Math.min(36,Math.max(12,marginBase));
    const marginY=Math.min(36,Math.max(12,marginBase));
    const px=Math.max(0,rawBox.x-marginX),py=Math.max(0,rawBox.y-marginY);
    const px2=Math.min(width,rawBox.x+rawBox.w+marginX),py2=Math.min(height,rawBox.y+rawBox.h+marginY);
    const pw=Math.max(16,px2-px),ph=Math.max(16,py2-py);
    const pasteBox={x:px,y:py,w:pw,h:ph};

    // Give local GPU LaMa generous real surrounding artwork context (0% censorship, better background continuity).
    const ctxPad=Math.min(140,Math.max(48,Math.round(Math.max(pw,ph)*0.32)));
    const squareSize=Math.min(Math.max(width,height),Math.max(pw,ph)+ctxPad*2);
    let sqX=Math.round(px+pw/2-squareSize/2);
    let sqY=Math.round(py+ph/2-squareSize/2);
    if(squareSize<=width)sqX=Math.max(0,Math.min(width-squareSize,sqX));
    else sqX=Math.round((width-squareSize)/2);
    if(squareSize<=height)sqY=Math.max(0,Math.min(height-squareSize,sqY));
    else sqY=Math.round((height-squareSize)/2);

    const outSide=Math.min(640,Math.max(128,Math.round(squareSize)));
    const scale=outSide/squareSize;
    const cropCanvas=document.createElement('canvas');
    cropCanvas.width=outSide;
    cropCanvas.height=outSide;
    const cctx=cropCanvas.getContext('2d');
    cctx.fillStyle='#808080';
    cctx.fillRect(0,0,outSide,outSide);
    const srcX=Math.max(0,sqX),srcY=Math.max(0,sqY);
    const srcX2=Math.min(width,sqX+squareSize),srcY2=Math.min(height,sqY+squareSize);
    const srcW=Math.max(1,srcX2-srcX),srcH=Math.max(1,srcY2-srcY);
    cctx.drawImage(source,srcX,srcY,srcW,srcH,(srcX-sqX)*scale,(srcY-sqY)*scale,srcW*scale,srcH*scale);
    const dataUrl=cropCanvas.toDataURL('image/jpeg',0.92);
    const patchSubRect={
      fx:(pasteBox.x-sqX)/squareSize,
      fy:(pasteBox.y-sqY)/squareSize,
      fw:pasteBox.w/squareSize,
      fh:pasteBox.h/squareSize,
    };
    const boxFrac={
      fx:(rawBox.x-sqX)/squareSize,
      fy:(rawBox.y-sqY)/squareSize,
      fw:rawBox.w/squareSize,
      fh:rawBox.h/squareSize,
    };
    crops.push({index,region,cropBox:pasteBox,patchSubRect,boxFrac,dataUrl});
  }
  return crops;
}

export function planAiCropRegions(document,image,regions,mode='hybrid',maxRegions=8){
  if(!['hybrid','hybrid_styled','all_ai','all_ai_styled'].includes(mode)||!Array.isArray(regions)||!regions.length)return [];
  const width=image.naturalWidth||image.width,height=image.naturalHeight||image.height;
  if(!width||!height)return [];
  const source=document.createElement('canvas');source.width=width;source.height=height;
  const original=source.getContext('2d');original.drawImage(image,0,0,width,height);
  const padPx=Math.max(3,Math.round(width/420));
  const styled=mode==='hybrid_styled'||mode==='all_ai_styled';
  const crops=[];
  for(let index=0;index<regions.length&&crops.length<maxRegions;index++){
    const region=regions[index];
    if(region.hidden||!region.translation?.trim())continue;
    const rawBox=pixelBox(region,width,height,padPx);
    if(rawBox.w<16||rawBox.h<14)continue;
    if(mode==='hybrid'||mode==='hybrid_styled'){
      const colors=colorsAt(original,rawBox,width,height);
      const bubble=!colors.complex?detectBubbleInterior(original,rawBox,colors.backgroundRgb,width,height):null;
      // Keep clean solid speech bubbles on fast, zero-cost canvas flood-fill; send complex artwork/cover crops to AI.
      if(bubble)continue;
    }
    // Paste box covers thick outer strokes/exclamation marks around cover lettering while sparing distant artwork.
    const marginBase=Math.round(Math.max(rawBox.w,rawBox.h)*(styled?0.1:0.075));
    const marginX=Math.min(styled?44:38,Math.max(16,marginBase));
    const marginY=Math.min(styled?44:38,Math.max(16,marginBase));
    const px=Math.max(0,rawBox.x-marginX),py=Math.max(0,rawBox.y-marginY);
    const px2=Math.min(width,rawBox.x+rawBox.w+marginX),py2=Math.min(height,rawBox.y+rawBox.h+marginY);
    const pw=Math.max(16,px2-px),ph=Math.max(16,py2-py);
    const pasteBox={x:px,y:py,w:pw,h:ph};

    // Build a true 1:1 square canvas so Gemini/OpenAI never distort aspect ratios,
    // while masking pixels beyond a narrow context band around pasteBox with neutral #808080 letterbox bars
    // so adjacent character anatomy on tall/wide crops never triggers AI safety refusals.
    const ctxBand=Math.min(36,Math.max(18,Math.round(Math.min(pw,ph)*0.18)));
    const squareSize=Math.max(pw,ph)+ctxBand*2;
    const sqX=Math.round(px+pw/2-squareSize/2);
    const sqY=Math.round(py+ph/2-squareSize/2);

    const outSide=Math.min(768,Math.max(64,Math.round(squareSize)));
    const scale=outSide/squareSize;
    const cropCanvas=document.createElement('canvas');
    cropCanvas.width=outSide;
    cropCanvas.height=outSide;
    const cctx=cropCanvas.getContext('2d');
    cctx.fillStyle='#808080';
    cctx.fillRect(0,0,outSide,outSide);
    const visX=Math.max(0,px-ctxBand),visY=Math.max(0,py-ctxBand);
    const visX2=Math.min(width,px+pw+ctxBand),visY2=Math.min(height,py+ph+ctxBand);
    const srcW=Math.max(1,visX2-visX),srcH=Math.max(1,visY2-visY);
    cctx.drawImage(source,visX,visY,srcW,srcH,(visX-sqX)*scale,(visY-sqY)*scale,srcW*scale,srcH*scale);
    const dataUrl=cropCanvas.toDataURL('image/png');
    const patchSubRect={
      fx:(pasteBox.x-sqX)/squareSize,
      fy:(pasteBox.y-sqY)/squareSize,
      fw:pasteBox.w/squareSize,
      fh:pasteBox.h/squareSize,
    };
    crops.push({index,region,cropBox:pasteBox,patchSubRect,dataUrl});
  }
  return crops;
}

function parseHexRgb(hex){
  if(typeof hex!=='string'||!/^#[0-9a-f]{6}$/i.test(hex))return null;
  return [parseInt(hex.slice(1,3),16),parseInt(hex.slice(3,5),16),parseInt(hex.slice(5,7),16)];
}

function samplePopArtStyle(originalCtx,cleanedCtx,box,canvasW,canvasH){
  const sx=Math.max(0,box.x),sy=Math.max(0,box.y);
  const sw=Math.max(1,Math.min(canvasW-sx,box.w)),sh=Math.max(1,Math.min(canvasH-sy,box.h));
  if(sw<8||sh<8)return null;
  const orig=originalCtx.getImageData(sx,sy,sw,sh).data;
  const clean=cleanedCtx?cleanedCtx.getImageData(sx,sy,sw,sh).data:null;
  const stride=sw*sh>45000?2:1;
  const gw=Math.ceil(sw/stride),gh=Math.ceil(sh/stride);
  const darkGrid=new Uint8Array(gw*gh);
  let darkCount=0,total=0;
  for(let gy=0;gy<gh;gy++){
    const py=Math.min(sh-1,gy*stride);
    for(let gx=0;gx<gw;gx++){
      const px=Math.min(sw-1,gx*stride);
      const i=(py*sw+px)*4;
      const lum=orig[i]*.2126+orig[i+1]*.7152+orig[i+2]*.0722;
      const sat=Math.max(orig[i],orig[i+1],orig[i+2])-Math.min(orig[i],orig[i+1],orig[i+2]);
      total++;
      if(lum<46&&sat<55){darkGrid[gy*gw+gx]=1;darkCount++;}
    }
  }
  const hasDarkOutline=total>0&&(darkCount/total)>=0.045;
  const fillPixels=[];
  for(let gy=1;gy<gh-1;gy++){
    const py=Math.min(sh-1,gy*stride);
    for(let gx=1;gx<gw-1;gx++){
      if(darkGrid[gy*gw+gx])continue;
      const px=Math.min(sw-1,gx*stride);
      const i=(py*sw+px)*4;
      const c=[orig[i],orig[i+1],orig[i+2]];
      const lum=luma(c);
      const sat=Math.max(c[0],c[1],c[2])-Math.min(c[0],c[1],c[2]);
      if(clean){
        const diff=colorDist(c,[clean[i],clean[i+1],clean[i+2]]);
        if(diff>=38&&(lum>95||sat>65)){fillPixels.push({c,lum,sat,y:gy/gh});}
      }else if(hasDarkOutline&&(lum>205||sat>95)){
        let nearDark=false;
        for(let dy=-3;dy<=3&&!nearDark;dy++){
          const ny=gy+dy;if(ny<0||ny>=gh)continue;
          for(let dx=-3;dx<=3;dx++){
            const nx=gx+dx;if(nx<0||nx>=gw)continue;
            if(darkGrid[ny*gw+nx]){nearDark=true;break;}
          }
        }
        if(nearDark)fillPixels.push({c,lum,sat,y:gy/gh});
      }
    }
  }
  if(fillPixels.length<12)return hasDarkOutline?{hasDarkOutline:true,topRgb:null,botRgb:null}:null;
  const dom=findDominantColor(fillPixels.map(p=>p.c));
  const core=fillPixels.filter(p=>colorDist(p.c,dom.color)<=85);
  const pool=(core.length>=8?core:fillPixels).slice().sort((a,b)=>b.lum-a.lum);
  const topSlice=pool.slice(0,Math.max(3,Math.floor(pool.length*0.32)));
  const botSlice=pool.slice(Math.max(0,Math.floor(pool.length*0.68)));
  const topRgb=[0,1,2].map(k=>median(topSlice.map(p=>p.c[k])));
  const botRgb=[0,1,2].map(k=>median(botSlice.map(p=>p.c[k])));
  return {hasDarkOutline,topRgb,botRgb};
}

function buildVerticalTokens(text){
  const compact=String(text??'').replace(/\s+/g,'');
  const units=compact.match(/[!?！？…~～]+|\d+|[A-Za-z]{1,2}|./gu)??[];
  return units.filter(Boolean);
}

function fitVerticalStack(ctx,tokens,availW,availH,maxSize,weight,minFont=12,fontFamily=DISPLAY_FONT_FAMILY){
  if(!tokens.length)return null;
  const lineRatio=1.03;
  let size=Math.min(Math.round(maxSize),Math.floor(availH/Math.max(1,tokens.length*lineRatio)));
  size=Math.max(minFont,size);
  for(;size>=minFont;size--){
    ctx.font=`${weight} ${size}px ${fontFamily}`;
    if(size*tokens.length*lineRatio<=availH+1&&tokens.every(t=>ctx.measureText(t).width<=availW+1))break;
  }
  return {size:Math.max(minFont,size),lines:tokens,lineRatio};
}

export function typesetImage(document,image,regions,{guides=false,selected=-1}={}){
  const canvas=document.createElement('canvas');canvas.width=image.naturalWidth||image.width;canvas.height=image.naturalHeight||image.height;const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const source=document.createElement('canvas');source.width=canvas.width;source.height=canvas.height;const original=source.getContext('2d');original.drawImage(image,0,0,source.width,source.height);
  const padPx=Math.max(3,Math.round(canvas.width/420));
  const meta=new Map();

  // Pass 1: Erase original lettering cleanly (or composite AI clean-plate background patch).
  regions.forEach((region,index)=>{
    if(region.hidden)return;
    const rawBox=pixelBox(region,canvas.width,canvas.height,padPx);
    if(region.aiPatchImage&&region.aiCropBox&&!region.ignoreAiPatch){
      drawFeatheredPatch(ctx,region.aiPatchImage,region.aiCropBox,region.aiPatchSubRect,document);
      if(region.aiPatchMode==='styled_text'){
        meta.set(index,{aiPatched:true,skipCanvasText:true});
        return;
      }
      const cleanedColors=colorsAt(ctx,rawBox,canvas.width,canvas.height);
      const popStyle=samplePopArtStyle(original,ctx,rawBox,canvas.width,canvas.height);
      const complexColors={...cleanedColors,complex:true};
      region.detectedBackground=complexColors.background;
      region.detectedColor=popStyle?.topRgb?rgb(popStyle.topRgb):complexColors.foreground;
      meta.set(index,{colors:complexColors,popStyle,textBox:pixelBox(region,canvas.width,canvas.height),isBubble:false,aiPatched:true,skipCanvasText:false});
      return;
    }
    const colors=colorsAt(original,rawBox,canvas.width,canvas.height);
    const popStyle=colors.complex?samplePopArtStyle(original,null,rawBox,canvas.width,canvas.height):null;
    region.detectedBackground=colors.background;
    region.detectedColor=popStyle?.topRgb?rgb(popStyle.topRgb):colors.foreground;

    let textBox=pixelBox(region,canvas.width,canvas.height);
    let isBubble=false;
    if(region.background==='auto'&&!colors.complex){
      const bubble=detectBubbleInterior(original,rawBox,colors.backgroundRgb,canvas.width,canvas.height);
      if(bubble){
        paintBubbleMask(ctx,bubble,colors.background);
        textBox=bubble.textBox;
        isBubble=true;
      }else{
        const radius=Math.min(16,Math.max(6,Math.min(rawBox.w,rawBox.h)*0.22));
        ctx.save();
        drawRoundedRect(ctx,rawBox.x,rawBox.y,rawBox.w,rawBox.h,radius);
        ctx.fillStyle=colors.background;
        ctx.fill();
        ctx.restore();
      }
    }else if(region.background==='auto'&&colors.complex){
      inpaintComplexBox(ctx,original,rawBox,canvas.width,canvas.height,Boolean(popStyle));
    }else{
      const radius=Math.min(14,Math.max(5,Math.min(rawBox.w,rawBox.h)*0.18));
      ctx.save();
      drawRoundedRect(ctx,rawBox.x,rawBox.y,rawBox.w,rawBox.h,radius);
      ctx.fillStyle=region.background;
      ctx.fill();
      ctx.restore();
    }
    meta.set(index,{colors,popStyle,textBox,isBubble,aiPatched:false});
  });

  // Pass 2: Typeset razor-sharp Korean text on canvas (skipped only when AI already rendered styled typography).
  regions.forEach((region,index)=>{
    if(region.hidden)return;
    const info=meta.get(index);
    if(info?.skipCanvasText){
      if(guides){
        const guideBox=pixelBox(region,canvas.width,canvas.height);
        ctx.strokeStyle=index===selected?'#2563eb':'#10b981';
        ctx.lineWidth=Math.max(1.5,canvas.width/650);
        ctx.strokeRect(guideBox.x,guideBox.y,guideBox.w,guideBox.h);
      }
      return;
    }
    const colors=info?.colors;
    const popStyle=info?.popStyle;
    const baseBox=info?.textBox??pixelBox(region,canvas.width,canvas.height);
    const box={...baseBox};
    const isBubble=info?.isBubble===true;
    const isComplex=colors?.complex===true||info?.aiPatched===true;
    const compactLen=String(region.translation??'').replace(/\s+/g,'').length;
    const isDisplayTitle=isComplex&&!isBubble&&compactLen>0&&compactLen<=14;

    const padX=isBubble?Math.min(12,Math.max(5,Math.round(box.w*0.08))):isDisplayTitle?Math.max(4,Math.round(box.w*0.04)):Math.min(8,Math.max(3,Math.round(box.w*0.04)));
    const padY=isBubble?Math.min(10,Math.max(4,Math.round(box.h*0.07))):isDisplayTitle?Math.max(4,Math.round(box.h*0.035)):Math.min(6,Math.max(2,Math.round(box.h*0.04)));
    const availW=Math.max(12,box.w-padX*2);
    const availH=Math.max(12,box.h-padY*2);
    const isDenseProse=!isBubble&&!isComplex&&region.translation.length>=24&&(region.align==='left'||box.w>box.h*3.6);
    const minFont=(isDenseProse&&!region.fontSize)?Math.max(12,Math.min(18,Math.round(canvas.width/115))):8;
    const maxCap=isDisplayTitle
      ?Math.max(42,Math.round(Math.min(canvas.width*0.26,Math.max(availW,availH)*0.92)))
      :isComplex
      ?Math.max(28,canvas.width*0.085)
      :isBubble
      ?(region.translation.length<10?Math.max(20,Math.min(42,canvas.width*0.044)):Math.max(16,Math.min(34,canvas.width*0.036)))
      :Math.max(18,Math.min(38,canvas.width*0.04));
    const autoInitial=isDisplayTitle
      ?maxCap
      :Math.min(Math.max(minFont,availH*(isBubble?0.68:0.78)),maxCap,Math.sqrt((availW*availH)/Math.max(1.5,region.translation.length*(isBubble?0.78:0.72)))*(isBubble?1.1:1.2));
    const initial=region.fontSize||Math.max(minFont,autoInitial);
    const weight=isDisplayTitle?900:isComplex?800:(isBubble||isDenseProse?600:700);
    const activeFont=isDisplayTitle?DISPLAY_FONT_FAMILY:FONT_FAMILY;

    let {size,lines}=fitText(ctx,region.translation,availW,availH,initial,weight,minFont,activeFont);
    let lineRatio=isDenseProse?1.28:(isDisplayTitle?1.08:1.22);

    // Automatic vertical column layout for tall vertical manga titles / SFX (e.g. ネル!!, マイクロビキニ, きて!!).
    if(!region.fontSize&&isDisplayTitle&&box.h>=box.w*1.18&&!/\n/.test(region.translation)){
      const vTokens=buildVerticalTokens(region.translation);
      if(vTokens.length>=2&&vTokens.length<=10){
        const vFit=fitVerticalStack(ctx,vTokens,availW*0.9,availH*0.94,maxCap,weight,minFont,activeFont);
        if(vFit&&vFit.size>=size*1.18){
          size=vFit.size;
          lines=vFit.lines;
          lineRatio=vFit.lineRatio;
        }
      }
    }
    region.renderedFontSize=size;

    const lineHeight=size*lineRatio;
    const neededH=Math.ceil(lines.length*lineHeight+padY*2+4);
    if(isDenseProse&&neededH>box.h){
      box.h=Math.min(canvas.height-box.y,neededH);
      ctx.save();
      drawRoundedRect(ctx,Math.max(0,box.x-2),Math.max(0,box.y-2),Math.min(canvas.width-Math.max(0,box.x-2),box.w+4),Math.min(canvas.height-Math.max(0,box.y-2),box.h+4),6);
      ctx.fillStyle=region.background==='auto'?(colors?.background??'rgb(24,26,30)'):region.background;
      ctx.fill();
      ctx.restore();
    }

    let fillColor=region.color==='auto'?region.detectedColor:region.color;
    let fillRgb=parseHexRgb(fillColor)??popStyle?.topRgb??colors?.foregroundRgb??[255,255,255];
    let usePopGradient=false;
    if(isDisplayTitle&&popStyle?.topRgb&&popStyle?.botRgb){
      const userRgb=parseHexRgb(region.color);
      const userVivid=userRgb?(Math.max(userRgb[0],userRgb[1],userRgb[2])-Math.min(userRgb[0],userRgb[1],userRgb[2]))>55:false;
      if(region.color==='auto'||!userVivid||colorDist(userRgb,popStyle.topRgb)<95||colorDist(userRgb,popStyle.botRgb)<95){
        usePopGradient=true;
        fillRgb=popStyle.topRgb;
      }
    }
    if(!usePopGradient&&region.color!=='auto'&&colors&&!isComplex&&Math.abs(luma(fillRgb)-colors.bgLuma)<75){
      fillColor=region.detectedColor;
      fillRgb=colors.foregroundRgb;
    }else if(!usePopGradient&&region.color!=='auto'&&isComplex){
      const sat=Math.max(fillRgb[0],fillRgb[1],fillRgb[2])-Math.min(fillRgb[0],fillRgb[1],fillRgb[2]);
      if(sat<=45&&Math.abs(luma(fillRgb)-(colors?.bgLuma??128))<75){
        fillColor=region.detectedColor;
        fillRgb=colors?.foregroundRgb??[252,253,255];
      }
    }

    ctx.save();
    ctx.direction=/\p{Script=Arabic}/u.test(region.translation)?'rtl':'ltr';
    const clipPad=isComplex?Math.max(14,Math.round(size*0.36)):6;
    ctx.beginPath();ctx.rect(box.x-clipPad,box.y-clipPad,box.w+clipPad*2,box.h+clipPad*2);ctx.clip();
    ctx.font=`${weight} ${size}px ${activeFont}`;
    ctx.textBaseline='middle';
    const align=(isDisplayTitle&&lines.length>=2)?'center':(region.align||'center');
    ctx.textAlign=align;
    const x=align==='left'?box.x+padX:align==='right'?box.x+box.w-padX:box.x+box.w/2;
    const blockTop=box.y+(box.h-lines.length*lineHeight)/2;
    const top=isDenseProse?box.y+padY+lineHeight/2:blockTop+lineHeight/2;

    let fillPaint=fillColor;
    if(usePopGradient){
      const grad=ctx.createLinearGradient(0,blockTop,0,blockTop+Math.max(lineHeight,lines.length*lineHeight));
      grad.addColorStop(0,rgb(popStyle.topRgb));
      grad.addColorStop(1,rgb(popStyle.botRgb));
      fillPaint=grad;
    }

    if(isComplex&&region.background==='auto'){
      const darkOutline=popStyle?.hasDarkOutline||(luma(fillRgb)>=115);
      ctx.lineJoin='round';
      ctx.lineCap='round';
      ctx.miterLimit=2;
      if(isDisplayTitle){
        const outerW=Math.max(5,size*0.24);
        const offX=Math.max(1.5,size*0.032),offY=Math.max(2,size*0.045);
        ctx.strokeStyle=darkOutline?'rgba(8,10,16,0.92)':'rgba(255,255,255,0.92)';
        ctx.lineWidth=outerW;
        lines.forEach((line,i)=>ctx.strokeText(line,x+offX,top+i*lineHeight+offY));
        ctx.strokeStyle=darkOutline?'#0b0d13':'#ffffff';
        ctx.lineWidth=outerW;
        lines.forEach((line,i)=>ctx.strokeText(line,x,top+i*lineHeight));
        ctx.strokeStyle=fillPaint;
        ctx.lineWidth=Math.max(1,size*0.015);
        lines.forEach((line,i)=>ctx.strokeText(line,x,top+i*lineHeight));
      }else{
        ctx.shadowColor=darkOutline?'rgba(0,0,0,0.68)':'rgba(255,255,255,0.5)';
        ctx.shadowBlur=Math.max(4,size*0.2);
        ctx.lineWidth=Math.max(4,size*0.22);
        ctx.strokeStyle=darkOutline?'rgba(10,14,22,0.95)':'rgba(255,255,255,0.96)';
        lines.forEach((line,i)=>ctx.strokeText(line,x,top+i*lineHeight));
        ctx.shadowColor='transparent';
        ctx.shadowBlur=0;
      }
    }
    ctx.fillStyle=fillPaint;
    lines.forEach((line,i)=>ctx.fillText(line,x,top+i*lineHeight));
    ctx.restore();

    if(guides){
      const guideBox=pixelBox(region,canvas.width,canvas.height);
      ctx.strokeStyle=index===selected?'#2563eb':(info?.aiPatched?'#10b981':'#f59e0b');
      ctx.lineWidth=Math.max(1.5,canvas.width/650);
      ctx.strokeRect(guideBox.x,guideBox.y,guideBox.w,guideBox.h);
    }
  });
  return canvas;
}
