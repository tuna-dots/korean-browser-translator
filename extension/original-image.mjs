const maxBytes=16*1024*1024;
const rasterImage=/^image\/(?:png|jpeg|webp|gif|avif|bmp|x-icon|vnd\.microsoft\.icon)$/i;

export async function fetchOriginalImage(src,fetcher=fetch){
  const url=new URL(src);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  const response=await fetcher(url.href,{credentials:'omit',redirect:'follow',signal:AbortSignal.timeout(12000)});
  const type=response.headers.get('content-type')?.split(';')[0].trim()??'';
  if(!response.ok||!rasterImage.test(type)||!response.body||Number(response.headers.get('content-length'))>maxBytes)return null;
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>maxBytes)return null;
    chunks.push(chunk);
  }
  if(!size)return null;
  const parts=[];
  for(const chunk of chunks){
    for(let i=0;i<chunk.length;i+=8192)parts.push(String.fromCharCode(...chunk.subarray(i,i+8192)));
  }
  return `data:${type};base64,${btoa(parts.join(''))}`;
}
