// Recognize plain domain links without treating arbitrary dotted words as URLs.
const links = /(?:\b[a-z][a-z\d+.\-]*:\/\/|\bwww\.)[^\s<>"“”]+|\b[\w.+-]+@[a-z\d.-]+\.[a-z]{2,}\b|\b(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+(?:com|net|org|edu|gov|io|ai|tv|me|gg|dev|app|info|co(?:\.uk|\.jp|\.kr)?|kr|jp|be|xyz)(?=$|[\s/?:#),;!\]」』。、]|\.(?![a-z\d.-]))(?:[/?#][^\s<>"“”]*)?/giu;
const mentions = /(?<![\p{Letter}\p{Number}_])[@＠#＃][\p{Letter}\p{Mark}\p{Number}_]+(?:[.-][\p{Letter}\p{Mark}\p{Number}_]+)*/gu;
const profilePaths = /(?:^|(?<=\s|[([]))\/?[ur]\/[A-Za-z\d_][A-Za-z\d_-]*(?![\w/-])/gu;

export function readableText(text) {
  return text.normalize('NFC').replace(links, ' ').replace(mentions, ' ').replace(profilePaths, ' ').replace(emojiShortcodes, ' ');
}

export const emojiShortcodes = /(?<![\p{Letter}\p{Number}_]):[\p{Letter}\p{Number}_+-]{1,60}:(?![\p{Letter}\p{Number}_])/gu;
const emojiPattern = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u;
const graphemes = new Intl.Segmenter(undefined, {granularity:'grapheme'});
const sentences = new Intl.Segmenter(undefined, {granularity:'sentence'});
const words = new Intl.Segmenter(undefined, {granularity:'word'});

export function emojiImageText(image) {
  const alt = image.getAttribute('alt')?.trim() ?? '';
  if (/^:[\p{Letter}\p{Number}_+-]{1,60}:$/u.test(alt)) return alt;
  if (!alt || /\p{Letter}/u.test(alt)) return '';
  const parts = Array.from(graphemes.segment(alt), ({segment}) => segment);
  return parts.every(part => !part.trim() || emojiPattern.test(part)) ? alt : '';
}

function emojiTokens(text) {
  const unicode = Array.from(graphemes.segment(text))
    .filter(({segment}) => emojiPattern.test(segment));
  const custom = Array.from(text.matchAll(emojiShortcodes), match => ({segment:match[0],index:match.index}));
  return [...unicode,...custom].sort((a,b) => a.index-b.index);
}

function lines(text) {
  return Array.from(text.matchAll(/[^\r\n]+/g), match => ({segment:match[0],index:match.index}));
}

function maskEmoji(text) {
  let offset = 0;
  const parts = [];
  for (const {segment,index} of emojiTokens(text)) {
    parts.push(text.slice(offset,index),' '.repeat(segment.length));
    offset = index+segment.length;
  }
  return parts.join('')+text.slice(offset);
}

function sentenceParts(text) {
  // Spaces keep offsets stable and associate an emoji after punctuation with the preceding sentence.
  const prose = maskEmoji(text);
  return Array.from(sentences.segment(prose), ({segment,index}) => ({segment:text.slice(index,index+segment.length),index}));
}

function matchedPart(source, target, index, split) {
  const from = split(source), to = split(target);
  if (!from.length || from.length !== to.length) return null;
  const part = from.findIndex(({segment,index:start}) => index>=start && index<start+segment.length);
  return part<0 ? null : [from[part],to[part]];
}

function emojiOffset(source, target, index) {
  const sourceWords = Array.from(words.segment(maskEmoji(source))).filter(word => word.isWordLike);
  const before = sourceWords.filter(word => word.index < index).length;
  if (!before) return target.length-target.trimStart().length;
  if (before===sourceWords.length) return target.trimEnd().length;

  const targetWords = Array.from(words.segment(maskEmoji(target))).filter(word => word.isWordLike);
  const position = Math.round(before / sourceWords.length * targetWords.length);
  return targetWords[position]?.index ?? target.trimEnd().length;
}

function emojiRuns(text) {
  const runs = [];
  for (const token of emojiTokens(text)) {
    const run = runs.at(-1);
    const last = run?.at(-1);
    if (last && /^[^\S\r\n\u2028\u2029]*$/u.test(text.slice(last.index+last.segment.length,token.index))) run.push(token);
    else runs.push([token]);
  }
  return runs;
}

export function restoreMissingEmoji(original, translation) {
  if (original===translation || !emojiPattern.test(original) && !original.includes(':')) return translation;
  const translatedTokens = emojiTokens(translation);
  const used = new Set();
  const replacements = [];
  const insertions = new Map();
  for (const run of emojiRuns(original)) {
    const index = run[0].index, last = run.at(-1);
    const sourceRun = original.slice(index,last.index+last.segment.length);
    const matched = [];
    const missing = [];
    for (const token of run) {
      const existing = translatedTokens.findIndex(({segment},i) => !used.has(i) && segment===token.segment);
      if (existing<0) missing.push(token.segment);
      else { used.add(existing); matched.push(existing); }
    }

    if (matched.length && run.length>1) {
      const first = translatedTokens[Math.min(...matched)], end = translatedTokens[Math.max(...matched)];
      const limit = end.index+end.segment.length;
      const span = translation.slice(first.index,limit);
      // Replace a single contiguous run, so recovered emoji stay beside the ones already translated.
      if (Math.max(...matched)-Math.min(...matched)+1===matched.length && emojiRuns(span).length===1) {
        replacements.push({start:first.index,end:limit,text:sourceRun});
        continue;
      }
    }
    if (!missing.length) continue;

    const [sourceLine,targetLine] = matchedPart(original,translation,index,lines)
      ?? [{segment:original,index:0},{segment:translation,index:0}];
    const lineIndex = index-sourceLine.index;
    const [sourcePart,targetPart] = matchedPart(sourceLine.segment,targetLine.segment,lineIndex,sentenceParts)
      ?? [{segment:sourceLine.segment,index:0},{segment:targetLine.segment,index:0}];
    const offset = targetLine.index+targetPart.index+emojiOffset(sourcePart.segment,targetPart.segment,lineIndex-sourcePart.index);
    const group = insertions.get(offset) ?? [];
    group.push(matched.length ? missing.join(' ') : sourceRun);
    insertions.set(offset,group);
  }

  for (const [offset,group] of insertions) {
    const left=translation.slice(0,offset),right=translation.slice(offset);
    const spaceBefore=left && !/\s$/u.test(left) ? ' ' : '';
    const spaceAfter=right && !/^[\s.,!?。！？]/u.test(right) ? ' ' : '';
    if (!replacements.some(edit => edit.start<offset && offset<edit.end)) {
      replacements.push({start:offset,end:offset,text:spaceBefore+group.join(' ')+spaceAfter});
    }
  }
  let result = translation;
  for (const {start,end,text} of replacements.sort((a,b) => b.start-a.start || b.end-a.end))
    result=result.slice(0,start)+text+result.slice(end);
  return result;
}

export function isStandaloneNickname(text) {
  const token = text.trim();
  return /^(?=.{2,40}$)(?=.*\p{Letter})[\p{Letter}\p{Mark}\p{Number}_]+$/u.test(token)
    && (token.includes('_') || /\p{Letter}\p{Number}+$/u.test(token));
}
