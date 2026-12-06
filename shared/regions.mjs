import {AppError} from './policy.mjs';
export function validateRegions(value) {
  if(!Array.isArray(value)||value.length>120)throw new AppError('image_layout','이미지 글자 위치를 확인할 수 없습니다. 다른 인식 방식으로 다시 시도해 주세요.');
  return value.map(region=>{
    const box=region?.box;
    if(!Array.isArray(box)||box.length!==4||box.some(n=>!Number.isFinite(n))||box[0]<0||box[1]<0||box[2]<=0||box[3]<=0||box[0]+box[2]>1001||box[1]+box[3]>1001||typeof region.original!=='string'||typeof region.translation!=='string'||region.original.length>6000||region.translation.length>12000)throw new AppError('image_layout','이미지 글자 영역 형식이 올바르지 않습니다. 다시 시도해 주세요.');
    return {box:box.map(n=>Math.min(1000,n)),original:region.original,translation:region.translation,
      align:['left','center','right'].includes(region.align)?region.align:'center',
      color:/^#[0-9a-f]{6}$/i.test(region.color??'')?region.color:'auto',background:'auto',fontSize:0};
  });
}
