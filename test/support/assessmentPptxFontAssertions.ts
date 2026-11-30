import assert from 'node:assert/strict';
import {strFromU8,unzipSync} from 'fflate';

/** Visible slide runs: check East Asian as well as Latin/complex-script font
 * selection and language. Speaker notes use PptxGenJS's separate template. */
export function assertJapaneseSlideFonts(bytes:Buffer):void{
  const files=unzipSync(new Uint8Array(bytes));
  const slideFiles=Object.keys(files).filter(k=>/^ppt\/slides\/slide\d+\.xml$/.test(k));
  assert.ok(slideFiles.length>0);
  let count=0;
  for(const name of slideFiles){
    const xml=strFromU8(files[name]!);
    for(const match of xml.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)){
      const run=match[1]!;
      if(!/<a:t(?:\s[^>]*)?>/.test(run))continue;
      const props=run.match(/<a:rPr\b[^>]*>[\s\S]*?<\/a:rPr>/)?.[0];
      assert.ok(props,name+': missing run properties');
      assert.match(props,/<a:rPr\b[^>]*\blang="ja-JP"/,name);
      for(const face of ['latin','ea','cs']){
        assert.ok(new RegExp('<a:'+face+'\\b[^>]*\\btypeface="Noto Sans CJK JP"').test(props),name+': '+face+' font mismatch');
      }
      count++;
    }
  }
  assert.ok(count>0,'no text runs checked');
  const theme=strFromU8(files['ppt/theme/theme1.xml']!);
  for(const kind of ['majorFont','minorFont']){
    assert.ok(new RegExp('<a:'+kind+'\\b[^>]*>[\\s\\S]*?<a:latin\\b[^>]*\\btypeface="Noto Sans CJK JP"').test(theme),kind+' font mismatch');
  }
}
