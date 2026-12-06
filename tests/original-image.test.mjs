import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchOriginalImage} from '../extension/original-image.mjs';

test('the full image is loaded by its source URL, without a viewport or session cookies',async()=>{
  const source='https://pbs.twimg.com/media/photo?format=webp';
  const image=await fetchOriginalImage(source,async(url,options)=>{
    assert.equal(url,source);
    assert.equal(options.credentials,'omit');
    return new Response(Uint8Array.of(1,2,3),{headers:{'content-type':'image/webp'}});
  });
  assert.equal(image,'data:image/webp;base64,AQID');
  assert.equal(await fetchOriginalImage(source,async()=>new Response('<html>Sign in</html>',{headers:{'content-type':'text/html'}})),null);
});
