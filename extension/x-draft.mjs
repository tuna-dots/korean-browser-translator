// This function is serialized into X's page world by chrome.scripting.
export async function replaceXDraft(requestId,visibleDraft,translation){
  const editor=document.querySelector(`[data-kbt-draft-request="${requestId}"]`);
  if(!editor?.isContentEditable||!editor.closest('[data-testid^="tweetTextarea_"]'))return false;
  const normalize=text=>text.replace(/\r\n?/g,'\n');
  function visibleText(){
    const blocks=editor.querySelectorAll('[data-block="true"]');
    return blocks.length?[...blocks].map(block=>block.textContent).join('\n'):editor.innerText;
  }
  if(normalize(visibleText())!==normalize(visibleDraft))return false;

  const reactKey=Object.keys(editor).find(key=>key.startsWith('__reactFiber$')||key.startsWith('__reactInternalInstance$'));
  let fiber=reactKey&&editor[reactKey];
  let draft;
  for(let depth=0;fiber&&depth<40;fiber=fiber.return,depth++){
    const candidate=fiber.stateNode;
    if(candidate?.editor===editor&&typeof candidate.update==='function'&&candidate.props?.editorState?.getCurrentContent){
      draft=candidate;
      break;
    }
  }
  if(!draft||draft.props.readOnly)return false;
  const current=draft.props.editorState;
  if(current.isInCompositionMode?.())return false;
  const EditorState=current.constructor;
  const ContentState=current.getCurrentContent().constructor;
  if(typeof ContentState.createFromText!=='function'||typeof EditorState.push!=='function'||typeof EditorState.moveFocusToEnd!=='function')return false;
  const expected=normalize(translation);
  const plain=ContentState.createFromText(expected,'\n');
  if(plain.getPlainText('\n')!==expected)return false;
  // Replace the whole content model in one undoable edit. Do not use DOM paste/delete.
  const next=EditorState.moveFocusToEnd(EditorState.push(current,plain,'insert-fragment'));
  editor.focus({preventScroll:true});
  if(!editor.isConnected||document.activeElement!==editor||normalize(visibleText())!==normalize(visibleDraft))return false;
  if(draft.props.editorState.getCurrentContent()!==current.getCurrentContent())return false;
  draft.update(next);
  for(let attempt=0;attempt<20;attempt++){
    const committed=draft.props.editorState.getCurrentContent();
    if(committed.getPlainText('\n')===expected)return true;
    if(committed!==current.getCurrentContent())return false;
    await new Promise(resolve=>setTimeout(resolve,20));
  }
  return false;
}
