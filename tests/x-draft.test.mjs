import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {replaceXDraft} from '../extension/x-draft.mjs';

class ContentState {
  constructor(text){this.text=text;}
  static createFromText(text){return new ContentState(text);}
  getPlainText(){return this.text;}
}

class EditorState {
  constructor(content,undo){this.content=content;this.undo=undo;}
  static push(previous,content){return new EditorState(content,previous);}
  static moveFocusToEnd(state){return state;}
  getCurrentContent(){return this.content;}
}

test('X insertion replaces the hidden model, preserves blank lines and leaves a separate draft untouched',async()=>{
  const window=new Window();globalThis.document=window.document;
  try{
    document.body.innerHTML='<div data-testid="tweetTextarea_0" data-kbt-draft-request="test" contenteditable="true"><div data-block="true">Visible only</div></div><div data-testid="tweetTextarea_1" contenteditable="true">Other draft</div>';
    const [editor,other]=document.querySelectorAll('[contenteditable]');
    const hidden=new EditorState(new ContentState('Hidden original\nVisible only'));
    let updates=0;
    const draft={editor,props:{editorState:hidden},update(next){updates++;setTimeout(()=>{this.props.editorState=next;},5);}};
    const otherDraft={editor:other,props:{editorState:new EditorState(new ContentState('Other draft'))}};
    editor.__reactFiber$test={return:{stateNode:draft,return:{stateNode:otherDraft}}};
    assert.equal(await replaceXDraft('test','Stale text','First\n\nThird'),false);
    assert.equal(updates,0);
    assert.equal(await replaceXDraft('test','Visible only','First\n\nThird'),true);
    assert.equal(draft.props.editorState.getCurrentContent().getPlainText(),'First\n\nThird');
    assert.equal(draft.props.editorState.undo,hidden);
    assert.equal(updates,1);
    assert.equal(otherDraft.props.editorState.getCurrentContent().getPlainText(),'Other draft');
    delete editor.__reactFiber$test;
    assert.equal(await replaceXDraft('test','Visible only','Another draft'),false);
    assert.equal(updates,1);
  }finally{delete globalThis.document;window.happyDOM.abort();}
});
