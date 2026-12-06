import path from 'node:path';
import {Vault} from '../host/vault.mjs';
import {checkedFetch} from '../host/http.mjs';
const vault=new Vault(path.join(process.env.LOCALAPPDATA,'KoreanBrowserTranslator'));
const snapshot=await vault.snapshot();const account=await vault.active();
console.log(JSON.stringify({connected:snapshot.connected,planEnabled:snapshot.planEnabled,accounts:snapshot.accounts.map(a=>({id:a.id,label:a.label,connected:a.connected,planEnabled:a.planEnabled})),settings:snapshot.settings},null,2));
if(account?.access_token&&account.expiresAt>Date.now()+60000&&snapshot.planEnabled){
  const response=await checkedFetch('https://api.openai.com/v1/models',{headers:{Authorization:`Bearer ${account.access_token}`}});const body=await response.json();
  console.log(JSON.stringify({accountModels:Array.isArray(body.models)?body.models.filter(m=>m.visibility==='list').map(m=>({slug:m.slug,display_name:m.display_name})):[],catalogShape:Array.isArray(body.models)?'siwc':'unexpected'},null,2));
}
